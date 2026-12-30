// Whether a worker has the work of another its orchestrator says it needs (`needs` of `read`), on a real server with real
// git: by the exact commits of now, never by files, and never as a reason to hold anything up. Each worker commits one
// file of its own name, so no two ever change the same one. What can't be told is never told as included.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { type TestHarness, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { MAX_NEEDS, type Need, type ReadAnswer, type Worker } from "../workers-contract.ts";
import { amid, withGit } from "./between.ts";
import { orchestration, refused, started } from "./orchestration.ts";
import { commit, git, mainState } from "./repositories.ts";
import { call, type Placed, type World, world } from "./world.ts";

let w: World;
let main: readonly string[];
let model: ModelChoice;
const PATH = process.env.PATH;
before(async () => {
	w = await world();
	// Where `between.ts` puts its git.
	await mkdir(join(w.at.dir, "bin"));
	process.env.PATH = `${join(w.at.dir, "bin")}:${PATH}`;
	main = mainState(w.at.shop);
	model = await scripted("Own", OWN);
});
const OWN = 'name=$(basename "$PWD") && echo x > "$name" && git add "$name" && git commit --quiet -m "Add own"';
/** A model that runs `command` and then says "Done.". */
async function scripted(name: string, command: string): Promise<ModelChoice> {
	const script = [`\u0001call bash ${JSON.stringify({ command })}`, "Done."];
	const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
	const provider = await testModelProvider(w.t, { workspace: pi, by: w.owner, script, name }, context);
	return { provider, model: "faux-1", thinking: "off" } as ModelChoice;
}
after(async () => {
	process.env.PATH = PATH;
	await w?.close();
});
afterEach(() => {
	assert.deepEqual(mainState(w.at.shop), main, "the main checkout is untouched");
	assert.deepEqual(w.t.errors, []);
});

const o = orchestration(() => w);
const COMPARE = "--no-pager --no-optional-locks merge-base --is-ancestor";
/** How git is asked, each time the role is, which repository the orchestrator's session is in. */
const RIGHTS = "rev-parse --path-format=absolute --show-toplevel --git-common-dir";

type Pair = { readonly place: Placed; readonly h: TestHarness; readonly api: Worker; readonly page: Worker };
/** An orchestrator whose workers `api` and `page` each committed a file of their own and are done. */
async function pair(name: string): Promise<Pair> {
	const place = await o.project(name, model);
	const h = await o.orchestrator(place);
	const [api, page] = [started(await o.start(h, "api")), started(await o.start(h, "page"))];
	for (const key of ["api", "page"]) await o.read(h, key);
	for (const { path } of [api, page]) assert.equal(git(path, "log", "-1", "--format=%s"), "Add own");
	return { place, h, api, page };
}

const ask = (h: TestHarness, key: string, needs: string[], waitSeconds = 0): Promise<ReadAnswer> =>
	o.agents(h, (workers, ctx) => workers.read({ key, waitSeconds, needs }, ctx));
type Read = Extract<ReadAnswer, { readonly kind: "read" }>;
const readOf = (answer: ReadAnswer): Read => {
	assert.equal(answer.kind, "read", JSON.stringify(answer));
	return answer as Read;
};
/** What is said of `api`, which `page` needs. */
async function need({ h }: Pair): Promise<Need> {
	const { needs } = readOf(await ask(h, "page", ["api"]));
	assert.equal(needs?.length, 1);
	return needs![0]!;
}
const head = ({ path }: Worker) => git(path, "rev-parse", "HEAD");
const merge = ({ api, page }: Pair) => git(page.path, "merge", "--quiet", "--no-edit", api.branch);
/** That `said` tells no commit, and why. */
function unknown(said: Need | undefined, why: RegExp): void {
	assert.deepEqual([said?.state, said?.commit, said?.within], ["notKnown", "", ""], JSON.stringify(said));
	assert.match(said!.why, why);
}

describe("a worker that needs another's work", () => {
	it("lacks it though they share no file, has it once merged, and lacks it again after one more commit", async () => {
		const p = await pair("Exact");
		const { h, api, page } = p;
		assert.notEqual(basename(api.path), basename(page.path), "a file of its own each");
		const said = (state: Need["state"]) => ({ key: "api", state, commit: head(api), within: head(page), why: "" });
		assert.deepEqual(await need(p), said("missing"));
		merge(p);
		assert.deepEqual(await need(p), said("included"));
		// The agent's own tool, end to end.
		const args = JSON.stringify({ key: "page", needs: ["api"] });
		const code = `return JSON.stringify(await tools.domko__worktrees__workers__read(${args}));`;
		const ran = await call(h, "codemode", { code });
		assert.equal(ran.isError, false, ran.text);
		assert.match(ran.text, /"state":"included"/);
		await commit(api.path, "later");
		assert.deepEqual(await need(p), said("missing"), "an earlier commit of it is not the one it is at now");
	});

	it("does not have it by a copy of the change under another commit", async () => {
		const p = await pair("Copied");
		await commit(p.page.path, "first");
		git(p.page.path, "cherry-pick", head(p.api));
		assert.equal((await need(p)).state, "missing");
	});

	it("is told of files the other left uncommitted, and of one that has no commit", async () => {
		const p = await pair("Unfinished");
		merge(p);
		await writeFile(join(p.api.path, "draft"), "x");
		assert.equal((await need(p)).state, "uncommitted");
		await commit(p.api.path, "draft");
		assert.equal((await need(p)).state, "missing");
		// Where it began is in every worker: git alone would call that contained.
		git(p.api.path, "reset", "--quiet", "--hard", "origin/main");
		git(p.page.path, "merge-base", "--is-ancestor", head(p.api), head(p.page));
		assert.equal((await need(p)).state, "empty");
	});

	it("is only told: the read is as without it, and a message goes out all the same", async () => {
		const p = await pair("Advice");
		const plain = readOf(await o.read(p.h, "page", 0));
		assert.equal("needs" in plain, false, "nobody who did not ask gets it");
		const { needs, ...rest } = readOf(await ask(p.h, "page", ["api"]));
		assert.equal(needs?.[0]?.state, "missing");
		assert.deepEqual(rest, plain);
		assert.deepEqual(readOf(await ask(p.h, "page", [])).needs, []);
		assert.equal(readOf(await ask(p.h, "page", ["api", "api"])).needs?.length, 1);
		assert.equal((await o.message(p.h, "page")).kind, "sent");
		await o.read(p.h, "page");
	});
});

describe("what can't be told is not known, never included", () => {
	it("while a merge is under way, in either, or one is on another branch", async () => {
		const p = await pair("Under way");
		const { api, page } = p;
		const begin = (at: Worker, other: Worker) =>
			git(at.path, "merge", "--quiet", "--no-commit", "--no-ff", other.branch);
		for (const [at, other, why] of [
			[api, page, /^a merge is under way in its worktree/],
			[page, api, /^the worker of page: a merge is under way/],
		] as const) {
			begin(at, other);
			unknown(await need(p), why);
			git(at.path, "merge", "--abort");
		}
		merge(p);
		git(api.path, "switch", "--quiet", "-c", "elsewhere");
		unknown(await need(p), /is on elsewhere/);
		git(api.path, "switch", "--quiet", api.branch);
		assert.equal((await need(p)).state, "included");
	});

	it("when git fails to compare them, or one commits meanwhile", async () => {
		const p = await pair("Meanwhile");
		merge(p);
		const failing = `case "$*" in "${COMPARE}"*) exit 128;; esac`;
		unknown((await withGit(w.at.dir, failing, () => need(p))).answer, /git can't compare/);
		for (const at of [p.api, p.page]) {
			const act = () => commit(at.path, `during-${basename(at.path)}`);
			const { answer } = await amid(w.at.dir, "after", COMPARE, act, () => need(p));
			unknown(answer, /moved while they were compared/);
			merge(p);
		}
		assert.equal((await need(p)).state, "included");
	});

	it("while the one that needs it is on another branch for a moment: nothing of that branch, nor its answer", async () => {
		const p = await pair("Strayed");
		const { page } = p;
		git(page.path, "switch", "--quiet", "-c", "foreign");
		await commit(page.path, "not-its-own");
		git(page.path, "switch", "--quiet", page.branch);
		const [away, back] = [join(w.at.dir, "strayed-away"), join(w.at.dir, "strayed-back")];
		const to = (branch: string) => `"$real" -C '${page.path}' switch --quiet '${branch}' >&2`;
		const [origin, look, log] = [
			"--no-pager --no-optional-locks symbolic-ref --quiet refs/remotes/origin/HEAD",
			"symbolic-ref --quiet HEAD",
			"log --oneline",
		];
		// It leaves right before the one command, and is back right after the other: before the last look at it.
		for (const [leaves, returns] of [
			[origin, look],
			[origin, log],
			[COMPARE, log],
		] as const) {
			const script = `case "$*" in "${leaves}"*) [ -e '${away}' ] || { ${to("foreign")} && : > '${away}'; };; esac
case "$*" in "${returns}"*) [ ! -e '${away}' ] || [ -e '${back}' ] || {
"$real" "$@"; code=$?; ${to(page.branch)} && : > '${back}'; exit $code; };; esac`;
			try {
				const read = () => ask(p.h, "page", ["api"]);
				const { answer, commands } = await withGit(w.at.dir, script, read);
				assert.equal(existsSync(away), true, "it was on the other branch");
				if (returns === look) assert.equal(existsSync(back), true, "and back before the answer");
				const said = readOf(answer);
				assert.deepEqual([said.answer, said.uncommitted, said.commits], ["", 0, ""]);
				assert.match(said.amiss, /is on foreign/);
				assert.equal(said.needs?.length, 1);
				unknown(said.needs?.[0], /^the worker of page: .* is on foreign/);
				assert.doesNotMatch(JSON.stringify(answer), /not-its-own/);
				assert.deepEqual(
					commands.filter((line) => line.startsWith(log)),
					[],
					"what was done there is not even read",
				);
			} finally {
				git(page.path, "switch", "--quiet", page.branch);
				for (const each of [away, back]) await rm(each, { force: true });
			}
		}
		const after = readOf(await ask(p.h, "page", ["api"]));
		assert.deepEqual([after.answer, after.needs?.[0]?.state], ["Done.", "missing"]);
		assert.match(after.commits, /^\w+ Add own$/);
	});

	it("nor by parents a commit was given later, by a replacement or a graft: only its own count", async () => {
		const p = await pair("Grafted");
		const { api, page } = p;
		const [ours, theirs, parent] = [head(page), head(api), git(page.path, "rev-parse", "HEAD^")];
		const grafts = join(w.at.shop, ".git", "info", "grafts");
		const missing = { key: "api", state: "missing", commit: theirs, within: ours, why: "" };
		const isTaken = () => git(page.path, "merge-base", "--is-ancestor", theirs, ours);
		const isCutOff = () => assert.throws(() => git(api.path, "merge-base", "origin/main", theirs));
		const replaced = (of: string) => () => git(w.at.shop, "replace", "-d", of);
		for (const [give, isFooled, undo] of [
			[() => git(w.at.shop, "replace", "--graft", ours, parent, theirs), isTaken, replaced(ours)],
			[() => writeFile(grafts, `${ours} ${parent} ${theirs}\n`), isTaken, () => rm(grafts)],
			// Without a parent it would never have left origin's default branch.
			[() => git(w.at.shop, "replace", "--graft", theirs), isCutOff, replaced(theirs)],
		] as const) {
			await give();
			try {
				isFooled();
				assert.deepEqual(await need(p), missing);
			} finally {
				await undo();
			}
		}
		merge(p);
		assert.equal((await need(p)).state, "included");
	});

	it("of one with a worktree that did not get its task, whatever is committed there", async () => {
		const p = await pair("Unsent");
		const { h, page } = p;
		const paths = () =>
			git(w.at.shop, "worktree", "list", "--porcelain")
				.split("\n")
				.filter((line) => line.startsWith("worktree "))
				.map((line) => line.slice("worktree ".length));
		const before = paths();
		// Rules the orchestrator has not, there once git made the worktree: the last look before the task refuses them.
		const act = () => writeFile(join(paths().find((path) => !before.includes(path))!, "AGENTS.md"), "x");
		const { answer } = await amid(w.at.dir, "after", "worktree add", act, () => o.start(h, "raw"));
		refused(answer, /reads otherwise/);
		const raw = (await o.rowsOf(h)).find(({ key }) => key === "raw")!;
		assert.deepEqual([raw.worktree !== "", raw.started], [true, false]);
		await rm(join(raw.path, "AGENTS.md"));
		const theirs = await commit(raw.path, "early");
		git(page.path, "merge", "--quiet", "--no-edit", raw.branch);
		git(page.path, "merge-base", "--is-ancestor", theirs, head(page));
		const told = readOf(await ask(h, "page", ["raw", "api"]));
		unknown(told.needs?.[0], /^its task was not sent$/);
		assert.deepEqual([told.answer, told.needs?.[1]?.state], ["Done.", "missing"], "the others are told as before");
		const sent = started(await o.start(h, "raw"));
		assert.equal(sent.path, raw.path);
		await o.read(h, "raw");
		git(page.path, "merge", "--quiet", "--no-edit", raw.branch);
		const [now] = readOf(await ask(h, "page", ["raw"])).needs!;
		assert.deepEqual(now, { key: "raw", state: "included", commit: head(sent), within: head(page), why: "" });
	});

	it("once a person archived one of them: nothing of it is told", async () => {
		const p = await pair("Archived");
		merge(p);
		const archive = (worker: Worker) =>
			w.as(async (ctx) => {
				const held = withTicks(await ctx.get(Workspace, { workspace: p.place.workspace }), "move")!;
				await held.archiveWorkspace({ workspace: worker.session as WorkspaceId, archived: true }, ctx);
			});
		await archive(p.api);
		unknown(await need(p), /the worker of api was archived, removed or moved/);
		const own = readOf(await ask(p.h, "api", ["page"]));
		assert.equal(own.state, "gone");
		unknown(own.needs?.[0], /the worker of api was archived, removed or moved/);
	});
});

/** Starts `key` while git makes no worktree: it has a session, and neither a worktree nor its task. */
async function unplaced(h: TestHarness, key: string): Promise<void> {
	const { answer } = await withGit(w.at.dir, 'case "$*" in "worktree add"*) exit 1;; esac', () => o.start(h, key));
	refused(answer, /has no worktree/);
}

describe("several needed at once", () => {
	let p: Pair;
	let lib: Worker;
	before(async () => {
		p = await pair("Several");
		lib = started(await o.start(p.h, "lib"));
		await o.read(p.h, "lib");
		mergeBoth();
	});
	const mergeBoth = () => {
		merge(p);
		git(p.page.path, "merge", "--quiet", "--no-edit", lib.branch);
	};
	/** What is said of `page`, which needs `api` and then `lib`, with `act` done right after `lib` was compared. */
	const during = async (act: () => unknown): Promise<Read> => {
		const last = `${COMPARE} ${head(lib)}`;
		return readOf((await amid(w.at.dir, "after", last, act, () => ask(p.h, "page", ["api", "lib"]))).answer);
	};
	const isIncluded = (said: Need | undefined, of: Worker) =>
		assert.deepEqual(said, { key: of.key, state: "included", commit: head(of), within: head(p.page), why: "" });

	it("the first one changes while the last is compared: it alone is not known, and why", async () => {
		const draft = join(p.api.path, "draft");
		for (const [act, undo, why] of [
			[() => commit(p.api.path, "late"), mergeBoth, /^it moved while they were compared/],
			[() => writeFile(draft, "x"), () => rm(draft), /^its uncommitted files changed/],
			[
				() => git(p.api.path, "merge", "--quiet", "--no-commit", "--no-ff", p.page.branch),
				() => git(p.api.path, "merge", "--abort"),
				/^a merge is under way in its worktree/,
			],
		] as const) {
			const { needs, answer, amiss } = await during(act);
			unknown(needs?.[0], why);
			isIncluded(needs?.[1], lib);
			assert.deepEqual([answer, amiss], ["Done.", ""], "nothing is wrong with the one that was read");
			await undo();
		}
	});

	it("the one that needs them commits: none is known, nor what it did until then", async () => {
		const { needs, answer, commits, amiss } = await during(() => commit(p.page.path, "more"));
		for (const each of needs!) unknown(each, /^the worker of page: it moved while they were compared/);
		assert.deepEqual([needs!.length, commits], [2, ""]);
		assert.match(amiss, /moved while they were compared/);
		assert.equal(answer, "Done.", "its worktree is its own still");
	});

	it("git has the one that needs them for other work: neither its answer nor what it did is told", async () => {
		const locked = join(git(p.page.path, "rev-parse", "--path-format=absolute", "--git-dir"), "locked");
		const claim = await readFile(locked, "utf8");
		for (const [act, undo, why] of [
			[
				() => git(p.page.path, "switch", "--quiet", "-c", "other-work"),
				() => git(p.page.path, "switch", "--quiet", p.page.branch),
				/is on other-work/,
			],
			[
				() => writeFile(locked, "someone else's"),
				() => writeFile(locked, claim),
				/git does not have .* as the worktree made/,
			],
		] as const) {
			const { needs, answer, uncommitted, commits, amiss } = await during(act);
			assert.deepEqual([needs!.length, answer, uncommitted, commits], [2, "", 0, ""]);
			assert.match(amiss, why);
			for (const each of needs!) unknown(each, why);
			await undo();
		}
		assert.equal(readOf(await ask(p.h, "page", ["api"])).answer, "Done.");
	});

	it("origin's default branch moves, or is known no more: none is known", async () => {
		const [ref, tip] = ["refs/remotes/origin/main", git(w.at.shop, "rev-parse", "origin/main")];
		const forget = () => git(w.at.shop, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
		const know = () => git(w.at.shop, "symbolic-ref", "refs/remotes/origin/HEAD", ref);
		try {
			const moved = await during(() => git(w.at.shop, "update-ref", ref, head(lib)));
			git(w.at.shop, "update-ref", ref, tip);
			const forgotten = await during(forget);
			for (const { needs, answer } of [moved, forgotten]) {
				assert.deepEqual([needs!.length, answer], [2, "Done."]);
				for (const each of needs!) unknown(each, /^origin's default branch moved, or is not known any more/);
			}
			for (const each of readOf(await ask(p.h, "page", ["api", "lib"])).needs!)
				unknown(each, /does not know origin's default branch/);
		} finally {
			git(w.at.shop, "update-ref", ref, tip);
			know();
		}
	});

	it("each has its own answer: one that can't be told hides none of the others", async () => {
		await unplaced(p.h, "raw");
		git(lib.path, "reset", "--quiet", "--hard", "origin/main");
		const { needs } = readOf(await ask(p.h, "page", ["api", "raw", "lib"]));
		isIncluded(needs?.[0], p.api);
		unknown(needs?.[1], /it has no worktree yet/);
		assert.deepEqual([needs?.[2]?.key, needs?.[2]?.state], ["lib", "empty"]);
	});
});

it("one that gets its worktree while the read waits is compared as it is after", async () => {
	const [held, go] = [join(w.at.dir, "waiting-held"), join(w.at.dir, "waiting-go")];
	// Only the first worker to get there waits.
	const wait = `{ ! mkdir '${held}' 2>/dev/null || while [ ! -e '${go}' ]; do sleep 0.05; done; }`;
	const h = await o.orchestrator(await o.project("Waiting", await scripted("Waiting", `${OWN} && ${wait}`)));
	await unplaced(h, "api");
	const page = started(await o.start(h, "page"));
	while (!existsSync(held)) await new Promise((next) => setTimeout(next, 25));
	const made: Worker[] = [];
	const act = async () => {
		made.push(started(await o.start(h, "api")));
		await o.read(h, "api");
		await writeFile(go, "");
	};
	// The rights are asked once before the workers are looked up, and next when the read has begun to wait.
	const read = () => ask(h, "page", ["api"], 60);
	const { answer } = await amid(w.at.dir, "before", RIGHTS, act, read, "symbolic-ref --quiet --short HEAD");
	const { state, needs } = readOf(answer);
	assert.equal(state, "idle");
	assert.deepEqual(needs, [{ key: "api", state: "missing", commit: head(made[0]!), within: head(page), why: "" }]);
});

describe("a role that goes during the read: a refusal alone, and no worktree is read any more", () => {
	const off = (h: TestHarness) => o.setRole(h.session, false);
	const anew = async (h: TestHarness) => {
		await off(h);
		assert.equal((await o.setRole(h.session)).kind, "on");
	};
	for (const [name, act, when, command, past, why] of [
		["Off", off, "after", COMPARE, "", /not its project's orchestrator/],
		["Anew", anew, "after", COMPARE, "", /given anew meanwhile/],
		// `git log` is of what the worker did: what follows it are the last looks.
		["Anew at the end", anew, "before", RIGHTS, "log --oneline", /given anew meanwhile/],
	] as const)
		it(name, async () => {
			const p = await pair(name);
			merge(p);
			const read = () => ask(p.h, "page", ["api"]);
			const { answer, commands } = await amid(w.at.dir, when, command, () => act(p.h), read, past);
			refused(answer, why);
			assert.deepEqual(Object.keys(answer).sort(), ["kind", "why"]);
			const from = commands.findLastIndex((line) => line.startsWith(when === "after" ? COMPARE : "log --oneline"));
			const after = commands.slice(from + 1);
			// At the end the last look at the worktree comes first, then the rights.
			const lost = when === "after" ? after : after.slice(after.findIndex((line) => line.startsWith(RIGHTS)));
			const ofWorktrees = /status|merge-base|--git-dir|symbolic-ref --quiet HEAD/;
			assert.deepEqual(
				lost.filter((line) => ofWorktrees.test(line)),
				[],
			);
		});
});

it("a key that is none of its other workers refuses the read: a slip is no answer", async () => {
	const { h } = await pair("Keys");
	refused(await ask(h, "page", ["api", "ap1"]), /started no worker for ap1/);
	refused(await ask(h, "page", ["page"]), /can't need itself/);
	// Not even asked: these would be refused as unknown workers, in an answer.
	const many = Array.from({ length: MAX_NEEDS + 1 }, (_, n) => `w${n}`);
	for (const needs of [many, ["no key"]]) {
		await assert.rejects(ask(h, "page", needs));
		const args = JSON.stringify({ key: "page", needs });
		const code = `return JSON.stringify(await tools.domko__worktrees__workers__read(${args}));`;
		const ran = await call(h, "codemode", { code });
		assert.equal(ran.isError, true, ran.text);
		assert.doesNotMatch(ran.text, /started no worker/);
	}
	await o.setRole(h.session, false);
	refused(await ask(h, "page", ["api"]), /not its project's orchestrator/);
	assert.equal((await o.setRole(h.session)).kind, "on");
	started(await o.start(h, "next"));
	refused(await ask(h, "next", ["api"]), /api is a task of an earlier role/);
	await o.read(h, "next");
});
