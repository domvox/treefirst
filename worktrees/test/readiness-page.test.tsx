// The pane's reviews row and its record to go on from, in a real browser (`page-world.tsx`): "Approved" only for the very commit here with
// nothing uncommitted, all else out of date or not known; and a text that is copied only after it was seen.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { type Admission, allow, constant, deny, type EpochMs, invalid } from "@earendil-works/pi-roam/v1";
import { DESKTOP, ids } from "@earendil-works/pi-roam/v1/testing";
import type { ComponentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { type ReactNode, useState } from "react";
import type { WorktreeId } from "../contract.ts";
import type { BranchNow, PullRequest } from "../lifecycle-contract.ts";
import { type ResumeRecord, type Review, type ReviewsLook, SessionReadiness } from "../readiness-contract.ts";
import { ResumePart } from "../resume-part.tsx";
import { ReviewsRow } from "../reviews-row.tsx";
import { verdictOf } from "../verdict.ts";
import { closeWorld, pageWith } from "./page-world.tsx";

let page: ComponentPage;
afterEach(closeWorld);

/** What the server answers, each act's answers one after the other (a promise is one still out), and what it was asked. */
type Answers = Partial<Record<"reviews" | "look" | "record" | "resume" | "forget", unknown[]>>;
const asked: [string, unknown][] = [];
async function show(
	part: ReactNode,
	answers: Answers,
	admitted: Admission<Record<string, never>> | "broken" = allow({}),
) {
	asked.length = 0;
	const next = (what: keyof Answers) => async (args: unknown) => {
		asked.push([what, args]);
		const answer = await answers[what]?.shift();
		if (answer === undefined) throw invalid("args", "worktrees: the machine stopped answering");
		return answer as never;
	};
	page = await pageWith(
		{
			names: [SessionReadiness],
			serve: (host) =>
				host.serve(
					SessionReadiness,
					() => {
						if (admitted === "broken") throw invalid("args", "worktrees: it broke");
						return {
							reviews: next("reviews"),
							look: next("look"),
							record: next("record"),
							resume: next("resume"),
							forget: async (args: unknown) => {
								asked.push(["forget", args]);
								return ((await answers.forget?.shift()) ?? { kind: "forgotten" }) as never;
							},
						};
					},
					{ admit: () => constant(admitted === "broken" ? allow({}) : admitted) },
				),
		},
		{
			viewport: DESKTOP,
			...(admitted === "broken" ? { expectErrors: "the case breaks this part of the server itself" } : {}),
		},
	);
	page.render(part);
}
const reads = (selector: string, words: RegExp) =>
	waitFor(() => assert.match(document.querySelector(selector)?.textContent ?? "", words));
const press = (name: string) => page.user.click(document.querySelector(`[data-worktrees-resume-${name}]`)!);

const [HERE, OLD] = ["a".repeat(40), "b".repeat(40)];
const pull: PullRequest = { number: 4, title: "T", state: "open", url: "", commit: HERE, base: "main" };
const now = (more: Partial<BranchNow> = {}): BranchNow => ({
	kind: "branch",
	worktree: "w1" as WorktreeId,
	branch: "pi/1",
	commit: HERE,
	uncommitted: 0,
	onOrigin: "same",
	defaultBranch: "main",
	forge: { kind: "github", host: "github.com", repository: "acme/shop", page: "https://github.com/acme/shop" },
	pull,
	checks: null,
	...more,
});
const review = (more: Partial<Review> = {}): Review => ({
	by: "bo",
	said: "approved",
	commit: HERE,
	whose: "other",
	stale: false,
	...more,
});
/** What was read of the reviews: with the pull request at `at`, and `here` as the worktree stood then. */
const readOf = (
	reviews: readonly Review[],
	at = HERE,
	here = { commit: HERE, uncommitted: 0 },
): Extract<ReviewsLook, { kind: "read" }> => ({ kind: "read", commit: at, here, reviews: [...reviews] });
const ROW = "[data-worktrees-reviews]";
const row = (of: BranchNow, reviews: readonly Review[]) =>
	show(<ReviewsRow now={of} pull={pull} session={ids.session("s1")} />, {
		reviews: [readOf(reviews)],
	});

describe("the reviews row", () => {
	it("calls it approved only for this very commit, with nothing uncommitted, by another account", () => {
		const of = (reviews: readonly Review[], more: Partial<BranchNow> = {}, at = HERE) =>
			verdictOf(readOf(reviews, at), now(more));
		assert.equal(of([review()]), "approved");
		assert.equal(of([review({ commit: OLD })]), "old", "given on another commit");
		assert.equal(of([review()], { uncommitted: 1 }), "old", "more here than was reviewed");
		assert.equal(of([review()], { commit: OLD }), "old", "another commit here");
		assert.equal(of([review()], {}, OLD), "old", "the pull request is elsewhere");
		assert.equal(of([review({ commit: "" })]), "old");
		assert.equal(of([review({ whose: "author" })]), undefined);
		assert.equal(of([review({ said: "commented" }), review({ said: "dismissed" })]), undefined);
		assert.equal(of([review(), review({ by: "cy", said: "changes", commit: OLD })]), "changes", "not taken back");
	});

	it("calls nothing approved that the forge calls stale, or that may be the author's own word", () => {
		const of = (...reviews: Partial<Review>[]) => verdictOf(readOf(reviews.map(review)), now());
		assert.equal(of({ stale: true }), "old", "at this very commit");
		assert.equal(of({ by: "", whose: "unknown" }), undefined);
		assert.equal(of({ whose: "unknown" }), undefined, "who opened it is not named");
		assert.equal(of({ stale: true }, { by: "cy" }), "approved", "another one's stands");
		assert.equal(of({ by: "", whose: "unknown" }, { by: "", said: "changes", whose: "unknown" }), "changes");
	});

	it("holds an approval against the worktree as it stood once the reviews were read", () => {
		const after = (here: { commit: string; uncommitted: number }) => verdictOf(readOf([review()], HERE, here), now());
		assert.equal(after({ commit: HERE, uncommitted: 0 }), "approved");
		assert.equal(after({ commit: OLD, uncommitted: 0 }), "old");
		assert.equal(after({ commit: HERE, uncommitted: 1 }), "old");
	});

	it("asks about the worktree and the repository looked at, and says when they are others by now", async () => {
		await show(<ReviewsRow now={now()} pull={pull} session={ids.session("s1")} />, { reviews: [{ kind: "none" }] });
		await reads(ROW, /Not known\. The worktree or its origin has changed since\. Refresh\./);
		const at = { kind: "github", host: "github.com", repository: "acme/shop", page: "https://github.com/acme/shop" };
		assert.deepEqual(asked, [["reviews", { pull: 4, worktree: "w1", forge: at }]]);
	});

	it("names what is not known of an approval, and shows two alike", async () => {
		const gone = review({ by: "", whose: "unknown", stale: true });
		await row(now(), [gone, gone, review({ whose: "unknown" })]);
		await reads(ROW, /(A deleted account approved · the last commit here · out of date, the forge says.*){2}/);
		await reads(ROW, /bo \(perhaps who opened it\) approved · the last commit here/);
		assert.equal(document.querySelector(ROW)?.getAttribute("data-worktrees-reviews"), "undecided");
	});

	it("says they are not known where they may not be asked for, and does not go on reading", async () => {
		await show(<ReviewsRow now={now()} pull={pull} session={ids.session("s1")} />, {}, deny("not here"));
		await reads(ROW, /Not known\./);
		assert.equal(document.querySelector(ROW)?.getAttribute("data-worktrees-reviews"), "unknown");
	});

	it("says so when that part of the server is broken, too", async () => {
		await show(<ReviewsRow now={now()} pull={pull} session={ids.session("s1")} />, {}, "broken");
		await reads(ROW, /Not known\. .*it broke/);
		assert.equal(document.querySelector(ROW)?.getAttribute("data-worktrees-reviews"), "unknown");
	});

	it("marks approval stale when the displayed pull and the later reviews disagree on the head", () => {
		const displayed = now({ pull: { ...pull, commit: OLD } });
		assert.equal(verdictOf(readOf([review()], HERE), displayed), "old");
		const changes = review({ by: "cy", said: "changes", commit: OLD });
		assert.equal(verdictOf(readOf([review(), changes], HERE), displayed), "changes");
	});

	it("requires an open pull with a known head for approval", () => {
		for (const state of ["closed", "merged"] as const) {
			assert.equal(verdictOf(readOf([review()], HERE), now({ pull: { ...pull, state } })), "old");
		}
		const missing = now({ commit: "", pull: { ...pull, commit: "" } });
		assert.equal(verdictOf(readOf([review({ commit: "" })], ""), missing), "old");
		assert.equal(verdictOf(readOf([review()], HERE), now({ pull: { ...pull, state: "draft" } })), "approved");
	});

	it("names who said what of which commit, what is open first", async () => {
		await row(now(), [
			review(),
			review({ by: "ann", whose: "author", commit: OLD }),
			review({ by: "", said: "dismissed", commit: "" }),
			review({ by: "cy", said: "changes", commit: OLD }),
			review({ by: "di", said: "commented" }),
		]);
		await reads(
			ROW,
			/cy asked for changes · at bbbbbbbb, not the last commit here.*bo approved · the last commit here.*ann \(opened it\) approved · at bbbbbbbb.*A deleted account: dismissed · commit not known.*and 1 more on the forge.*not whether a person or an agent.*Changes requested/,
		);
	});

	it("says there is none", async () => {
		await row(now(), []);
		await reads(ROW, /None on the forge/);
	});

	it("says why they are not known", async () => {
		const unknown = { kind: "unknown", reason: "forgeRefused", detail: "HTTP 403" };
		await show(<ReviewsRow now={now()} pull={pull} session={ids.session("s1")} />, { reviews: [unknown] });
		await reads(ROW, /Not known\. The forge said no\. HTTP 403/);
	});

	it("says they are not known when nothing answers", async () => {
		await show(<ReviewsRow now={now()} pull={pull} session={ids.session("s1")} />, {});
		await reads(ROW, /Not known\. .*stopped answering/);
	});
});

/** `part` of a number, and a button that makes it the next. */
function Turns({ part }: { readonly part: (turn: number) => ReactNode }) {
	const [turn, setTurn] = useState(0);
	return (
		<>
			<button data-next="" onClick={() => setTurn(turn + 1)} type="button">
				Next
			</button>
			{part(turn)}
		</>
	);
}
const nextTurn = () => page.user.click(document.querySelector("[data-next]")!);

describe("the reviews row beside a new look at the branch", () => {
	it("goes by the newest answer, though the one before is still out", async () => {
		const early = Promise.withResolvers<unknown>();
		const looks = [now(), now()];
		await show(<Turns part={(turn) => <ReviewsRow now={looks[turn]!} pull={pull} session={ids.session("s1")} />} />, {
			reviews: [early.promise, readOf([review({ said: "changes" })])],
		});
		await waitFor(() => assert.equal(asked.length, 1));
		await nextTurn();
		await reads(ROW, /bo asked for changes.*Changes requested/);
		early.resolve(readOf([review()]));
		await page.loaded();
		await reads(ROW, /bo asked for changes.*Changes requested/);
	});
});

const kept: ResumeRecord = {
	id: "r1",
	commit: HERE,
	uncommitted: 2,
	pull: 4,
	pullKnown: true,
	pullCommit: HERE,
	checks: null,
	note: "Next: the cart",
	at: Date.now() as EpochMs,
};
const PART = "[data-worktrees-resume]";
const resumePart = (answers: Answers) => show(<ResumePart session={ids.session("s1")} />, answers);

describe("the record to go on from", () => {
	it("is made with a note, and then shown as unchanged", async () => {
		await resumePart({
			look: [
				{ kind: "read", worktree: "w1", record: null, same: false },
				{ kind: "read", worktree: "w1", record: kept, same: true },
			],
			record: [{ kind: "recorded" }],
		});
		await reads(PART, /Record how this worktree stands.*Record…/);
		await press("record");
		await page.user.type(document.querySelector("[data-worktrees-resume-note]")!, "Next: the cart");
		await reads(PART, /No passwords or client data/);
		await press("save");
		await reads(PART, /aaaaaaaa · 2 files not committed · pull request #4.*Next: the cart.*Unchanged/);
		assert.deepEqual(asked[1], ["record", { worktree: "w1", last: "", note: "Next: the cart" }]);
	});

	it("is out of date once the worktree changed: then there is nothing to go on from", async () => {
		await resumePart({ look: [{ kind: "read", worktree: "w1", record: kept, same: false }] });
		await reads(PART, /Out of date.*has changed since/);
		assert.equal(document.querySelector("[data-worktrees-resume-go]"), null);
		assert.notEqual(document.querySelector("[data-worktrees-resume-record]"), null);
	});

	it("is shown whole, with whom it reaches, before it is copied", async () => {
		const text = "Go on with the work\n- Commit: a";
		await resumePart({
			look: [{ kind: "read", worktree: "w1", record: kept, same: true }],
			resume: [
				{ kind: "ready", text },
				{ kind: "ready", text },
			],
		});
		await reads(PART, /Unchanged/);
		const copied: string[] = [];
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: async (what: string) => copied.push(what) },
		});
		await press("go");
		await waitFor(() => assert.equal(document.querySelector("[data-worktrees-resume-text]")?.textContent, text));
		await reads("[data-worktrees-resume-sheet]", /only its agents may work in this worktree.*another provider/);
		assert.deepEqual(copied, []);
		await page.user.click(document.querySelector("[data-things-confirm-go]")!);
		await reads("[data-worktrees-resume-said]", /Copied.*nothing is locked/);
		assert.deepEqual(copied, [text]);
	});

	it("is not given while somebody works there, nor when it changed on the way", async () => {
		const look = { kind: "read", worktree: "w1", record: kept, same: true };
		await resumePart({
			look: [look, { ...look, same: false }],
			resume: [{ kind: "blocked", blockers: [{ reason: "working", detail: "" }] }, { kind: "changed" }],
		});
		await reads(PART, /Unchanged/);
		await press("go");
		await reads("[data-worktrees-resume-blocked]", /Not now, because:.*agents are at work/);
		await press("go");
		await reads("[data-worktrees-resume-said]", /Nothing was copied/);
		await reads(PART, /Out of date/);
		assert.equal(document.querySelector("[data-worktrees-resume-text]"), null);
	});

	it("keeps the typed note when recording is blocked or the worktree is gone, and clears on cancel", async () => {
		await resumePart({
			look: [{ kind: "read", worktree: "w1", record: null, same: false }],
			record: [{ kind: "blocked", blockers: [{ reason: "otherSession", detail: "" }] }, { kind: "none" }],
		});
		await reads(PART, /Record…/);
		await press("record");
		const noteBox = () => document.querySelector("[data-worktrees-resume-note]") as HTMLTextAreaElement | null;
		await page.user.type(noteBox()!, "Keep this context");
		await press("save");
		await reads("[data-worktrees-resume-blocked]", /Another open session works in it/);
		assert.equal(noteBox()?.value, "Keep this context");
		await press("save");
		await reads("[data-worktrees-resume-said]", /Nothing was recorded/);
		assert.equal(noteBox()?.value, "Keep this context");
		await press("cancel");
		assert.equal(noteBox(), null);
		assert.equal(document.querySelector("[data-worktrees-resume-blocked]"), null);
		assert.equal(document.querySelector("[data-worktrees-resume-said]"), null);
	});

	it("prefills the previous note when recording again, and confirms before deleting", async () => {
		await resumePart({
			look: [
				{ kind: "read", worktree: "w1", record: kept, same: false },
				{ kind: "read", worktree: "w1", record: null, same: false },
			],
		});
		await reads(PART, /Out of date/);
		await press("record");
		assert.equal((document.querySelector("[data-worktrees-resume-note]") as HTMLTextAreaElement).value, kept.note);
		await press("cancel");
		await press("drop");
		await reads("[data-worktrees-resume-drop-sheet]", /Delete this record\?.*worktree and its commits stay/);
		assert.equal(
			asked.some(([what]) => what === "forget"),
			false,
		);
		await page.user.click(document.querySelector("[data-things-confirm-go]")!);
		await reads("[data-worktrees-resume-said]", /Record deleted/);
		await reads(PART, /Record how this worktree stands/);
		assert.deepEqual(
			asked.filter(([what]) => what === "forget"),
			[["forget", { worktree: "w1", last: "r1" }]],
		);
	});

	it("shows the error when reading fails and lets Refresh recover", async () => {
		await resumePart({ look: [undefined, { kind: "read", worktree: "w1", record: kept, same: true }] });
		await reads(PART, /stopped answering/);
		assert.equal(document.querySelector(PART)?.getAttribute("data-worktrees-resume"), "reading");
		await press("refresh");
		await reads(PART, /Unchanged/);
	});

	it("says nothing of how it stands once a look failed, keeps the record, and Refresh recovers", async () => {
		const read = { kind: "read", worktree: "w1", record: { ...kept, uncommitted: 0 }, same: true };
		await resumePart({ look: [read, undefined, read] });
		await reads(PART, /Next: the cart.*Unchanged/);
		await press("refresh");
		await reads(PART, /stopped answering/);
		await reads(PART, /Next: the cart/);
		assert.doesNotMatch(document.querySelector(PART)!.textContent!, /Unchanged|Out of date/);
		assert.equal(document.querySelector("[data-worktrees-resume-go]"), null);
		assert.notEqual(document.querySelector("[data-worktrees-resume-drop]"), null);
		await press("refresh");
		await reads(PART, /Next: the cart.*Unchanged/);
		assert.notEqual(document.querySelector("[data-worktrees-resume-go]"), null);
	});

	it("is not saved over one recorded meanwhile: that is shown, and the note stays to be saved beside it", async () => {
		const newer = { ...kept, id: "r2", note: "Theirs" };
		await resumePart({
			look: [
				{ kind: "read", worktree: "w1", record: kept, same: true },
				{ kind: "read", worktree: "w1", record: newer, same: true },
				{ kind: "read", worktree: "w1", record: newer, same: true },
				{ kind: "read", worktree: "w1", record: { ...kept, id: "r3" }, same: true },
			],
			record: [{ kind: "changed" }, { kind: "recorded" }],
		});
		await reads(PART, /Next: the cart/);
		await press("record");
		// What was read anew meanwhile is not what the note was begun beside.
		await press("refresh");
		await reads(PART, /Theirs/);
		await press("save");
		await reads("[data-worktrees-resume-said]", /Nothing was changed.*not the one you saw/);
		const box = document.querySelector("[data-worktrees-resume-note]") as HTMLTextAreaElement | null;
		assert.equal(box?.value, kept.note);
		await page.loaded();
		await press("save");
		await waitFor(() => assert.equal(document.querySelector("[data-worktrees-resume-note]"), null));
		const saves = asked.filter(([what]) => what === "record").map(([, args]) => (args as { last: string }).last);
		assert.deepEqual(saves, ["r1", "r2"]);
	});

	it("is not deleted when another one was recorded while the question was open", async () => {
		await resumePart({
			look: [
				{ kind: "read", worktree: "w1", record: kept, same: true },
				{ kind: "read", worktree: "w1", record: { ...kept, id: "r2", note: "Theirs" }, same: true },
			],
			forget: [{ kind: "changed" }],
		});
		await reads(PART, /Next: the cart/);
		await press("drop");
		await waitFor(() => assert.ok(document.querySelector("[data-worktrees-resume-drop-sheet]")));
		await page.user.click(document.querySelector("[data-things-confirm-go]")!);
		await reads("[data-worktrees-resume-said]", /Nothing was changed/);
		await reads(PART, /Theirs/);
		assert.doesNotMatch(document.querySelector(PART)!.textContent!, /Record deleted/);
	});

	it("goes by the newest look, and no error of an earlier act is left standing", async () => {
		const early = Promise.withResolvers<unknown>();
		const part = (turn: number) => <ResumePart amiss={turn === 0} session={ids.session("s1")} />;
		await show(<Turns part={part} />, {
			look: [early.promise, { kind: "read", worktree: "w1", record: kept, same: true }],
			resume: [],
		});
		await waitFor(() => assert.equal(asked.length, 1));
		await nextTurn();
		await reads(PART, /Unchanged/);
		early.resolve({ kind: "read", worktree: "w1", record: { ...kept, note: "Earlier" }, same: false });
		await page.loaded();
		await reads(PART, /Next: the cart.*Unchanged/);
		await press("go");
		await reads(PART, /stopped answering/);
		await press("record");
		assert.doesNotMatch(document.querySelector(PART)!.textContent!, /stopped answering/);
	});

	it("is read again once the worktree is right again", async () => {
		const part = (turn: number) => <ResumePart amiss={turn === 0} session={ids.session("s1")} />;
		await show(<Turns part={part} />, {
			look: [
				{ kind: "read", worktree: "w1", record: kept, same: false },
				{ kind: "read", worktree: "w1", record: kept, same: true },
			],
		});
		await reads(PART, /not standing as made/);
		await nextTurn();
		await reads(PART, /Unchanged/);
		assert.doesNotMatch(document.querySelector(PART)!.textContent!, /not standing as made/);
	});

	it("keeps the sheet open with selectable text when clipboard copy fails", async () => {
		const text = "Go on with the work\n- Commit: a";
		await resumePart({
			look: [{ kind: "read", worktree: "w1", record: kept, same: true }],
			resume: [
				{ kind: "ready", text },
				{ kind: "ready", text },
			],
		});
		await reads(PART, /Unchanged/);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: {
				writeText: async () => {
					throw new Error("denied");
				},
			},
		});
		await press("go");
		await waitFor(() => assert.equal(document.querySelector("[data-worktrees-resume-text]")?.textContent, text));
		await page.user.click(document.querySelector("[data-things-confirm-go]")!);
		await reads("[data-worktrees-resume-sheet]", /Could not copy to the clipboard.*copy it by hand/);
		assert.equal(document.querySelector("[data-worktrees-resume-text]")?.textContent, text);
	});

	it("refuses to copy if the worktree became busy or changed while the sheet was open", async () => {
		const text = "Go on with the work\n- Commit: a";
		const copied: string[] = [];
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: async (what: string) => copied.push(what) },
		});
		await resumePart({
			look: [
				{ kind: "read", worktree: "w1", record: kept, same: true },
				{ kind: "read", worktree: "w1", record: kept, same: false },
			],
			resume: [
				{ kind: "ready", text },
				{ kind: "blocked", blockers: [{ reason: "working", detail: "" }] },
				{ kind: "ready", text },
				{ kind: "ready", text: "Different text now" },
			],
		});
		await reads(PART, /Unchanged/);
		await press("go");
		await waitFor(() => assert.ok(document.querySelector("[data-worktrees-resume-sheet]")));
		await page.user.click(document.querySelector("[data-things-confirm-go]")!);
		await reads("[data-worktrees-resume-blocked]", /agents are at work/);
		assert.deepEqual(copied, []);
		await press("go");
		await waitFor(() => assert.ok(document.querySelector("[data-worktrees-resume-sheet]")));
		await page.user.click(document.querySelector("[data-things-confirm-go]")!);
		await reads("[data-worktrees-resume-said]", /Nothing was copied/);
		await reads(PART, /Out of date/);
		assert.deepEqual(copied, []);
	});

	it("explains an interrupted save, and says when the pull request is not known", async () => {
		const unknownPull: ResumeRecord = { ...kept, uncommitted: 0, pull: 0, pullKnown: false, pullCommit: "" };
		await resumePart({ look: [{ kind: "read", worktree: "w1", record: unknownPull, same: true }], record: [] });
		await reads(PART, /everything committed · pull request not known.*Unchanged/);
		assert.doesNotMatch(document.querySelector(PART)?.textContent ?? "", /checked by count only/);
		await press("record");
		await press("save");
		await reads("[data-worktrees-resume-said]", /answer was lost\. Refresh to check/);
		assert.notEqual(document.querySelector("[data-worktrees-resume-note]"), null);
	});

	it("keeps the record of a worktree that is amiss, to read or delete only", async () => {
		await show(<ResumePart amiss session={ids.session("s1")} />, {
			look: [{ kind: "read", worktree: "w1", record: kept, same: false }],
		});
		await reads(PART, /not standing as made.*delete this record/);
		assert.equal(document.querySelector("[data-worktrees-resume-go]"), null);
		assert.equal(document.querySelector("[data-worktrees-resume-record]"), null);
		assert.notEqual(document.querySelector("[data-worktrees-resume-drop]"), null);
		assert.notEqual(document.querySelector("[data-worktrees-resume-refresh]"), null);
	});
});
