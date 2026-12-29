// What people wrote to a worker, and who may read it: a project with a second person in it, who is not let in on the
// worker's session. Its words go into the reviewer's, so that one is closed from the moment it is there, and no review is
// in the name of somebody who may not read them.

import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { type PagePerson, person, type TestHarness } from "@earendil-works/pi-roam/v1/testing";
import { sessionNow } from "../places.ts";
import { SessionReviews } from "../reviewer-contract.ts";
import { ticksOn } from "../session.ts";
import { amid } from "./between.ts";
import { approves, eventually, finding, type R, reviewing, submit } from "./reviewing.ts";
import { helper } from "./rights.ts";

const PATH = process.env.PATH;
const CANARY = "SALARY-CANARY 12345";
let r: R;
before(async () => {
	r = await reviewing();
	const bin = join(r.w.at.dir, "bin");
	await mkdir(bin);
	process.env.PATH = `${bin}:${PATH}`;
});
after(async () => {
	process.env.PATH = PATH;
	await r?.close();
});
afterEach(() => assert.deepEqual(r.w.t.errors, []));

const reads = async (who: PagePerson, session: string) =>
	(await ticksOn(r.w.t.host, session as SessionId, { kind: "person", person: who.person }, context)).includes("read");
const close = (session: string, isPrivate = true) =>
	r.w.as(async (ctx) => {
		const held = withTicks(await ctx.get(Workspace, { workspace: session as WorkspaceId }), "share")!;
		await held.setPrivate({ private: isPrivate }, ctx);
	});
const isPrivate = (session: string) =>
	r.w.t.host.root(async (ctx) => (await sessionNow(session, ctx))?.isPrivate, context);
/** The owner writes `text` in session `session`, and waits for its answer. */
const writes = async (session: string, text: string) => {
	const before = await r.o.answersOf(session);
	await r.w.t.host.root(async (ctx) => {
		const control = await ctx.get(SessionControl, { session: session as SessionId });
		const author = { kind: "person", person: r.w.owner.person, name: "Owner" } as const;
		await control.send({ text, requestId: `owner-${before}`, author, whenBusy: "followUp" }, ctx);
	}, context);
	await eventually("its answer", async () => (await r.o.answersOf(session)) > before);
};
/** Right before the gate of a new reviewer's session looks at its checkout: the session is there, its assignment is not. */
const LOOK = [
	"before",
	"--no-optional-locks status --porcelain=v1 -z",
	"ls-files --others --exclude-standard",
] as const;
const meanwhile = <T>(act: () => unknown, work: () => Promise<T>) =>
	amid(r.w.at.dir, LOOK[0], LOOK[1], act, work, LOOK[2]);
const askedOf = (key: string) =>
	r.models.asked.filter(({ model, body }) => model === "reviewer" && body.includes(`Do ${key}.`)).length;

it("what a person writes in a closed worker's session nobody else reads in its reviewer's, from the moment that is there", async () => {
	const { h, place } = await r.orchestrator("Closed");
	const bo = await person(r.w.t, { name: "Bo", in: [place.workspace], role: "viewer" }, context);
	const { session: worker } = await r.worked(h, "closed");
	assert.equal(await reads(bo, worker), true);
	await close(worker);
	await writes(worker, CANARY);
	r.reviewers.set("closed", (given, at, asked) => {
		if (!given.messages.includes(CANARY)) return "It was not told.";
		return at === 0 && given.earlier.length === 0
			? submit({ verdict: "changes", summary: `It says ${CANARY}.`, findings: [finding()] })
			: approves(given, at, asked);
	});
	let before: readonly unknown[] = [];
	const { answer } = await meanwhile(
		async () => {
			const { session } = (await r.lines(h))[0]!;
			before = [await isPrivate(session), await reads(bo, session), await reads(r.w.owner, session)];
		},
		() => r.ask(h, "closed"),
	);
	assert.deepEqual([before, answer.kind], [[true, false, true], "changes"]);
	const [run] = await r.lines(h);
	assert.deepEqual([await reads(bo, worker), await reads(bo, run!.session)], [false, false]);
	// The report is for whoever is let in on the orchestrator's session, as README says: he reads what it quotes.
	const his = await r.person(h.session, (reviews, ctx) => reviews.report({ review: run!.review }, ctx), bo);
	assert.match(his!.summary, new RegExp(CANARY));
	const told = JSON.stringify([his, await r.person(h.session, (reviews, ctx) => reviews.marks({}, ctx), bo)]);
	assert.equal(told.split(CANARY).length, 2, "and nothing of what the worker was told but that");
	// In the sessions themselves he opens nothing of it.
	for (const session of [worker, run!.session])
		await assert.rejects(
			r.w.as(async (ctx) => {
				const held = await ctx.get(SessionReviews, { session: session as SessionId });
				await held.report({ review: run!.review }, ctx);
			}, bo),
		);
});

it("no review is in the name of a person who can't read the worker's session: none is counted, nor sent at the last moment", async () => {
	const { h, place } = await r.orchestrator("Not theirs");
	const bo = await helper(r.w, h, [{ workspace: place.workspace } as unknown as TestHarness]);
	assert.equal((await r.setReviewer(h, { model: r.reviewer, runs: 5 }, bo.who)).kind, "on");
	const { session: worker } = await r.worked(h, "nottheirs");
	await close(worker);
	const answer = await r.ask(h, "nottheirs");
	assert.match(answer.kind === "refused" ? answer.why : answer.kind, /can't read this worker's session/);
	assert.deepEqual(await r.lines(h), []);
	await close(worker, false);
	await meanwhile(
		() => close(worker),
		() => r.ask(h, "nottheirs", 0),
	);
	const [run] = await r.lines(h);
	assert.deepEqual([run!.state, askedOf("nottheirs")], ["failed", 0]);
	assert.match(run!.detail, /can't read this worker's session/);
	await close(worker, false);
	assert.equal((await r.ask(h, "nottheirs")).kind, "approved");
	const [, next] = await r.lines(h);
	assert.deepEqual([await reads(bo.who, next!.session), await isPrivate(next!.session)], [true, true]);
});

it("a reviewer's session that was opened to others before it got its assignment gets none", async () => {
	const { h } = await r.orchestrator("Opened");
	await r.worked(h, "opened");
	await meanwhile(
		async () => close((await r.lines(h))[0]!.session, false),
		() => r.ask(h, "opened", 0),
	);
	const [run] = await r.lines(h);
	assert.deepEqual([run!.state, run!.why, askedOf("opened")], ["failed", "notHeld", 0]);
	assert.match(run!.detail, /opened to others/);
});
