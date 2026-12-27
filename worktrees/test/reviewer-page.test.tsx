// The pane's part on the Reviewer in a real browser (`page-world.tsx`): off until a person picks a model, what it costs
// and where the code goes said before; every state of a review in its own words, of which only one looks approved, and
// that one only as the server said it; and what a reviewer wrote shown as text.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { allow, constant, invalid } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { waitFor } from "@testing-library/dom";
import {
	type DiscardAnswer,
	type Review,
	type ReviewLine,
	type ReviewMark,
	SessionReviews,
	type Setting,
	type SettingAnswer,
} from "../reviewer-contract.ts";
import { ReviewerPart } from "../reviewer-part.tsx";
import { type Role, SessionWorkers, type Worker } from "../workers-contract.ts";
import { closeWorld, pageWith } from "./page-world.tsx";

const session = ids.session("s1");
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const MODEL = { provider: "p1", model: "astra", thinking: "high" } as unknown as Setting["model"];
const ROLE: Role = {
	grant: "g1" as Role["grant"],
	session,
	project: ids.workspace("w1"),
	machine: "m1",
	repository: "/home/ann/shop",
	folder: "/home/ann/shop",
	person: "ann" as Role["person"],
	since: 1 as Role["since"],
};
const SETTING: Setting = {
	setting: "on1" as Setting["setting"],
	grant: ROLE.grant,
	session,
	person: ROLE.person,
	model: MODEL,
	runs: 10,
	since: 1 as Setting["since"],
};
const worker = (id: string): Worker => ({
	worker: id as Worker["worker"],
	orchestrator: session,
	grant: ROLE.grant,
	key: id,
	name: `Task ${id}`,
	session: `session-${id}`,
	machine: "m1",
	repository: ROLE.repository,
	path: "",
	branch: "",
	started: true,
	createdAt: 1 as Worker["createdAt"],
});
const LINE: ReviewLine = {
	review: "r1" as ReviewLine["review"],
	setting: SETTING.setting,
	orchestrator: session,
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
	round: state === "none" ? 0 : 2,
	open: 0,
	asks: null,
	at: null,
	...over,
});

afterEach(closeWorld);

type Says = {
	readonly may?: boolean;
	readonly role?: Role | null;
	readonly setting?: Setting;
	readonly workers?: readonly Worker[];
	readonly marks?: readonly ReviewMark[] | "fails";
	readonly asked?: readonly ReviewLine[];
	readonly about?: readonly ReviewLine[];
	readonly report?: Review | null;
	readonly answer?: SettingAnswer;
	readonly discard?: DiscardAnswer;
	readonly workerModel?: Setting["model"];
};

/** The part over what `says` says; what the page asked its server to do. */
async function open(says: Says = {}) {
	const calls: unknown[] = [];
	const some = <T,>(row: T | undefined): T[] => (row === undefined ? [] : [row]);
	const list = <T,>(rows: readonly T[]) => ({ rows: [...rows], moreAfter: false });
	const standIns: Parameters<typeof pageWith>[0] = {
		names: [SessionReviews, SessionWorkers],
		serve: (host) => {
			host.serve(
				SessionReviews,
				() => ({
					setting: constant(list(some(says.setting))),
					asked: constant(list(says.asked ?? [])),
					about: constant(list(says.about ?? [])),
					does: constant(list<ReviewLine>([])),
					setReviewer: async ({ on }) => {
						calls.push(on);
						return says.answer ?? { kind: "off" };
					},
					ask: async () => ({ kind: "refused", why: "" }),
					submit: async () => ({ kind: "refused", why: "" }),
					held: async () => null,
					workerModel: async () => says.workerModel ?? null,
					report: async () => says.report ?? null,
					marks: async () => {
						if (says.marks === "fails") throw invalid("args", "no");
						return [...(says.marks ?? [])];
					},
					discard: async ({ review }) => {
						calls.push(review);
						return says.discard ?? { kind: "removed" };
					},
				}),
				{ admit: () => constant(allow({})) },
			);
			const never = async () => ({ kind: "refused" as const, why: "" });
			host.serve(
				SessionWorkers,
				() => ({
					role: constant(list(says.role === null ? [] : [says.role ?? ROLE])),
					workers: constant(list(says.workers ?? [])),
					startedBy: constant(list<Worker>([])),
					setRole: async () => ({ kind: "off" }),
					stands: async () => ({ by: "", why: "" }),
					start: never,
					message: never,
					read: never,
					list: async () => ({ role: null, why: "", workers: [] }),
				}),
				{ admit: () => constant(allow({})) },
			);
		},
	};
	// The model picker beside what every page of this plugin's has.
	const builtIns = ["things", "transcript", "preferences", "mentions", "providers"];
	const p = await pageWith(standIns, { builtIns });
	p.render(<ReviewerPart again={0} may={says.may ?? true} session={session} />);
	return { p, calls };
}

const all = (selector: string) => [...document.querySelectorAll(selector)];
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
			/The code, the task and the messages go to that model's provider/,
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

	it("says why it was not turned on", async () => {
		const { p } = await open({ setting: SETTING, answer: { kind: "refused", reason: "notOffered" } });
		await waitFor(() => assert.equal(all("[data-worktrees-reviewer-off]").length, 1));
		await p.loaded();
		await p.user.click(button("[data-worktrees-reviewer-off]"));
		await waitFor(() =>
			assert.match(text('[data-worktrees-reviewer-refused="notOffered"]'), /not offered that model/),
		);
	});
});

describe("how a worker's review stands", () => {
	const states = [
		"none",
		"reviewing",
		"approved",
		"incomplete",
		"outOfDate",
		"changes",
		"noVerdict",
		"owner",
		"stopped",
		"notKnown",
	] as const;

	it("looks different in each state, and approved in one alone", async () => {
		const marks = states.map((state) =>
			mark(state, state === "owner" ? { asks: "stalled", open: 2 } : state === "changes" ? { open: 1 } : {}),
		);
		await open({ setting: SETTING, workers: states.map(worker), marks });
		await waitFor(() => assert.equal(all("[data-worktrees-mark]").length, states.length));
		const rows = Object.fromEntries(
			states.map((state) => [state, document.querySelector(`[data-worktrees-mark="${state}"]`)!]),
		);
		const words = states.map((state) => (rows[state]!.textContent ?? "").replace(`Task ${state}`, ""));
		assert.equal(new Set(words).size, states.length, words.join(" | "));
		/** The chip without its words: its colour and sign. */
		const look = (state: string) => {
			const chip = rows[state]!.querySelector('[class*="status"]')!.cloneNode(true) as HTMLElement;
			for (const each of [...chip.querySelectorAll("*")].reverse())
				if (each.children.length === 0 && each.tagName === "SPAN") each.textContent = "";
			return chip.innerHTML;
		};
		for (const state of states) if (state !== "approved") assert.notEqual(look(state), look("approved"), state);
		assert.match(rows.approved!.textContent!, /Reviewer approved/);
		assert.doesNotMatch(rows.incomplete!.textContent!, /approved/i);
		assert.match(
			rows.incomplete!.textContent!,
			/did not know every message.*no approval: a person has to judge the rest/,
		);
		assert.match(rows.outOfDate!.textContent!, /changed something since/);
		assert.match(rows.owner!.textContent!, /2 problems open.*question in their Inbox/);
		assert.match(text('[data-worktrees-marks="read"]'), /As of .*may have committed since/);
	});

	it("that can't be read is not known; a past approval is only one of its commit", async () => {
		await open({ setting: SETTING, workers: [worker("a")], marks: "fails", asked: [LINE] });
		await waitFor(() => assert.match(text('[data-worktrees-marks="unread"]'), /is not known/));
		assert.match(text('[data-worktrees-review="approved"]'), /Approved commit 01234567/);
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
		assert.match(text('[data-worktrees-finding="defect"]'), /R2\.1 Defect lib\/prices:41\n<img src="x"/);
		assert.match(text('[data-worktrees-earlier="fixed"]'), /R1\.1 fixed \(its file did not change since\)/);
		assert.match(shown, /not run: npm test/);
		assert.match(shown, /Not checked: The payment page/);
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
		assert.match(row, /No problem found in commit 01234567, but not all was judged/);
		assert.match(row, /oldest messages were too long.*rules were too long.*no approval: a person has to judge/);
		assert.doesNotMatch(row, /approved/i);
	});

	it("without a verdict says why", async () => {
		await open({ asked: [{ ...LINE, state: "void", why: "checkoutChanged", detail: "changed: readme" }] });
		await waitFor(() =>
			assert.match(text('[data-worktrees-review="void"]'), /Void.*its verdict was not kept.*changed: readme/),
		);
	});

	it("has its checkout removed only once a person confirmed it, and says what git said", async () => {
		const { p, calls } = await open({ asked: [LINE], discard: { kind: "kept", detail: "contains new files" } });
		await waitFor(() => assert.equal(all("[data-worktrees-discard]").length, 1));
		await p.loaded();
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
