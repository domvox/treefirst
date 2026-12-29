// The rules of a review, from data alone: what comes next, what counts as progress, what the owner is asked, and what a
// verdict has to hold to. Every number of open problems is what the server counted, never what a model said.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	heldTo,
	judged,
	type Known,
	knownOf,
	markOf,
	type Now,
	next,
	type Ruled,
	type Run,
	stalledIn,
} from "../review-rules.ts";
import type { Finding, Verdict } from "../reviewer-contract.ts";
import { MAX_ROUNDS } from "../reviewer-contract.ts";

const TASK = "t";
const BASE = "b";
let made = 0;
/** A run on commit `at` that ended as `state`; its findings were sent once where there are some. */
const run = (state: Run["state"], open = 0, at = `c${++made}`, sent = state === "changes" ? 1 : 0): Run => ({
	review: `r${at}`,
	state,
	commit: at,
	tree: `tree ${at}`,
	base: BASE,
	task: TASK,
	open,
	sent,
});
/** The worker's work at commit `at`, its run ended unless said. */
const now = (at: string, ended = true): Now => ({ commit: at, tree: `tree ${at}`, base: BASE, task: TASK, ended });
const rounds = (...open: readonly number[]) => open.map((each) => run(each === 0 ? "approved" : "changes", each));
const goOn = (after: Run, reason: Ruled["reason"]): Ruled => ({ after: after.review, reason, say: "goOn" });

describe("what comes next", () => {
	it("starts the first round, waits for one under way, and takes an approval as the end", () => {
		assert.deepEqual(next([], [], now("c")), { kind: "start", round: 1 });
		for (const state of ["making", "reviewing"] as const)
			assert.deepEqual(next([run(state, 0, "c")], [], now("c")), { kind: "running" });
		assert.deepEqual(next([run("approved", 0, "c")], [], now("c")), { kind: "approved" });
	});

	it("starts nothing anew for what a person has to judge, and counts anew after it, as after an approval", () => {
		assert.deepEqual(next([run("incomplete", 0, "c")], [], now("c")), { kind: "incomplete" });
		assert.deepEqual(next([...rounds(3, 3), run("incomplete")], [], now("new")), { kind: "start", round: 1 });
	});

	it("counts an approval for no other commit, base or task", () => {
		const runs = [run("approved", 0, "c")];
		for (const other of [now("d"), { ...now("c"), base: "x" }, { ...now("c"), task: "x" }])
			assert.deepEqual(next(runs, [], other), { kind: "start", round: 1 });
	});

	it("sends findings once, waits for the worker, and then starts the next round", () => {
		const found = run("changes", 2, "c", 0);
		assert.deepEqual(next([found], [], now("c")), { kind: "send" });
		assert.deepEqual(next([{ ...found, sent: 1 }], [], now("d", false)), { kind: "fixing" });
		assert.deepEqual(next([{ ...found, sent: 1 }], [], now("d")), { kind: "start", round: 2 });
	});

	it("asks the owner when the worker ended and left the same files, whatever the commit; a yes sends them once more", () => {
		const found = run("changes", 2, "c");
		const same = { ...now("d"), tree: found.tree };
		assert.deepEqual(next([found], [], same), { kind: "owner", reason: "sameCommit" });
		// At work on other files it is not sent the old problems again, whatever was answered.
		assert.deepEqual(next([found], [goOn(found, "sameCommit")], now("d", false)), { kind: "fixing" });
		const yes = [goOn(found, "sameCommit")];
		assert.deepEqual(next([found], yes, same), { kind: "send" });
		assert.deepEqual(next([{ ...found, sent: 2 }], yes, same), { kind: "owner", reason: "sameCommit" });
	});

	for (const [open, then] of [
		[[3, 1, 0], { kind: "approved" }],
		[[3, 3], { kind: "start", round: 3 }],
		[[3, 3, 3], { kind: "owner", reason: "stalled" }],
		[[3, 1, 1], { kind: "start", round: 4 }],
		[[3, 1, 1, 1], { kind: "owner", reason: "stalled" }],
		// One fixed and one found is no progress, nor is one that comes back.
		[[3, 2, 3, 2], { kind: "owner", reason: "stalled" }],
		[[5, 4, 3, 2], { kind: "start", round: 5 }],
		[[5, 4, 3, 2, 1], { kind: "owner", reason: "rounds" }],
	] as const)
		it(`after ${open.join(", ")} open: ${JSON.stringify(then)}`, () => {
			const runs = rounds(...open);
			assert.deepEqual(next(runs, [], now(then.kind === "approved" ? runs.at(-1)!.commit : "new")), then);
		});

	it("gives one more round for one yes, and asks again after it", () => {
		const runs = rounds(3, 3, 3);
		const yes = [goOn(runs[2]!, "stalled")];
		assert.deepEqual(next(runs, yes, now("new")), { kind: "start", round: 4 });
		assert.deepEqual(next([...runs, ...rounds(3)], yes, now("newer")), { kind: "owner", reason: "stalled" });
	});

	it("lets no order of rounds go past the most without a yes", () => {
		const each = (left: number): number[][] =>
			left === 0 ? [[]] : each(left - 1).flatMap((open) => [1, 2, 3, 4, 5, 6].map((one) => [one, ...open]));
		for (const open of each(MAX_ROUNDS)) {
			const then = next(rounds(...open), [], now("new"));
			assert.equal(then.kind, "owner", open.join());
		}
	});

	it("counts anew after an approval", () => {
		assert.deepEqual(next(rounds(3, 3, 0), [], now("new")), { kind: "start", round: 1 });
		assert.deepEqual(next(rounds(3, 3, 0, 3), [], now("new")), { kind: "start", round: 2 });
	});

	it("tries once more after a run without a verdict, then asks; a run is no round", () => {
		const lost = [run("void"), run("failed")];
		assert.deepEqual(next(lost.slice(0, 1), [], now("new")), { kind: "start", round: 1 });
		assert.deepEqual(next(lost, [], now("new")), { kind: "owner", reason: "noVerdict" });
		assert.deepEqual(next(lost, [goOn(lost[1]!, "noVerdict")], now("new")), { kind: "start", round: 1 });
		assert.deepEqual(next([...lost, run("void")], [goOn(lost[1]!, "noVerdict")], now("new")), {
			kind: "owner",
			reason: "noVerdict",
		});
		assert.deepEqual(next([...rounds(3), ...lost.slice(0, 1)], [], now("new")), { kind: "start", round: 2 });
	});

	it("ends with a stop, whatever is new", () => {
		const runs = rounds(3, 3, 3);
		const stop: Ruled = { after: runs[2]!.review, reason: "stalled", say: "stop" };
		assert.deepEqual(next(runs, [stop], now("new")), { kind: "stopped" });
	});

	it("knows progress only by a new low", () => {
		assert.deepEqual(
			[[3], [3, 2, 1], [3, 3], [3, 1, 2, 1], [1, 5, 4, 3]].map((open) => stalledIn(open)),
			[0, 0, 1, 2, 3],
		);
	});
});

const finding = (id: string, kind: Finding["kind"] = "defect"): Finding => ({
	finding: id as Finding["finding"],
	blocking: kind !== "advice",
	kind,
	file: "lib/prices",
	line: 3,
	what: "Zero is shown as free",
	consequence: "Customers see a wrong offer",
	shown: "test/zero fails",
});
const said = ({ finding: _finding, blocking: _blocking, ...rest }: Finding) => rest;
const verdict = (over: Partial<Verdict>): Verdict => ({
	verdict: "approve",
	summary: "ok",
	unverified: "",
	checks: [],
	earlier: [],
	findings: [],
	...over,
});
const known = (id: string, open = true): Known => ({ finding: finding(id), commit: "c1", open });
const fixed = (id: string, how: "fixed" | "open" | "notKnown" = "fixed") => ({
	finding: id as Finding["finding"],
	now: how,
	shown: "read it",
});

describe("a verdict", () => {
	const refused = (given: Verdict, why: RegExp, before: readonly Known[] = []) => {
		const answer = judged(given, 2, before, [1]);
		assert.equal(typeof answer, "string", JSON.stringify(answer));
		assert.match(answer as string, why);
	};

	it("does not approve with a problem open, new or earlier", () => {
		refused(verdict({ findings: [said(finding(""))] }), /1 problems that block are open/);
		refused(verdict({ earlier: [fixed("R1.1", "open")] }), /1 problems that block are open/, [known("R1.1")]);
		refused(verdict({ earlier: [fixed("R1.1", "notKnown")] }), /1 problems that block are open/, [known("R1.1")]);
	});

	it("says something of every problem that is open, once, and of none that is not there", () => {
		refused(verdict({}), /R1\.1 is still open: say in `earlier`/, [known("R1.1")]);
		refused(verdict({ earlier: [fixed("R9.9")] }), /no earlier problem R9\.9/, [known("R1.1", false)]);
		refused(verdict({ earlier: [fixed("R1.1"), fixed("R1.1", "open")] }), /twice/, [known("R1.1")]);
	});

	it("asks for no changes without a reason that blocks: advice is none", () => {
		refused(verdict({ verdict: "changes" }), /can't be `changes`/);
		refused(verdict({ verdict: "changes", findings: [said(finding("", "advice"))] }), /advice never blocks/);
		refused(verdict({ verdict: "cannot", findings: [said(finding(""))] }), /the verdict is `changes`/);
	});

	it("does not approve with a check it calls failed, unless it says why that does not concern this commit", () => {
		const check = (result: "passed" | "failed" | "notRun", note = "") => ({ command: "npm test", result, note });
		refused(verdict({ checks: [check("passed"), check("failed")] }), /`npm test` failed: say in its `note` why/);
		refused(verdict({ checks: [check("failed", " \n ")] }), /say in its `note` why/);
		for (const unseen of ["\u200b", "\u200d", "\u200c \ufe0f", "\u2060\u00ad", "\u3164", "\u202e"])
			refused(verdict({ checks: [check("failed", unseen)] }), /say in its `note` why/);
		assert.equal(typeof verdict({ checks: [check("failed", "👨‍👩‍👧")] }), "object", "one that shows");
		const fine = [check("failed", "It fails on the base, too."), check("notRun"), check("passed")];
		const answer = judged(verdict({ checks: fine }), 1, [], []);
		assert.equal(typeof answer !== "string" && answer.state, "approved", String(answer));
		// What asks for changes, or could not judge, has said enough.
		for (const given of [{ verdict: "changes", findings: [said(finding(""))] }, { verdict: "cannot" }] as const)
			assert.notEqual(typeof judged(verdict({ ...given, checks: [check("failed")] } as never), 1, [], []), "string");
	});

	it("names a file and a line, but for proof that is missing", () => {
		refused(
			verdict({ verdict: "changes", findings: [{ ...said(finding("")), file: "", line: 0 }] }),
			/names no file/,
		);
		refused(verdict({ verdict: "changes", findings: [{ ...said(finding("")), line: 0 }] }), /names no line/);
		const proof = { ...said(finding("", "proof")), file: "", line: 0 };
		assert.equal((judged(verdict({ verdict: "changes", findings: [proof] }), 1, [], []) as { open: number }).open, 1);
	});

	it("is counted by the server: what is open, whether that is a new low, and what each new one is called", () => {
		const earlier = [fixed("R1.1"), fixed("R1.2", "open"), fixed("R1.3", "open")];
		const before = [known("R1.1"), known("R1.2"), known("R1.3", false), known("R1.4", false)];
		const given = verdict({
			verdict: "changes",
			earlier,
			findings: [said(finding("")), said(finding("", "advice"))],
		});
		const answer = judged(given, 2, before, [2]);
		assert.ok(typeof answer !== "string", String(answer));
		// One still open, one back again, one new; what is closed and not named stays closed.
		assert.deepEqual([answer.state, answer.open, answer.fewer], ["changes", 3, "no"]);
		assert.deepEqual(
			answer.findings.map((each) => [each.finding, each.blocking]),
			[
				["R2.1", true],
				["R2.2", false],
			],
		);
		const lower = judged(verdict({ verdict: "changes", findings: [said(finding(""))] }), 2, [], [2, 3]);
		assert.equal(typeof lower !== "string" && lower.fewer, "yes");
		const first = judged(verdict({}), 1, [], []);
		assert.deepEqual(typeof first !== "string" && [first.state, first.open, first.fewer], ["approved", 0, "first"]);
	});

	it("that it could not be judged closes nothing and opens nothing", () => {
		const answer = judged(verdict({ verdict: "cannot" }), 2, [known("R1.1")], [1]);
		assert.deepEqual(answer, { state: "failed", open: 1, fewer: "notKnown", findings: [] });
	});
});

it("knows the problems of this piece of work: closed only by `fixed`, open again when said so, none from before an approval", () => {
	const round = (
		commit: string,
		state: Run["state"],
		findings: Finding[],
		earlier: ReturnType<typeof fixed>[] = [],
	) => ({
		commit,
		state,
		findings,
		earlier: earlier.map((each) => ({ ...each, touched: "yes" as const })),
	});
	const old = [round("c0", "changes", [finding("R1.9")]), round("c1", "approved", [], [fixed("R1.9")])];
	const runs = [
		...old,
		round("c2", "changes", [finding("R1.1"), finding("R1.2"), finding("R1.3", "advice")]),
		round("c3", "void", []),
		round("c4", "changes", [finding("R2.1")], [fixed("R1.1"), fixed("R1.2", "notKnown")]),
	];
	const of = (all: typeof runs) => knownOf(all).map((each) => [each.finding.finding, each.commit, each.open]);
	assert.deepEqual(of(runs), [
		["R1.1", "c2", false],
		["R1.2", "c2", true],
		["R2.1", "c4", true],
	]);
	const back = round("c5", "changes", [], [fixed("R1.1", "open"), fixed("R1.2"), fixed("R2.1")]);
	assert.deepEqual(
		of([...runs, back]).map(([id, , open]) => [id, open]),
		[
			["R1.1", true],
			["R1.2", false],
			["R2.1", false],
		],
	);
	assert.deepEqual(of(old), []);
});

describe("the mark a view shows", () => {
	const line = (each: Run) => ({
		...each,
		missing: [],
		failedChecks: 0,
		round: 1,
		startedAt: 1 as never,
		endedAt: 2 as never,
	});
	const at = { commit: "c", base: BASE, task: TASK, clean: true };
	const state = (runs: readonly Run[], stands: Parameters<typeof markOf>[3] = at, ruled: readonly Ruled[] = []) =>
		markOf(runs.map(line), ruled, undefined, stands).state;

	it("is approved only for the very commit, base and task, read, with nothing uncommitted", () => {
		const runs = [run("approved", 0, "c")];
		assert.equal(state(runs), "approved");
		for (const other of [{ commit: "d" }, { base: "x" }, { task: "x" }, { clean: false }])
			assert.equal(state(runs, { ...at, ...other }), "outOfDate", JSON.stringify(other));
		assert.equal(markOf(runs.map(line), [], undefined, undefined).state, "notKnown");
	});

	it("is incomplete, and never approved, where the reviewer did not get everything", () => {
		for (const missing of [["unknown"], ["messagesCut"], ["rulesCut"], ["unknown", "rulesCut"]] as const) {
			assert.equal(heldTo("approved", missing), "incomplete");
			// Whichever of both the run says: what is missing decides.
			for (const said of ["incomplete", "approved"] as const) {
				const runs = [{ ...line(run(said, 0, "c")), missing: [...missing] }];
				const now = markOf(runs, [], undefined, at);
				assert.deepEqual([now.state, now.missing], ["incomplete", missing]);
				assert.equal(markOf(runs, [], undefined, { ...at, commit: "d" }).state, "outOfDate");
				assert.equal(markOf(runs, [], undefined, undefined).state, "notKnown");
			}
		}
		assert.deepEqual([heldTo("approved", []), heldTo("changes", ["unknown"])], ["approved", "changes"]);
	});

	it("says how many checks the newest run called failed, whatever its state", () => {
		for (const said of ["approved", "changes"] as const) {
			const runs = [
				{ ...line(run("changes", 1, "b")), failedChecks: 5 },
				{ ...line(run(said, 0, "c")), failedChecks: 2 },
			];
			assert.equal(markOf(runs, [], undefined, at).failedChecks, 2);
		}
		assert.equal(markOf([], [], undefined, at).failedChecks, 0);
	});

	it("says each other state as it is, and never approved", () => {
		assert.equal(state([]), "none");
		assert.equal(state([run("approved", 0, "c"), run("reviewing", 0, "c")]), "reviewing");
		assert.equal(state([run("changes", 2, "c")]), "changes");
		assert.equal(state([run("approved", 0, "c"), run("void", 0, "c")]), "noVerdict");
		const stalled = rounds(3, 3, 3);
		const asked = markOf(stalled.map(line), [], undefined, at);
		assert.deepEqual([asked.state, asked.asks, asked.open], ["owner", "stalled", 3]);
		assert.equal(state(stalled, at, [{ after: stalled[2]!.review, reason: "stalled", say: "stop" }]), "stopped");
		assert.equal(markOf([line(run("changes", 2, "c"))], [], "sameCommit", at).asks, "sameCommit");
	});
});
