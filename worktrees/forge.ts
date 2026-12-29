// A repository's forge, asked on the session's machine through the command a person signed in there with: GitHub through
// `gh api`, Forgejo and Gitea through `tea api`. No token is read, asked for or kept here, and none of what either
// command prints about itself goes on: only the fields named below. What isn't known is said to be unknown, with why; it
// is never taken for "there is none". A host is only ever asked with a sign-in to that very host.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { firstLine, type Ran, REMOTE_TIMEOUT_MS, run } from "./git-run.ts";
import type { Checks, Forge, ForgeReason, PullRequest, Unknown } from "./lifecycle-contract.ts";
import type { Review } from "./readiness-contract.ts";

/** A repository's address on a host, as a remote's URL names it. */
export type Address = {
	/** The URL as it is, for git. */
	readonly url: string;
	readonly way: keyof typeof PORTS;
	readonly host: string;
	/** The port, also where the URL leaves it out. */
	readonly port: string;
	/** `<owner>/<name>`. */
	readonly repository: string;
	/** Whether the URL holds a password or a token. */
	readonly secret: boolean;
};

/** The port each way of asking takes when none is named. */
const PORTS = { https: "443", http: "80", ssh: "22" } as const;

const HOST = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;
const PART = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/;

/** The address remote URL `url` names; `undefined` for one of another shape (a local path, more or fewer folders). */
export function addressOf(url: string): Address | undefined {
	let way: Address["way"] = "ssh";
	let host: string;
	let port = "";
	let path: string;
	let secret = false;
	const short = /^([A-Za-z0-9_][A-Za-z0-9_.-]*)@([^:/@]+):(?!\/)(.+)$/.exec(url);
	if (short !== null) [host, path] = [short[2]!, short[3]!];
	else {
		let parsed: URL;
		try {
			parsed = new URL(url);
		} catch {
			return undefined;
		}
		const named = parsed.protocol.slice(0, -1);
		if (!Object.hasOwn(PORTS, named) || parsed.search !== "" || parsed.hash !== "") return undefined;
		way = named as Address["way"];
		// A token may stand alone, where a name does: over the web nobody needs one.
		secret = parsed.password !== "" || (way !== "ssh" && parsed.username !== "");
		[host, port, path] = [parsed.hostname, parsed.port, parsed.pathname.slice(1)];
	}
	const parts = path
		.replace(/\/$/, "")
		.replace(/\.git$/, "")
		.split("/");
	if (!HOST.test(host) || parts.length !== 2 || !parts.every((part) => PART.test(part))) return undefined;
	return { url, way, host: host.toLowerCase(), port: port || PORTS[way], repository: parts.join("/"), secret };
}

const isUsual = ({ way, port }: Address) => port === PORTS[way];
/** Its host, with the port unless that is the usual one. */
const hostOf = (address: Address) => `${address.host}${isUsual(address) ? "" : `:${address.port}`}`;
/** Where `address` leads, for a person to compare. */
export const placeOf = (address: Address): string => `${hostOf(address)}/${address.repository}`;

/** Whether both lead to one repository. Asked in two ways, only the usual ports are known to be one server's. */
export const samePlace = (a: Address, b: Address): boolean =>
	a.host === b.host &&
	a.repository.toLowerCase() === b.repository.toLowerCase() &&
	(a.way === b.way ? a.port === b.port : isUsual(a) && isUsual(b));

/** What a forge answered, or why it is not known. */
export type Asked<T> = { readonly kind: "known"; readonly value: T } | Unknown;

export const unknown = (reason: ForgeReason, detail = ""): Unknown => ({
	kind: "unknown",
	reason,
	detail: detail.slice(0, 1000),
});
const known = <T>(value: T): Asked<T> => ({ kind: "known", value });

/** What a person wrote of a pull request. */
export type Words = { readonly title: string; readonly body: string };

/** A pull request as it is when its reviews are asked for, its commit, and its reviews. */
export type Reviewed = { readonly pull: PullRequest; readonly commit: string; readonly reviews: Review[] };

/** Checks as a forge has them: `skipped` ones did not run, or ended without a verdict (neutral), and are none of `passed`. */
export type Checked = Checks & { readonly skipped: number };
/** A forge that can be asked for one repository. */
export type Reached = {
	readonly forge: Forge;
	/** Whether only some may see the repository; not known when the forge has another one at that address (it moved). */
	repository(ctx: Context): Promise<Asked<{ readonly isPrivate: boolean }>>;
	/**
	 * The pull requests from branch `branch` of the repository into itself, the open one first, then the newest; with
	 * `words` only those with exactly that title and description. One on the list that can't be read makes it not known:
	 * unless another one is open, or, with `every`, always.
	 */
	pulls(branch: string, ctx: Context, words?: Words, every?: boolean): Promise<Asked<readonly PullRequest[]>>;
	/**
	 * Pull request `number`, asked for by itself; `null`: the forge has none of that number from branch `branch`. With
	 * `every`, one from a branch of that name whose repository the forge leaves out is not known, here and on a list.
	 */
	pull(number: number, branch: string, ctx: Context, every?: boolean): Promise<Asked<PullRequest | null>>;
	checks(commit: string, ctx: Context): Promise<Asked<Checked>>;
	/** What each account last said of pull request `number`, which has to be one from branch `branch`, and its commit now. */
	reviews(number: number, branch: string, ctx: Context): Promise<Asked<Reviewed>>;
	/**
	 * Opens one, and answers what the forge says it made: whether that is what was asked for is the caller's to compare.
	 * `forgeRefused`: it surely did not; `unclear`: whether it did is not known.
	 */
	create(pull: Words & { readonly head: string; readonly base: string }, ctx: Context): Promise<Asked<PullRequest>>;
};

/** The forge of `address`, reached from `cwd` on `env`, or why it can't be. */
export async function forgeAt(
	env: ExecutionEnv,
	cwd: string,
	address: Address,
	context: Context,
): Promise<Reached | Unknown> {
	if (address.host === "github.com" && isUsual(address)) return github(env, cwd, address.repository);
	const listed = await run(env, ["tea", "logins", "list", "--output", "json"], cwd, REMOTE_TIMEOUT_MS, context);
	if (listed.kind === "missing") return unknown("noTool", "tea");
	const logins = listed.kind === "ran" && listed.exitCode === 0 ? parsed(listed.stdout) : undefined;
	if (!Array.isArray(logins)) return unknown("unclear", "tea logins list");
	const matching = logins.flatMap((each) => {
		const { name, url, ssh_host: ssh } = fields(each);
		if (typeof name !== "string" || !/^[^-]/.test(name) || typeof url !== "string") return [];
		let page: URL;
		try {
			page = new URL(url);
		} catch {
			return [];
		}
		if (!["https:", "http:"].includes(page.protocol) || page.username !== "" || page.password !== "") return [];
		// Where its git listens for ssh: as the sign-in says, by itself the page's host; without a port it is ssh's own.
		const named = typeof ssh === "string" && ssh !== "" ? ssh.toLowerCase() : page.hostname;
		const [, sshHost, sshPort = PORTS.ssh] = /^([^:]+)(?::(\d+))?$/.exec(named) ?? [];
		const way = page.protocol === "https:" ? "https" : "http";
		const same =
			address.way === "ssh"
				? address.host === sshHost && address.port === sshPort
				: way === address.way && page.hostname === address.host && (page.port || PORTS[way]) === address.port;
		return same ? [{ name, page: url.replace(/\/+$/, "") }] : [];
	});
	if (matching.length > 1) return unknown("manySignIns", hostOf(address));
	if (matching[0] === undefined) return unknown("otherHost", hostOf(address));
	return forgejo(env, cwd, address, matching[0]);
}

function github(env: ExecutionEnv, cwd: string, repository: string): Reached {
	const forge: Forge = {
		kind: "github",
		host: "github.com",
		repository,
		page: `https://github.com/${repository}`,
	};
	const ask = async (path: string, more: readonly string[], ctx: Context): Promise<Asked<unknown>> => {
		const args = ["gh", "api", "--hostname", "github.com", ...more, `repos/${repository}${path}`];
		return githubSaid(await run(env, args, cwd, REMOTE_TIMEOUT_MS, ctx));
	};
	const PULL =
		"{number,title,state,draft,html_url,merged_at,head:{sha:.head.sha,ref:.head.ref,repo:{full_name:.head.repo.full_name}},base:{ref:.base.ref,repo:{full_name:.base.repo.full_name}}}";
	return {
		forge,
		repository: async (ctx) => repositoryOf(await ask("", ["--jq", "{full_name,private}"], ctx), forge),
		pulls: async (branch, ctx, words, every) => {
			const head = `${repository.split("/")[0]}:${branch}`;
			const query = ["--method", "GET", "-f", `head=${head}`, "-f", "state=all", "-f", `per_page=${PAGE}`];
			const read = words === undefined ? PULL : `${PULL}+{body}`;
			return pullsOf(await ask("/pulls", [...query, "--jq", `map(${read})`], ctx), forge, branch, words, every);
		},
		pull: async (number, branch, ctx, every) =>
			singleOf(await ask(`/pulls/${number}`, ["--jq", PULL], ctx), forge, branch, every),
		checks: async (commit, ctx) => {
			const [runs, statuses] = await Promise.all([
				ask(
					`/commits/${commit}/check-runs?per_page=100`,
					["--jq", "{total_count,check_runs:[.check_runs[]|{status,conclusion}]}"],
					ctx,
				),
				ask(
					`/commits/${commit}/status?per_page=100`,
					["--jq", "{total_count,statuses:[.statuses[]|{status:.state}]}"],
					ctx,
				),
			]);
			return checksOf([runs, "check_runs"], [statuses, "statuses"]);
		},
		reviews: async (number, branch, ctx) => {
			const ACCOUNT = "{user:{login:.user.login}}";
			const [pull, reviews] = await Promise.all([
				ask(`/pulls/${number}`, ["--jq", `${PULL}+${ACCOUNT}`], ctx),
				ask(`/pulls/${number}/reviews?per_page=100`, ["--jq", `map({state,commit_id}+${ACCOUNT})`], ctx),
			]);
			// It says no total: a full page may not be all.
			const whole = reviews.kind === "known" && Array.isArray(reviews.value) && reviews.value.length < 100;
			return reviewsOf(number, pull, reviews.kind === "unknown" || whole ? reviews : NOT_ALL, forge, branch);
		},
		create: async ({ title, body, head, base }, ctx) => {
			const sent = Object.entries({ title, body, head, base }).flatMap(([name, text]) => ["-f", `${name}=${text}`]);
			return pullOf(await ask("/pulls", ["--method", "POST", ...sent, "--jq", PULL], ctx), forge, head);
		},
	};
}

function forgejo(
	env: ExecutionEnv,
	cwd: string,
	{ host, repository }: Address,
	login: { readonly name: string; readonly page: string },
): Reached {
	const forge: Forge = { kind: "forgejo", host, repository, page: `${login.page}/${repository}` };
	const asked = (path: string, more: readonly string[], ctx: Context): Promise<Ran> => {
		const args = ["tea", "api", "--login", login.name, "--include", ...more, `repos/${repository}${path}`];
		return run(env, args, cwd, REMOTE_TIMEOUT_MS, ctx);
	};
	const ask = async (path: string, more: readonly string[], ctx: Context): Promise<Asked<unknown>> =>
		teaSaid(await asked(path, more, ctx));
	return {
		forge,
		repository: async (ctx) => repositoryOf(await ask("", [], ctx), forge),
		pulls: async (branch, ctx, words, every) => {
			// A server that does not know `head` answers with all of them: `pullsOf` picks, and knows a cut list.
			const query = new URLSearchParams({ state: "all", sort: "recentupdate", limit: `${PAGE}`, head: branch });
			return pullsOf(await ask(`/pulls?${query}`, [], ctx), forge, branch, words, every);
		},
		pull: async (number, branch, ctx, every) =>
			singleOf(await ask(`/pulls/${number}`, [], ctx), forge, branch, every),
		checks: async (commit, ctx) => checksOf([await ask(`/commits/${commit}/status?limit=100`, [], ctx), "statuses"]),
		reviews: async (number, branch, ctx) => {
			const [pull, ran] = await Promise.all([
				ask(`/pulls/${number}`, [], ctx),
				asked(`/pulls/${number}/reviews?limit=50`, [], ctx),
			]);
			const reviews = teaSaid(ran);
			// How many there are is in the answer's headers; the server may give fewer than asked for.
			const total = ran.kind === "ran" ? /^x-total-count: *(\d+)/im.exec(ran.stderr)?.[1] : undefined;
			const whole = reviews.kind === "known" && Array.isArray(reviews.value) && `${reviews.value.length}` === total;
			return reviewsOf(number, pull, reviews.kind === "unknown" || whole ? reviews : NOT_ALL, forge, branch);
		},
		create: async (pull, ctx) =>
			// One argument of JSON: `--field` would split a text at its commas.
			pullOf(await ask("/pulls", ["--method", "POST", "--data", JSON.stringify(pull)], ctx), forge, pull.head),
	};
}

/** The most pull requests asked for: a branch with more is not looked through. */
const PAGE = 50;

/** Whether HTTP status `status` says that nothing was done. 408 doesn't: whoever ran out of patience, the forge may go on. */
const isRefusal = (status: string) => status.startsWith("4") && status !== "408";

/** What `gh api` answered: it exits 1 on an HTTP error and says the status, 4 without a sign-in. */
function githubSaid(ran: Ran): Asked<unknown> {
	if (ran.kind === "missing") return unknown("noTool", "gh");
	if (ran.kind !== "ran") return unknown("unclear", ran.kind === "timeout" ? "gh took too long" : ran.detail);
	if (ran.exitCode === 4) return unknown("noSignIn", "github.com");
	if (ran.exitCode !== 0) {
		const status = /\(HTTP (\d{3})\)/.exec(ran.stderr)?.[1] ?? "";
		return isRefusal(status)
			? unknown(status === "401" ? "noSignIn" : "forgeRefused", refusedWords(ran.stdout, `HTTP ${status}`))
			: unknown("unclear", firstLine(ran.stderr));
	}
	const value = parsed(ran.stdout);
	return value === undefined ? unknown("unclear", "gh printed no JSON") : known(value);
}

/** What `tea api` answered: it exits 0 on an HTTP error too; the status is in what `--include` prints beside it. */
function teaSaid(ran: Ran): Asked<unknown> {
	if (ran.kind === "missing") return unknown("noTool", "tea");
	if (ran.kind !== "ran") return unknown("unclear", ran.kind === "timeout" ? "tea took too long" : ran.detail);
	const status = /^HTTP\/[\d.]+ (\d{3})/m.exec(ran.stderr)?.[1] ?? "";
	// Its other lines are the answer's headers: not to be shown.
	if (status === "") return unknown("unclear", ran.exitCode === 0 ? "tea gave no status" : firstLine(ran.stderr));
	if (isRefusal(status))
		return unknown(status === "401" ? "noSignIn" : "forgeRefused", refusedWords(ran.stdout, `HTTP ${status}`));
	const value = status.startsWith("2") && ran.exitCode === 0 ? parsed(ran.stdout) : undefined;
	return value === undefined ? unknown("unclear", `HTTP ${status}`) : known(value);
}

/** The forge's own words in an error's JSON, `otherwise` without any. */
function refusedWords(text: string, otherwise: string): string {
	const { message, errors } = fields(parsed(text));
	const more = Array.isArray(errors)
		? errors.map((each) => fields(each).message).filter((each) => typeof each === "string")
		: [];
	const words = [typeof message === "string" ? message : "", ...more].filter((each) => each !== "").join(": ");
	return words === "" ? otherwise : `${otherwise}: ${firstLine(words)}`;
}

function parsed(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/** A commit's full id, as git and both forges write it. */
const COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/;

/** The fields of `value`, none when it is no object. */
function fields(value: unknown): Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/** Whether `repository`, as the forge names one, is `forge`'s. */
const isIts = (repository: unknown, forge: Forge): boolean =>
	String(fields(repository).full_name ?? "").toLowerCase() === forge.repository.toLowerCase();

function repositoryOf(asked: Asked<unknown>, forge: Forge): Asked<{ isPrivate: boolean }> {
	if (asked.kind === "unknown") return asked;
	const { private: isPrivate } = fields(asked.value);
	if (typeof isPrivate !== "boolean") return unknown("unclear", "the repository");
	return isIts(asked.value, forge) ? known({ isPrivate }) : unknown("unclear", `${forge.repository} has another name`);
}

/**
 * One pull request into `forge`'s repository, whether it comes from branch `branch` there, and its words; `undefined`
 * when it can't be read, or that can't be told. Without its repository's name it comes from another one, as one whose fork
 * is gone; with `every` that can't be told.
 */
function readPull(value: unknown, forge: Forge, branch: string, every = false) {
	const { number, title, body, state, draft, html_url: link, merged, merged_at: mergedAt, head, base } = fields(value);
	const { sha: commit, ref, label, repo } = fields(head);
	if (!Number.isSafeInteger(number) || (number as number) < 1) return undefined;
	if (typeof state !== "string" || typeof commit !== "string" || typeof ref !== "string") return undefined;
	if (!isIts(fields(base).repo, forge)) return undefined;
	const isMerged = merged === true || (typeof mergedAt === "string" && mergedAt !== "");
	const open = draft === true ? "draft" : "open";
	const pull: PullRequest = {
		number: number as number,
		title: typeof title === "string" ? title.slice(0, 500) : "",
		state: isMerged ? "merged" : state === "open" ? open : "closed",
		// Only a link that stays on the forge's own pages is one to press.
		url: typeof link === "string" && link.startsWith(`${new URL(forge.page).origin}/`) ? link.slice(0, 2000) : "",
		commit: commit.slice(0, 100),
		base: String(fields(base).ref ?? "").slice(0, 500),
	};
	// GitHub leaves an empty description out as null.
	const words = { title, body: body === null ? "" : body };
	// Checks are asked of its commit, and held against the one here: with none that is one, it is not known.
	const told = (its: boolean) => (its && !COMMIT.test(commit) ? undefined : { pull, words, its });
	// Left empty is left out.
	const { full_name: name } = fields(repo);
	const isNamed = typeof name === "string" && name !== "";
	if (every && (ref === "" || commit === "" || (!isNamed && (ref === branch || label === branch)))) return undefined;
	if (!isIts(repo, forge)) return told(false);
	if (forge.kind === "github") return told(ref === branch);
	// Forgejo names the branch in `label`, and in `ref` as well while it is there. Once it is gone `ref` is the pull
	// request's own; but so it is for an open one that came from no branch, whatever its `label` says.
	const same = label === ref || (!isOpen(pull) && ref === `refs/pull/${number}/head`);
	if (!same && (label === branch || ref === branch)) return undefined;
	return told(label === branch);
}

export const isOpen = ({ state }: PullRequest) => state === "open" || state === "draft";

function pullsOf(
	asked: Asked<unknown>,
	forge: Forge,
	branch: string,
	words?: Words,
	every = false,
): Asked<readonly PullRequest[]> {
	if (asked.kind === "unknown") return asked;
	if (!Array.isArray(asked.value)) return unknown("unclear", "the pull requests");
	const read = asked.value.map((each) => readPull(each, forge, branch, every));
	const said = (theirs: { title: unknown; body: unknown }) =>
		words === undefined || (theirs.title === words.title && theirs.body === words.body);
	const found = read.flatMap((each) => (each?.its && said(each.words) ? [each.pull] : []));
	// One it can't read, or more than it looked through, may be the one asked for.
	const isCut = read.includes(undefined);
	if ((every && isCut) || (!found.some(isOpen) && (isCut || read.length >= PAGE)))
		return unknown("unclear", "not every pull request could be read");
	return known(openFirst(found));
}

/** The open one first, then the newest. */
export const openFirst = (pulls: readonly PullRequest[]): readonly PullRequest[] =>
	[...pulls].sort((one, two) => Number(isOpen(two)) - Number(isOpen(one)) || two.number - one.number);

function singleOf(asked: Asked<unknown>, forge: Forge, branch: string, every = false): Asked<PullRequest | null> {
	if (asked.kind === "unknown")
		return asked.reason === "forgeRefused" && asked.detail.startsWith("HTTP 404") ? known(null) : asked;
	const read = readPull(asked.value, forge, branch, every);
	return read === undefined ? unknown("unclear", "the pull request") : known(read.its ? read.pull : null);
}

function pullOf(asked: Asked<unknown>, forge: Forge, branch: string): Asked<PullRequest> {
	if (asked.kind === "unknown") return asked;
	const read = readPull(asked.value, forge, branch);
	return read === undefined || !read.its ? unknown("unclear", "the new pull request") : known(read.pull);
}

/** The checks in `lists`, each an answer and the name of its list; not known unless every one is, whole. */
function checksOf(...lists: readonly (readonly [Asked<unknown>, string])[]): Asked<Checked> {
	const checks = { passed: 0, skipped: 0, failed: 0, pending: 0 };
	for (const [asked, name] of lists) {
		if (asked.kind === "unknown") return asked;
		const { total_count: total, [name]: rows } = fields(asked.value);
		// A commit without any has `null` for a list on Forgejo.
		const read = rows === null ? [] : rows;
		if (!Array.isArray(read) || (typeof total === "number" && total > read.length))
			return unknown("unclear", "not every check could be read");
		for (const row of read) {
			const { status, conclusion } = fields(row);
			const said = status === "completed" ? conclusion : status;
			if (said === "success") checks.passed += 1;
			else if (said === "neutral" || said === "skipped") checks.skipped += 1;
			else if (["pending", "queued", "in_progress", "waiting", "requested"].includes(String(said)))
				checks.pending += 1;
			else checks.failed += 1;
		}
	}
	return known(checks);
}

const NOT_ALL = unknown("unclear", "not every review could be read");

/** What a review's state is on either forge; `""`: none yet, one asked for or not sent. */
const SAID: Readonly<Record<string, Review["said"] | "">> = {
	APPROVED: "approved",
	CHANGES_REQUESTED: "changes",
	REQUEST_CHANGES: "changes",
	COMMENTED: "commented",
	COMMENT: "commented",
	DISMISSED: "dismissed",
	PENDING: "",
	REQUEST_REVIEW: "",
};

/** What each account last said in `asked`, oldest first as both forges list them, of `pull`, which has to be `number`; not known unless all is read. */
function reviewsOf(
	number: number,
	pull: Asked<unknown>,
	asked: Asked<unknown>,
	forge: Forge,
	branch: string,
): Asked<Reviewed> {
	const about = pullOf(pull, forge, branch);
	if (pull.kind === "unknown") return pull;
	if (about.kind === "unknown") return about;
	if (about.value.number !== number) return unknown("unclear", "the forge answered about another pull request");
	if (!isOpen(about.value)) return unknown("unclear", "The pull request is no longer open. Refresh the branch.");
	if (asked.kind === "unknown") return asked;
	const nameOf = (value: unknown): string => {
		const { login } = fields(fields(value).user);
		return typeof login === "string" ? login.slice(0, 200) : "";
	};
	const author = nameOf(pull.value);
	// An account that is not named may be any. Two names that differ only in their case are one account's.
	const whoseOf = (by: string): Review["whose"] =>
		by === "" || author === "" ? "unknown" : by.toLowerCase() === author.toLowerCase() ? "author" : "other";
	const last = new Map<string, Review>();
	for (const [i, row] of (asked.value as readonly unknown[]).entries()) {
		const { state, commit_id: commit, dismissed, stale: old } = fields(row);
		const known = typeof state === "string" && Object.hasOwn(SAID, state) ? SAID[state] : undefined;
		if (known === undefined) return NOT_ALL;
		if (known === "") continue;
		const said = dismissed === true ? "dismissed" : known;
		const by = nameOf(row);
		// Two deleted accounts are not one, and one is the same in whatever case it is written.
		const key = by === "" ? `\n${i}` : by.toLowerCase();
		if (said === "commented" && last.has(key) && last.get(key)?.said !== "commented") continue;
		const given = typeof commit === "string" ? commit.slice(0, 100) : "";
		// GitHub has no such word: there the commit alone says it.
		const stale = forge.kind === "forgejo" ? old !== false : old === true;
		last.set(key, { by, said, commit: given, whose: whoseOf(by), stale });
	}
	return known({ pull: about.value, commit: about.value.commit, reviews: [...last.values()] });
}
