// Metro on a real server with real git, the forge a stand-in: which sessions are lines, what a look costs, when a line
// is read again, that nothing at all is written, and that a question comes and goes live.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	epochNow,
	Question,
	type Reference,
	Request,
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
	type TestServer,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { SessionLifecycle } from "../lifecycle-contract.ts";
import type { Line, MetroMap, MetroRead } from "../metro-contract.ts";
import { OpeningStore } from "../openings.ts";
import { withGit } from "./between.ts";
import { type ForgeWorld, forgeWorld, pullOf } from "./forge-world.ts";
import { agentIs, lineOf, type Made, type Metro, openMetro, reviewed, times, working } from "./metro-world.ts";
import { orchestration, refused } from "./orchestration.ts";
import { commit, git, mainState } from "./repositories.ts";
import { attach, madeAt, type Placed, type World, world } from "./world.ts";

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

const open = async (place: Placed, who: PagePerson = w.owner, t: TestServer = w.t): Promise<Metro> => {
	const metro = await openMetro(t, who, place.workspace);
	opened.push(metro);
	return metro;
};
const place = (name: string) => w.project(name, { on: true });
/** An open pull request of each, checked and approved. */
const approved = (made: readonly Made[]) =>
	forge.set({
		pulls: made.map(({ branch, head }, i) => pullOf(i + 1, branch, head, { user: { login: "ann" } })),
		checks: ["success"],
		// The stand-in gives every pull request the same ones: each has its own account's.
		reviews: made.map(({ head }, i) => ({ ...reviewed(head), user: { login: `bo-${i}` } })),
	});
const kinds = ({ waits }: Line) => waits.map(({ kind }) => kind);

describe("the lines", () => {
	it("8: are the sessions with a worktree, and a worker before it has one", async () => {
		const at = await place("Lines");
		const [a, b] = [await working(w, at, "lines-a"), await working(w, at)];
		const none = await w.session();
		await w.moveTo(at, none);
		const metro = await open(at);
		const map = await metro.settled();
		assert.deepEqual(new Set(map.lines.map(({ session }) => session)), new Set([a.session, b.session]));
		assert.deepEqual(lineOf(map, a)?.stations.commits, { kind: "some", count: 1 });
		assert.deepEqual(lineOf(map, b)?.stations.commits, { kind: "notYet" });
		assert.deepEqual([map.more, map.asks, map.unsure], [0, "known", 0]);

		// A worker whose worktree can't be made: a file is where its folder goes.
		const shop = join(w.at.dir, "blocked");
		git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
		await writeFile(`${shop}.worktrees`, "in the way");
		const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
		const provider = await testModelProvider(w.t, { workspace: pi, by: w.owner }, context);
		const model = { provider, model: "faux-1", thinking: "off" } as ModelChoice;
		const { orchestrator, project, start } = orchestration(() => w);
		const theirs = await project("Workers", model, { folder: shop });
		const h = await orchestrator(theirs, shop);
		refused(await start(h, "a"), /has no worktree/);
		const [line, ...more] = (await (await open(theirs)).settled()).lines;
		assert.deepEqual(more, [], "the orchestrator has no worktree of its own");
		assert.deepEqual(
			[line?.stations.copy.kind, line?.agent, line?.worker, line?.worktree, line?.says],
			["notYet", "unstarted", true, null, "unstarted"],
		);
	});

	it("appear when a person has the worktree made, without a look", async () => {
		const at = await place("Appears");
		const metro = await open(at);
		assert.deepEqual((await metro.settled()).lines, []);
		const a = await working(w, at);
		await metro.until((map) => lineOf(map, a) !== undefined, "the new line");
	});

	it("9: are none once the worktree was removed; one whose folder was deleted by hand is broken", async () => {
		const at = await place("Gone");
		const [a, b] = [await working(w, at), await working(w, at)];
		const metro = await open(at);
		assert.equal((await metro.settled()).lines.length, 2);
		const said = await w.as(async (ctx) => {
			const held = await ctx.get(SessionLifecycle, { session: a.session });
			const answer = await held.inspect({ worktree: a.worktree }, ctx);
			assert.ok(answer.kind === "removable", JSON.stringify(answer));
			return held.remove({ worktree: a.worktree, seal: answer.seal, ignoredToo: false }, ctx);
		});
		assert.equal(said.kind, "removed");
		const left = await metro.until(({ lines }) => lines.length === 1, "the removed one gone");
		assert.deepEqual([left.lines[0]?.session, left.more], [b.session, 0]);
		// Without the claim it is nobody's, and with it again it is back.
		const gitFolder = git(b.folder, "rev-parse", "--absolute-git-dir");
		const lock = readFileSync(join(gitFolder, "locked"), "utf8").trim();
		git(w.at.shop, "worktree", "unlock", b.folder);
		await agentIs(w, b, "none");
		await metro.until(({ lines }) => lines.length === 0, "one without its claim gone");
		git(w.at.shop, "worktree", "lock", "--reason", lock, b.folder);
		await agentIs(w, b, "none");
		await metro.until(({ lines }) => lines.length === 1, "there again");
		await rename(b.folder, `${b.folder}.away`);
		await wait(5100);
		await metro.look(true);
		const broken = await metro.until(({ lines }) => lines[0]?.stations.copy.kind === "broken", "the broken one");
		assert.deepEqual([kinds(broken.lines[0]!), broken.lines[0]?.stations.pull.kind], [["broken"], "unknown"]);
		await rename(`${b.folder}.away`, b.folder);
	});

	it("10: of an attached branch, which has no base on record, have their commits counted", async () => {
		const at = await place("Attached");
		git(w.at.shop, "branch", "feature/attached", "main");
		const h = await w.session();
		await w.moveTo(at, h);
		const folder = madeAt(await attach(w, h.session, "feature/attached"));
		for (const name of ["one", "two"]) await commit(folder, name);
		const [line] = (await (await open(at)).settled()).lines;
		assert.deepEqual([line?.branch, line?.stations.commits], ["feature/attached", { kind: "some", count: 2 }]);
	});

	it("that share a file say so on both sides", async () => {
		const at = await place("Shares");
		const made = [await working(w, at, "shared"), await working(w, at, "shared"), await working(w, at, "alone")];
		await commit(made[1]!.folder, "shared", "otherwise");
		const map = await (await open(at)).settled();
		const [a, b, c] = made.map((each) => lineOf(map, each)?.shared);
		assert.deepEqual(a, {
			kind: "read",
			with: [{ session: made[1]!.session, files: ["shared"], more: 0 }],
			unread: 0,
		});
		assert.deepEqual(b?.kind === "read" && b.with.map(({ session }) => session), [made[0]!.session]);
		assert.deepEqual(c, { kind: "read", with: [], unread: 0 });
	});
});

/** Every file below `folder` with its content and mode, and when each folder last got or lost an entry. */
function whole(folder: string): string {
	const hash = createHash("sha256");
	const walk = (at: string) => {
		for (const name of readdirSync(at).sort()) {
			const path = join(at, name);
			const stat = statSync(path, { throwIfNoEntry: false });
			if (stat?.isDirectory()) {
				hash.update(`${path}\0${stat.mtimeMs}\0`);
				walk(path);
			} else hash.update(`${path}\0${stat?.mode}\0`).update(stat === undefined ? "" : readFileSync(path));
		}
	};
	walk(folder);
	return hash.digest("hex");
}

describe("a look", () => {
	it("11, 12: writes nothing, settles no opening, and asks with commands that only read", async () => {
		const at = await place("Reads");
		const [a, b, c] = [await working(w, at, "reads-a"), await working(w, at, "reads-b"), await working(w, at)];
		await writeFile(join(c.folder, "new"), "x");
		await approved([a, b]);
		// One the forge shows by now, though its answer was lost.
		const key = { place: "github.com/acme/shop", branch: a.branch };
		const { worktree, session } = a;
		const openings = <T>(act: (store: Reference<typeof OpeningStore>, ctx: Ctx) => Promise<T>) =>
			w.t.host.root(async (ctx) => act(await ctx.get(OpeningStore, {}), ctx), context);
		await openings((store, ctx) =>
			store.begin(
				{ ...key, base: "main", commit: a.head, worktree, session, at: epochNow(), after: "", seen: 0 },
				ctx,
			),
		);
		const row = await openings((store, ctx) => store.of(key, ctx));
		assert.equal(row?.pending, true);
		const main = mainState(w.at.shop);
		const files = () => [w.at.shop, w.at.origin, a.folder, b.folder, c.folder].map(whole);
		const was = files();
		const { answer: map, commands } = await withGit(w.at.dir, "", async () => (await open(at)).settled());
		assert.deepEqual(files(), was);
		assert.deepEqual(mainState(w.at.shop), main);
		assert.deepEqual(await openings((store, ctx) => store.of(key, ctx)), row);
		assert.deepEqual(lineOf(map, a)?.stations.pull.kind, "open");
		assert.deepEqual(kinds(lineOf(map, a)!), ["merge"]);
		assert.deepEqual(
			[lineOf(map, c)?.tree.kind === "read" && lineOf(map, c)?.tree],
			[{ kind: "read", commit: c.head, uncommitted: 1 }],
		);
		const calls = await forge.calls();
		assert.ok(calls.length >= 11, "it did ask");
		for (const each of calls) {
			assert.ok(!each.includes("POST") && !each.includes("PUT") && !each.includes("PATCH"), each.join(" "));
			assert.notEqual(each[0], "ssh", "nothing is asked of origin itself");
		}
		const asked = new Set(
			commands.map((line) => line.replace("--no-pager ", "").replace("--no-optional-locks ", "").split(" ")[0]),
		);
		// `-C`: the forge's stand-in, which looks a branch up in its own repository.
		const READ = [
			"-C",
			"cat-file",
			"diff-tree",
			"merge-base",
			"remote",
			"rev-list",
			"rev-parse",
			"status",
			"symbolic-ref",
			"worktree",
		];
		assert.deepEqual(
			[...asked].filter((each) => !READ.includes(each!)),
			[],
		);
		for (const line of commands) {
			if (line.startsWith("worktree")) assert.equal(line, "worktree list --porcelain");
			if (line.startsWith("remote")) assert.match(line, /^remote get-url /);
			if (line.includes("status")) assert.match(line, /^--no-optional-locks status /);
		}
	});

	it("13: a hundred times over reads nothing again, and two persons share one reading", async () => {
		const at = await place("Shared readings");
		const made = [await working(w, at, "twice-a"), await working(w, at, "twice-b")];
		await approved(made);
		const bo = await person(w.t, { name: "Bo", in: [at.workspace], role: "editor" }, context);
		const { commands } = await withGit(w.at.dir, "", async () => {
			const both = await Promise.all([open(at), open(at, bo)]);
			const [one, two] = await Promise.all(both.map((metro) => metro.settled()));
			assert.deepEqual(one, two);
		});
		for (const { head, branch } of made) {
			assert.equal(times(commands, `rev-list --count ${head}`), 1);
			// Before it is called approved, once more after its reviews.
			assert.equal(times(await forge.calls(), `head=acme:${branch}`), 2);
			assert.equal(
				times(await forge.calls(), `/${made.indexOf(made.find((each) => each.head === head)!) + 1}/reviews`),
				1,
			);
		}
		assert.equal(times(commands, "worktree list"), 1, "once for the repository");
		const before = (await forge.calls()).length;
		const again = await withGit(w.at.dir, "", async () => {
			for (let i = 0; i < 100; i++) await opened[0]!.look();
			await opened[1]!.look();
			await wait(1000);
			await opened[0]!.settled();
		});
		assert.deepEqual(again.commands, [""]);
		assert.equal((await forge.calls()).length, before);
	});

	it("14: happens by itself for one line, once its agent stops, and not for the others", async () => {
		const at = await place("Stops");
		const [a, b] = [await working(w, at, "stops-a"), await working(w, at, "stops-b")];
		await approved([a, b]);
		const metro = await open(at);
		assert.deepEqual((await metro.settled()).lines.map(kinds), [["merge"], ["merge"]]);
		const from = metro.told().length;
		await approved([a, b]);
		const { commands } = await withGit(w.at.dir, "", async () => {
			await agentIs(w, a, "working");
			await metro.until((map) => lineOf(map, a)?.agent === "working", "the agent at work");
			await writeFile(join(a.folder, "left"), "x");
			await agentIs(w, a, "none");
			await metro.until(
				(map) => lineOf(map, a)?.stations.checks.kind === "old",
				"the line of the agent that stopped",
			);
			await metro.settled();
		});
		assert.equal(times(commands, `rev-list --count ${a.head}`), 1);
		assert.equal(times(commands, `rev-list --count ${b.head}`), 0);
		const calls = await forge.calls();
		// Its reviews once, and the list before and after them, as it is approved.
		assert.deepEqual([times(calls, `head=acme:${a.branch}`), times(calls, `head=acme:${b.branch}`)], [2, 0]);
		assert.deepEqual([times(calls, "/1/reviews"), times(calls, "/2/reviews")], [1, 0]);
		// From the moment it worked, nothing said any more that it can be merged: not with the agent at rest, either.
		const maps = metro.told(from).map((each) => JSON.parse(each) as MetroRead);
		const first = maps.findIndex((map) => lineOf(map, a)?.agent === "working");
		assert.ok(first >= 0);
		for (const map of maps.slice(first)) assert.deepEqual(kinds(lineOf(map, a)!), []);
	});

	it("also after a turn too short for anybody to have seen it at work", async () => {
		const at = await place("Short turns");
		const a = await working(w, at, "short");
		await approved([a]);
		const metro = await open(at);
		assert.deepEqual((await metro.settled()).lines.map(kinds), [["merge"]]);
		await writeFile(join(a.folder, "left"), "x");
		await agentIs(w, a, "none");
		await metro.until((map) => lineOf(map, a)?.stations.checks.kind === "old", "what it left");
	});

	it("sees a pull request as soon as it was sent from the pane", async () => {
		const at = await place("Sends");
		const a = await working(w, at, "sent");
		const metro = await open(at);
		assert.equal(lineOf(await metro.settled(), a)?.stations.pull.kind, "notYet");
		await w.as(async (ctx) => {
			const held = await ctx.get(SessionLifecycle, { session: a.session });
			const words = { worktree: a.worktree, title: "Sent", body: "", base: "" };
			await held.draft(words, ctx);
			await metro.look();
			await metro.until((map) => kinds(lineOf(map, a)!).includes("send"), "the draft");
			const answer = await held.preview(words, ctx);
			assert.ok(answer.kind === "plan", JSON.stringify(answer));
			assert.equal((await held.open({ worktree: a.worktree, seal: answer.plan.seal }, ctx)).kind, "open");
		});
		const map = await metro.until((now) => lineOf(now, a)?.stations.pull.kind === "open", "the pull request");
		assert.deepEqual(kinds(lineOf(map, a)!), []);
	});
});

describe("a question", () => {
	const roleAt = (workspace: WorkspaceId, who: PagePerson, role: "participant" | "viewer") =>
		w.as(async (ctx) => {
			const held = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
			await held.setRole({ party: { kind: "person", person: who.person }, role }, ctx);
		});
	const ask = ({ session }: Made, question: string) =>
		agentAsks(w.t.host, session, Question, { input: { question }, why: "To go on" }, context);

	it("brings its line onto a map with more than it shows; the last active come next, the rest is counted", async () => {
		const at = await place("Many");
		const made: Made[] = [];
		for (let i = 0; i < 18; i++) made.push(await working(w, at));
		const metro = await open(at);
		const shown = (map: MetroRead) => new Set(map.lines.map(({ session }) => session));
		const last = (count: number) => made.slice(-count).map(({ session }) => session);
		const map = await metro.settled();
		assert.deepEqual([shown(map), map.more, map.unsure], [new Set(last(16)), 2, 2]);
		await ask(made[0]!, "Am I seen?");
		const now = await metro.until((each) => each.lines.some(({ waits }) => waits.length > 0), "the question");
		assert.deepEqual([shown(now), now.more], [new Set([made[0]!.session, ...last(15)]), 2]);
		assert.equal(now.lines[0]?.session, made[0]!.session);
	});

	it("15: shows with its words to who may answer it, goes when it is answered, and with the role, live", async () => {
		const at = await place("Asks");
		const [a, b] = [await working(w, at), await working(w, at)];
		const bo = await person(w.t, { name: "Bo", in: [at.workspace], role: "participant" }, context);
		const [mine, his] = [await open(at), await open(at, bo)];
		await Promise.all([mine.settled(), his.settled()]);
		const request = await ask(a, "Which fonts?");
		const isAsked = (map: MetroRead, of: Made) => kinds(lineOf(map, of)!).includes("asked");
		for (const metro of [mine, his]) {
			const map = await metro.until((now) => isAsked(now, a), "the question");
			const { waits, turn: whose } = lineOf(map, a)!;
			assert.deepEqual(waits, [{ kind: "asked", at: waits[0]!.at, request, question: true, text: "Which fonts?" }]);
			assert.deepEqual([whose, map.lines[0]?.session, isAsked(map, b)], ["you", a.session, false]);
		}
		// He may answer, and has no right to what is in the worktree.
		assert.deepEqual(lineOf(await his.settled(), a)?.stations.copy, {
			kind: "unknown",
			reason: "noRight",
			detail: "",
		});
		await w.as(async (ctx) =>
			withTicks(await ctx.get(Request, { request }), "respond")!.answer({ answer: { text: "Both" } }, ctx),
		);
		for (const metro of [mine, his]) await metro.until((now) => !isAsked(now, a), "answered");

		await ask(b, "And the colours?");
		await his.until((now) => isAsked(now, b), "the second question");
		await roleAt(at.workspace, bo, "viewer");
		await his.until((now) => !isAsked(now, b), "gone with the role");
		assert.ok(!JSON.stringify(his.now()).includes("colours"));
		await mine.until((now) => isAsked(now, b), "still there for the owner");
	});
});

it("counts what an agent without a line asks, as an orchestrator does, and nothing of a session one can't see", async () => {
	const at = await place("No line");
	const h = await w.session();
	await w.moveTo(at, h);
	const ask = (session: Made["session"], question: string) =>
		agentAsks(w.t.host, session, Question, { input: { question }, why: "To go on" }, context);
	const metro = await open(at);
	assert.equal((await metro.settled()).unplaced, 0);
	const request = await ask(h.session, "May I start?");
	const map = await metro.until((now) => now.unplaced === 1, "the question");
	assert.deepEqual([map.lines, map.asks, map.unsure], [[], "known", 0]);
	assert.ok(!JSON.stringify(map).includes("May I start?"));
	// It gets a worktree, and with that a line.
	const made = await working(w, at, undefined, h);
	const now = await metro.until((each) => lineOf(each, made)?.waits[0]?.kind === "asked", "its line");
	assert.equal(now.unplaced, 0);
	await w.as(async (ctx) =>
		withTicks(await ctx.get(Request, { request }), "respond")!.answer({ answer: { text: "Yes" } }, ctx),
	);
	await metro.until((each) => each.unplaced === 0 && lineOf(each, made)?.waits.length === 0, "answered");
});

it("16: after a restart it is read anew, and then the same", async () => {
	const at = await place("Restart");
	const made = [await working(w, at, "again-a"), await working(w, at, "again-b")];
	await approved(made);
	const metro = await open(at);
	const timeless = (map: MetroRead) => JSON.parse(JSON.stringify(map, (key, value) => (/At$/.test(key) ? 0 : value)));
	const was = timeless(await metro.settled());
	await metro.close();
	opened.splice(0);
	for (const { h } of made) await h.close(context);
	const next = await w.t.restart(context);
	try {
		const anew = await open(at, w.owner, next);
		assert.deepEqual(timeless(await anew.settled()), was);
		// What it began with: nothing kept from before is shown as read.
		const first = JSON.parse(anew.told()[0]!) as MetroMap;
		if (first.kind === "read")
			for (const line of first.lines) assert.deepEqual([line.stations.copy.kind, line.gitAt], ["reading", null]);
		await anew.close();
		opened.splice(0);
	} finally {
		await next.close(context);
	}
	await rm(join(w.at.dir, "blocked.worktrees"), { force: true });
});
