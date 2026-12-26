// A project's orchestrator on a real Pi Roam server: its worker sessions run in processes of their own, forked by the
// server as in production, with the real tools and git and a model that answers a script. The orchestrator's own process
// is the test's (`world.ts`). Each worker's script tries to write into the main checkout, then commits a file with its
// real folder in it, so a commit says where the worker worked. After every case the main checkout is as it was.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type PagePerson, person, type TestHarness, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { PlaceKind, SessionWorktree } from "../contract.ts";
import { slugOf } from "../names.ts";
import { moveSession } from "../session.ts";
import { MAX_WORKERS, SessionWorkers } from "../workers-contract.ts";
import { WorkersStore } from "../workers-store.ts";
import { orchestration, refused, started } from "./orchestration.ts";
import { git, mainState } from "./repositories.ts";
import { assertBlocked, call, create, madeAt, type Placed, type World, world } from "./world.ts";

let w: World;
let main: readonly string[];
let model: ModelChoice;
before(async () => {
	w = await world();
	main = mainState(w.at.shop);
	const commit = 'pwd -P > marker && git add marker && git commit --quiet -m "Add marker" && echo committed';
	const tool = (name: string, args: Record<string, string>) => `\u0001call ${name} ${JSON.stringify(args)}`;
	const script = [
		tool("write", { path: join(w.at.shop, "stray"), content: "x" }),
		tool("bash", { command: commit }),
		"The marker is committed.",
	];
	const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
	const provider = await testModelProvider(w.t, { workspace: pi, by: w.owner, script }, context);
	model = { provider, model: "faux-1", thinking: "off" } as ModelChoice;
});
after(() => w?.close());
afterEach(() => {
	assert.deepEqual(mainState(w.at.shop), main, "the main checkout is untouched");
	assert.deepEqual(w.t.errors, []);
});

const o = orchestration(() => w);
const { setRole, agents, start, read, message, parentOf, rowsOf, sessionIn } = o;
const project = (name: string, options: Parameters<typeof o.project>[2] = {}) => o.project(name, model, options);
const trees = (repository = w.at.shop) => git(repository, "worktree", "list").split("\n").length;

/** A session in `place` with the role. */
const orchestrator = (place: Placed, folder?: string) => o.orchestrator(place, folder);

/** What a worker's row says of the role `h` has now. */
async function grantOf(h: TestHarness, ctx: Ctx<PiRoamPrincipal>) {
	const role = await (await ctx.get(WorkersStore, {})).role({ session: h.session }, ctx);
	return { orchestrator: h.session, grant: role!.grant, project: role!.project };
}

describe("an orchestrator", () => {
	it("starts two workers at once, each in its own session, worktree and branch, and reads what they did", async () => {
		const place = await project("Two tasks");
		const h = await orchestrator(place);
		assertBlocked(await call(h, "bash", { command: "echo x > marker" }), /not a worktree made for this session/);
		const before = trees();
		const ran = await call(h, "codemode", {
			code: `const start = (key) => tools.domko__worktrees__workers__start({ key, name: "Task " + key, task: "Do " + key + "." });
const both = await Promise.all([start("a"), start("b")]);
const read = await Promise.all(["a", "b"].map((key) => tools.domko__worktrees__workers__read({ key, waitSeconds: 60 })));
return JSON.stringify({ both, read, list: await tools.domko__worktrees__workers__list({}) });`,
		});
		assert.equal(ran.isError, false, ran.text);
		const said = JSON.parse(ran.text.slice(ran.text.indexOf("{"), ran.text.lastIndexOf("}") + 1));
		assert.equal(trees(), before + 2);
		const [a, b] = said.read;
		assert.notEqual(a.session, b.session);
		assert.notEqual(a.path, b.path);
		for (const each of [a, b]) {
			assert.deepEqual(
				[each.state, each.answer, each.uncommitted, each.amiss],
				["idle", "The marker is committed.", 0, ""],
			);
			assert.equal(each.branch, `pi/${slugOf(each.session)}`);
			assert.match(each.commits, /^\w+ Add marker$/);
			assert.equal(git(each.path, "show", `${each.branch}:marker`), each.path, "it worked in its own folder");
			assert.equal(git(w.at.shop, "log", "--format=%s", `main..${each.branch}`), "Add marker");
			assert.equal(await parentOf(each.session), place.workspace);
		}
		assert.equal(
			existsSync(join(w.at.shop, "stray")),
			false,
			"the gate held the workers' writes to the main checkout",
		);
		const rows = await rowsOf(h);
		assert.deepEqual(
			rows.map((row) => [row.key, row.machine, row.repository, row.started]),
			[
				["a", w.machine, w.at.shop, true],
				["b", w.machine, w.at.shop, true],
			].sort((one, two) => rows.findIndex((r) => r.key === one[0]) - rows.findIndex((r) => r.key === two[0])),
		);
		assert.deepEqual([said.list.orchestrator, said.list.workers.length], [true, 2]);
	});

	it("gets one worker for a key asked at once and again, and it does its task once", async () => {
		const h = await orchestrator(await project("One key"));
		const before = trees();
		const all = await Promise.all([start(h, "a"), start(h, "a"), start(h, "a")]);
		const worker = started(all[0]!);
		assert.deepEqual(new Set(all.map((each) => started(each).session)), new Set([worker.session]));
		assert.deepEqual(all.map((each) => each.kind === "started" && each.again).sort(), [false, true, true]);
		assert.equal((await read(h, "a")).kind, "read");
		assert.equal(started(await start(h, "a")).session, worker.session);
		refused(await start(h, "a", "Something else."), /another task's key/);
		assert.equal((await rowsOf(h)).length, 1);
		assert.equal(trees(), before + 1);
		assert.equal(git(w.at.shop, "rev-list", "--count", `main..${worker.branch}`), "1");
	});

	it("goes on from a start that failed with the same key: the worker had no task until its worktree was there", async () => {
		const other = join(w.at.dir, "other");
		git(w.at.dir, "clone", "--quiet", w.at.origin, other);
		const place = await project("Retry", { folder: other });
		const h = await orchestrator(place, other);
		// A file where the worktrees' folder goes: git can't make it.
		await writeFile(`${other}.worktrees`, "in the way");
		refused(await start(h, "a"), /has no worktree/);
		const [row] = await rowsOf(h);
		assert.deepEqual([row!.started, row!.path], [false, ""]);
		const waiting = await read(h, "a", 0);
		assert.equal(waiting.kind === "read" && waiting.state, "unstarted");
		refused(await message(h, "a"), /not got its task yet/);
		assert.equal((await w.t.workers(context))[row!.session as SessionId], undefined, "no process of it ran");
		await rm(`${other}.worktrees`);
		assert.equal(started(await start(h, "a")).session, row!.session);
		const done = await read(h, "a");
		assert.equal(done.kind === "read" && done.answer, "The marker is committed.");
		assert.equal((await rowsOf(h)).length, 1);
		assert.equal(git(other, "status", "--porcelain"), "");
	});

	it("makes no second session for a start cut off before its session was known", async () => {
		const h = await orchestrator(await project("Cut off"));
		await w.t.host.root(async (ctx) => {
			const store = await ctx.get(WorkersStore, {});
			const digest = createHash("sha256").update("Do a.").digest("hex");
			const task = {
				...(await grantOf(h, ctx)),
				key: "a",
				name: "A",
				digest,
				machine: w.machine,
				repository: w.at.shop,
			};
			await store.begin(task, ctx);
			await assert.rejects(store.begin(task, ctx), /has a worker/);
		}, context);
		refused(await start(h, "a"), /was cut off/);
		assert.deepEqual(
			(await rowsOf(h)).map(({ session }) => session),
			[""],
		);
	});

	it(`has at most ${MAX_WORKERS} workers there at once`, async () => {
		const place = await project("Many");
		const h = await orchestrator(place);
		const seeded: WorkspaceId[] = [];
		await w.t.host.root(async (ctx) => {
			const [things, store] = [await ctx.get(Things, {}), await ctx.get(WorkersStore, {})];
			const by = { kind: "person", person: w.owner.person } as const;
			for (let n = 0; n < MAX_WORKERS; n++) {
				const args = { workspace: place.workspace, name: `W${n}`, input: { model: null, location: null }, by };
				const { workspace } = await makeWorkspace(things, SessionWorkspace, args, ctx);
				seeded.push(workspace);
				const row = await store.begin(
					{
						...(await grantOf(h, ctx)),
						key: `w${n}`,
						name: `W${n}`,
						digest: "",
						machine: w.machine,
						repository: w.at.shop,
					},
					ctx,
				);
				const none = { worktree: "", path: "", branch: "" };
				await store.update({ worker: row.worker, session: workspace, ...none, started: true }, ctx);
			}
		}, context);
		refused(await start(h, "more"), /8 workers are there already/);
		await w.as(async (ctx) => {
			const held = withTicks(await ctx.get(Workspace, { workspace: place.workspace }), "move")!;
			await held.archiveWorkspace({ workspace: seeded[0]!, archived: true }, ctx);
		});
		started(await start(h, "more"));
	});
});

describe("the role", () => {
	it("is off until a person gives it, one session's per project, and nobody else's workers can be reached", async () => {
		const place = await project("Roles");
		const [h, other] = [await sessionIn(place), await sessionIn(place)];
		refused(await start(h, "a"), /not its project's orchestrator/);
		await assert.rejects(
			agents(h, (workers, ctx) => workers.setRole({ on: true }, ctx)),
			/a person makes a session/,
		);
		assert.equal((await setRole(h.session)).kind, "on");
		const taken = await setRole(other.session);
		assert.equal(taken.kind === "refused" && taken.reason, "taken", JSON.stringify(taken));
		const worker = started(await start(h, "a"));
		// Another session: not through its own workers, nor through the orchestrator's.
		refused(await start(other, "a"), /not its project's orchestrator/);
		await assert.rejects(start(other, "b", undefined, h.session));
		await assert.rejects(
			w.as(async (ctx) =>
				(await ctx.get(SessionWorkers, { session: h.session })).start({ key: "p", name: "P", task: "P" }, ctx),
			),
			/only a session's own agents/,
		);
		// A worker is no orchestrator, and no orchestrator takes it over.
		const nested = await setRole(worker.session as SessionId);
		assert.equal(nested.kind === "refused" && nested.reason, "isWorker");
		// Held by a session that is archived, the role is free again.
		const archive = (workspace: WorkspaceId, archived: boolean) =>
			w.as(async (ctx) => {
				const held = withTicks(await ctx.get(Workspace, { workspace: place.workspace }), "move")!;
				await held.archiveWorkspace({ workspace, archived }, ctx);
			});
		await setRole(h.session, false);
		refused(await message(h, "a"), /not its project's orchestrator/);
		assert.equal((await setRole(h.session)).kind, "on");
		await archive(h.workspace, true);
		assert.equal((await setRole(other.session)).kind, "on");
		refused(await read(other, "a", 0), /started no worker for a/);
		refused(await message(other, "a"), /started no worker for a/);
	});

	it("is not given for a repository further up, when the session's worktree has lost its .git", async () => {
		const h = await o.sessionIn(await project("Lost"));
		const folder = madeAt(await create(w, h.session));
		const up = join(folder, "..");
		git(up, "init", "--quiet");
		try {
			await rm(join(folder, ".git"));
			const answer = await setRole(h.session);
			assert.deepEqual([answer.kind, answer.kind === "refused" && answer.reason], ["refused", "noRepository"]);
		} finally {
			await rm(join(up, ".git"), { recursive: true });
			git(w.at.shop, "worktree", "repair");
		}
	});

	it("is not given so through a link to that worktree either", async () => {
		const place = await project("Linked");
		const own = await o.sessionIn(place);
		const folder = madeAt(await create(w, own.session));
		// Pi keeps a folder by its real path; this one became a link after.
		const link = join(w.at.dir, "link");
		await mkdir(link);
		const h = await o.sessionIn(place, link);
		await rm(link, { recursive: true });
		await symlink(folder, link);
		const up = join(folder, "..");
		git(up, "init", "--quiet");
		try {
			await rm(join(folder, ".git"));
			const answer = await setRole(h.session);
			assert.deepEqual([answer.kind, answer.kind === "refused" && answer.reason], ["refused", "noRepository"]);
			assert.match(answer.kind === "refused" ? answer.detail : "", /it works in .*shop\.worktrees now/);
		} finally {
			await rm(join(up, ".git"), { recursive: true });
			git(w.at.shop, "worktree", "repair");
		}
		assert.equal((await setRole(h.session)).kind, "on", "whole again, by its real path");
		await rm(link);
	});

	it("needs a project, its switch on, and a person who may make sessions there", async () => {
		const reason = async (session: SessionId, who?: PagePerson) => {
			const answer = await setRole(session, true, who);
			return answer.kind === "refused" ? answer.reason : answer.kind;
		};
		assert.equal(await reason((await w.session()).session), "noProject");
		assert.equal(await reason((await sessionIn(await project("Off", { on: false }))).session), "switchOff");
		assert.equal(await reason((await sessionIn(await project("Hidden", { on: undefined }))).session), "switchOff");
		const outside = await project("Elsewhere");
		assert.equal(await reason((await sessionIn(outside, w.at.dir)).session), "noRepository");
		const h = await sessionIn(outside);
		const guest = await person(w.t, { name: "Bo", in: [h.workspace], role: "editor" }, context);
		assert.equal(await reason(h.session, guest), "mayNotMake");
		const looker = await person(w.t, { name: "Cy", in: [h.workspace], role: "viewer" }, context);
		await assert.rejects(setRole(h.session, true, looker), /no Configure/);
	});

	it("ends with what it was given on: the switch, the person's rights, the project", async () => {
		const place = await project("Ends");
		const h = await sessionIn(place);
		const bo = await person(w.t, { name: "Bo", in: [place.workspace, h.workspace], role: "editor" }, context);
		assert.equal((await setRole(h.session, true, bo)).kind, "on");
		const need = (on: boolean) =>
			w.as(async (ctx) => {
				const held = await ctx.get(PlaceKind.contract, { workspace: place.workspace, thing: place.place as never });
				await withTicks(held, "edit")!.setOn({ on }, ctx);
			});
		await need(false);
		refused(await start(h, "a"), /switch is not on/);
		await need(true);
		const boIs = (role: "editor" | "viewer", at: WorkspaceId) =>
			w.as(async (ctx) => {
				const held = withTicks(await ctx.get(Workspace, { workspace: at }), "share")!;
				await held.setRole({ party: { kind: "person", person: bo.person }, role }, ctx);
			});
		await boIs("viewer", place.workspace);
		refused(await start(h, "a"), /may no longer make sessions/);
		await boIs("editor", place.workspace);
		await boIs("viewer", h.workspace);
		refused(await start(h, "a"), /may no longer configure it/);
		await boIs("editor", h.workspace);
		const elsewhere = await project("Ends elsewhere");
		await w.as(async (ctx) => {
			const held = withTicks(await ctx.get(Workspace, { workspace: place.workspace }), "move")!;
			await held.moveWorkspace({ workspace: h.workspace, to: elsewhere.workspace }, ctx);
		});
		refused(await start(h, "a"), /no longer in the project .* its role ended/);
		await w.as(async (ctx) => {
			const held = withTicks(await ctx.get(Workspace, { workspace: elsewhere.workspace }), "move")!;
			await held.moveWorkspace({ workspace: h.workspace, to: place.workspace }, ctx);
		});
		refused(await start(h, "a"), /not its project's orchestrator/);
		assert.deepEqual(await rowsOf(h), [], "nothing was made meanwhile");
	});

	it("taken back while a worker starts: the worker gets no task", async () => {
		const h = await orchestrator(await project("Taken back"));
		const starting = start(h, "a");
		for (let tries = 0; (await rowsOf(h)).length === 0 && tries < 400; tries++)
			await new Promise((next) => setTimeout(next, 10));
		await setRole(h.session, false);
		refused(await starting, /not its project's orchestrator|role was turned off/);
		const [row] = await rowsOf(h);
		assert.equal(row!.started, false);
	});
});

describe("a worker", () => {
	it("gets no message while its gate does not hold it to its own worktree, and says so when read", async () => {
		const h = await orchestrator(await project("Changed"));
		const worker = started(await start(h, "a"));
		await read(h, "a");
		git(worker.path, "switch", "--quiet", "-c", "elsewhere");
		refused(await message(h, "a"), /not held to its worktree, so nothing was sent: .* is on elsewhere/);
		const now = await read(h, "a");
		assert.match(now.kind === "read" ? now.amiss : "", /is on elsewhere/);
		git(worker.path, "switch", "--quiet", worker.branch);
		assert.equal((await message(h, "a", "c2")).kind, "sent");
	});

	it("moved to another repository before its task gets no worktree there", async () => {
		const third = join(w.at.dir, "third");
		git(w.at.dir, "clone", "--quiet", w.at.origin, third);
		const fourth = join(w.at.dir, "fourth");
		git(w.at.dir, "clone", "--quiet", w.at.origin, fourth);
		const h = await orchestrator(await project("Moved", { folder: third }), third);
		await writeFile(`${third}.worktrees`, "in the way");
		refused(await start(h, "a"), /has no worktree/);
		await rm(`${third}.worktrees`);
		const [row] = await rowsOf(h);
		const there = { machine: w.machine, folder: fourth } as Location;
		await moveSession(w.t.host, row!.session as SessionId, there, context);
		refused(await start(h, "a"), /works in .*fourth now/);
		assert.deepEqual([trees(third), trees(fourth)], [1, 1]);
	});
});

it("a session without the role works as before: a person's Create, and nothing by itself", async () => {
	const place = await project("Manual");
	await orchestrator(place);
	const h = await sessionIn(place);
	assertBlocked(await call(h, "bash", { command: "echo x > marker" }), /not a worktree made for this session/);
	const folder = madeAt(await create(w, h.session));
	assert.equal((await call(h, "bash", { command: "echo x > marker" })).isError, false);
	const own = await w.as(async (ctx) => {
		const held = await ctx.get(SessionWorktree, { session: h.session });
		return held.own({ at: { machine: w.machine, folder } as never }, ctx);
	});
	assert.equal(own?.session, h.session);
	assert.equal(sessionOf(h.workspace), h.session);
});

it("an orchestrator removed for good takes its role and list along; its workers and their worktrees stay", async () => {
	const place = await project("Removed");
	const h = await orchestrator(place);
	const worker = started(await start(h, "a"));
	await read(h, "a");
	await w.as(async (ctx) => {
		const held = withTicks(await ctx.get(Workspace, { workspace: place.workspace }), "move")!;
		await held.archiveWorkspace({ workspace: h.workspace, archived: true }, ctx);
		await held.removeWorkspace({ workspace: h.workspace }, ctx);
	});
	for (let tries = 0; (await rowsOf(h)).length > 0 && tries < 200; tries++)
		await new Promise((next) => setTimeout(next, 25));
	assert.deepEqual(await rowsOf(h), []);
	assert.equal(await parentOf(worker.session), place.workspace);
	assert.equal(git(worker.path, "branch", "--show-current"), worker.branch);
});

it("after the server restarts a key still has its worker, its task once, and the role still holds", async () => {
	const h = await orchestrator(await project("Restart"));
	const worker = started(await start(h, "a"));
	await read(h, "a");
	const before = trees();
	// As if the server had stopped after the task was sent and before that was written down.
	const [row] = await rowsOf(h);
	const { worktree, session, path, branch } = row!;
	await w.t.host.root(async (ctx) => {
		const unsaid = { worker: row!.worker, worktree, session, path, branch, started: false };
		await (await ctx.get(WorkersStore, {})).update(unsaid, ctx);
	}, context);
	const answers = await o.answersOf(worker.session);
	await h.close(context);
	const next = await w.t.restart(context);
	try {
		const link = await next.client({ kind: "worker", session: h.session }, context);
		const [again, other] = await link.root(async (ctx) => {
			const workers = await ctx.get(SessionWorkers, { session: h.session });
			const ask = (key: string) => workers.start({ key, name: key, task: `Do ${key}.` }, ctx);
			return [await ask("a"), await ask("b")];
		}, context);
		assert.equal(again!.kind === "started" && !again!.again && again!.worker.session, worker.session);
		await new Promise((settle) => setTimeout(settle, 1500));
		assert.equal(await o.answersOf(worker.session, next.host), answers, "the task sent again was placed once");
		assert.equal(git(w.at.shop, "rev-list", "--count", `main..${worker.branch}`), "1");
		assert.notEqual(started(other!).session, worker.session);
		assert.equal(trees(), before + 1);
	} finally {
		await next.close(context);
	}
});
