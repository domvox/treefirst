// Who sees what of Metro, on a real server: nothing of a session a person has no role in, not even that there is one;
// nothing of git or the forge without both rights, before, during and after a reading; and no agent and no outsider.

import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	Question,
	type SessionId,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	agentAsks,
	type PagePerson,
	person,
	type TestHarness,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { type MetroRead, ProjectMetro, STATIONS } from "../metro-contract.ts";
import { amid, withGit } from "./between.ts";
import { type ForgeWorld, forgeWorld, pullOf } from "./forge-world.ts";
import { lineOf, type Made, type Metro, openMetro, reviewed, working } from "./metro-world.ts";
import { orchestration, started } from "./orchestration.ts";
import { commit } from "./repositories.ts";
import { helper } from "./rights.ts";
import { type Placed, type World, world } from "./world.ts";

let w: World;
let forge: ForgeWorld;
before(async () => {
	w = await world();
	forge = await forgeWorld(w.at);
});
after(() => w?.close());
beforeEach(() => forge.set({}));
const opened: Metro[] = [];
afterEach(async () => {
	for (const metro of opened.splice(0)) await metro.close();
});
const open = async (at: Placed, who: PagePerson = w.owner): Promise<Metro> => {
	const metro = await openMetro(w.t, who, at.workspace);
	opened.push(metro);
	return metro;
};
const place = (name: string) => w.project(name, { on: true });
/** The place as something a person can be given a role in beside a session (`helper`). */
const asIn = ({ workspace }: Placed) => ({ workspace }) as unknown as TestHarness;

/** `act` on workspace `at` as the owner, with tick `tick`. */
const on = async (
	at: WorkspaceId,
	act: (held: Awaited<ReturnType<typeof heldAt>>, ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>,
) => w.as(async (ctx) => act(await heldAt(at, ctx), ctx));
const heldAt = (workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) => ctx.get(Workspace, { workspace });
const hide = (at: WorkspaceId) => on(at, (held, ctx) => withTicks(held, "share")!.setPrivate({ private: true }, ctx));
const name = (at: WorkspaceId, to: string) =>
	on(at, (held, ctx) => withTicks(held, "rename")!.setName({ name: to }, ctx));
const archive = (at: WorkspaceId, from: WorkspaceId) =>
	on(from, (held, ctx) => withTicks(held, "move")!.archiveWorkspace({ workspace: at, archived: true }, ctx));

describe("a session the person has no role in", () => {
	it("17: is not in the map in any way, when it is made, asks, shares a file or is archived", async () => {
		const at = await place("Hidden");
		const a = await working(w, at, "seen");
		const bo = await person(w.t, { name: "Bo", in: [at.workspace], role: "editor" }, context);
		const metro = await open(at, bo);
		const timeless = (map: unknown) => JSON.stringify(map, (key, value) => (/At$/.test(key) ? 0 : value));
		const was = timeless(await metro.settled());
		// Private before it gets here: at no moment one he may see.
		const h = await w.session();
		await hide(h.workspace);
		await name(h.workspace, "Secret plans");
		await w.moveTo(at, h);
		const b: Made = await working(w, at, "seen", h);
		await commit(b.folder, "only-secret");
		await commit(b.folder, "seen", "otherwise");
		const mine = await open(at);
		const theirs = lineOf(await mine.settled(), a)?.shared;
		assert.deepEqual(theirs?.kind === "read" && theirs.with[0]?.files, ["seen"], "the owner is told of both");
		await agentAsks(w.t.host, b.session, Question, { input: { question: "May I?" }, why: "Secret" }, context);
		await mine.until((map) => lineOf(map, b)!.waits.length > 0, "the question");
		await metro.look(true);
		await wait(500);
		assert.equal(timeless(await metro.settled()), was);
		await archive(h.workspace, at.workspace);
		await mine.until((map) => lineOf(map, b) === undefined, "archived");
		assert.equal(timeless(await metro.settled()), was);
		for (const said of metro.told())
			for (const word of [b.session, b.worktree, b.branch, "Secret", "secret", "May I?"])
				assert.ok(!said.includes(word), `${word} in ${said}`);
		for (const said of metro.told().map((each) => JSON.parse(each)))
			if (said.kind === "read") assert.deepEqual([said.lines.length, said.more, said.unplaced], [1, 0, 0]);
	});

	it("20: is not told of by its orchestrator's list, either", async () => {
		const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
		const provider = await testModelProvider(w.t, { workspace: pi, by: w.owner }, context);
		const { orchestrator, project, read, start } = orchestration(() => w);
		const at = await project("Orchestrated", { provider, model: "faux-1", thinking: "off" } as ModelChoice);
		const h = await orchestrator(at);
		const [a, b] = [started(await start(h, "open")), started(await start(h, "secret"))];
		await Promise.all([read(h, "open"), read(h, "secret")]);
		await hide(b.session as unknown as WorkspaceId);
		const bo = await person(w.t, { name: "Bo", in: [at.workspace], role: "editor" }, context);
		const metro = await open(at, bo);
		const map = await metro.settled();
		assert.deepEqual(
			map.lines.map(({ session, worker }) => [session as string, worker]),
			[[a.session, true]],
		);
		assert.deepEqual([map.more, map.unsure], [0, 0]);
		for (const said of metro.told())
			for (const word of [b.session, b.branch, b.name]) assert.ok(!said.includes(word), word);
		assert.equal((await (await open(at)).settled()).lines.length, 2, "the owner sees both");
	});

	it("21: was moved out of the project, archived, or taken from the person: it is gone by itself", async () => {
		const [at, other] = [await place("Leaves"), await place("Elsewhere")];
		const made = [await working(w, at), await working(w, at), await working(w, at)];
		const [a, b, c] = made as [Made, Made, Made];
		const bo = await person(w.t, { name: "Bo", in: [at.workspace], role: "editor" }, context);
		const metro = await open(at, bo);
		assert.equal((await metro.settled()).lines.length, 3);
		await on(at.workspace, (held, ctx) =>
			withTicks(held, "move")!.moveWorkspace({ workspace: a.h.workspace, to: other.workspace }, ctx),
		);
		await metro.until((map) => lineOf(map, a) === undefined, "moved");
		await archive(b.h.workspace, at.workspace);
		await metro.until((map) => lineOf(map, b) === undefined, "archived");
		await hide(c.h.workspace);
		const left = await metro.until((map) => lineOf(map, c) === undefined, "taken away");
		assert.deepEqual([left.lines, left.more, left.unsure], [[], 0, 0]);
	});
});

/** Everything of `line` that git and the forge said is not known for want of a right; name, branch and state stay. */
function withheld(map: MetroRead, of: Made): void {
	const line = lineOf(map, of)!;
	for (const at of STATIONS)
		assert.deepEqual(line.stations[at], { kind: "unknown", reason: "noRight", detail: "" }, `${at}`);
	assert.deepEqual([line.tree.kind, line.shared.kind, line.host], ["unknown", "unknown", ""]);
	assert.deepEqual([line.gitAt, line.forgeAt, line.waits, line.busy], [null, null, [], false]);
	assert.deepEqual([line.branch, line.name, line.agent], [of.branch, "Agent", "idle"]);
	assert.ok(!JSON.stringify(map).includes(of.head));
}

describe("without Configure on the agents, or Use of the machine", () => {
	for (const right of ["configure", "use"] as const) {
		const ready = async (what: string) => {
			const at = await place(`${what} ${right}`);
			const a = await working(w, at, `${what}-${right}`);
			await forge.set({
				pulls: [pullOf(1, a.branch, a.head, { user: { login: "ann" } })],
				checks: ["success"],
				reviews: [reviewed(a.head)],
			});
			return { at, a, ...(await helper(w, a.h, [asIn(at)])) };
		};

		it(`18: ${right} missing from the start, nothing is read`, async () => {
			const { at, a, who, lose } = await ready("Before");
			await lose(right);
			const { answer, commands } = await withGit(w.at.dir, "", async () => {
				const metro = await open(at, who);
				await metro.look(true);
				await wait(500);
				return metro.settled();
			});
			withheld(answer, a);
			assert.deepEqual([commands, await forge.calls()], [[""], []]);
		});

		it(`18: ${right} lost while it is read, nothing of it is told`, async () => {
			const { at, a, who, lose } = await ready("During");
			let metro: Metro | undefined;
			await amid(
				w.at.dir,
				"before",
				"rev-list",
				() => lose(right),
				async () => {
					metro = await open(at, who);
					await metro.until((map) => lineOf(map, a)?.stations.copy.kind === "unknown", "withheld");
				},
			);
			await wait(500);
			withheld(await metro!.settled(), a);
			for (const said of metro!.told()) assert.ok(!said.includes(a.head), said);
		});

		it(`18: ${right} lost after it was told, all of it goes at the next look`, async () => {
			const { at, a, who, lose } = await ready("After");
			const metro = await open(at, who);
			assert.deepEqual(lineOf(await metro.settled(), a)?.waits[0]?.kind, "merge");
			await lose(right);
			await metro.look();
			withheld(await metro.until((map) => lineOf(map, a)?.says === "noRight", "withheld"), a);
		});
	}

	it("of one line, the others name nothing they share with it", async () => {
		const at = await place("Shared");
		const [a, b] = [await working(w, at, "shared-one"), await working(w, at, "shared-one")];
		await commit(b.folder, "shared-one", "otherwise");
		const { who, lose } = await helper(w, b.h, [asIn(at)]);
		const metro = await open(at, who);
		const before = lineOf(await metro.settled(), a)?.shared;
		assert.deepEqual(before?.kind === "read" && before.with.map(({ session }) => session), [b.session]);
		await lose("configure");
		await metro.look();
		const map = await metro.until((now) => lineOf(now, b)?.says === "noRight", "withheld");
		assert.deepEqual(lineOf(map, a)?.shared, { kind: "read", with: [], unread: 1 });
	});
});

it("19: an agent and an outsider are not let in", async () => {
	const at = await place("Closed");
	const a = await working(w, at);
	// Present in the project, even as its Editor, an agent holds no person's map.
	await on(at.workspace, (held, ctx) =>
		withTicks(held, "share")!.setRole({ party: { kind: "agent", session: a.session }, role: "editor" }, ctx),
	);
	const cy = await person(w.t, { name: "Cy", in: [], role: "viewer" }, context);
	const ask = (ctx: Ctx<PiRoamPrincipal>) => ctx.get(ProjectMetro, { project: at.workspace }, { readyTimeout: 5000 });
	await assert.rejects(a.h.host.root(ask, context), /not present/);
	await assert.rejects(w.as(ask, cy), /not present/);
	// One of the session alone is not one of the project.
	const di = await person(w.t, { name: "Di", in: [a.h.workspace], role: "editor" }, context);
	await assert.rejects(w.as(ask, di), /not present/);
	const agent = await w.t.client({ kind: "worker", session: a.session as SessionId }, context);
	await assert.rejects(agent.root(ask, context), /not present/);
	await agent.close(context);
});
