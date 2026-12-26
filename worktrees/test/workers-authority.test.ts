// Whose an orchestrator's calls and workers are, and that nothing outlives the right to it: a role taken, given anew or
// overtaken, a person's lost rights, an orchestrator or a worker moved, a call that was stopped. All through the public
// contract on a real server. Where something has to happen in the middle of a start, git itself waits for the test: a
// filter of the repository holds the worktree's checkout until the test lets it go.

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	type ThingId,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	type PagePerson,
	person,
	ROOT_CONVERSATION,
	type TestHarness,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { moveSession } from "../session.ts";
import { SessionWorkers } from "../workers-contract.ts";
import { WorkersStore } from "../workers-store.ts";
import { orchestration, refused, started } from "./orchestration.ts";
import { breakIn, git, mainState } from "./repositories.ts";
import { call, create, madeAt, move, type Placed, type World, world } from "./world.ts";

let w: World;
let main: readonly string[];
let quick: ModelChoice;
before(async () => {
	w = await world();
	main = mainState(w.at.shop);
	quick = await scripted("Quick", ["echo x > marker && git add marker && git commit --quiet -m marker"]);
});
after(() => w?.close());
afterEach(() => {
	assert.deepEqual(mainState(w.at.shop), main, "the main checkout is untouched");
	assert.deepEqual(w.t.errors, []);
});

const o = orchestration(() => w);
const { setRole, orchestrator, start, read, message, rowsOf, answersOf } = o;
const pause = (ms: number) => new Promise((next) => setTimeout(next, ms));

/** Waits for `there`, 20 seconds at most. */
async function eventually(what: string, there: () => boolean | Promise<boolean>): Promise<void> {
	for (let tries = 0; tries < 400; tries++) {
		if (await there()) return;
		await pause(50);
	}
	throw new Error(`never: ${what}`);
}

/** A model that runs `commands`, one a request, and then says "Done.". */
async function scripted(name: string, commands: readonly string[]): Promise<ModelChoice> {
	const script = [...commands.map((command) => `\u0001call bash ${JSON.stringify({ command })}`), "Done."];
	const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
	const provider = await testModelProvider(w.t, { workspace: pi, by: w.owner, script, name }, context);
	return { provider, model: "faux-1", thinking: "off" } as ModelChoice;
}

/** A clone of the shop whose worktrees' checkouts wait: `reached` once one does, `go` lets all of them go. */
function held(name: string) {
	const folder = join(w.at.dir, name);
	git(w.at.dir, "clone", "--quiet", w.at.origin, folder);
	const [at, gone] = [join(w.at.dir, `${name}-at`), join(w.at.dir, `${name}-go`)];
	git(folder, "config", "filter.wait.smudge", `touch '${at}'; while [ ! -e '${gone}' ]; do sleep 0.05; done; cat`);
	return {
		folder,
		wait: () => writeFile(join(folder, ".git", "info", "attributes"), "readme filter=wait\n"),
		reached: () => eventually("a checkout", () => existsSync(at)),
		go: () => writeFile(gone, ""),
	};
}

/** A `PATH` whose git, once `armed` is there (and `after` ran since), touches `at` before `command` and waits for `gone`. */
async function waitingGit(name: string, command: string, after = "") {
	const file = (part: string) => join(w.at.dir, `${name}-${part}`);
	const [bin, armed, at, gone] = [file("bin"), file("armed"), file("at"), file("go")];
	await mkdir(bin);
	const real = git(w.at.dir, "--exec-path");
	const ready = after === "" ? armed : file("ready");
	const seen = after === "" ? "" : `[ "$1" = ${after} ] && [ -e '${armed}' ] && touch '${ready}'\n`;
	const wait = `${seen}[ "$1" = ${command} ] && [ -e '${ready}' ] && { touch '${at}'; while [ ! -e '${gone}' ]; do sleep 0.05; done; }`;
	await writeFile(join(bin, "git"), `#!/bin/sh\n${wait}\nexec '${real}/git' "$@"\n`, { mode: 0o755 });
	return { armed, at, gone, path: `${bin}:${process.env.PATH}` };
}

/** Moves `workspace`, right below `from`, to `to`; or archives it. */
const moveTo = (workspace: string, from: WorkspaceId, to: WorkspaceId) =>
	w.as(async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: from }), "move")!;
		await place.moveWorkspace({ workspace: workspace as WorkspaceId, to }, ctx);
	});
const archive = (workspace: string, from: WorkspaceId) =>
	w.as(async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: from }), "move")!;
		await place.archiveWorkspace({ workspace: workspace as WorkspaceId, archived: true }, ctx);
	});

/** An Editor of `place` and of the sessions in it. */
const editor = (name: string, place: Placed): Promise<PagePerson> =>
	person(w.t, { name, in: [place.workspace], role: "editor" }, context);

/** What a read says of a worker that is no longer the orchestrator's: nothing it said or did. */
const GONE = { state: "gone", answer: "", uncommitted: 0, commits: "", amiss: "" };

/** What a read answered of the worker, without whose it is. */
function facts(answer: Awaited<ReturnType<typeof read>>) {
	assert.equal(answer.kind, "read", JSON.stringify(answer));
	const { worker: _worker, kind: _kind, ...rest } = answer as Extract<typeof answer, { kind: "read" }>;
	return rest;
}

/** Takes the worktree at `path`, on `branch`, away from `repository`, as a person does by hand. */
function takeAway(repository: string, { path, branch }: { readonly path: string; readonly branch: string }): void {
	git(repository, "worktree", "unlock", path);
	git(repository, "worktree", "remove", "--force", path);
	git(repository, "branch", "--quiet", "-D", branch);
}

/** Whether a process of `session`'s ran. */
const ran = async (session: string) => (await w.t.workers(context))[session as SessionId] !== undefined;

describe("a role given anew", () => {
	it("starts nothing asked for under the one before, and reaches none of its workers", async () => {
		const at = held("anew");
		const place = await o.project("Anew", quick, { folder: at.folder });
		const bo = await editor("Bo", place);
		const h = await orchestrator(place, at.folder);
		await at.wait();
		const first = start(h, "a");
		await at.reached();
		const second = start(h, "b");
		await pause(500);
		// Turning it off waits for no start under way.
		assert.equal((await setRole(h.session, false)).kind, "off");
		const given = await setRole(h.session, true, bo);
		assert.equal(given.kind === "on" && given.role.person, bo.person);
		await at.go();
		refused(await first, /given anew meanwhile/);
		refused(await second, /given anew meanwhile/);
		const rows = await rowsOf(h);
		assert.deepEqual(
			rows.map(({ key, started: sent }) => [key, sent]),
			[["a", false]],
			"nothing was made for the one in the queue, nothing sent to the other",
		);
		assert.equal(await ran(rows[0]!.session), false);
		refused(await start(h, "a"), /an earlier role/);
		refused(await message(h, "a"), /an earlier role/);
		refused(await read(h, "a", 0), /an earlier role/);
		const list = await o.agents(h, (workers, ctx) => workers.list({}, ctx));
		assert.deepEqual([list.role?.person, list.workers], [bo.person, []]);
		started(await start(h, "c"));
	});

	it("turned on while it is on stays the same one; by another person it is another", async () => {
		const place = await o.project("Same", quick);
		const bo = await editor("Bo", place);
		const h = await orchestrator(place);
		const grant = async (who?: PagePerson) => {
			const answer = await setRole(h.session, true, who);
			return answer.kind === "on" ? answer.role.grant : answer.kind;
		};
		const one = await grant();
		assert.equal(await grant(), one);
		assert.notEqual(await grant(bo), one);
	});

	it("turned off while it is being turned on, it stays off", async () => {
		const place = await o.project("Overtaken", quick);
		const h = await o.sessionIn(place);
		let overtaken = 0;
		for (let round = 0; round < 5; round++) {
			const [on, off] = await Promise.all([setRole(h.session, true), setRole(h.session, false)]);
			assert.equal(off.kind, "off");
			if (on.kind === "refused" && on.reason === "overtaken") overtaken++;
			refused(await start(h, "a"), /not its project's orchestrator/);
		}
		assert.notEqual(overtaken, 0, "at least one was overtaken in the middle");
	});
});

describe("what the role stands on", () => {
	it("another repository: it ends, and given there it reaches no worker of the first", async () => {
		const place = await o.project("Scope", quick);
		const h = await orchestrator(place);
		const worker = started(await start(h, "a"));
		await read(h, "a");
		// Its own worktree is the same repository.
		await move(w, h, madeAt(await create(w, h.session)));
		assert.equal((await message(h, "a")).kind, "sent");
		await read(h, "a");
		const other = join(w.at.dir, "scope-other");
		git(w.at.dir, "clone", "--quiet", w.at.origin, other);
		await move(w, h, other);
		refused(await read(h, "a", 0), /no longer works in .* its role ended/);
		assert.equal((await setRole(h.session)).kind, "on");
		for (const answer of [await message(h, "a", "c2"), await read(h, "a", 0), await start(h, "a")])
			refused(answer, /an earlier role/);
		await move(w, h, w.at.shop);
		refused(await start(h, "a"), /its role ended/);
		assert.equal(await answersOf(worker.session), 2);
	});

	it("the repository its folder is in now: the same folder made another repository ends it, one unread only refuses", async () => {
		const shop = join(w.at.dir, "nested");
		git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
		const app = join(shop, "app");
		const h = await orchestrator(await o.project("Nested", quick, { folder: shop }), app);
		const worker = started(await start(h, "a"));
		await read(h, "a");
		const every = async (key: string) => [await start(h, key), await message(h, "a", key), await read(h, "a", 0)];
		const list = () => o.agents(h, (workers, ctx) => workers.list({}, ctx));
		// Git can't be asked there: nothing goes on, and the same role does once it can.
		await rename(app, `${app}-away`);
		for (const answer of await every("b")) refused(answer, /still in its repository can't be read/);
		assert.deepEqual([(await list()).role, (await list()).workers], [null, []]);
		await rename(`${app}-away`, app);
		assert.equal((await read(h, "a", 0)).kind, "read");
		// The session was not moved: its folder is another repository's from here on.
		git(app, "init", "--quiet");
		refused(await read(h, "a", 0), /no longer works in .*nested, so its role ended/);
		await rm(join(app, ".git"), { recursive: true });
		for (const answer of await every("c")) refused(answer, /not its project's orchestrator/);
		assert.equal((await rowsOf(h)).length, 1);
		assert.equal(await answersOf(worker.session), 1);
	});

	it("its folder becoming another repository while a worker's base is fetched: nothing is made from it", async () => {
		const shop = join(w.at.dir, "swapped");
		git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
		const h = await orchestrator(await o.project("Swapped", quick, { folder: shop }), join(shop, "app"));
		const { armed, at, gone, path: waiting } = await waitingGit("swapped", "fetch");
		const path = process.env.PATH;
		await writeFile(armed, "");
		process.env.PATH = waiting;
		try {
			const starting = start(h, "a");
			await eventually("the fetch", () => existsSync(at));
			git(join(shop, "app"), "init", "--quiet");
			await writeFile(gone, "");
			refused(await starting, /was moved meanwhile/);
		} finally {
			process.env.PATH = path;
			await writeFile(gone, "");
		}
		assert.equal(git(shop, "worktree", "list").split("\n").length, 1);
	});

	it("what git prints when it can't say: none of it reaches agents, a person sees it in the pane", async () => {
		const shop = join(w.at.dir, "unread");
		git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
		const h = await orchestrator(await o.project("Unread", quick, { folder: shop }), shop);
		started(await start(h, "a"));
		await read(h, "a");
		git(shop, "config", "core.repositoryformatversion", "CANARY");
		const list = await o.agents(h, (workers, ctx) => workers.list({}, ctx));
		for (const answer of [await start(h, "b"), await message(h, "a"), await read(h, "a", 0), list]) {
			assert.match(JSON.stringify(answer), /still in its repository can't be read/);
			assert.doesNotMatch(JSON.stringify(answer), /CANARY/);
		}
		const { why } = await w.as(async (ctx) =>
			(await ctx.get(SessionWorkers, { session: h.session as SessionId })).stands({}, ctx),
		);
		assert.match(why, /CANARY/);
		const told = await o.agents(h, (workers, ctx) => workers.stands({}, ctx));
		assert.equal(told.why, "whether this session is still in its repository can't be read", "an agent's own call");
	});

	it("the person's Use of the machine: without it nothing is started, sent or read", async () => {
		const place = await o.project("Use", quick);
		const bo = await editor("Bo", place);
		const h = await orchestrator(place, undefined, bo);
		started(await start(h, "a"));
		await read(h, "a");
		const machineRole = (role: "none" | "editor") =>
			w.as(async (ctx) => {
				const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
				const shared = withTicks(await ctx.get(Workspace, { workspace: pi }), "share")!;
				const party = { kind: "person", person: bo.person } as const;
				await shared.setRole({ party, role, thing: w.machine as unknown as ThingId }, ctx);
			});
		await machineRole("none");
		assert.equal((await setRole(h.session, true, bo)).kind, "refused");
		const stands = await w.as(async (ctx) => (await ctx.get(SessionWorkers, { session: h.session })).stands({}, ctx));
		assert.deepEqual([stands.by, /may no longer use its machine/.test(stands.why)], ["Bo", true], stands.why);
		for (const answer of [await start(h, "b"), await message(h, "a"), await read(h, "a", 0)])
			refused(answer, /may no longer use its machine/);
		const list = await o.agents(h, (workers, ctx) => workers.list({}, ctx));
		assert.deepEqual([list.role, list.workers], [null, []]);
		assert.equal((await rowsOf(h)).length, 1);
	});

	it("the nearest switch counts: Pi's off and the project's on, and one project in another", async () => {
		await w.need(false);
		try {
			const outer = await o.project("Outer", quick);
			const h = await orchestrator(outer);
			started(await start(h, "a"));
			assert.equal((await read(h, "a")).kind, "read");
			const inner = await o.sessionIn(await o.project("Inner off", quick, { on: false, below: outer }));
			const answer = await setRole(inner.session);
			assert.equal(answer.kind === "refused" && answer.reason, "switchOff");
			const off = await o.project("Outer off", quick, { on: false });
			await orchestrator(await o.project("Inner on", quick, { below: off }));
		} finally {
			await w.need(true);
		}
	});
});

describe("a read that waits", () => {
	/** An orchestrator whose worker `a` works until `go`. */
	async function working(name: string) {
		const go = join(w.at.dir, `${name}-done`);
		const command = `echo x > marker; git add marker; git commit --quiet -m secret; while [ ! -e '${go}' ]; do sleep 0.05; done`;
		const place = await o.project(name, await scripted(name, [command]));
		const h = await orchestrator(place);
		const worker = started(await start(h, "a"));
		await eventually("the worker at work", () => existsSync(join(worker.path, "marker")));
		return { place, h, worker, go: () => writeFile(go, "") };
	}

	it("answers nothing once the role is off, before and after the worker is done", async () => {
		const { h, go } = await working("Waiting");
		const asked = read(h, "a", 60);
		await pause(1500);
		await setRole(h.session, false);
		const answer = await asked;
		refused(answer, /not its project's orchestrator/);
		assert.doesNotMatch(JSON.stringify(answer), /secret|Done/);
		await go();
		refused(await read(h, "a", 0), /not its project's orchestrator/);
	});

	it("says a worker moved out of the project or archived is gone, and nothing it said or did", async () => {
		const { place, h, worker, go } = await working("Leaving");
		const elsewhere = await o.project("Leaving to", quick);
		const asked = read(h, "a", 60);
		await pause(1500);
		await moveTo(worker.session, place.workspace, elsewhere.workspace);
		assert.deepEqual(facts(await asked), GONE);
		await go();
		await eventually("its answer", async () => (await answersOf(worker.session)) === 1);
		assert.deepEqual(facts(await read(h, "a", 5)), GONE);
		refused(await message(h, "a"), /archived, removed or moved by a person/);
		started(await start(h, "b"));
		await read(h, "b", 0);
		const [, second] = await rowsOf(h);
		await archive(second!.session, place.workspace);
		assert.deepEqual(facts(await read(h, "b", 5)), GONE);
	});
});

describe("a worker", () => {
	it("whose worktree was replaced by another at the same path gets nothing, and nothing of it is read", async () => {
		const h = await orchestrator(await o.project("Replaced", quick));
		const worker = started(await start(h, "a"));
		const before = facts(await read(h, "a"));
		assert.equal(before.answer, "Done.");
		assert.match(before.commits, /marker/);
		takeAway(w.at.shop, worker);
		assert.equal(madeAt(await create(w, worker.session as SessionId)), worker.path);
		refused(await message(h, "a"), /no longer has the worktree made for it/);
		assert.deepEqual(facts(await read(h, "a", 0)), GONE);
		assert.deepEqual(facts(await read(h, "a", 5)), GONE);
		assert.equal(await answersOf(worker.session), 1, "it still has its answer");
	});

	it("whose worktree is replaced while git is asked about it: its answer, read before, is not given", async () => {
		const shop = join(w.at.dir, "meanwhile");
		git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
		const h = await orchestrator(await o.project("Meanwhile", quick, { folder: shop }), shop);
		const worker = started(await start(h, "a"));
		assert.equal(facts(await read(h, "a")).answer, "Done.");
		// `git status` reads the file through this filter, as it was written since.
		const [at, go] = [join(w.at.dir, "status-at"), join(w.at.dir, "status-go")];
		const attributes = join(shop, ".git", "info", "attributes");
		git(shop, "config", "filter.hold.clean", `touch '${at}'; while [ ! -e '${go}' ]; do sleep 0.05; done; cat`);
		await writeFile(attributes, "readme filter=hold\n");
		await writeFile(join(worker.path, "readme"), "readme");
		const asked = read(h, "a", 0);
		await eventually("git status", () => existsSync(at));
		await rm(attributes);
		takeAway(shop, worker);
		assert.equal(madeAt(await create(w, worker.session as SessionId)), worker.path);
		await writeFile(go, "");
		assert.deepEqual(facts(await asked), GONE);
	});

	it("whose worktree a person replaced with git alone: its answer is not given, and the read says why", async () => {
		const h = await orchestrator(await o.project("By hand", quick));
		const worker = started(await start(h, "a"));
		assert.equal(facts(await read(h, "a")).answer, "Done.");
		takeAway(w.at.shop, worker);
		git(w.at.shop, "worktree", "add", "--quiet", "-b", worker.branch, worker.path);
		const { amiss, ...rest } = facts(await read(h, "a", 0));
		assert.deepEqual(rest, { state: "idle", answer: "", uncommitted: 0, commits: "" });
		assert.match(amiss, /git does not have .* as the worktree made for this session/);
	});

	it("whose worktree git fails in: neither the read nor the gate repeats what git prints", async () => {
		const shop = join(w.at.dir, "broken");
		git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
		const h = await orchestrator(await o.project("Broken", quick, { folder: shop }), shop);
		const worker = started(await start(h, "a"));
		await read(h, "a");
		breakIn(shop, worker.path, "CANARY");
		const now = await read(h, "a", 0);
		assert.match(facts(now).amiss, /is in no git worktree/);
		const told = await message(h, "a");
		refused(told, /not held to its worktree, so nothing was sent: .* is in no git worktree/);
		assert.doesNotMatch(JSON.stringify([now, told]), /CANARY/);
	});

	it("moved below its worktree's top during the very last check gets no task", async () => {
		const h = await orchestrator(await o.project("Lower", quick));
		// The last look compares the files (`ls-files`), then asks git for the rights' repository (`rev-parse`).
		const { armed, at, gone, path: waiting } = await waitingGit("lower", "rev-parse", "ls-files");
		const { set } = Map.prototype;
		const path = process.env.PATH;
		Map.prototype.set = function (key, value) {
			if (key === `sends\n${h.session}`) writeFileSync(armed, "");
			return set.call(this, key, value);
		};
		process.env.PATH = waiting;
		try {
			const starting = start(h, "a");
			await eventually("the rights asked last", () => existsSync(at));
			const [row] = await rowsOf(h);
			const lower = { machine: w.machine, folder: join(row!.path, "app") } as unknown as Location;
			await moveSession(w.t.host, row!.session as SessionId, lower, context);
			await writeFile(gone, "");
			refused(await starting, /the worker of a works in .*\/app, not at the top of its worktree/);
		} finally {
			Map.prototype.set = set;
			process.env.PATH = path;
			await writeFile(gone, "");
		}
		const [row] = await rowsOf(h);
		assert.deepEqual([row!.started, await answersOf(row!.session)], [false, 0]);
	});

	it("not held by its gate gets no task; held again, the same key sends it", async () => {
		const at = held("loose");
		const place = await o.project("Loose", quick, { folder: at.folder });
		const h = await orchestrator(place, at.folder);
		await at.wait();
		const starting = start(h, "a");
		await at.reached();
		const [row] = await rowsOf(h);
		// A person disables the project's switch at the worker's session itself: its gate can't read it, so it holds nobody.
		const shown = (yes: boolean) =>
			w.as(async (ctx) => {
				const there = withTicks(await ctx.get(Workspace, { workspace: row!.session as WorkspaceId }), "hide")!;
				await there.hideThing({ thing: place.place!, shown: yes }, ctx);
			});
		await shown(false);
		await at.go();
		refused(
			await starting,
			/not held to its worktree, so nothing was sent: the Worktrees switch there can't be read/,
		);
		assert.equal(await answersOf(row!.session), 0);
		await shown(true);
		assert.equal(started(await start(h, "a")).session, row!.session);
		await read(h, "a");
		assert.equal(await answersOf(row!.session), 1);
	});

	it("gets a task or a message sent again once, and a new message as well", async () => {
		const h = await orchestrator(await o.project("Replay", quick));
		const worker = started(await start(h, "a"));
		await read(h, "a");
		// As after a send whose answer was lost.
		const [row] = await rowsOf(h);
		const { worktree, session, path, branch } = row!;
		const unsaid = { worker: row!.worker, worktree, session, path, branch, started: false };
		await w.t.host.root(async (ctx) => (await ctx.get(WorkersStore, {})).update(unsaid, ctx), context);
		assert.equal(started(await start(h, "a")).session, worker.session);
		assert.equal((await message(h, "a", "same")).kind, "sent");
		await eventually("its second answer", async () => (await answersOf(worker.session)) === 2);
		assert.equal((await message(h, "a", "same")).kind, "sent");
		// The agent's own tool, end to end.
		const code = `await tools.domko__worktrees__workers__message({ key: "a", message: "More." });
return JSON.stringify(await tools.domko__worktrees__workers__read({ key: "a", waitSeconds: 60 }));`;
		const said = await call(h, "codemode", { code });
		assert.match(said.text, /"state":"idle"/, said.text);
		await pause(1500);
		assert.equal(await answersOf(worker.session), 3);
	});
});

describe("a call that is stopped", () => {
	/** Stops `h`'s run, as a person's Stop does. */
	const stop = async (h: TestHarness) =>
		(await (
			await h.harness(context)
		).durable.conversation(conversationId(ROOT_CONVERSATION) as never, context))!.abort(context);

	/**
	 * Runs `ask` with a signal that is aborted at one very moment: when the last look before a send has just read it as not
	 * aborted, before what that look still waits for. To the plugin the call's signal is aborted from then on, as if the abort
	 * took no time to get to the server. Whether that moment came, and the abort did get there.
	 */
	async function stoppedAtTheLastLook(
		h: TestHarness,
		ask: (signal: AbortSignal) => Promise<unknown>,
	): Promise<boolean> {
		const stopping = new AbortController();
		const { get } = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!;
		const { set } = Map.prototype;
		let looking = false;
		let stopped: AbortSignal | undefined;
		// The lock the last look and the send are behind (`jobs.ts`).
		Map.prototype.set = function (key, value) {
			if (key === `sends\n${h.session}`) looking = true;
			return set.call(this, key, value);
		};
		Object.defineProperty(AbortSignal.prototype, "aborted", {
			configurable: true,
			get(this: AbortSignal) {
				// Read by this plugin's server code, not by what carries the call.
				const ours = looking && new Error().stack!.split("\n")[2]!.includes("/domko-worktrees/server.ts");
				if (ours && this === stopped) return true;
				if (ours && stopped === undefined) {
					stopped = this;
					stopping.abort();
					return false;
				}
				return get!.call(this);
			},
		});
		try {
			await assert.rejects(ask(stopping.signal));
			// Behind the same locks: once it is through, so is the stopped call.
			started(await start(h, "after"));
		} finally {
			Map.prototype.set = set;
			Object.defineProperty(AbortSignal.prototype, "aborted", { configurable: true, get });
		}
		return stopped?.aborted === true;
	}

	it("sends nothing when it is stopped right after the last look, before the send", async () => {
		const h = await orchestrator(await o.project("Boundary", quick));
		const stoppable = (signal: AbortSignal, act: Parameters<typeof o.agents<unknown>>[1]) =>
			h.host.root(
				async (ctx) => act(await ctx.get(SessionWorkers, { session: h.session }), ctx),
				withAbortSignal(signal, context),
			);
		const task = { key: "a", name: "Task a", task: "Do a." };
		const starting = (signal: AbortSignal) => stoppable(signal, (workers, ctx) => workers.start(task, ctx));
		assert.equal(await stoppedAtTheLastLook(h, starting), true);
		const row = (await rowsOf(h)).find(({ key }) => key === "a")!;
		assert.deepEqual([row.started, await answersOf(row.session)], [false, 0]);
		assert.equal(started(await start(h, "a")).session, row.session);
		await read(h, "a");
		const more = { key: "a", message: "Go on.", call: "stopped" };
		const telling = (signal: AbortSignal) => stoppable(signal, (workers, ctx) => workers.message(more, ctx));
		assert.equal(await stoppedAtTheLastLook(h, telling), true);
		await read(h, "a");
		assert.equal(await answersOf(row.session), 1);
	});

	it("sends nothing when the role goes while the instruction files are compared for the last time", async () => {
		const h = await orchestrator(await o.project("Compared", quick));
		const { armed, at, gone, path: waiting } = await waitingGit("compared", "ls-files");
		const { set } = Map.prototype;
		const path = process.env.PATH;
		Map.prototype.set = function (key, value) {
			if (key === `sends\n${h.session}`) writeFileSync(armed, "");
			return set.call(this, key, value);
		};
		process.env.PATH = waiting;
		try {
			const starting = start(h, "a");
			await eventually("the last comparison", () => existsSync(at));
			const off = setRole(h.session, false);
			const role = () =>
				w.t.host.root(async (ctx) => (await ctx.get(WorkersStore, {})).role({ session: h.session }, ctx), context);
			await eventually("the role gone", async () => (await role()) === null);
			await writeFile(gone, "");
			refused(await starting, /not its project's orchestrator/);
			await off;
		} finally {
			Map.prototype.set = set;
			process.env.PATH = path;
			await writeFile(gone, "");
		}
		const [row] = await rowsOf(h);
		assert.deepEqual([row!.started, await answersOf(row!.session)], [false, 0]);
	});

	it("starts nothing that waits, sends no task, and asked again goes on from there", async () => {
		const at = held("stopped");
		const h = await orchestrator(await o.project("Stopped", quick, { folder: at.folder }), at.folder);
		await at.wait();
		const code = `const start = (key) => tools.domko__worktrees__workers__start({ key, name: key, task: "Do " + key + "." });
return JSON.stringify(await Promise.all(["a", "b", "c"].map(start)));`;
		h.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("ok")]),
		]);
		const asked = h.ask("Go.", context).catch(() => undefined);
		await at.reached();
		await pause(500);
		await stop(h);
		await asked;
		await at.go();
		await eventually("the start under way at its end", async () => (await rowsOf(h))[0]?.path !== "");
		await pause(3000);
		const rows = await rowsOf(h);
		assert.deepEqual(
			rows.map(({ started: sent }) => sent),
			[false],
			"one session, no task",
		);
		assert.equal(await ran(rows[0]!.session), false, "no process of it ran");
		assert.equal(existsSync(rows[0]!.path), true, "what was made stays");
		assert.equal(started(await start(h, rows[0]!.key)).session, rows[0]!.session);
		await read(h, rows[0]!.key);
		assert.equal(await answersOf(rows[0]!.session), 1);
	});
});
