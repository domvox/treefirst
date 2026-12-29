// The Reviewer whole, on a real server: workers and reviewers in processes of their own, real git, and models that play
// what a case says. What a person, an orchestrator and a reviewer may do, what each run leaves behind, and every limit.
// After each case the main checkout is as it was.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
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
import { RequestOutcomeOf, raiseAsServer, Things } from "@earendil-works/pi-roam/v1/server";
import { PlaceKind } from "../contract.ts";
import { MAX_AT_ONCE, RUN_MINUTES, SessionReviews } from "../reviewer-contract.ts";
import { ReviewsStore, stillAsked } from "../reviews-store.ts";
import { refused, started } from "./orchestration.ts";
import { git, mainState } from "./repositories.ts";
import {
	ANSWER,
	approves,
	bash,
	commitsOnce,
	eventually,
	finding,
	finds,
	type Given,
	later,
	type R,
	reviewing,
	submit,
} from "./reviewing.ts";
import { helper } from "./rights.ts";
import { call } from "./world.ts";

let r: R;
let main: readonly string[];
before(async () => {
	r = await reviewing();
	main = mainState(r.w.at.shop);
});
after(() => r?.close());
afterEach(() => {
	assert.deepEqual(mainState(r.w.at.shop), main, "the main checkout is untouched");
	assert.deepEqual(r.w.t.errors, []);
});

const kind = async (answer: Promise<{ readonly kind: string }>) => (await answer).kind;
/** Every table row of a worker's orchestrator `h`. */
const stored = (h: { readonly session: string }) =>
	r.w.t.host.root(async (ctx) => {
		const store = await ctx.get(ReviewsStore, {});
		const [row] = await r.o.rowsOf(h as never);
		return {
			setting: await store.setting({ session: h.session as never }, ctx),
			task: row === undefined ? [] : await store.task({ worker: row.worker }, ctx),
			runs: row === undefined ? [] : await store.runs({ worker: row.worker }, ctx),
		};
	}, context);

describe("a review", () => {
	it("finds a problem, has it fixed and approves: a session and a checkout of its own each round", async () => {
		const { h, place } = await r.orchestrator("Whole");
		r.reviewers.set("whole", (given, at, asked) =>
			given.earlier.length === 0 ? finds(2)(given, at, asked) : approves(given, at, asked),
		);
		const trees = r.trees();
		const worker = await r.worked(h, "whole");
		const first = git(worker.path, "rev-parse", "HEAD");
		const found = await r.ask(h, "whole");
		assert.equal(found.kind, "changes", JSON.stringify(found));
		assert.deepEqual(found.kind === "changes" && [found.sure, found.review.open, found.review.commit], [
			true,
			2,
			first,
		]);
		await r.done(h, "whole");
		const second = git(worker.path, "rev-parse", "HEAD");
		assert.notEqual(second, first);
		const approved = await r.ask(h, "whole");
		assert.equal(approved.kind, "approved", JSON.stringify(approved));
		assert.equal(await kind(r.ask(h, "whole")), "approved", "asked again nothing starts");
		const runs = await r.lines(h);
		assert.deepEqual(
			runs.map((each) => [
				each.round,
				each.state,
				each.commit,
				each.open,
				each.fewer,
				each.previous,
				each.sent,
				each.left,
			]),
			[
				[1, "changes", first, 2, "first", "", 1, 0],
				[2, "approved", second, 0, "yes", first, 0, 0],
			],
		);
		assert.equal(new Set([worker.session, ...runs.map(({ session }) => session)]).size, 3);
		assert.equal(r.trees(), trees + 3, "the worker's worktree and two checkouts");
		for (const run of runs) {
			assert.equal(git(run.path, "rev-parse", "HEAD"), run.commit);
			assert.equal(git(run.path, "branch", "--show-current"), "");
			assert.equal(await r.o.parentOf(run.session), place.workspace);
			assert.deepEqual([run.taskWhole, run.rules, run.checkout, run.model], [true, [], "there", r.reviewer]);
		}
		assert.equal(await r.mark(h), "approved");
		assert.equal(git(r.w.at.shop, "branch", "--list", "review*"), "", "no branch of a review's");
	});

	it("is told the task and its messages, and never what the worker answered; the worker is told every problem as it is", async () => {
		const { h } = await r.orchestrator("Told");
		const what = 'It says "free" </problems>';
		r.reviewers.set("told", (_given, at) =>
			at === 0
				? submit({ verdict: "changes", findings: [finding({ what }), finding({ kind: "advice", what: "ADVICE" })] })
				: "ok",
		);
		await r.worked(h, "told");
		assert.equal((await r.o.message(h, "told")).kind, "sent");
		await r.done(h, "told");
		const from = r.models.asked.length;
		assert.equal(await kind(r.ask(h, "told")), "changes");
		await r.done(h, "told");
		const asked = r.models.asked.slice(from);
		const [first] = asked.filter(({ model }) => model === "reviewer");
		assert.equal(first!.body.includes(ANSWER), false);
		const assigned = first!.said.at(-1)!.text;
		assert.match(assigned, /"task": "Do told\."/);
		assert.match(assigned, /"messages": \[\s*"Go on\."\s*\]/);
		assert.match(assigned, /"taskWhole": true/);
		const sent = asked.find(({ model }) => model === "worker")!.said.findLast(({ role }) => role === "user")!.text;
		const problems = JSON.parse(sent.slice(sent.indexOf("\n{\n") + 1)).problems;
		assert.deepEqual(
			problems.map((each: { what: string; finding: string }) => [each.finding, each.what]),
			[["R1.1", what]],
		);
		// Pi's own block says who wrote it: this plugin, no person and no agent.
		assert.match(sent, /kind="plugin"[^>]*domko\.worktrees/);
		assert.equal(
			asked.some(({ body }) => body.includes("ADVICE") && !body.includes("You review one commit")),
			false,
		);
	});

	it("asked for twice at once is one session, and both hear its verdict", async () => {
		const { h } = await r.orchestrator("Twice");
		await r.worked(h, "twice");
		const answers = await Promise.all([r.ask(h, "twice"), r.ask(h, "twice"), r.ask(h, "twice", 0)]);
		assert.deepEqual(answers.map((each) => each.kind).slice(0, 2), ["approved", "approved"]);
		assert.equal((await r.lines(h)).length, 1);
	});

	it("is out of date once the worker commits, leaves a file, or is asked for more; a new one starts for that", async () => {
		const { h } = await r.orchestrator("Outdated");
		const worker = await r.worked(h, "outdated");
		assert.equal(await kind(r.ask(h, "outdated")), "approved");
		await writeFile(join(worker.path, "left"), "x");
		assert.equal(await r.mark(h), "outOfDate");
		refused(await r.ask(h, "outdated"), /left 1 files uncommitted/);
		git(worker.path, "add", "left");
		git(worker.path, "commit", "--quiet", "-m", "By hand");
		assert.equal(await r.mark(h), "outOfDate");
		assert.equal(await kind(r.ask(h, "outdated")), "approved");
		assert.equal((await r.lines(h)).length, 2);
		assert.equal(await r.mark(h), "approved");
		// The very same commit, but the task is another one now.
		r.workers.set("outdated", () => "Nothing to do.");
		await r.o.message(h, "outdated");
		await r.done(h, "outdated");
		assert.equal(git(worker.path, "rev-parse", "HEAD"), (await r.lines(h))[1]!.commit);
		assert.equal(await r.mark(h), "outOfDate");
		assert.equal(await kind(r.ask(h, "outdated")), "approved");
		assert.equal((await r.lines(h)).length, 3);
	});

	it("approves the commit it was given, not one the worker made meanwhile", async () => {
		const { h } = await r.orchestrator("Meanwhile");
		const worker = await r.worked(h, "meanwhile");
		const judged = git(worker.path, "rev-parse", "HEAD");
		r.reviewers.set("meanwhile", (given, at, asked) => {
			if (at === 0 && given.commit === judged) git(worker.path, "commit", "--quiet", "--allow-empty", "-m", "Later");
			return approves(given, at, asked);
		});
		assert.equal(await kind(r.ask(h, "meanwhile", 0)), "reviewing");
		await eventually("a verdict", async () => (await r.lines(h))[0]!.endedAt !== null);
		assert.deepEqual([(await r.lines(h))[0]!.state, await r.mark(h)], ["approved", "outOfDate"]);
		const next = await r.ask(h, "meanwhile");
		assert.deepEqual(next.kind === "approved" && next.review.commit, git(worker.path, "rev-parse", "HEAD"));
	});

	it("does not start while the worker is at work, has nothing committed, or its task is not known", async () => {
		const place = await r.o.project("Not yet", r.worker);
		const h = await r.o.orchestrator(place);
		const worker = await r.worked(h, "notyet");
		refused(await r.ask(h, "notyet"), /no reviewer is turned on/);
		await r.setReviewer(h);
		refused(await r.ask(h, "notyet"), /what the worker of notyet was asked is not known here: call `start` again/);
		started(await r.o.start(h, "notyet"));
		assert.equal(await kind(r.ask(h, "notyet")), "incomplete");
		assert.equal((await r.lines(h))[0]!.taskWhole, false, "messages from before are not known");
		git(worker.path, "reset", "--quiet", "--hard", "origin/main");
		refused(await r.ask(h, "notyet"), /has no commit yet/);
		const { command, go } = r.waiting();
		r.workers.set("slow", (at) => (at === 0 ? bash(command) : "Done."));
		started(await r.o.start(h, "slow"));
		refused(await r.ask(h, "slow", 0), /is at work: read it/);
		await go();
		refused(await r.ask(h, "other"), /started no worker for other/);
		assert.equal((await r.lines(h)).length, 1);
	});

	it("is known not to be whole when the reviewer was off for a while", async () => {
		const { h } = await r.orchestrator("Gap");
		await r.worked(h, "gap");
		await r.setReviewer(h, null);
		await r.o.message(h, "gap", "unseen");
		await r.done(h, "gap");
		await r.setReviewer(h);
		const answer = await r.ask(h, "gap");
		assert.match(
			answer.kind === "incomplete" ? answer.why : answer.kind,
			/some messages the worker got are not known/,
		);
		assert.equal(await r.mark(h), "incomplete");
		assert.equal(await kind(r.ask(h, "gap")), "incomplete", "asked again nothing starts");
		assert.equal((await r.lines(h)).length, 1);
		assert.equal((await r.lines(h))[0]!.taskWhole, false);
		assert.equal(JSON.stringify((await stored(h)).task).includes("Go on."), false, "nor is what it said kept");
	});
});

it("a repository with a sparse checkout has no reviews: said before one is counted or anything is made", async () => {
	const shop = join(r.w.at.dir, "sparse");
	git(r.w.at.dir, "clone", "--quiet", r.w.at.origin, shop);
	const { h } = await r.orchestrator("Sparse", { folder: shop });
	await r.worked(h, "sparse");
	git(shop, "sparse-checkout", "set", "other");
	const trees = r.trees(shop);
	for (let each = 0; each < 3; each++) refused(await r.ask(h, "sparse"), /sparse checkout.*tell the person/);
	assert.deepEqual([(await r.lines(h)).length, r.trees(shop)], [0, trees]);
	await assert.rejects(r.setReviewer(h, { model: r.reviewer, runs: 3 }), /sparse checkout/);
	assert.equal((await r.setReviewer(h, null)).kind, "off", "off it goes all the same");
	git(shop, "sparse-checkout", "disable");
	assert.equal((await r.setReviewer(h)).kind, "on");
	assert.equal(await kind(r.ask(h, "sparse")), "approved");
});

it("a check that failed is in the report of an approval, with why it does not count", async () => {
	const { h } = await r.orchestrator("Failed check");
	const failed = { command: "npm test", result: "failed", note: "" };
	let first = "";
	r.reviewers.set("failedcheck", (_given, at, asked) => {
		if (at === 1) first = asked.said.findLast(({ role }) => role === "tool")!.text;
		if (at === 0) return submit({ checks: [failed] });
		return at === 1 ? submit({ checks: [{ ...failed, note: "It fails on the base, too." }] }) : "ok";
	});
	await r.worked(h, "failedcheck");
	assert.equal(await kind(r.ask(h, "failedcheck")), "approved");
	assert.match(first, /`npm test` failed: say in its `note` why/);
	const [line] = await r.lines(h);
	const report = await r.person(h.session, (reviews, ctx) => reviews.report({ review: line!.review }, ctx));
	assert.deepEqual(report!.checks, [{ ...failed, note: "It fails on the base, too." }]);
	// Said before anybody opens the report: in its row, in the worker's, and to the orchestrator.
	const [mark] = await r.marks(h);
	assert.deepEqual([line!.failedChecks, mark!.state, mark!.failedChecks], [1, "approved", 1]);
	const ask = "return JSON.stringify(await tools.domko__worktrees__reviews__ask({ key: 'failedcheck' }));";
	const { text } = await call(h, "codemode", { code: ask });
	assert.match(
		text,
		/"state":"approved".*"failedChecks":1,"note":"for this very commit and task, with 1 check called failed and explained/,
	);
});

describe("a reviewer that can't be given everything", () => {
	it("judges what it gets: its findings go to the worker, but nothing it lets pass is approved", async () => {
		const { h } = await r.orchestrator("Too long");
		await r.worked(h, "toolong");
		r.workers.set("toolong", (at, asked) =>
			asked.said.at(-1)!.text.includes("A reviewer looked at commit") || asked.said.at(-1)!.role === "tool"
				? commitsOnce(at, asked)
				: "Noted.",
		);
		// Five messages, each as long as one may be nearly: more than a reviewer is handed.
		for (let each = 0; each < 5; each++) {
			const message = `Message ${each}. ${"x".repeat(45_000)}`;
			const sent = await r.o.agents(h, (workers, ctx) =>
				workers.message({ key: "toolong", message, call: `m${each}` }, ctx),
			);
			assert.equal(sent.kind, "sent");
			await r.done(h, "toolong");
		}
		let given: Given | undefined;
		r.reviewers.set("toolong", (its, at, asked) => {
			given = its;
			return (its.earlier.length === 0 ? finds(1) : approves)(its, at, asked);
		});
		assert.equal(await kind(r.ask(h, "toolong")), "changes");
		assert.deepEqual(
			[given!.messages.length, given!.taskWhole],
			[4, false],
			"the oldest is left out, and it is told so",
		);
		await r.done(h, "toolong");
		const ran = await call(h, "codemode", {
			code: 'return JSON.stringify(await tools.domko__worktrees__reviews__ask({ key: "toolong", waitSeconds: 60 }));',
		});
		assert.match(ran.text, /"state":"incomplete"/);
		assert.match(
			ran.text,
			/NOT approved: .*oldest messages were too long to hand on\. A person has to judge the rest/,
		);
		const [, last] = await r.lines(h);
		assert.deepEqual([last!.state, last!.missing, last!.open], ["incomplete", ["messagesCut"], 0]);
		assert.equal(await r.mark(h), "incomplete");
	});

	it("nor is it where the project's rules were cut", async () => {
		const shop = join(r.w.at.dir, "longrules");
		const origin = join(r.w.at.dir, "longrules.git");
		git(r.w.at.dir, "clone", "--quiet", "--bare", r.w.at.origin, origin);
		git(r.w.at.dir, "clone", "--quiet", origin, shop);
		await writeFile(join(shop, "AGENTS.md"), `${"Be careful.\n".repeat(6000)}Never push.\n`);
		git(shop, "add", "AGENTS.md");
		git(shop, "commit", "--quiet", "-m", "Rules");
		git(shop, "push", "--quiet", "origin", "main");
		const { h } = await r.orchestrator("Long rules", { folder: shop });
		await r.worked(h, "longrules");
		const answer = await r.ask(h, "longrules");
		assert.match(answer.kind === "incomplete" ? answer.why : answer.kind, /^the project's rules were too long/);
		assert.deepEqual([(await r.lines(h))[0]!.taskWhole, await r.mark(h)], [true, "incomplete"]);
	});
});

describe("a reviewer that gives no verdict", () => {
	it("is reminded once; then its run is over, and after two of them the owner is asked", async () => {
		const { h } = await r.orchestrator("Silent");
		let told = 0;
		r.reviewers.set("silent", (_given, at, asked) => {
			if (at === 0) told = asked.said.filter(({ text }) => text.includes("has no verdict yet")).length;
			return "I think it is fine.";
		});
		await r.worked(h, "silent");
		const answer = await r.ask(h, "silent", 100);
		assert.deepEqual(answer.kind === "owner" && [answer.reason, answer.asked], ["noVerdict", true]);
		assert.equal(told, 1);
		assert.deepEqual(
			(await r.lines(h)).map(({ state, why, round }) => [state, why, round]),
			[
				["failed", "saidNothing", 1],
				["failed", "saidNothing", 1],
			],
		);
		const [asked] = (await r.inbox()).filter(({ description }) => description.includes("silent"));
		assert.match(asked!.description, /reviews ended without a verdict/);
		assert.equal(await r.mark(h), "owner");
	});

	it("says it could not judge: no verdict, and why is kept", async () => {
		const { h } = await r.orchestrator("Cannot", {}, 1);
		r.reviewers.set("cannot", (_given, at) =>
			at === 0 ? submit({ verdict: "cannot", summary: "No compiler." }) : "ok",
		);
		await r.worked(h, "cannot");
		const answer = await r.ask(h, "cannot");
		assert.deepEqual(answer.kind === "owner" && [answer.reason, answer.asked], ["runs", false]);
		const [run] = await r.lines(h);
		assert.deepEqual([run!.state, run!.why, run!.detail], ["failed", "couldNot", "No compiler."]);
	});

	it("whose model failed is over", async () => {
		const { h } = await r.orchestrator("Failed", {}, 1);
		r.reviewers.set("failed", () => ({ refused: true }));
		await r.worked(h, "failed");
		await r.ask(h, "failed", 90);
		assert.deepEqual(
			(await r.lines(h)).map(({ state, why }) => [state, why]),
			[["failed", "agentFailed"]],
		);
		assert.equal(await r.mark(h), "owner");
	});

	it(`that takes over ${RUN_MINUTES} minutes is over when it is asked for next, and its agent is stopped`, async () => {
		const { h } = await r.orchestrator("Long", {}, 1);
		const { command, go } = r.waiting();
		let turns = 0;
		r.reviewers.set("long", (_given, at) => {
			turns = at;
			return at === 0 ? bash(command) : "ok";
		});
		await r.worked(h, "long");
		assert.equal(await kind(r.ask(h, "long", 0)), "reviewing");
		await later((RUN_MINUTES - 1) * 60_000, () => r.ask(h, "long", 0));
		assert.equal((await r.lines(h))[0]!.state, "reviewing", "not before");
		await later((RUN_MINUTES + 1) * 60_000, () => r.ask(h, "long", 0));
		assert.deepEqual(
			(await r.lines(h)).map(({ state, why }) => [state, why]),
			[["failed", "tooLong"]],
		);
		// Let go only after it was stopped: one that was not would go on to its next turn.
		await new Promise((next) => setTimeout(next, 3000));
		await go();
		await new Promise((next) => setTimeout(next, 3000));
		assert.equal(turns, 0, "it was stopped in its command");
	});

	it("whose session a person archived is over", async () => {
		const { h, place } = await r.orchestrator("Archived", {}, 1);
		r.reviewers.set("archived", (_given, at) => (at === 0 ? bash(r.waiting().command) : "ok"));
		await r.worked(h, "archived");
		const [begun] = [await r.ask(h, "archived", 0)];
		assert.equal(begun.kind, "reviewing");
		const session = begun.kind === "reviewing" ? begun.review.session : "";
		await r.w.as(async (ctx) => {
			const held = withTicks(await ctx.get(Workspace, { workspace: place.workspace }), "move")!;
			await held.archiveWorkspace({ workspace: session as unknown as WorkspaceId, archived: true }, ctx);
		});
		await r.ask(h, "archived", 0);
		assert.deepEqual(
			(await r.lines(h)).map(({ why }) => why),
			["sessionGone"],
		);
	});
});

describe("the owner", () => {
	it("is asked once after two rounds without progress; a yes gives one more round, and a stop ends it", async () => {
		const { h } = await r.orchestrator("Stalled");
		r.reviewers.set("stalled", finds(1));
		await r.worked(h, "stalled");
		for (let round = 1; round <= 3; round++) {
			const answer = await r.ask(h, "stalled");
			assert.equal(answer.kind, round === 3 ? "owner" : "changes", JSON.stringify(answer));
			await r.done(h, "stalled");
		}
		const mine = async () => (await r.inbox()).filter(({ description }) => description.includes("Task stalled"));
		assert.equal(await kind(r.ask(h, "stalled")), "owner");
		const [asked, ...others] = await mine();
		assert.equal(others.length, 0, "asked again it is the same question");
		assert.match(asked!.description, /two rounds without progress\.\nOpen problems after each round: 1, 1, 1\./);
		assert.match(asked!.description, /“Zero is shown as free” \(“readme”:1\): “Customers see a wrong offer”/);
		assert.match(asked!.description, /3 of 10 reviews used/);
		assert.equal((await r.lines(h)).length, 3);
		await r.reply(asked!.request, "One more round");
		assert.equal(await kind(r.ask(h, "stalled")), "changes", "the worker gets what is open first");
		await r.done(h, "stalled");
		assert.equal(await kind(r.ask(h, "stalled")), "owner", "one yes, one round");
		assert.equal((await r.lines(h)).length, 4);
		const [again] = await mine();
		assert.notEqual(again!.request, asked!.request);
		await r.reply(again!.request, "Stop reviewing this task");
		assert.equal(await kind(r.ask(h, "stalled")), "stopped");
		assert.equal(await r.mark(h), "stopped");
		assert.equal((await mine()).length, 0);
	});

	it("is asked anew when the question ran out: no answer is neither a yes nor a stop", async () => {
		const { h } = await r.orchestrator("Ran out");
		r.reviewers.set("ranout", () => "No verdict.");
		await r.worked(h, "ranout");
		assert.equal(await kind(r.ask(h, "ranout", 100)), "owner");
		const mine = async () => (await r.inbox()).filter(({ description }) => description.includes("Task ranout"));
		const [first] = await mine();
		// Eight days on, past the seven a question lasts; Pi looks at its deadlines anew as another question is raised.
		await later(8 * 24 * 3600_000, () =>
			r.w.t.host.root(async (ctx) => {
				const by = { kind: "person", person: r.w.owner.person } as const;
				const another = { workspace: h.workspace, input: { question: "Another?" }, why: "", by };
				await raiseAsServer(await ctx.get(Things, {}), Question, another, ctx);
				const { outcome } = await ctx.get(RequestOutcomeOf, { request: first!.request });
				await eventually("the first one's end", () => outcome.value.kind !== "open");
				assert.equal(outcome.value.kind, "expired");
			}, context),
		);
		const answer = await r.ask(h, "ranout", 0);
		assert.deepEqual(answer.kind === "owner" && [answer.reason, answer.asked], ["noVerdict", true]);
		const [again, ...more] = await mine();
		assert.equal(more.length, 0);
		assert.notEqual(again!.request, first!.request);
		assert.equal((await r.lines(h)).length, 2, "nothing ran meanwhile");
	});

	it("is asked when the worker changed nothing; one who declines stops it", async () => {
		const { h } = await r.orchestrator("Disagrees");
		r.reviewers.set("disagrees", finds(1));
		r.workers.set("disagrees", (at, asked) =>
			asked.said.some(({ text }) => text.includes("A reviewer looked at commit"))
				? "It is right as it is."
				: commitsOnce(at, asked),
		);
		await r.worked(h, "disagrees");
		assert.equal(await kind(r.ask(h, "disagrees")), "changes");
		await r.done(h, "disagrees");
		const answer = await r.ask(h, "disagrees");
		assert.deepEqual(answer.kind === "owner" && [answer.reason, answer.asked], ["sameCommit", true]);
		const [asked] = (await r.inbox()).filter(({ description }) => description.includes("disagrees"));
		assert.match(asked!.description, /it may disagree/);
		await r.reply(asked!.request, null);
		assert.equal(await kind(r.ask(h, "disagrees")), "stopped");
		assert.equal((await r.lines(h)).length, 1);
	});
});

describe("a question that needs no answer any more", () => {
	/** An orchestrator whose worker of `key` changed nothing after round 1, so that its owner is asked. */
	const asking = async (name: string, key: string, runs = 10) => {
		const { h, place } = await r.orchestrator(name, {}, runs);
		r.reviewers.set(key, (given, at, asked) => (given.earlier.length === 0 ? finds(1) : approves)(given, at, asked));
		r.workers.set(key, (at, asked) =>
			asked.said.some(({ text }) => text.includes("A reviewer looked at commit"))
				? "It is right as it is."
				: commitsOnce(at, asked),
		);
		const worker = await r.worked(h, key);
		assert.equal(await kind(r.ask(h, key)), "changes");
		await r.done(h, key);
		const answer = await r.ask(h, key);
		assert.deepEqual(answer.kind === "owner" && [answer.reason, answer.asked], ["sameCommit", true]);
		assert.equal(await r.mark(h), "owner");
		return { h, place, worker, request: (await openIn(h))[0]! };
	};
	const openIn = async (h: { readonly session: string }) =>
		(await r.inbox()).filter(({ workspace }) => (workspace as string) === h.session).map(({ request }) => request);
	/** What each question about the worker of `h` came to, the oldest first. */
	const says = (h: { readonly session: string }) =>
		r.w.t.host.root(async (ctx) => {
			const [row] = await r.o.rowsOf(h as never);
			return (await (await ctx.get(ReviewsStore, {})).rulings({ worker: row!.worker }, ctx)).map(({ say }) => say);
		}, context);

	it("as the worker went on: answered late with a stop, the approval stands", async () => {
		const { h, worker, request } = await asking("Went on", "wenton");
		git(worker.path, "commit", "--quiet", "--allow-empty", "-m", "The same files");
		assert.equal(await kind(r.ask(h, "wenton")), "owner", "another commit, and nothing changed");
		assert.deepEqual([await says(h), (await openIn(h)).length], [["open"], 1], "the same question");
		git(worker.path, "rm", "--quiet", "readme");
		git(worker.path, "commit", "--quiet", "-m", "Told in the chat");
		assert.equal(await kind(r.ask(h, "wenton")), "approved");
		assert.deepEqual(await says(h), ["none"]);
		// Pi lets no plugin take it back.
		assert.deepEqual(await openIn(h), [request]);
		await r.reply(request, "Stop reviewing this task");
		assert.deepEqual([await r.mark(h), await kind(r.ask(h, "wenton"))], ["approved", "approved"]);
		assert.deepEqual(await says(h), ["none"]);
		assert.equal((await r.lines(h)).length, 2);
	});

	it("as the worker went on, a yes sends it nothing again: the next round starts", async () => {
		const { h, worker, request } = await asking("Yes, late", "yeslate");
		git(worker.path, "commit", "--quiet", "--allow-empty", "-m", "The same files");
		git(worker.path, "rm", "--quiet", "readme");
		git(worker.path, "commit", "--quiet", "-m", "Told in the chat");
		await r.reply(request, "Send the worker the problems once more");
		assert.equal(await kind(r.ask(h, "yeslate")), "approved");
		assert.deepEqual(
			(await r.lines(h)).map(({ state, sent }) => [state, sent]),
			[
				["changes", 1],
				["approved", 0],
			],
		);
	});

	it("as an ask sees other files, also while the worker is still at work on them", async () => {
		const { h, worker, request } = await asking("At work", "atwork");
		const { command, go } = r.waiting();
		r.workers.set("atwork", (at) =>
			at === 0 ? bash("git rm --quiet readme && git commit --quiet -m Fixed") : at === 1 ? bash(command) : "Done.",
		);
		assert.equal((await r.o.message(h, "atwork")).kind, "sent");
		await eventually("its commit", () => git(worker.path, "log", "-1", "--format=%s") === "Fixed");
		assert.equal(await kind(r.ask(h, "atwork", 0)), "changes");
		assert.deepEqual(await says(h), ["none"]);
		await r.reply(request, "Stop reviewing this task");
		await go();
		await r.done(h, "atwork");
		assert.equal(await kind(r.ask(h, "atwork")), "approved");
	});

	it("as the worker went on, though no round can start for that", async () => {
		const { h, worker, request } = await asking("Used up", "usedup", 1);
		git(worker.path, "rm", "--quiet", "readme");
		git(worker.path, "commit", "--quiet", "-m", "Told in the chat");
		const answer = await r.ask(h, "usedup");
		assert.deepEqual(answer.kind === "owner" && [answer.reason, answer.asked], ["runs", false]);
		assert.deepEqual(await says(h), ["none"]);
		await r.reply(request, "Stop reviewing this task");
		assert.equal((await r.marks(h))[0]!.asks, "runs");
	});

	it("as the reviewer is turned off after two reviews without a verdict: nothing waits for the owner", async () => {
		const { h } = await r.orchestrator("No verdict, off");
		r.reviewers.set("noverdict", () => "No verdict.");
		await r.worked(h, "noverdict");
		assert.equal(await kind(r.ask(h, "noverdict", 100)), "owner");
		assert.deepEqual([await says(h), await r.mark(h)], [["open"], "owner"]);
		await r.setReviewer(h, null);
		assert.deepEqual([await says(h), await r.mark(h)], [["none"], "noVerdict"]);
	});

	it("as the reviewer is turned off, or on anew: an answer stops neither, and it is asked anew", async () => {
		const { h, request } = await asking("Off and on", "offandon");
		assert.equal((await r.setReviewer(h, { model: r.reviewer, runs: 12 })).kind, "on");
		assert.deepEqual([await says(h), await r.mark(h)], [["open"], "owner"], "changed, it is the same one");
		await r.setReviewer(h, null);
		assert.deepEqual([await says(h), await r.mark(h)], [["none"], "changes"]);
		await r.reply(request, "Stop reviewing this task");
		assert.equal(await r.mark(h), "changes");
		await r.setReviewer(h);
		assert.equal(await kind(r.ask(h, "offandon")), "owner");
		assert.deepEqual([await says(h), await r.mark(h)], [["none", "open"], "owner"]);
		const [again, ...more] = await openIn(h);
		assert.deepEqual([again === request, more.length], [false, 0]);
	});

	it("as its worker was archived by a person", async () => {
		const { h, place, worker, request } = await asking("Archived", "archived");
		await r.w.as(async (ctx) => {
			const held = withTicks(await ctx.get(Workspace, { workspace: place.workspace }), "move")!;
			await held.archiveWorkspace({ workspace: worker.session as string as WorkspaceId, archived: true }, ctx);
		});
		const [row] = await r.o.rowsOf(h);
		const stands = await r.w.t.host.root((ctx) => stillAsked({ say: "open" }, row!, ctx), context);
		assert.deepEqual([stands, await r.mark(h)], [false, "changes"]);
		assert.deepEqual(await says(h), ["none"]);
		await r.reply(request, "Stop reviewing this task");
		assert.equal(await r.mark(h), "changes");
	});

	it("as it is answered, known to every open page at once, though nobody asks how it stands", async () => {
		const { h, request } = await asking("At once", "answered");
		await r.w.as(async (ctx) => {
			const held = await ctx.get(SessionReviews, { session: h.session });
			await eventually("the question", () => held.questions.value === 1);
			await r.reply(request, "Stop reviewing this task");
			await eventually("its end", () => held.questions.value === 0);
			assert.deepEqual(await says(h), ["stop"]);
		});
		assert.equal(await r.mark(h), "stopped");
	});
});

describe("the limits", () => {
	it("on runs: the last one runs, the next makes no row, no checkout and no session; more may be allowed", async () => {
		const { h } = await r.orchestrator("Runs", {}, 1);
		const worker = await r.worked(h, "runs");
		assert.equal(await kind(r.ask(h, "runs")), "approved");
		git(worker.path, "commit", "--quiet", "--allow-empty", "-m", "More");
		const trees = r.trees();
		const answer = await r.ask(h, "runs");
		assert.deepEqual(answer.kind === "owner" && [answer.reason, answer.asked], ["runs", false]);
		assert.deepEqual([(await r.lines(h)).length, r.trees()], [1, trees]);
		const changed = await r.setReviewer(h, { model: r.reviewer, runs: 2 });
		assert.equal(
			changed.kind === "on" && changed.setting.setting,
			(await r.lines(h))[0]!.setting,
			"what was used stays used",
		);
		assert.equal(await kind(r.ask(h, "runs")), "approved");
		git(worker.path, "commit", "--quiet", "--allow-empty", "-m", "Still more");
		assert.equal(await kind(r.ask(h, "runs")), "owner");
	});

	it(`on how many run at once: ${MAX_AT_ONCE}`, async () => {
		const { h } = await r.orchestrator("At once");
		const keys = ["one", "two", "three"].map((each) => `at-${each}`);
		const { command, go } = r.waiting();
		for (const key of keys)
			r.reviewers.set(key, (given, at, asked) => (at === 0 ? bash(command) : approves(given, at - 1, asked)));
		await Promise.all(keys.map((key) => r.worked(h, key)));
		assert.equal(await kind(r.ask(h, keys[0]!, 0)), "reviewing");
		assert.equal(await kind(r.ask(h, keys[1]!, 0)), "reviewing");
		refused(await r.ask(h, keys[2]!, 0), /2 reviews are under way already/);
		await go();
		assert.deepEqual([await kind(r.ask(h, keys[0]!)), await kind(r.ask(h, keys[1]!))], ["approved", "approved"]);
		assert.equal(await kind(r.ask(h, keys[2]!)), "approved");
	});

	it("on models: none that is not offered, and never the worker's own; nothing is made or counted", async () => {
		const { h } = await r.orchestrator("Models");
		await r.worked(h, "models");
		const gone = await r.setReviewer(h, { model: { ...r.reviewer, model: "nowhere" as never }, runs: 5 });
		assert.deepEqual(gone, { kind: "refused", reason: "notOffered" });
		assert.equal((await r.setReviewer(h, { model: r.worker, runs: 5 })).kind, "on");
		const trees = r.trees();
		const answer = await r.ask(h, "models");
		assert.deepEqual(answer.kind === "owner" && [answer.reason, answer.asked], ["model", false]);
		// Offered when it was turned on, and no more: as if its provider had dropped it.
		await r.w.t.host.root(async (ctx) => {
			const store = await ctx.get(ReviewsStore, {});
			const setting = (await store.setting({ session: h.session }, ctx))!;
			await store.turnOn({ ...setting, model: { ...r.reviewer, model: "nowhere" as never } }, ctx);
		}, context);
		const lost = await r.ask(h, "models");
		assert.match(lost.kind === "owner" ? lost.why : "", /not offered here any more/);
		assert.deepEqual([(await r.lines(h)).length, r.trees()], [0, trees]);
	});
});

it("what two calls at once must not both do is refused where it is written, whatever locks were held", async () => {
	const { h } = await r.orchestrator("Transactions");
	await r.worked(h, "transactions");
	assert.equal(await kind(r.ask(h, "transactions")), "approved");
	const [{ line, about, project, machine }] = (await r.rows(h)) as [Awaited<ReturnType<R["rows"]>>[number]];
	await r.w.t.host.root(async (ctx) => {
		const store = await ctx.get(ReviewsStore, {});
		const { review, worker, repository } = line;
		const report = { summary: "late", unverified: "", checks: [], earlier: [], findings: [] };
		const by = { by: line.model, at: join(line.path, "..") };
		const verdict = { ...by, state: "changes", open: 1, fewer: "no", left: 0, report } as const;
		assert.equal(await store.judge({ review, ...verdict }, ctx), null, "a verdict stays");
		assert.equal(await store.end({ review, state: "failed", why: "tooLong", detail: "" }, ctx), null);
		assert.equal(await store.advance({ review, state: "reviewing" }, ctx), null);
		assert.deepEqual((await store.one({ review }, ctx))!.line, line);
		const setting = (await store.setting({ session: h.session }, ctx))!;
		const run = { setting, worker, about, key: "transactions", round: 1, project, machine, repository, open: 0 };
		const { commit, tree, base, task, taskWhole, missing, previous, rules } = line;
		const subject = { commit, tree, base, task, taskWhole, missing, previous, rules };
		const given = { task: "Do it.", messages: [], projectRules: null, earlier: [], opens: [] };
		const begin = (over = {}) => store.begin({ ...run, folder: "/nowhere", subject, given, ...over }, ctx);
		const both = await Promise.all([begin(), begin()]);
		assert.deepEqual(both.map((each) => each === null).sort(), [false, true], "one under way at most");
		const begun = both.find((each) => each !== null)!.line.review;
		// Its folder is the one it was begun with here.
		const there = { ...verdict, at: "/nowhere" };
		assert.equal(await store.judge({ review: begun, ...there }, ctx), null, "nor one before the assignment");
		assert.notEqual(await store.advance({ review: begun, state: "reviewing" }, ctx), null);
		assert.notEqual(await store.judge({ review: begun, ...there }, ctx), null);
		await store.turnOn({ ...setting, runs: 2 }, ctx);
		assert.equal(await begin(), null, "not past the limit");
		await store.turnOn({ ...setting, runs: 5, setting: "another" as never }, ctx);
		assert.equal(await begin(), null, "nor for one that is not on any more");

		// A question, and what makes it needless: in either order, both at once, and written again after a restart.
		const on = (which: string) => store.turnOn({ ...setting, runs: 40, setting: which as never }, ctx);
		const asked = { worker, asked: "me", reason: "stalled", number: 0, person: "", at: epochNow() } as const;
		const ask = (request: string, which: string, after = begun) =>
			store.ask({ ...asked, request, setting: which as never, after, say: "open" }, ctx);
		const say = async (request: string) =>
			(await store.rulings({ worker }, ctx)).find((each) => each.request === request)?.say;
		const under = (which: string) => begin({ setting: { ...setting, setting: which } });
		await on("one");
		await ask("kept", "one");
		await ask("other", "one");
		await store.endAsks({ worker, but: "kept" }, ctx);
		assert.deepEqual([await say("kept"), await say("other")], ["open", "none"]);
		await ask("other", "one");
		assert.equal(await say("other"), "none", "written again it stays over");
		await on("two");
		await ask("late", "one");
		assert.deepEqual([await say("kept"), await say("late")], ["none", "none"], "given anew");
		for (const late of [false, true]) {
			const name = `round-${late}`;
			const newest = (await store.runs({ worker }, ctx)).at(-1)!.line.review;
			const acts = [() => ask(name, "two", newest), () => under("two")];
			const [, run] = await Promise.all((late ? acts.reverse() : acts).map((act) => act()));
			assert.equal(await say(name), "none", `${name}: the next round began`);
			await store.rule({ request: name, say: "stop", person: "me" }, ctx);
			assert.equal(await say(name), "none", "a late answer");
			const { review: live } = (run ?? (await store.live({ orchestrator: h.session }, ctx))[0])!.line;
			await store.advance({ review: live, state: "reviewing" }, ctx);
			await store.judge({ review: live, ...there }, ctx);
			await ask(`${name}, late`, "two", newest);
			assert.equal(await say(`${name}, late`), "none", "that round is over, too");
		}
		const { review: last } = (await store.runs({ worker }, ctx)).at(-1)!.line;
		await ask("again", "two", last);
		assert.equal(await say("again"), "open");
		await Promise.all([store.turnOff({ session: h.session }, ctx), ask("meanwhile", "two", last)]);
		assert.deepEqual([await say("again"), await say("meanwhile")], ["none", "none"], "turned off");
	}, context);
});

describe("turned off", () => {
	it("while a review is under way: it is over at once, its verdict is taken no more, and no run starts", async () => {
		const { h } = await r.orchestrator("Off");
		const { command, go } = r.waiting();
		let late: readonly string[] = [];
		r.reviewers.set("off", (_given, at, asked) => {
			late = asked.said.filter(({ role }) => role === "tool").map(({ text }) => text);
			return at === 0 ? bash(command) : at === 1 ? submit() : "ok";
		});
		await r.worked(h, "off");
		const begun = await r.ask(h, "off", 0);
		const session = begun.kind === "reviewing" ? begun.review.session : "";
		assert.deepEqual(await r.setReviewer(h, null), { kind: "off" });
		assert.deepEqual(
			(await r.lines(h)).map(({ state, why }) => [state, why]),
			[["failed", "turnedOff"]],
		);
		refused(await r.ask(h, "off"), /no reviewer is turned on/);
		// A verdict handed in now, as its agent's own call.
		const link = await r.w.t.client({ kind: "worker", session: session as never }, context);
		const { SessionReviews } = await import("../reviewer-contract.ts");
		const answer = await link.root(async (ctx) => {
			const held = await ctx.get(SessionReviews, { session: session as never });
			return held.submit(
				{ verdict: "approve", summary: "x", unverified: "", checks: [], earlier: [], findings: [] },
				ctx,
			);
		}, context);
		refused(answer, /this review is over/);
		await go();
		await new Promise((next) => setTimeout(next, 4000));
		assert.equal(
			late.some((text) => text.includes("Recorded")),
			false,
		);
		assert.deepEqual(
			(await r.lines(h)).map(({ state }) => state),
			["failed"],
		);
	});

	it("with the orchestrator's role, or when another person gives it: another role has no reviewer", async () => {
		const { h, place } = await r.orchestrator("Role");
		await r.worked(h, "role");
		await r.o.setRole(h.session, false);
		assert.equal((await stored(h)).setting, null);
		await r.o.setRole(h.session);
		refused(await r.ask(h, "role"), /an earlier role/);
		assert.deepEqual(await r.setReviewer(h, { model: r.reviewer, runs: 3 }).then((each) => each.kind), "on");
		const bo = await helper(r.w, h, [{ workspace: place.workspace } as never]);
		assert.equal((await r.o.setRole(h.session, true, bo.who)).kind, "on");
		assert.equal((await stored(h)).setting, null);
	});

	it("nothing is noted, asked or shown: `start` and `message` write no row", async () => {
		const h = await r.o.orchestrator(await r.o.project("Never on", r.worker));
		await r.worked(h, "never");
		await r.o.message(h, "never");
		await r.done(h, "never");
		assert.deepEqual(await stored(h), { setting: null, task: [], runs: [] });
		assert.equal(await r.mark(h), "none");
	});
});

describe("who may", () => {
	it("turn it on: a person who may configure the session, while it has the role", async () => {
		const h = await r.o.sessionIn(await r.o.project("Rights", r.worker));
		assert.deepEqual(await r.setReviewer(h), { kind: "refused", reason: "noRole" });
		await r.o.setRole(h.session);
		const bo = await helper(r.w, h);
		await bo.lose("configure");
		await assert.rejects(r.setReviewer(h, { model: r.reviewer, runs: 1 }, bo.who), /no Configure/);
		await assert.rejects(
			r.agents(h, (reviews, ctx) => reviews.setReviewer({ on: { model: r.reviewer, runs: 40 } }, ctx)),
			/a person does this/,
		);
		assert.equal((await r.setReviewer(h)).kind, "on");
	});

	it("ask: the orchestrator's own agents, not a person, nor another session", async () => {
		const { h, place } = await r.orchestrator("Asks");
		const other = await r.o.sessionIn(place);
		await r.worked(h, "asks");
		await assert.rejects(
			r.person(h.session, (reviews, ctx) => reviews.ask({ key: "asks", waitSeconds: 0 }, ctx)),
			/own agents/,
		);
		await assert.rejects(
			r.agents(other, (reviews, ctx) => reviews.ask({ key: "asks", waitSeconds: 0 }, ctx), h.session),
		);
		refused(await r.ask(other, "asks"), /not its project's orchestrator/);
		assert.equal((await r.lines(h)).length, 0);
	});

	it("nothing more, once the person who turned it on lost a right, or the switch is off", async () => {
		const { h, place } = await r.orchestrator("Lost rights");
		const bo = await helper(r.w, h, [{ workspace: place.workspace } as never]);
		assert.equal((await r.setReviewer(h, { model: r.reviewer, runs: 5 }, bo.who)).kind, "on");
		await r.worked(h, "lost");
		const need = (on: boolean) =>
			r.w.as(async (ctx) => {
				const held = await ctx.get(PlaceKind.contract, { workspace: place.workspace, thing: place.place as never });
				await withTicks(held, "edit")!.setOn({ on }, ctx);
			});
		await need(false);
		refused(await r.ask(h, "lost"), /switch is not on/);
		await need(true);
		await bo.lose("configure");
		refused(await r.ask(h, "lost"), /may no longer make its sessions here/);
		assert.equal((await r.lines(h)).length, 0);
	});
});

it("says which model new workers start with, and nothing where that can't be told", async () => {
	const { h, place } = await r.orchestrator("Their model");
	const of = (session: typeof h.session) => r.person(session, (reviews, ctx) => reviews.workerModel({}, ctx));
	assert.deepEqual(await of(h.session), r.worker);
	const other = await r.o.sessionIn(place);
	assert.equal(await of(other.session), null, "it starts none");
});

it("a checkout is removed by a person once its review is over, never with a file of its own in it", async () => {
	const { h } = await r.orchestrator("Discard");
	const { command, go } = r.waiting();
	r.reviewers.set("discard", (given, at, asked) =>
		at === 0 ? bash(`${command}; echo x > report`) : approves(given, at - 1, asked),
	);
	await r.worked(h, "discard");
	const begun = await r.ask(h, "discard", 0);
	const review = (begun.kind === "reviewing" && begun.review.review) as never;
	const discard = () => r.person(h.session, (reviews, ctx) => reviews.discard({ review }, ctx));
	const early = await discard();
	assert.match(early.kind === "kept" ? early.detail : early.kind, /under way/);
	await assert.rejects(
		r.agents(h, (reviews, ctx) => reviews.discard({ review }, ctx)),
		/a person does this/,
	);
	await go();
	const approved = await r.ask(h, "discard");
	assert.deepEqual(approved.kind === "approved" && approved.review.left, 1);
	const { path } = (await r.lines(h))[0]!;
	await eventually(
		"the reviewer's end",
		async () => (await discard()).kind === "kept" && !(await kept(discard)).includes("at work"),
	);
	assert.match(await kept(discard), /contains modified or untracked files/);
	assert.equal((await r.lines(h))[0]!.checkout, "there");
	git(path, "clean", "--quiet", "--force");
	assert.deepEqual(await discard(), { kind: "removed" });
	assert.deepEqual(
		[existsSync(path), (await r.lines(h))[0]!.checkout, await r.mark(h)],
		[false, "removed", "approved"],
	);
	assert.deepEqual(await discard(), { kind: "removed" });
});
const kept = async (discard: () => Promise<{ readonly kind: string; readonly detail?: string }>) =>
	(await discard()).detail ?? "";

it("an orchestrator removed for good takes its reviewer and its reviews along; the reviewers' sessions stay", async () => {
	const { h, place } = await r.orchestrator("Removed");
	await r.worked(h, "removed");
	assert.equal(await kind(r.ask(h, "removed")), "approved");
	const [run] = await r.lines(h);
	await r.w.as(async (ctx) => {
		const held = withTicks(await ctx.get(Workspace, { workspace: place.workspace }), "move")!;
		await held.archiveWorkspace({ workspace: h.workspace, archived: true }, ctx);
		await held.removeWorkspace({ workspace: h.workspace }, ctx);
	});
	const left = () =>
		r.w.t.host.root(async (ctx) => {
			const store = await ctx.get(ReviewsStore, {});
			const { worker, review } = run!;
			return [
				await store.setting({ session: h.session }, ctx),
				await store.one({ review }, ctx),
				(await store.task({ worker }, ctx)).length,
			];
		}, context);
	await eventually("its rows gone", async () => (await left())[1] === null);
	assert.deepEqual(await left(), [null, null, 0]);
	assert.equal(await r.o.parentOf(run!.session), place.workspace);
	assert.equal(git(run!.path, "rev-parse", "HEAD"), run!.commit);
});
