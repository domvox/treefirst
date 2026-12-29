// The Reviewer's own question on Metro, both features on: it waits for the person who turned the reviewer on, at the line
// of the worker it is about, and for nobody else; and where no line shows it, it is still never said that nothing waits.

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	epochNow,
	Question,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { raiseAsServer, Things } from "@earendil-works/pi-roam/v1/server";
import { type PagePerson, person } from "@earendil-works/pi-roam/v1/testing";
import type { MetroRead } from "../metro-contract.ts";
import { ReviewsStore } from "../reviews-store.ts";
import { type Metro, openMetro } from "./metro-world.ts";
import { commit, git } from "./repositories.ts";
import { approves, finds, type R, reviewing } from "./reviewing.ts";
import type { Placed } from "./world.ts";

let r: R;
before(async () => {
	r = await reviewing();
});
after(() => r?.close());
const opened: Metro[] = [];
afterEach(async () => {
	for (const metro of opened.splice(0)) await metro.close();
});
const open = async (place: Placed, who: PagePerson = r.w.owner): Promise<Metro> => {
	const metro = await openMetro(r.w.t, who, place.workspace);
	opened.push(metro);
	return metro;
};
const lineIn = (map: MetroRead, session: string) => map.lines.find((each) => each.session === session);
const kindsIn = (map: MetroRead, session: string) => lineIn(map, session)?.waits.map(({ kind }) => kind);
/** An orchestrator whose reviewer gave no verdict on the worker of `key` twice, so that its question is in the Inbox. */
const undecided = async (name: string, key: string) => {
	const { h, place } = await r.orchestrator(name);
	r.reviewers.set(key, () => "PR #18: approved, says SECRET-REVIEWER.");
	const worker = await r.worked(h, key);
	const answer = await r.ask(h, key, 100);
	assert.deepEqual(answer.kind === "owner" && [answer.reason, answer.asked], ["noVerdict", true]);
	const [asked] = (await r.inbox()).filter(({ workspace }) => (workspace as string) === h.session);
	return { h, place, worker, request: asked!.request };
};
const on = (at: WorkspaceId, act: (held: ReturnType<typeof withTicks>, ctx: never) => Promise<unknown>) =>
	r.w.as(async (ctx) => {
		await act(withTicks(await ctx.get(Workspace, { workspace: at }), "move") as never, ctx as never);
	});
const archive = (session: string, from: WorkspaceId) =>
	on(from, (held, ctx) =>
		(held as unknown as { archiveWorkspace(args: unknown, ctx: never): Promise<unknown> }).archiveWorkspace(
			{ workspace: session, archived: true },
			ctx,
		),
	);

describe("the Reviewer's question", () => {
	it("F1: waits at its worker's line, for the person asked alone, and goes as it is answered", async () => {
		const { place, worker, request } = await undecided("Undecided", "undecided");
		const bo = await person(r.w.t, { name: "Bo", in: [place.workspace], role: "editor" }, context);
		const [mine, his] = [await open(place), await open(place, bo)];
		const map = await mine.until((each) => kindsIn(each, worker.session)?.includes("reviewer") === true, "the wait");
		const line = lineIn(map, worker.session)!;
		assert.deepEqual(line.waits, [{ kind: "reviewer", at: line.waits[0]!.at, request, why: "noVerdict" }]);
		assert.deepEqual([line.says, line.turn, map.asks, map.unplaced], ["reviewer", "you", "known", 0]);
		assert.equal(map.lines[0]!.session as string, worker.session, "those that wait come first");
		// Neither the wait nor who is asked: he may not answer it. And no word of the reviewer's in any map.
		const other = await his.settled();
		assert.deepEqual([kindsIn(other, worker.session), other.unplaced], [[], 0]);
		for (const each of [...mine.told(), ...his.told()]) assert.ok(!each.includes("SECRET-REVIEWER"), each);
		assert.ok(his.told().every((each) => !each.includes(request)));
		await r.reply(request, null);
		await mine.until((each) => kindsIn(each, worker.session)?.length === 0 && each.unplaced === 0, "answered");
	});

	it("F1: counts where its worker has no line any more, and is told of nobody who can't answer it", async () => {
		const { place, worker, h } = await undecided("Gone", "gone");
		const bo = await person(r.w.t, { name: "Bo", in: [place.workspace], role: "editor" }, context);
		const [mine, his] = [await open(place), await open(place, bo)];
		await mine.until((map) => kindsIn(map, worker.session)?.includes("reviewer") === true, "the wait");
		await archive(worker.session, place.workspace);
		const map = await mine.until(
			(each) => lineIn(each, worker.session) === undefined && each.unplaced === 1,
			"no line",
		);
		assert.deepEqual([map.lines.flatMap(({ waits }) => waits), map.asks], [[], "known"]);
		assert.equal((await his.until((each) => each.lines.length === 0, "his")).unplaced, 0);
		// With the orchestrator, too, nothing of it is of this map.
		await archive(h.session, place.workspace);
		await mine.until((each) => each.unplaced === 0, "nothing left");
	});

	it("F1: is found though it is written down only after it was asked", async () => {
		const { place, worker, h, request } = await undecided("Late", "late");
		await r.reply(request, null);
		const mine = await open(place);
		await mine.until((map) => kindsIn(map, worker.session)?.length === 0 && map.unplaced === 0, "nothing waits");
		const next = await raise("Go on?", h.workspace);
		await mine.until((map) => map.unplaced === 1, "it counts at once");
		const [{ worker: of }] = (await r.o.rowsOf(h)) as [Awaited<ReturnType<typeof r.o.rowsOf>>[number]];
		await r.w.t.host.root(async (ctx) => {
			const store = await ctx.get(ReviewsStore, {});
			const [first] = await store.rulings({ worker: of }, ctx);
			const now = { request: next, reason: "stalled", number: 1, say: "open", person: "", at: epochNow() } as const;
			await store.ask({ ...first!, ...now }, ctx);
		}, context);
		const map = await mine.until((each) => kindsIn(each, worker.session)?.includes("reviewer") === true, "found");
		const [wait] = lineIn(map, worker.session)!.waits;
		assert.deepEqual([wait?.kind === "reviewer" && wait.why, map.unplaced], ["stalled", 0]);
	});
});

describe("a question that stands no more", () => {
	/** A worker that changed nothing after the problems, so that the owner is asked, and the map that says so. */
	const unchanged = async (name: string, key: string) => {
		const { h, place } = await r.orchestrator(name);
		const worker = await r.worked(h, key);
		r.reviewers.set(key, finds(1));
		r.workers.set(key, () => "I disagree.");
		assert.equal((await r.ask(h, key)).kind, "changes");
		await r.done(h, key);
		const answer = await r.ask(h, key);
		assert.deepEqual(answer.kind === "owner" && [answer.reason, answer.asked], ["sameCommit", true]);
		const mine = await open(place);
		const waits = (map: MetroRead) => kindsIn(map, worker.session)?.includes("reviewer") === true;
		await mine.until(waits, "the wait");
		const inInbox = async () => (await r.inbox()).filter(({ workspace }) => (workspace as string) === h.session);
		return { h, place, worker, mine, waits, inInbox, request: (await inInbox())[0]!.request };
	};

	it("is no wait once the work is approved after it, by itself; answered late it changes nothing more", async () => {
		const { h, worker, mine, waits, inInbox, request } = await unchanged("Overtaken", "overtaken");
		await commit(worker.path, "asked-in-the-chat");
		r.reviewers.set("overtaken", approves);
		assert.equal((await r.ask(h, "overtaken")).kind, "approved");
		// While Pi has it in the Inbox it counts there, and nowhere else.
		const map = await mine.until((each) => !waits(each), "no decision is needed");
		assert.notEqual(lineIn(map, worker.session)!.says, "reviewer");
		const left = (await inInbox()).length;
		await mine.until((each) => each.unplaced === left, "as many as the Inbox has");
		if (left > 0) await r.reply(request, null);
		await mine.until((each) => each.unplaced === 0 && !waits(each), "answered late");
	});

	it("is no wait once the reviewer is turned off, nor for the next turning on", async () => {
		const { h, mine, waits, inInbox } = await unchanged("Turned off", "turnedoff");
		await r.setReviewer(h, null);
		await mine.until((map) => !waits(map), "off");
		await r.setReviewer(h);
		const left = (await inInbox()).length;
		const map = await mine.until((each) => each.unplaced === left, "on anew");
		assert.equal(waits(map), false);
	});
});

describe("a review the reviewer could not finish", () => {
	it("waits at the line of its very commit for a person to judge, and for nobody without the rights", async () => {
		// Rules a filter makes are none that can be handed on.
		const shop = join(r.w.at.dir, "gapmap");
		git(r.w.at.dir, "clone", "--quiet", "--bare", r.w.at.origin, `${shop}.git`);
		git(r.w.at.dir, "clone", "--quiet", `${shop}.git`, shop);
		await writeFile(join(shop, "AGENTS.md"), "Test it.\n");
		await writeFile(join(shop, ".gitattributes"), "AGENTS.md filter=crypt\n");
		git(shop, "add", "--all");
		git(shop, "commit", "--quiet", "-m", "Rules");
		git(shop, "push", "--quiet", "origin", "main");
		const { h, place } = await r.orchestrator("Gap on the map", { folder: shop });
		const worker = await r.worked(h, "gapmap");
		const bo = await person(r.w.t, { name: "Bo", in: [place.workspace], role: "participant" }, context);
		const [mine, his] = [await open(place), await open(place, bo)];
		await mine.settled();
		assert.equal((await r.ask(h, "gapmap")).kind, "incomplete");
		const map = await mine.until(
			(each) => kindsIn(each, worker.session)?.includes("incomplete") === true,
			"the wait",
		);
		assert.deepEqual([lineIn(map, worker.session)!.says, lineIn(map, worker.session)!.turn], ["incomplete", "you"]);
		assert.deepEqual(kindsIn(await his.settled(), worker.session), []);
		// Whoever has them is told, but not of an orchestrator they can't see.
		const di = await person(r.w.t, { name: "Di", in: [place.workspace], role: "editor" }, context);
		const hers = await open(place, di);
		await hers.until((each) => kindsIn(each, worker.session)?.includes("incomplete") === true, "hers, too");
		await r.w.as(async (ctx) => {
			const held = withTicks(await ctx.get(Workspace, { workspace: h.workspace }), "share")!;
			await held.setPrivate({ private: true }, ctx);
		});
		await hers.until((each) => kindsIn(each, worker.session)?.length === 0, "hidden");
		await commit(worker.path, "goes-on");
		// What was read this moment is not read again.
		await new Promise((next) => setTimeout(next, 5500));
		await mine.look(true);
		await mine.until((each) => kindsIn(each, worker.session)?.length === 0, "another commit");
	});
});

/** A question the server asks the owner at `workspace`, which no agent asked. */
const raise = (question: string, workspace: WorkspaceId): Promise<string> =>
	r.w.t.host.root(async (ctx) => {
		const by = { kind: "plugin", plugin: "somebody.else" } as never;
		const asked = { workspace, input: { question }, why: "", by, to: [r.w.owner.person] };
		return (await raiseAsServer(await ctx.get(Things, {}), Question, asked, ctx)).request;
	}, context);

describe("any other request that no line shows", () => {
	it("counts: of a session without a line, of the project itself, and never one of elsewhere", async () => {
		const { place, h } = await r.orchestrator("Others");
		const elsewhere = await r.orchestrator("Not here");
		const mine = await open(place);
		await mine.until((map) => map.unplaced === 0 && map.asks === "known", "nothing");
		await raise("Not of this map?", elsewhere.h.workspace);
		const other = await open(elsewhere.place);
		await other.until((map) => map.unplaced === 1, "its own map");
		const first = await raise("At the orchestrator?", h.workspace);
		await mine.until((map) => map.unplaced === 1, "at a session without a line");
		await raise("At the project?", place.workspace);
		const map = await mine.until((each) => each.unplaced === 2, "at the project");
		assert.deepEqual([map.lines, map.unsure], [[], 0]);
		await r.reply(first, "Yes");
		await mine.until((each) => each.unplaced === 1, "answered");
		for (const said of mine.told()) assert.ok(!/Not of this map|orchestrator\?/.test(said), "none of its words");
	});
});
