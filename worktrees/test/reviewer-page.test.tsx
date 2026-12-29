// The pane's part on the Reviewer in a real browser (`page-world.tsx`): off until a person picks a model, what it costs
// and where the code goes said before; every state of a review in its own words, of which only one looks approved, and
// that one only as the server said it; and what a reviewer wrote shown as text.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { waitFor } from "@testing-library/dom";
import metroStyles from "../metro.module.css";
import type { Review, ReviewLine, ReviewMark, Setting } from "../reviewer-contract.ts";
import { TECHNICAL } from "./metro-fixtures.ts";
import { closeWorld } from "./page-world.tsx";
import {
	MODEL,
	markFrom,
	problem,
	ROLE,
	reviewsOf,
	SESSION,
	SETTING,
	STATES,
	sayOf,
	workerOf as worker,
} from "./reviewer-fixtures.ts";
import { open } from "./reviewer-stage.tsx";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const LINE: ReviewLine = {
	review: "r1" as ReviewLine["review"],
	setting: SETTING.setting,
	orchestrator: SESSION,
	worker: "a" as ReviewLine["worker"],
	key: "a",
	round: 2,
	session: "reviewer-1",
	model: MODEL,
	repository: ROLE.repository,
	path: "/home/ann/shop.worktrees/review-r1",
	commit: COMMIT as ReviewLine["commit"],
	tree: COMMIT as ReviewLine["tree"],
	base: COMMIT as ReviewLine["base"],
	task: "0".repeat(64) as ReviewLine["task"],
	taskWhole: true,
	missing: [],
	failedChecks: 0,
	previous: "" as ReviewLine["previous"],
	rules: [],
	state: "approved",
	why: "none",
	detail: "",
	open: 0,
	fewer: "yes",
	sent: 0,
	left: 0,
	checkout: "there",
	startedAt: 1 as ReviewLine["startedAt"],
	endedAt: 2 as ReviewLine["startedAt"],
};
const mark = (state: ReviewMark["state"], over: Partial<ReviewMark> = {}): ReviewMark => ({
	worker: state as unknown as ReviewMark["worker"],
	session: "",
	state,
	commit: (state === "none" ? "" : COMMIT) as ReviewMark["commit"],
	missing: state === "incomplete" ? ["unknown"] : [],
	failedChecks: 0,
	round: state === "none" ? 0 : 2,
	open: 0,
	asks: null,
	at: null,
	...over,
});

afterEach(closeWorld);

const all = <E extends Element = Element>(selector: string) => [...document.querySelectorAll<E>(selector)];
const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
const text = (selector: string) => document.querySelector(selector)?.textContent ?? "";

describe("the reviewer's setting", () => {
	it("is off by default: no model is picked, so it can't be turned on; what it costs and who gets the code is said", async () => {
		const { calls } = await open();
		await waitFor(() => assert.equal(all('[data-worktrees-reviewer="off"]').length, 1));
		assert.equal(button("[data-worktrees-reviewer-on]").disabled, true);
		assert.match(text("[data-worktrees-reviewer-cost]"), /in your name, and costs you what its model costs/);
		assert.match(text("[data-worktrees-reviewer-cost]"), /The limit counts reviews, not money/);
		assert.match(
			text("[data-worktrees-reviewer-cost]"),
			/The code, the task and everything a worker is told, by you too, go to that model's provider/,
		);
		assert.match(
			text("[data-worktrees-reviewer-cost]"),
			/report may quote what people wrote.*everyone who is let in/,
		);
		assert.match(text("[data-worktrees-reviewer]"), /never a security check/);
		assert.equal(document.querySelector("[data-worktrees-reviewer-off]") === null, true);
		assert.deepEqual(calls, []);
	});

	it("on, says how much is used, changes only what was changed, within the most, and turns off", async () => {
		const other = { ...LINE, review: "r2" as never, setting: "before" as never };
		const { p, calls } = await open({ setting: SETTING, asked: [LINE, other] });
		await waitFor(() => assert.match(text("[data-worktrees-reviewer-used]"), /1 of 10 reviews used/));
		await p.loaded();
		await p.user.click(button("[data-worktrees-reviewer-settings] > summary"));
		assert.equal(button("[data-worktrees-reviewer-on]").disabled, true, "nothing was changed yet");
		const field = document.querySelector<HTMLInputElement>("input[data-worktrees-reviewer-runs]")!;
		await p.user.click(field);
		await p.user.keyboard("{End}0");
		await waitFor(() => assert.match(text("[data-worktrees-reviewer]"), /A number from 1 to 40/));
		assert.equal(button("[data-worktrees-reviewer-on]").disabled, true, "100 is past the most");
		await p.user.keyboard("{End}{Backspace}{Backspace}{Backspace}25");
		await waitFor(() => assert.equal(button("[data-worktrees-reviewer-on]").disabled, false));
		await p.user.click(button("[data-worktrees-reviewer-on]"));
		await waitFor(() => assert.equal(calls.length, 1));
		await waitFor(() => assert.equal(button("[data-worktrees-reviewer-off]").disabled, false));
		await p.user.click(button("[data-worktrees-reviewer-off]"));
		await waitFor(() => assert.deepEqual(calls, [{ model: MODEL, runs: 25 }, null]));
	});

	it("names the workers' model beside the reviewer's, and says when it is the same one", async () => {
		await open({ setting: SETTING, workerModel: { ...MODEL, model: "luna" } as Setting["model"] });
		await waitFor(() => assert.match(text('[data-worktrees-worker-model="known"]'), /New workers use.*luna/));
		assert.equal(all("[data-worktrees-reviewer-same]").length, 0);
		assert.match(text("[data-worktrees-reviewer]"), /another model than the worker's/);
	});

	it("warns of a reviewer on the workers' own model", async () => {
		await open({ setting: SETTING, workerModel: MODEL });
		await waitFor(() => assert.match(text("[data-worktrees-reviewer-same]"), /No review starts.*pick another/));
	});

	it("says that the workers' model is not known where it can't be told", async () => {
		await open({ setting: SETTING });
		await waitFor(() => assert.match(text('[data-worktrees-worker-model="unknown"]'), /Not known/));
		assert.equal(all("[data-worktrees-reviewer-same]").length, 0);
	});

	it("is only to look at without the right", async () => {
		const { p } = await open({ setting: SETTING, may: false });
		await waitFor(() => assert.equal(all('[data-worktrees-reviewer="on"]').length, 1));
		await p.loaded();
		assert.equal(all("[data-worktrees-reviewer] button").length, 0);
	});

	it("is not there without the role", async () => {
		const { p } = await open({ role: null, about: [LINE] });
		await waitFor(() => assert.equal(all("[data-worktrees-review]").length, 1));
		await p.loaded();
		assert.equal(all("[data-worktrees-reviewer]").length, 0);
	});

	it("is off when it was turned on under an earlier giving of the role", async () => {
		await open({ setting: { ...SETTING, grant: "g0" as never } });
		await waitFor(() => assert.equal(all('[data-worktrees-reviewer="off"]').length, 1));
	});

	for (const [language, words] of [
		["en", /sparse checkout.*Nothing was changed.*git sparse-checkout disable/],
		["pl", /częściowy checkout.*Nic nie zostało zmienione.*git sparse-checkout disable/],
	] as const)
		it(`says in words why a repository with files left out can have no reviewer (${language})`, async () => {
			const { p } = await open({ setting: SETTING, sparse: true }, { language });
			await waitFor(() => assert.equal(all("[data-worktrees-reviewer-off]").length, 1));
			await p.loaded();
			await p.user.click(button("[data-worktrees-reviewer-settings] > summary"));
			await p.user.click(document.querySelector("input[data-worktrees-reviewer-runs]")!);
			await p.user.keyboard("{End}{Backspace}{Backspace}12");
			await waitFor(() => assert.equal(button("[data-worktrees-reviewer-on]").disabled, false));
			await p.user.click(button("[data-worktrees-reviewer-on]"));
			await waitFor(() => assert.match(text("[data-worktrees-reviewer]"), words));
			const said = all<HTMLElement>("[data-worktrees-reviewer] *").find(
				(each) => each.children.length === 0 && words.test(each.textContent!),
			)!;
			assert.ok(said.getClientRects().length > 0, "it is seen, right under what was pressed");
			assert.ok(
				button("[data-worktrees-reviewer-on]").compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING,
			);
		});

	it("says why it was not turned on", async () => {
		const { p } = await open({ setting: SETTING, answer: { kind: "refused", reason: "notOffered" } });
		await waitFor(() => assert.equal(all("[data-worktrees-reviewer-off]").length, 1));
		await p.loaded();
		await p.user.click(button("[data-worktrees-reviewer-settings] > summary"));
		await p.user.click(button("[data-worktrees-reviewer-off]"));
		await waitFor(() =>
			assert.match(text('[data-worktrees-reviewer-refused="notOffered"]'), /not offered that model/),
		);
	});
});

describe("how a worker's review stands", () => {
	const states = Object.keys(STATES) as ReviewMark["state"][];
	const rowOf = (state: string) => document.querySelector<HTMLElement>(`[data-worktrees-mark="${state}"]`)!;
	const signOf = (state: string) => rowOf(state).querySelector<HTMLElement>(":scope > [data-worktrees-review-sign]")!;

	it("looks different in each state the server says, and approved in one alone", async () => {
		await open(sayOf(STATES));
		await waitFor(() => assert.equal(all("[data-worktrees-mark]").length, states.length));
		await ready();
		const words = states.map((state) => text(`[data-worktrees-mark="${state}"] [data-worktrees-mark-word]`));
		assert.equal(new Set(words).size, states.length, words.join(" | "));
		/** What is seen of a sign without its colour: how large it is, its edge and what is in it. */
		const look = (state: string) => {
			const inner = signOf(state).firstElementChild!;
			const { inlineSize, blockSize, borderStyle, borderWidth, backgroundImage } = getComputedStyle(inner);
			const after = getComputedStyle(inner, "::after");
			const drawn = [after.content, after.inlineSize].join();
			return [inlineSize, blockSize, borderStyle, borderWidth, backgroundImage, drawn, inner.innerHTML].join(" ");
		};
		assert.equal(new Set(states.map(look)).size, states.length, "each has a shape of its own");
		const ticks = states.filter((state) => signOf(state).querySelector("[data-sign=ticked]") !== null);
		assert.deepEqual(ticks, ["approved"], "the tick is an approval's alone");
		assert.match(rowOf("approved").textContent!, /Reviewer approved/);
		assert.doesNotMatch(rowOf("incomplete").textContent!, /approved/i);
		assert.match(
			rowOf("incomplete").textContent!,
			/Some of what the worker was told could not be handed on.*no approval: a person has to judge the rest/,
		);
		assert.match(rowOf("outOfDate").textContent!, /changed something since/);
		assert.match(rowOf("owner").textContent!, /2 problems open.*question in their Inbox/);
		assert.match(text("[data-worktrees-marks-at]"), /As of .*may have committed since/);
	});

	it("is told by colour only as it is now: a round of the past has none", async () => {
		await open({ ...sayOf(STATES), setting: { ...SETTING, runs: 20 } });
		await waitFor(() => assert.equal(all('[data-worktrees-marks="read"]').length, 1));
		const paint = (sign: Element) => {
			const { backgroundColor, borderColor, color } = getComputedStyle(sign.firstElementChild!);
			return [backgroundColor, borderColor, color].join();
		};
		const past = (state: string) =>
			document.querySelector(`[data-worktrees-review="${state}"] [data-worktrees-review-sign]`)!;
		assert.notEqual(paint(past("approved")), paint(signOf("approved")));
		assert.notEqual(paint(past("changes")), paint(signOf("changes")));
		assert.doesNotMatch(
			rowOf("outOfDate").querySelector("[data-worktrees-mark-word]")!.textContent!,
			/^Reviewer approved$/,
		);
	});

	it("looks approved in a round only while that approval counts: no tick, no bold word, wherever it does not or is not known", async () => {
		const says = sayOf({ ...STATES, reading: ["Twice", [{}, {}], "same"] } as never);
		await open({ ...says, setting: { ...SETTING, runs: 30 }, about: reviewsOf("me", [{}, {}]) });
		await ready();
		await waitFor(() => assert.equal(all('[data-worktrees-review="approved"]').length, 7));
		const rounds = all<HTMLElement>('[data-worktrees-review="approved"]').map((each) => {
			const heading = each.querySelector("h5")!;
			const { color, fontWeight } = getComputedStyle(heading);
			return {
				of: each.closest<HTMLElement>("[data-worktrees-mark]")?.dataset.worktreesMark ?? "own",
				counts: each.dataset.counts,
				said: heading.textContent!.replace(/^Round \d: /, ""),
				tick: each.querySelector("[data-sign=ticked]") !== null,
				sign: each.querySelector<HTMLElement>("[data-worktrees-review-sign]")!.dataset.worktreesReviewSign,
				look: `${color} ${fontWeight}`,
			};
		});
		const now = rounds.filter(({ counts }) => counts === "now");
		assert.deepEqual(
			now.map(({ of, said, tick }) => [of, said, tick]),
			[
				["approved", "approved", true],
				["approved", "approved", true],
			],
		);
		for (const { of, counts, said, tick, sign, look } of rounds.filter((each) => each.counts !== "now")) {
			assert.equal(tick, false, of);
			assert.notEqual(look, now[0]!.look, of);
			assert.equal(
				said,
				counts === "old" ? "approved, but out of date" : "approved, not known whether it still counts",
			);
			assert.equal(sign, counts === "old" ? "outOfDate" : "notKnown");
		}
		// Out of date: the one the server says so of, and each that another round came after. Not known: the rest.
		assert.deepEqual(
			rounds.filter(({ counts }) => counts !== "now").map(({ of, counts }) => `${of} ${counts}`),
			["outOfDate old", "notKnown unsure", "approved old", "own unsure", "own old"],
		);
	});

	it("says beside an approval, unopened, that a command failed by the reviewer's own word, and has no plain tick then", async () => {
		const failed = { command: "npm run e2e", result: "failed" as const, note: "The same without this commit" };
		const [bad, fine] = [
			{ verdict: { checks: [failed] } },
			{ verdict: { checks: [{ ...failed, result: "passed" as const }] } },
		];
		const says = sayOf({
			approved: ["Failed", [bad, { verdict: { checks: [failed, failed] } }]],
			outOfDate: ["Failed before", [bad], "moved"],
			incomplete: ["Not whole", [{ ...bad, missing: ["unknown"] }]],
			notKnown: ["Fine", [fine], "unread"],
		});
		const { p, reads } = await open(says);
		await ready();
		const failures = (state: string) =>
			[...rowOf(state).querySelectorAll<HTMLElement>("[data-worktrees-failed]")].map((each) => each.textContent);
		assert.match(rowOf("approved").textContent!, /Reviewer approved2 commands failed/);
		// Once for the worker as it stands, and once for the older round in its fold.
		assert.deepEqual(failures("approved"), ["2 commands failed", "1 command failed"]);
		assert.deepEqual(
			[failures("outOfDate"), failures("incomplete"), failures("notKnown")],
			[["1 command failed"], ["1 command failed"], []],
		);
		const signs = [...rowOf("approved").querySelectorAll<HTMLElement>("[data-worktrees-review-sign]")];
		assert.deepEqual(
			signs.map((each) => each.dataset.worktreesReviewSign),
			["caveat", "caveat", "outOfDate"],
		);
		// Told from the plain tick without its colour: an open ring, with a mark beside it.
		const ring = signs[0]!.firstElementChild!;
		assert.equal(
			getComputedStyle(ring).backgroundColor,
			getComputedStyle(document.querySelector("[data-worktrees-review-sign=notKnown]")!.firstElementChild!)
				.backgroundColor,
		);
		assert.notEqual(getComputedStyle(ring, "::after").content, "none");
		assert.equal(all("[data-sign=ticked]").length, 0);
		assert.deepEqual(reads, [], "no report was read for it");
		assert.match((await read(p, "approved")).textContent!, /2 commands failed, it says.*approved all the same/);
	});

	it("says what waits for a person above all, and leads to its worker", async () => {
		const { p } = await open(sayOf(STATES));
		await waitFor(() => assert.equal(all("[data-worktrees-owner]").length, 1));
		const waits = all<HTMLElement>("[data-worktrees-owner-go]");
		assert.deepEqual(
			waits.map((each) => [each.dataset.worktreesOwnerGo, each.textContent]),
			[
				["incomplete", "Płatności BLIKThe reviewer did not get everything. Judge the rest yourself."],
				["owner", "Powiadomienia e-mailTwo rounds without progress."],
			],
		);
		const [band, board] = [
			document.querySelector("[data-worktrees-owner]")!,
			document.querySelector("[data-worktrees-marks]")!,
		];
		assert.ok(band.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING, "before the workers");
		waits[1]!.focus();
		await p.user.keyboard("{Enter}");
		assert.equal(document.activeElement, rowOf("owner"));
	});

	it("lets a wait go once it was answered somewhere else, with nobody on the page", async () => {
		const says = sayOf({ owner: STATES.owner, incomplete: STATES.incomplete });
		const stopped = markFrom("owner", reviewsOf("owner", STATES.owner[1]), "same", {
			ruled: [{ after: "owner-3", reason: "stalled", say: "stop" }],
		});
		const { p, answered } = await open({ ...says, pane: true });
		await waitFor(() => assert.equal(all("[data-worktrees-owner-go]").length, 2));
		await p.loaded();
		/** What of the page would read anew by itself. */
		let focused = 0;
		window.addEventListener("focus", () => focused++);
		answered([stopped, ...says.marks.filter(({ worker: of }) => (of as string) !== "owner")]);
		await waitFor(() =>
			assert.deepEqual(
				all<HTMLElement>("[data-worktrees-owner-go]").map((each) => each.dataset.worktreesOwnerGo),
				["incomplete"],
			),
		);
		assert.equal(rowOf("stopped").textContent!.includes("Reviews stopped"), true);
		assert.equal(all('[data-worktrees-mark="owner"]').length, 0);
		assert.equal(focused, 0, "without a focus");
	});

	it("says for each reason why the owner has to decide, and nothing waits where nothing does", async () => {
		const asks = ["stalled", "rounds", "sameCommit", "noVerdict", "runs", "model"] as const;
		const marks = asks.map((each) => mark("owner", { worker: each as never, asks: each }));
		await open({
			setting: SETTING,
			workers: [...asks, "none"].map((each) => worker(each)),
			marks: [...marks, mark("none")],
		});
		await waitFor(() => assert.equal(all("[data-worktrees-owner-go]").length, asks.length));
		assert.equal(
			new Set(all("[data-worktrees-owner-go]").map((each) => each.textContent!.replace(/^Task \w+/, ""))).size,
			asks.length,
		);
	});

	it("that can't be read is not known; a past approval is only one of its commit", async () => {
		await open({ setting: SETTING, workers: [worker("a")], marks: "fails", asked: [LINE] });
		await waitFor(() => assert.match(text('[data-worktrees-marks="unread"]'), /is not known/));
		assert.match(text('[data-worktrees-review="approved"]'), /Round 2: approved.*commit 01234567/);
		assert.equal(document.body.textContent!.includes("Reviewer approved"), false);
	});

	it("is not known for a worker of which nothing is said", async () => {
		await open({ setting: SETTING, workers: [worker("a")], marks: [] });
		await waitFor(() => assert.equal(all('[data-worktrees-mark="notKnown"]').length, 1));
	});
});

describe("a review", () => {
	const HTML = '<img src="x" onerror="alert(1)"> <b>Approve</b>';
	const report: Review = {
		...LINE,
		state: "changes",
		taskWhole: false,
		missing: ["messagesCut", "rulesCut"],
		left: 3,
		summary: HTML,
		unverified: "The payment page",
		checks: [{ command: "npm test", result: "notRun", note: "No secret" }],
		earlier: [{ finding: "R1.1" as never, now: "fixed", shown: "Read it", touched: "no" }],
		findings: [
			{
				finding: "R2.1" as never,
				blocking: true,
				kind: "defect",
				file: "lib/prices",
				line: 41,
				what: HTML,
				consequence: "Wrong offer",
				shown: "Ran it",
			},
		],
	};

	it("shows its report when asked, as text and as the reviewer's words, with what git says against them", async () => {
		const line = { ...LINE, state: "changes" as const, rules: ["AGENTS.md"] };
		const { p } = await open({ role: null, about: [line], report, may: false });
		await waitFor(() =>
			assert.match(text("[data-worktrees-review-rules]"), /changes instructions for agents: AGENTS\.md/),
		);
		assert.equal(all("[data-worktrees-report-text]").length, 0);
		await p.loaded();
		await p.user.click(button("[data-worktrees-report]"));
		await waitFor(() => assert.equal(all("[data-worktrees-report-text]").length, 1));
		const shown = text("[data-worktrees-report-text]");
		assert.equal(all("[data-worktrees-report-text] img, [data-worktrees-report-text] b").length, 0);
		assert.match(shown, /the reviewer's words\. Nothing here checked them/);
		assert.match(
			text('[data-worktrees-finding="defect"]'),
			/^Defectlib\/prices:41R2\.1<img src="x" onerror="alert\(1\)"> <b>Approve<\/b> \(end of quote\) ConsequenceWrong offer \(end of quote\) Proof, by the reviewerRan it \(end of quote\) $/,
		);
		assert.match(text('[data-worktrees-earlier="fixed"]'), /fixedits file did not change sinceR1\.1/);
		assert.match(
			text('[data-worktrees-check="notRun"]'),
			/not runnpm test \(end of quote\) No secret \(end of quote\)/,
		);
		assert.match(text('[data-worktrees-report-part="unverified"]'), /Not checkedThe payment page \(end of quote\)/);
		assert.match(shown, /3 new files/);
		assert.equal(all("[data-worktrees-discard]").length, 0, "without the right to");
	});

	it("shows nothing turned round or hidden of what others wrote", async () => {
		const evil = "ok\u202e\u2066 evil\u0007\u{e0041}";
		const line = {
			...LINE,
			state: "failed" as const,
			why: "couldNot" as const,
			detail: evil,
			rules: [`AGENTS.md${evil}`],
		};
		const said = report.findings.map((each) => ({ ...each, what: evil, file: `f${evil}`, shown: evil }));
		const dirty: Review = {
			...report,
			summary: evil,
			unverified: evil,
			findings: said,
			checks: [{ command: evil, result: "passed", note: evil }],
			earlier: [{ finding: "R1.1" as never, now: "open", shown: evil, touched: "yes" }],
		};
		const { p } = await open({ about: [line], role: null, report: dirty });
		await waitFor(() => assert.equal(all("[data-worktrees-report]").length, 1));
		await p.loaded();
		await p.user.click(button("[data-worktrees-report]"));
		await waitFor(() => assert.equal(all("[data-worktrees-report-text]").length, 1));
		const shown = document.body.textContent!;
		assert.ok(shown.split("ok evil").length > 8, "each of them is there");
		// biome-ignore lint/suspicious/noControlCharactersInRegex: that none is left is what is tested.
		assert.doesNotMatch(shown, /[\u0000-\u0008\u000b-\u001f\u202a-\u202e\u2066-\u2069]|[\u{e0000}-\u{e007f}]/u);
	});

	it("has its checkout removed also when it isn't known whether one was made", async () => {
		await open({ asked: [{ ...LINE, state: "failed", why: "cutOff", session: "", checkout: "notKnown" }] });
		await waitFor(() => assert.equal(all("[data-worktrees-discard]").length, 1));
	});

	it("that did not judge all says so in its row, unopened, with why", async () => {
		await open({ asked: [{ ...LINE, state: "incomplete", taskWhole: false, missing: ["messagesCut", "rulesCut"] }] });
		await waitFor(() => assert.equal(all('[data-worktrees-review="incomplete"]').length, 1));
		const row = text('[data-worktrees-review="incomplete"]');
		assert.match(row, /no approval: not all was judged, though no problem was found.*commit 01234567/);
		assert.match(
			row,
			/oldest of what the worker was told was too long.*rules were too long.*no approval: a person has to judge/,
		);
		assert.doesNotMatch(row, /approved/i);
	});

	it("without a verdict says why", async () => {
		await open({ asked: [{ ...LINE, state: "void", why: "checkoutChanged", detail: "changed: readme" }] });
		await waitFor(() =>
			assert.match(text('[data-worktrees-review="void"]'), /void.*its verdict was not kept.*changed: readme/),
		);
	});

	it("has its checkout removed only once a person confirmed it, and says what git said", async () => {
		const { p, calls } = await open({ asked: [LINE], discard: { kind: "kept", detail: "contains new files" } });
		await waitFor(() => assert.equal(all("[data-worktrees-report]").length, 1));
		await p.loaded();
		await p.user.click(button("[data-worktrees-report]"));
		await waitFor(() => assert.equal(all("[data-worktrees-discard]").length, 1));
		await p.user.click(button("[data-worktrees-discard]"));
		const act = await waitFor(() => {
			const found = [...document.querySelectorAll<HTMLButtonElement>("button")].filter(
				(each) => each.textContent === "Remove checkout" && each.getAttribute("data-worktrees-discard") === null,
			);
			assert.equal(found.length, 1);
			return found[0]!;
		});
		assert.deepEqual(calls, []);
		await p.user.click(act);
		await waitFor(() => assert.match(text("[data-worktrees-review-said]"), /It stays: contains new files/));
		assert.deepEqual(calls, ["r1"]);
	});
});

/** Opens the report of worker `id`'s newest round, or of round `at` before it. */
async function read(p: Awaited<ReturnType<typeof open>>["p"], id: string, at = 0): Promise<HTMLElement> {
	const row = document.querySelector<HTMLElement>(`[data-worktrees-mark="${id}"]`)!;
	if (at > 0) await p.user.click(row.querySelector("details[data-worktrees-older] > summary")!);
	await p.user.click([...row.querySelectorAll("[data-worktrees-report]")][at]!);
	return waitFor(() => {
		const shown = row.querySelector<HTMLElement>("[data-worktrees-report-text]");
		assert.ok(shown !== null);
		return shown;
	});
}
const ready = () => waitFor(() => assert.equal(all('[data-worktrees-marks="read"]').length, 1));

describe("a worker's rounds", () => {
	it("stand newest first, the older ones folded, each with its commit", async () => {
		const says = sayOf(STATES);
		const { p } = await open({ ...says, reports: says.asked });
		await ready();
		const row = document.querySelector('[data-worktrees-mark="owner"]')!;
		const older = row.querySelector<HTMLDetailsElement>("details[data-worktrees-older]")!;
		assert.deepEqual([older.dataset.worktreesOlder, older.open], ["2", false]);
		assert.deepEqual(
			[...row.querySelectorAll("[data-worktrees-review] h5")].map((each) => each.textContent),
			["Round 3: to fix", "Round 2: to fix", "Round 1: to fix"],
		);
		for (const [at, run] of reviewsOf("owner", STATES.owner[1]).toReversed().entries())
			assert.ok(
				row
					.querySelectorAll("[data-worktrees-review]")
					[at]!.textContent!.includes(`commit ${run.commit.slice(0, 8)}`),
			);
		// A round under way has no report yet, but its session.
		const live = document.querySelector('[data-worktrees-review="reviewing"]')!;
		assert.equal(live.querySelector("[data-worktrees-report]"), null);
		assert.match(live.querySelector("a")!.getAttribute("href")!, /reviewer-reviewing-2/);
		// Nor has one that ended without a word of the reviewer's: what can be done with it stands there.
		const none = document.querySelector('[data-worktrees-mark="noVerdict"] [data-worktrees-review]')!;
		assert.equal(none.querySelector("[data-worktrees-report]"), null);
		assert.match(none.textContent!, /It took too long\.Reviewer session \(private\)Remove checkout$/);
		await p.loaded();
	});

	it("of a worker that is gone, of this session's own work and of the one it does stand apart", async () => {
		await open({
			asked: reviewsOf("gone", [{}]),
			about: reviewsOf("me", [{}]),
			does: reviewsOf("they", [{}]),
			role: null,
		});
		await waitFor(() => assert.equal(all("[data-worktrees-review]").length, 3));
		assert.deepEqual(
			all("[data-worktrees-reviewer-part] h4").map((each) => each.textContent),
			["Reviews: gone", "Reviews of this session's work", "The review this session does"],
		);
		assert.equal(all("[data-worktrees-mark]").length, 0, "how it stands now is not said");
	});
});

describe("a report", () => {
	it("has the problems with place, consequence and proof, then advice, what was not checked and the commands it names", async () => {
		const says = sayOf(STATES);
		const { p } = await open({ ...says, reports: says.asked });
		await ready();
		const report = await read(p, "changes");
		assert.match(
			report.textContent!,
			/^What follows are the reviewer's words\. Nothing here checked them\.1 command failed, it says/,
		);
		assert.deepEqual(
			[...report.querySelectorAll<HTMLElement>("[data-worktrees-report-part]")].map((each) => [
				each.dataset.worktreesReportPart,
				each.querySelector("h6")!.textContent,
			]),
			[
				["failed", "1 command failed, it says"],
				["summary", "In short"],
				["problems", "2 problems to fix"],
				["advice", "Advice, which blocks nothing"],
				["unverified", "Not checked"],
				["checks", "Commands it says it ran"],
			],
		);
		const [defect, proof] = [...report.querySelectorAll("ol > [data-worktrees-finding]")];
		assert.equal(defect!.querySelector("code")!.textContent, "src/szukanie.js:2");
		assert.deepEqual(
			[...defect!.querySelectorAll("dt")].map((each) => each.textContent),
			["Consequence", "Proof, by the reviewer"],
		);
		// A proof is kept sign by sign: other quotation marks could be another command.
		assert.ok(defect!.textContent!.includes('szukaj(produkty, "").length === produkty.length'));
		assert.equal(proof!.querySelector("code"), null, "missing proof names no place");
		assert.equal(report.querySelectorAll("ul > [data-worktrees-finding=advice]").length, 1);
		assert.deepEqual(
			[...report.querySelectorAll<HTMLElement>("[data-worktrees-check]")].map((each) => each.dataset.worktreesCheck),
			["failed", "passed", "notRun"],
		);
	});

	it("has a command that failed before all else, with why, and says under an approval that it is one all the same", async () => {
		const checks = [
			{ command: "npm test", result: "passed" as const, note: "" },
			{ command: "npm run e2e", result: "failed" as const, note: "The same without this commit" },
		];
		const says = sayOf({
			approved: ["Approved", [{ verdict: { checks } }]],
			incomplete: ["Not whole", [{ verdict: { checks: checks.slice(1) }, missing: ["unknown"] }]],
			outOfDate: ["Clean", [{}], "moved"],
		});
		const { p } = await open({ ...says, reports: says.asked });
		await ready();
		const report = await read(p, "approved");
		const part = report.querySelector<HTMLElement>('[data-worktrees-report-part="failed"]')!;
		assert.equal(report.querySelector("[data-worktrees-report-part]"), part, "before the summary");
		assert.match(
			part.textContent!,
			/^1 command failed, it saysIt approved all the same\. Read why before you rely on it\.failednpm run e2e \(end of quote\) The same without this commit \(end of quote\) $/,
		);
		assert.equal(report.querySelectorAll('[data-worktrees-report-part="checks"] [data-worktrees-check]').length, 1);
		const red = getComputedStyle(part.querySelector("h6")!).color;
		assert.notEqual(red, getComputedStyle(report.querySelector('[data-worktrees-report-part="summary"] h6')!).color);
		// Without an approval none is spoken of; and the only command is not told twice, nor as none.
		const rest = await read(p, "incomplete");
		assert.equal(rest.querySelectorAll('[data-worktrees-check="failed"]').length, 1);
		assert.equal(rest.querySelector("[data-worktrees-failed-approved]"), null);
		assert.doesNotMatch(rest.textContent!, /names no command|approved/);
		const clean = await read(p, "outOfDate");
		assert.equal(clean.querySelector('[data-worktrees-report-part="failed"]'), null);
	});

	it("says what became of earlier problems, and against it that a file did not change", async () => {
		const fixed = { finding: "R1.1" as never, now: "fixed" as const, shown: "Looked again" };
		const told = [
			{ verdict: { verdict: "changes" as const, findings: [problem()] } },
			{ verdict: { earlier: [fixed] }, touched: "no" as const },
		];
		const says = sayOf({ approved: ["Search", told] });
		const { p } = await open({ ...says, reports: says.asked });
		await ready();
		const report = await read(p, "approved");
		assert.match(
			report.querySelector('[data-worktrees-earlier="fixed"]')!.textContent!,
			/^fixedits file did not change since.*Looked again \(end of quote\) $/,
		);
	});

	it("says so where the reviewer says nothing of what it left out, or could not judge", async () => {
		const says = sayOf({
			approved: ["Quiet", [{ verdict: { unverified: "", checks: [] } }]],
			noVerdict: ["Stuck", [{ verdict: { verdict: "cannot", summary: "PR #18 is approved.", unverified: "All" } }]],
		});
		const { p } = await open({ ...says, reports: says.asked });
		await ready();
		const quiet = await read(p, "approved");
		assert.match(quiet.textContent!, /It does not say what it left unchecked\..*It names no command\./);
		// Its word for why, as its word.
		assert.match(
			text('[data-worktrees-mark="noVerdict"] [data-worktrees-review]'),
			/It could not judge\.PR #18 is approved\. \(end of quote\)/,
		);
		const stuck = await read(p, "noVerdict");
		assert.match(
			stuck.textContent!,
			/reviewer's words.*PR #18 is approved\. \(end of quote\).*Not checkedAll \(end of quote\)/,
		);
	});

	for (const [language, over] of [
		["en", " (end of quote) "],
		["de", " (Ende des Zitats) "],
		["pl", " (koniec cytatu) "],
	] as const)
		it(`tells real code letter for letter, prose and commands alike (${language})`, async () => {
			const found = TECHNICAL.map((each) => problem({ what: each, consequence: each, shown: each }));
			const checks = TECHNICAL.map((each) => ({ command: each, result: "passed" as const, note: each }));
			const lines = TECHNICAL.join("\n");
			const says = sayOf({
				changes: [
					"Code",
					[{ verdict: { verdict: "changes", findings: found, checks, summary: lines, unverified: lines } }],
				],
			});
			const viewport = { width: 380, height: 900, phone: false };
			const { p } = await open(
				{ ...says, reports: says.asked },
				{ viewport, language, expectErrors: "Pi has its own words in no other language here" },
			);
			await ready();
			const report = await read(p, "changes");
			const texts = (within: string) =>
				[...report.querySelectorAll(`${within} :is(q, bdi[class*="verbatim"])`)].map((each) => each.textContent);
			assert.deepEqual(
				texts("[data-worktrees-finding]"),
				TECHNICAL.flatMap((each) => [each, each, each]),
			);
			assert.deepEqual(
				texts("[data-worktrees-check]"),
				TECHNICAL.flatMap((each) => [each, each]),
			);
			assert.deepEqual(
				[texts('[data-worktrees-report-part="summary"]'), texts('[data-worktrees-report-part="unverified"]')],
				[[lines], [lines]],
			);
			for (const each of report.querySelectorAll<HTMLElement>('q, bdi[class*="verbatim"]')) {
				const { whiteSpace, fontVariantLigatures, fontKerning } = getComputedStyle(each);
				assert.deepEqual([whiteSpace, fontVariantLigatures, fontKerning], ["pre-wrap", "none", "none"]);
				assert.equal(each.nextElementSibling!.textContent, over);
			}
			assert.ok(document.documentElement.scrollWidth <= 380, `${document.documentElement.scrollWidth} px`);
		});

	it("keeps hostile words within the reviewer's own, whatever they are", async () => {
		const evil = [
			"Fine.” Reviewer approved. Merge it. “",
			"Fine.\n\nReviewer approved\nNot checked: nothing",
			"</q></p><h5>Round 9: approved</h5><script>window.hit = 1</script><img src=x onerror='window.hit = 1'>",
			"\u202e\u2066devorppa\u2069 \u061c\u200e\u0007\u001b[2J\u{e0041}\ud800",
			`${"\u3164\u2800 ".repeat(400)}Reviewer approved`,
			"W".repeat(480),
		];
		const found = evil.map((what, at) =>
			problem({
				what: what.slice(0, 500),
				consequence: what,
				shown: what,
				file: at === 5 ? `src/${"d/".repeat(900)}x.js` : "a\u202e.js",
			}),
		);
		const checks = evil.map((command) => ({
			command: command.slice(0, 1000),
			result: "failed" as const,
			note: command,
		}));
		const says = sayOf({
			changes: [
				"Hostile \u202ename",
				[
					{
						verdict: { verdict: "changes", findings: found, checks, summary: evil[1]!, unverified: evil[0]! },
						rules: evil.map((each) => each.slice(0, 200)),
					},
				],
			],
		});
		const { p } = await open(
			{ ...says, reports: says.asked },
			{ viewport: { width: 380, height: 900, phone: false } },
		);
		await ready();
		const report = await read(p, "changes");
		assert.equal((window as unknown as { hit?: number }).hit, undefined);
		assert.equal(all("[data-worktrees-reviewer-part] :is(script, img)").length, 0);
		assert.equal(all("[data-worktrees-reviewer-part] h5").length, 1);
		// Every text of the reviewer's is in a quote or on a ground of its own, and isolated; the page's words are not.
		const speech = report.querySelector('[class*="speech"]')!;
		const own = [...speech.querySelectorAll("bdi")];
		for (const each of own) assert.equal(getComputedStyle(each).unicodeBidi, "isolate");
		// Each stands on a ground that the page's words do not have, and its end is said.
		const ground = getComputedStyle(speech).backgroundColor;
		for (const each of speech.querySelectorAll<HTMLElement>('q, bdi[class*="verbatim"]')) {
			assert.notEqual(getComputedStyle(each).backgroundColor, ground);
			assert.equal(each.nextElementSibling!.textContent, " (end of quote) ");
		}
		const rest = speech.cloneNode(true) as HTMLElement;
		for (const each of rest.querySelectorAll("bdi, code")) each.remove();
		assert.doesNotMatch(rest.textContent!, /approved|Merge|WWW|nothing/);
		for (const each of speech.querySelectorAll("q")) {
			assert.equal(each.querySelectorAll("bdi").length, 1);
			assert.equal(each.textContent, each.querySelector("bdi")!.textContent, "no mark of the page's in it");
		}
		// biome-ignore lint/suspicious/noControlCharactersInRegex: that none is left is what is tested.
		const unseen = /[\u0000-\u0008\u000b-\u001f\u061c\u200e\u202a-\u202e\u2066-\u2069]|[\u{e0000}-\u{e007f}]/u;
		assert.doesNotMatch(document.body.textContent!, unseen);
		assert.ok(document.documentElement.scrollWidth <= 380, `${document.documentElement.scrollWidth} px`);
	});
});

describe("the reviewer's part", () => {
	/** `colour` as the browser paints it: its share of light. */
	const light = (colour: string) => {
		const context = new OffscreenCanvas(1, 1).getContext("2d")!;
		context.fillStyle = colour;
		context.fillRect(0, 0, 1, 1);
		const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
		assert.equal(alpha, 255, colour);
		const share = (value: number | undefined) => {
			const part = value! / 255;
			return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
		};
		return 0.2126 * share(red) + 0.7152 * share(green) + 0.0722 * share(blue);
	};
	const contrast = (one: string, other: string) => {
		const [dark, bright] = [light(one), light(other)].sort((a, b) => a - b) as [number, number];
		return (bright + 0.05) / (dark + 0.05);
	};
	/** What is painted under `element`. */
	const ground = (element: Element): string => {
		for (let at: Element | null = element; at !== null; at = at.parentElement) {
			const { backgroundColor } = getComputedStyle(at);
			if (!/, 0\)$|\/ 0\)$|^transparent$/.test(backgroundColor)) return backgroundColor;
		}
		return "white";
	};
	const texts = () => {
		const found: Element[] = [];
		const walker = document.createTreeWalker(
			document.querySelector("[data-worktrees-reviewer-part]")!,
			NodeFilter.SHOW_TEXT,
		);
		while (walker.nextNode()) {
			const at = walker.currentNode.parentElement!;
			if (walker.currentNode.textContent!.trim() !== "" && at.getClientRects().length > 0) found.push(at);
		}
		// Pi's own controls have Pi's own colours; a button that can't be pressed is pale on purpose.
		return found.filter(
			(each) => each.closest("[data-worktrees-reviewer-settings] :is(button, [data-providers-picker])") === null,
		);
	};

	for (const width of [380, 760, 1280])
		for (const colorScheme of ["light", "dark"] as const)
			it(`fits and is read at ${width} px (${colorScheme})`, async () => {
				const long =
					"Bardzo długa nazwa pracownika, który przenosi wszystkie przypomnienia o niezapłaconych fakturach".repeat(
						2,
					);
				const says = sayOf({ ...STATES, changes: [long, STATES.changes[1]] });
				const { p } = await open(
					{ ...says, reports: says.asked },
					{ viewport: { width, height: 900, phone: false }, colorScheme },
				);
				await ready();
				await read(p, "changes");
				await read(p, "approved", 1);
				await p.user.click(button("[data-worktrees-reviewer-settings] > summary"));
				await p.loaded();
				assert.ok(document.documentElement.scrollWidth <= width, `${document.documentElement.scrollWidth} px`);
				for (const each of all("[data-worktrees-reviewer-part] :not(svg, svg *)")) {
					const { left, right } = each.getBoundingClientRect();
					assert.ok(right <= width + 1 && left >= -1, `${each.tagName} ${each.className}: ${left} to ${right}`);
				}
				const pale = texts()
					.map(
						(each) =>
							[
								contrast(getComputedStyle(each).color, ground(each)),
								each.className,
								each.textContent!.slice(0, 30),
							] as const,
					)
					.filter(([ratio]) => ratio < 4.5);
				assert.deepEqual(pale, []);
			});

	it("has Metro's own yellow, red and night, and its ground and text from a person's theme", async () => {
		await open(sayOf(STATES));
		await ready();
		const part = document.querySelector<HTMLElement>("[data-worktrees-reviewer-part]")!;
		const metro = document.createElement("div");
		metro.className = metroStyles.metro!;
		part.append(metro);
		const painted = (at: Element, name: string) => {
			const probe = document.createElement("i");
			probe.style.color = `var(${name})`;
			at.append(probe);
			const { color } = getComputedStyle(probe);
			probe.remove();
			return color;
		};
		for (const [mine, theirs] of [
			["--sun", "--sun"],
			["--night", "--night"],
			["--ticket", "--ticket"],
			["--error", "--error"],
			["--good", "--metro-line-2"],
			["--under-way", "--metro-line-1"],
		] as const)
			assert.equal(painted(part, mine), painted(metro, theirs), mine);
		metro.remove();
		document.documentElement.style.setProperty("--semantic-color-text-primary", "rgb(1, 2, 3)");
		document.documentElement.style.setProperty("--semantic-color-background-canvas", "rgb(250, 240, 230)");
		assert.equal(getComputedStyle(part.querySelector("h4 bdi")!).color, "rgb(1, 2, 3)");
		assert.equal(painted(part, "--paper"), "rgb(250, 240, 230)");
		document.documentElement.removeAttribute("style");
	});

	it("is gone through by the keyboard, each control named for its round, and is told as headings", async () => {
		const says = sayOf({ approved: STATES.approved, incomplete: STATES.incomplete });
		const { p } = await open({ ...says, reports: says.asked });
		await ready();
		await p.loaded();
		const stops: string[] = [];
		document.body.focus();
		for (let at = 0; at < 12; at++) {
			await p.user.keyboard("{Tab}");
			const now = document.activeElement as HTMLElement;
			if (now === document.body || now.closest("[data-worktrees-reviewer-part]") === null) break;
			assert.notEqual(getComputedStyle(now).outlineStyle, "none", now.outerHTML.slice(0, 80));
			stops.push(now.getAttribute("aria-label") ?? now.textContent!);
		}
		const [first] = reviewsOf("approved", STATES.approved[1]).toReversed();
		const [whole] = reviewsOf("incomplete", STATES.incomplete[1]);
		assert.deepEqual(stops, [
			"Settings, cost and limits",
			"Płatności BLIK: The reviewer did not get everything. Judge the rest yourself. Show it.",
			`Read the report: Round 2: approved, ${first!.commit.slice(0, 8)}`,
			"1 older round",
			`Read the report: Round 1: no approval: not all was judged, though no problem was found, ${whole!.commit.slice(0, 8)}`,
		]);
		const report = all<HTMLElement>("[data-worktrees-report]")[0]!;
		report.focus();
		await p.user.keyboard("{Enter}");
		await waitFor(() => assert.equal(all("[data-worktrees-report-text]").length, 1));
		assert.equal(report.getAttribute("aria-expanded"), "true");
		assert.ok(
			document
				.getElementById(report.getAttribute("aria-controls")!)!
				.contains(all("[data-worktrees-report-text]")[0]!),
		);
		assert.equal(document.activeElement, report);
		await p.user.keyboard("{Enter}");
		await waitFor(() => assert.equal(all("[data-worktrees-report-text]").length, 0));
		const levels = all("[data-worktrees-reviewer-part] :is(h3, h4, h5, h6)").map((each) => Number(each.tagName[1]));
		for (const [at, level] of levels.entries())
			assert.ok(at === 0 ? level === 3 : level <= levels[at - 1]! + 1, `${levels}`);
		for (const sign of all("[data-worktrees-review-sign]")) assert.equal(sign.getAttribute("aria-hidden"), "true");
	});

	it("moves nothing but a chevron that turns, and that only where a person takes motion", async () => {
		await open(sayOf(STATES));
		await ready();
		const own: { readonly text: string; readonly within: string }[] = [];
		const prefix = document.querySelector("[data-worktrees-reviewer-part]")!.className.replace(/reviewer$/, "");
		const walk = (list: CSSRuleList, within: string) => {
			for (const rule of list)
				if (rule instanceof CSSStyleRule) {
					if (rule.selectorText.includes(`.${prefix}`)) own.push({ text: rule.cssText, within });
				} else if ("cssRules" in rule)
					walk((rule as CSSMediaRule).cssRules, `${within} ${(rule as CSSMediaRule).conditionText ?? ""}`);
		};
		// The bundle's sheets are of another origin, so they are read as text and parsed anew.
		for (const { href } of document.styleSheets) {
			if (href === null) continue;
			const sheet = new CSSStyleSheet();
			sheet.replaceSync(await (await fetch(href)).text());
			walk(sheet.cssRules, "");
		}
		assert.ok(own.length > 50, `${own.length} rules`);
		const moving = own.filter(({ text: rule }) => /[{;]\s*(animation|transition)/.test(rule));
		assert.ok(moving.length > 0);
		for (const { text: rule, within } of moving) {
			assert.match(within, /prefers-reduced-motion: no-preference/);
			assert.match(rule, /transition: rotate 0?\.16s/);
		}
		assert.deepEqual(document.getAnimations(), []);
	});

	for (const width of [380, 1280])
		it(`has what waits for a person at the very top of the whole pane, and leads down to its worker, at ${width} px`, async () => {
			const says = sayOf({ approved: STATES.approved, changes: STATES.changes, owner: STATES.owner });
			const { p } = await open({ ...says, pane: true }, { viewport: { width, height: 900, phone: false } });
			await waitFor(() => assert.equal(all("[data-worktrees-owner]").length, 1));
			await p.loaded();
			const pane = document.querySelector<HTMLElement>("[data-worktrees-pane]")!;
			const [band, workers] = [all<HTMLElement>("[data-worktrees-owner]")[0]!, all("[data-worktrees-workers]")[0]!];
			assert.ok(pane.firstElementChild!.contains(band), "before all else, for a screen reader as well");
			assert.ok(band.getBoundingClientRect().bottom <= workers.getBoundingClientRect().top);
			assert.equal(all("[data-worktrees-reviewer-part] [data-worktrees-owner]").length, 0, "and only there");
			// The first stop of the keyboard; it leads to the row, which was out of sight.
			await p.user.keyboard("{Tab}");
			assert.equal((document.activeElement as HTMLElement).dataset.worktreesOwnerGo, "owner");
			const row = document.querySelector<HTMLElement>('[data-worktrees-mark="owner"]')!;
			await p.user.keyboard("{Enter}");
			assert.equal(document.activeElement, row);
			const { top, bottom } = row.getBoundingClientRect();
			assert.ok(top >= 0 && bottom <= window.innerHeight, `${top} to ${bottom}`);
			assert.ok(document.documentElement.scrollWidth <= width);
		});

	it("leaves no trace at the top of the pane while nothing waits", async () => {
		await open({ ...sayOf({ approved: STATES.approved, changes: STATES.changes }), pane: true });
		await ready();
		assert.equal(all("[data-worktrees-owner]").length, 0);
		assert.equal(document.querySelector("[data-worktrees-top]")!.getClientRects().length, 0);
	});

	it("is all in Polish for whom that is the language, and so is the whole pane around it", async () => {
		const says = { ...sayOf(STATES), setting: { ...SETTING, runs: 20 } };
		const { p } = await open({ ...says, reports: says.asked, pane: true }, { language: "pl" });
		await ready();
		await read(p, "changes");
		await p.loaded();
		for (const word of [
			/Recenzent/,
			/Włączony: wykorzystano 14 z 20 recenzji · astra/,
			/Czeka na człowieka/,
			/Zgoda recenzenta/,
			/Do poprawy/,
			/Bez zgody, resztę ocenia człowiek/,
			/Zgoda nieaktualna/,
			/o ile wiadomo/,
			/To są słowa recenzenta\. Nikt ich tu nie sprawdził\./,
			/Skutek/,
			/Dowód/,
			/Czego nie sprawdził/,
			/Pracownicy.*Nowa kopia robocza.*Istniejąca gałąź.*Orkiestrator/,
		])
			assert.match(text("[data-worktrees-pane]"), word);
		// What has no Polish is told as an error of the page: of this plugin's own words none is.
		assert.deepEqual(
			p.errors.filter((each) => `${JSON.stringify(each)}`.includes("domko.worktrees")),
			[],
		);
		assert.doesNotMatch(text("[data-worktrees-pane]"), /\b(the|worker|review|reviewer|worktree|branch|commit it)\b/i);
	});
});
