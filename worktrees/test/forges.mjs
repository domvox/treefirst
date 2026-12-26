#!/usr/bin/env node
// Stand-ins for `gh`, `tea` and `ssh`, chosen by the name it is run as: no network, no sign-in, no token. The forge is
// the JSON file $FORGE_STATE; `ssh` runs git's own command on the bare repository $FORGE_ORIGIN, whatever the address.
// Each call is a line of $FORGE_STATE.log. `fail` in the state makes one kind of call fail.
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

const { FORGE_STATE: file, FORGE_ORIGIN: origin } = process.env;
const name = basename(process.argv[1]);
const args = process.argv.slice(2);
const state = JSON.parse(readFileSync(file, "utf8"));
appendFileSync(`${file}.log`, `${JSON.stringify([name, ...args])}\n`);
const end = (code, out = "", err = "") => {
	process.stdout.write(out);
	process.stderr.write(err);
	process.exit(code);
};

if (name === "ssh") {
	const command = args.at(-1);
	const program = /^git[- ](receive-pack|upload-pack) /.exec(command)?.[1];
	if (program === undefined) end(255, "", "stand-in: not a git command\n");
	if (state.fail?.ssh) end(255, "", "ssh: connect to host: Connection refused\n");
	if (state.fail?.push && program === "receive-pack") end(1, "", "remote: this branch is protected\n");
	// Someone else's push, right before this one arrives.
	if (state.race !== undefined && program === "receive-pack")
		spawnSync("git", ["-C", origin, "update-ref", `refs/heads/${state.race.branch}`, state.race.commit]);
	end(spawnSync("git", [program, origin], { stdio: "inherit" }).status ?? 1);
}
if (name === "tea" && args[0] === "logins") end(0, JSON.stringify(state.logins ?? []));

const option = (...names) => {
	const at = args.findIndex((arg) => names.includes(arg));
	return at < 0 ? undefined : args[at + 1];
};
const method = option("--method", "-X") ?? "GET";
const [path, search = ""] = args.at(-1).split("?");
const query = new URLSearchParams(search);
let sent = {};
args.forEach((arg, i) => {
	if (arg !== "-f") return;
	const [key, ...rest] = args[i + 1].split("=");
	sent[key] = rest.join("=");
});
if (method === "GET") for (const [key, value] of Object.entries(sent)) query.set(key, value);
if (option("--data") !== undefined) sent = JSON.parse(option("--data"));

const answer = (status, value, headers = "") => {
	const text = JSON.stringify(value);
	if (name === "tea") end(0, text, `HTTP/2.0 ${status} X\nSet-Cookie: session=not-to-be-shown\n${headers}\n`);
	if (status < 300) end(0, text);
	end(1, text, `gh: ${value.message} (HTTP ${status})\n`);
};
if (name === "gh" && state.fail?.signIn) end(4, "", "To get started with GitHub CLI, please run:  gh auth login\n");
const kind =
	method === "POST"
		? "create"
		: path.endsWith("/pulls")
			? "pulls"
			: /\/pulls\/\d+$/.test(path)
				? "pull"
				: path.includes("/commits/")
					? "checks"
					: path.endsWith("/reviews")
						? "reviews"
						: "repository";
const fail = state.fail?.[kind];
if (fail === "garbage") end(0, "<html>", "HTTP/2.0 200 OK\n");
if (typeof fail === "number") answer(fail, { message: `refused with ${fail}`, errors: [{ message: "stand-in" }] });

const git = (...more) => spawnSync("git", ["-C", origin, ...more], { encoding: "utf8" }).stdout.trim();
const { repository = "acme/shop", pulls = [], checks = [] } = state;
if (path !== `repos/${repository}` && !path.startsWith(`repos/${repository}/`)) answer(404, { message: "Not Found" });
if (kind === "repository") answer(200, { full_name: state.movedTo ?? repository, private: state.private ?? true });
if (kind === "checks") {
	if (path.endsWith("/check-runs"))
		answer(200, {
			total_count: checks.length,
			check_runs: checks.map((each) => ({ status: "completed", conclusion: each })),
		});
	answer(200, {
		total_count: name === "gh" ? 0 : checks.length,
		statuses: name === "gh" ? [] : checks.map((status) => ({ status })),
	});
}
// Its newest one is on no list yet, for `unlisted` more looks; `unseen`: nor is it there when asked for by its number.
if (kind === "pull") {
	const one = pulls.find(({ number }) => `${number}` === path.split("/").at(-1));
	if (one === undefined || (state.unseen && one === pulls.at(-1))) answer(404, { message: "Not Found" });
	answer(200, one);
}
if (kind === "reviews") {
	// The page a server gives may be shorter than asked for; Forgejo says in a header how many there are.
	const { reviews = [], most = 100 } = state;
	answer(200, reviews.slice(0, most), `X-Total-Count: ${reviews.length}\n`);
}
if (kind === "pulls") {
	const { unlisted = 0 } = state;
	const behind = unlisted > 0 && pulls.length > 0;
	if (behind) writeFileSync(file, JSON.stringify({ ...state, unlisted: unlisted - 1 }));
	const listed = behind ? pulls.slice(0, -1) : pulls;
	const head = (query.get("head") ?? "").replace(/^[^:]*:/, "");
	// An open one follows its branch, `lag` looks later; `frozen`: it never does.
	const { lag = 0 } = state;
	if (lag > 0) writeFileSync(file, JSON.stringify({ ...state, lag: lag - 1 }));
	const now = (pull) => {
		const follows = pull.state === "open" && pull.head.repo.full_name === repository && !state.frozen && lag === 0;
		const sha = follows ? git("rev-parse", "--verify", "--quiet", `refs/heads/${pull.head.ref}`) : "";
		return sha === "" ? pull : { ...pull, head: { ...pull.head, sha } };
	};
	// An old Forgejo knows no `head`.
	const asked = (pull) => state.ignoresHead || pull.head.label === head || pull.head.ref === head;
	// `gh` prints only the fields it was asked for: a description, too.
	const told = ({ body, ...pull }) => (name === "tea" || option("--jq").includes("{body}") ? { body, ...pull } : pull);
	answer(200, listed.filter(asked).map(now).map(told));
}
const page = name === "gh" ? "https://github.com" : "https://git.example.test";
const number = pulls.length + 1;
const pull = {
	number,
	title: sent.title,
	body: sent.body,
	state: "open",
	draft: false,
	html_url: `${page}/${repository}/pull/${number}`,
	merged_at: null,
	head: {
		sha: git("rev-parse", `refs/heads/${sent.head}`),
		ref: sent.head,
		label: sent.head,
		repo: { full_name: repository },
	},
	base: { ref: sent.base, repo: { full_name: repository } },
	// What this forge makes of it instead.
	...state.made,
};
writeFileSync(file, JSON.stringify({ ...state, pulls: [...pulls, pull] }));
if (fail === "lostAnswer") end(1, "", "unexpected EOF\n");
answer(201, pull);
