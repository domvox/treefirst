// The pane's parts on a branch's pull request and on removal, in a real browser (`page-world.tsx`): each state in its own words, nothing
// sent or removed without its question, and what the question shows is what is confirmed.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { allow, constant, invalid } from "@earendil-works/pi-roam/v1";
import { DESKTOP, ids, PHONE } from "@earendil-works/pi-roam/v1/testing";
import type { ComponentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { useState } from "react";
import type { WorktreeId } from "../contract.ts";
import {
	type BranchLook,
	type BranchNow,
	type Draft,
	FORGE_REASONS,
	type GiveUpAnswer,
	type OpenAnswer,
	type Plan,
	type PlanAnswer,
	type RemovalAnswer,
	type RemoveAnswer,
	SessionLifecycle,
} from "../lifecycle-contract.ts";
import { PullRequestPart, useUnsent } from "../pull-request-part.tsx";
import { RemovalPart } from "../removal-part.tsx";
import { closeWorld, pageWith } from "./page-world.tsx";

const session = ids.session("s1");
const worktree = "w1" as WorktreeId;
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const FORGE = {
	kind: "forgejo",
	host: "git.example.test",
	repository: "acme/shop",
	page: "https://git.example.test/acme/shop",
} as const;
const PULL = {
	number: 12,
	title: "Add a cart",
	state: "open",
	url: "https://git.example.test/acme/shop/pulls/12",
	commit: COMMIT,
	base: "main",
} as const;
const NOW: BranchNow = {
	kind: "branch",
	worktree,
	branch: "pi/1a2b3c4d",
	commit: COMMIT,
	uncommitted: 0,
	onOrigin: "absent",
	defaultBranch: "main",
	forge: FORGE,
	pull: { kind: "noPull" },
	checks: null,
};
const PLAN: Plan = {
	seal: "seal-1",
	forge: FORGE,
	to: "git.example.test:2222/acme/shop",
	visibility: "public",
	branch: NOW.branch,
	commit: COMMIT,
	base: "main",
	title: "Add a cart",
	body: "Why\n\nLast line",
	push: "new",
	commits: 2,
	files: 3,
	uncommitted: 1,
	pull: null,
};
const REMOVABLE: RemovalAnswer = {
	kind: "removable",
	seal: "seal-2",
	branch: NOW.branch,
	path: "/home/ann/shop.worktrees/1a2b3c4d",
	merged: "inDefault",
	into: "main",
	ignoredCount: 0,
	instructions: [],
	ignored: [],
	more: 0,
};

let page: ComponentPage;
afterEach(closeWorld);

type Says = {
	readonly now?: BranchNow;
	/** What each look answers, in order, then `now`; a promise is one still out. */
	readonly looks?: (BranchLook | Promise<BranchLook>)[];
	readonly drafts?: readonly Draft[];
	readonly preview?: PlanAnswer | Promise<PlanAnswer>;
	readonly open?: OpenAnswer;
	/** Until when keeping a draft takes. */
	readonly drafted?: Promise<void>;
	/** What each giving up answers, in order. */
	readonly giveUp?: GiveUpAnswer[];
	readonly inspect?: RemovalAnswer;
	readonly remove?: RemoveAnswer;
	/** After the first look the machine answers no more. */
	readonly lost?: boolean;
	/** How many files are missing from the first worktree of the list, each time it is read. */
	readonly cutOff?: (number | null)[];
	readonly phone?: boolean;
};

/** Whether the newest look waits for the case to answer it. */
let held = false;

async function show(says: Says, part: "pull" | "removal") {
	held = false;
	const asked: string[] = [];
	page = await pageWith(
		{
			names: [SessionLifecycle],
			serve: (host) =>
				host.serve(
					SessionLifecycle,
					() => ({
						drafts: constant({ rows: [...(says.drafts ?? [])], moreAfter: false }),
						propose: async () => "written" as const,
						look: async () => {
							asked.push("look");
							const next = says.looks?.shift();
							// One the case answers when it likes may be out as long as it likes; any other is waited for (`press`).
							held = next instanceof Promise;
							const answered = () => {
								held = false;
							};
							if (next instanceof Promise) next.then(answered, answered);
							if (says.lost === true && asked.filter((each) => each === "look").length > 1)
								throw invalid("args", "worktrees: the machine stopped answering");
							return (await next) ?? says.now ?? NOW;
						},
						draft: async ({ title, body, base }) => {
							asked.push(`draft ${title}|${body}|${base}`);
							await says.drafted;
							return null;
						},
						preview: async ({ title, body, base }) => {
							asked.push(`preview ${title}|${body}|${base}`);
							return says.preview ?? { kind: "plan" as const, plan: PLAN };
						},
						open: async ({ seal }) => {
							asked.push(`open ${seal}`);
							return says.open ?? { kind: "open" as const, pull: PULL, pushed: true };
						},
						giveUp: async ({ opening }) => {
							asked.push(`give up ${opening}`);
							return says.giveUp?.shift() ?? "givenUp";
						},
						worktrees: async () => [
							{
								worktree,
								session,
								sessionState: "open" as const,
								branch: NOW.branch,
								path: "/home/ann/shop.worktrees/1a2b3c4d",
								cutOff: says.cutOff?.shift() ?? null,
							},
							{
								worktree: "w2" as WorktreeId,
								session: ids.session("s2"),
								sessionState: "archived" as const,
								branch: "feature/old",
								path: "/home/ann/shop.worktrees/feature-old",
								cutOff: null,
							},
						],
						inspect: async ({ worktree: of }) => {
							asked.push(`inspect ${of}`);
							return says.inspect ?? REMOVABLE;
						},
						remove: async ({ seal, ignoredToo }) => {
							asked.push(`remove ${seal} ${ignoredToo}`);
							return says.remove ?? { kind: "removed" as const, branch: NOW.branch };
						},
					}),
					{ admit: () => constant(allow({})) },
				),
		},
		{ viewport: says.phone === true ? PHONE : DESKTOP },
	);
	page.render(
		part === "pull" ? (
			<PullRequestPart session={session} worktree={worktree} />
		) : (
			<RemovalPart onRemoved={() => asked.push("gone")} session={session} />
		),
	);
	return asked;
}

/** Whether the button `selector` finds waits for what it asked for. */
const isBusy = (selector: string) => find(selector)?.getAttribute("aria-busy") === "true";
const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const reads = (selector: string, words: RegExp) =>
	waitFor(() => assert.match(find(selector)?.textContent ?? "", words));
/**
 * Presses what `selector` finds, once what was asked for is drawn: how the branch stands comes after the draft and above
 * it, so a button found before that moves away from under the mouse, and one pressed before that is still busy.
 */
const press = async (selector: string) => {
	await waitFor(() => assert.ok(find(selector), selector));
	const settled = () => waitFor(() => assert.ok(held || !isBusy("[data-worktrees-refresh]"), "a look is still out"));
	await settled();
	await page.loaded();
	// A look that an earlier press asks for begins only once that press is drawn.
	await settled();
	await page.user.click(find(selector)!);
};
const isOff = (selector: string) => {
	const button = find(selector) as HTMLButtonElement;
	return button.disabled || button.getAttribute("aria-disabled") === "true";
};
/** A press of the mouse where a button is that takes none. */
const pressDisabled = async (selector: string) => {
	const button = find(selector)!;
	button.scrollIntoView({ block: "nearest" });
	const { x, y, width, height } = button.getBoundingClientRect();
	await page.user.mouse.move({ x: x + width / 2, y: y + height / 2 });
	await page.user.mouse.down();
	await page.user.mouse.up();
};
/** The question's button that does it: the last one. */
const confirm = async (sheet: string) => {
	await waitFor(() => assert.ok(find(sheet), sheet));
	const buttons = [...find(sheet)!.querySelectorAll("button")].filter((each) => each.textContent !== "");
	await page.user.click(buttons.at(-1)!);
};
const byAgent: Draft = { worktree, title: "Add a cart", body: "Why", base: "", by: "agent", at: 1 as Draft["at"] };

/** What the pane is to the part: it keeps what is written, and takes the part away while the worktree is amiss. */
function Pane() {
	const unsent = useUnsent();
	const [away, setAway] = useState(false);
	return (
		<>
			<button data-test-amiss="" onClick={() => setAway(!away)} type="button">
				{away ? "well again" : "amiss"}
			</button>
			{away ? null : <PullRequestPart session={session} unsent={unsent} worktree={worktree} />}
		</>
	);
}
const amiss = async (away: boolean) => {
	await press("[data-test-amiss]");
	await waitFor(() => assert.ok((find("[data-worktrees-pull]") === null) === away));
};
const title = () => (find("[data-worktrees-title]") as HTMLInputElement | null)?.value;
const count = (asked: readonly string[], what: string) => asked.filter((each) => each.startsWith(what)).length;
const settle = () => new Promise((next) => setTimeout(next, 50));

describe("the pull request's part", () => {
	it("says there is none, and starts a draft only when asked", async () => {
		const asked = await show({}, "pull");
		await reads("[data-worktrees-pull-state=none]", /No pull request yet.*Forgejo · acme\/shop|Forgejo · acme\/shop/);
		await reads("[data-worktrees-on-origin=absent]", /not on origin yet/);
		assert.equal(find("[data-worktrees-draft]"), null);
		await press("[data-worktrees-prepare]");
		await waitFor(() => assert.ok(find("[data-worktrees-draft=person]")));
		assert.equal(
			(find("[data-worktrees-review]") as HTMLButtonElement).disabled ||
				find("[data-worktrees-review]")?.getAttribute("aria-disabled") === "true",
			true,
		);
		assert.deepEqual(asked, ["look"]);
	});

	for (const phone of [false, true])
		it(`sends the agent's draft only after the question, with its seal (${phone ? "phone" : "desktop"})`, async () => {
			const asked = await show({ drafts: [byAgent], phone }, "pull");
			await reads("[data-worktrees-draft=agent]", /Drafted by the agent/);
			// What the look says stands above the button, and moves it as it comes.
			await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
			await press("[data-worktrees-review]");
			await reads("[data-worktrees-plan=seal-1]", /git\.example\.test:2222\/acme\/shop/);
			assert.equal(find("[data-worktrees-plan-body]")?.textContent, PLAN.body, "all of it, as it is sent");
			assert.match(find("[data-worktrees-plan=seal-1]")!.textContent!, /Description, 3 lines/);
			const said = find("[data-worktrees-plan=seal-1]")!.textContent!;
			for (const words of [
				/Public/,
				/pi\/1a2b3c4d → main/,
				/01234567/,
				/2 commits, 3 files/,
				/1 file not committed/,
			])
				assert.match(said, words);
			assert.deepEqual(
				asked,
				["look", "preview Add a cart|Why|"],
				"nothing sent yet, and an untouched draft stays the agent's",
			);
			await confirm("[data-worktrees-plan=seal-1]");
			await reads("[data-worktrees-sent=open]", /Pull request #12 is open/);
			assert.deepEqual(asked.slice(0, 3), ["look", "preview Add a cart|Why|", "open seal-1"]);
		});

	it("keeps what a person wrote before it asks", async () => {
		const asked = await show({ drafts: [byAgent] }, "pull");
		await waitFor(() => assert.ok(find("[data-worktrees-body]")));
		const body = (
			find("[data-worktrees-body]")?.matches("textarea")
				? find("[data-worktrees-body]")
				: find("[data-worktrees-body] textarea")
		)!;
		await page.user.type(body, "!");
		await press("[data-worktrees-review]");
		await waitFor(() => assert.ok(find("[data-worktrees-plan]")));
		assert.deepEqual(asked, ["look", "draft Add a cart|Why!|", "preview Add a cart|Why!|"]);
	});

	it("asks about no draft but the one shown, and shows another only to be read again", async () => {
		const asked = await show({ drafts: [byAgent], preview: { kind: "changed" } }, "pull");
		await press("[data-worktrees-review]");
		await reads("[data-worktrees-sent=changed]", /nothing was sent. Review it again/);
		assert.equal(find("[data-worktrees-plan]"), null);
		assert.deepEqual(asked, ["look", "preview Add a cart|Why|"]);
	});

	for (const [open, words] of [
		[{ kind: "there", pull: PULL }, /Pull request #12 .* yours was not.*your draft stays/],
		[{ kind: "unclear", what: "commits", detail: "#12" }, /#12 does not show them as its newest yet/],
	] as const)
		it(`says it when someone else's came first, or the open one does not show the commits (${open.kind})`, async () => {
			await show({ drafts: [byAgent], open }, "pull");
			await press("[data-worktrees-review]");
			await confirm("[data-worktrees-plan]");
			await reads(`[data-worktrees-sent=${open.kind}]`, words);
		});

	const NONE = { ...NOW, onOrigin: "same", pull: { kind: "noPull" } } as const;
	const THERE = { ...NOW, onOrigin: "same", pull: PULL } as const;
	/** Opens a pull request, of a draft or else written by hand; `looks`: what is read before that, and after. */
	const sent = async (looks: NonNullable<Says["looks"]>, more: Says = {}) => {
		await show({ drafts: [byAgent], now: THERE, looks, ...more }, "pull");
		await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
		if (more.drafts?.length === 0) {
			await press("[data-worktrees-prepare]");
			await waitFor(() => assert.ok(find("[data-worktrees-draft=person]") !== null));
			const title = find("[data-worktrees-title]")!;
			await page.user.type(title.matches("input") ? title : title.querySelector("input")!, "Add a cart");
		}
		await press("[data-worktrees-review]");
		await confirm("[data-worktrees-plan]");
	};
	const noneSaid = () => {
		assert.equal(find("[data-worktrees-pull-state=none]"), null);
		assert.doesNotMatch(find("[data-worktrees-pull]")!.textContent!, /No pull request yet/);
	};

	/** The server knows of one the forge does not show: number `expected`, or not whether it was opened (0). */
	const waiting = (expected: number): BranchNow => ({
		...NONE,
		pull: { kind: "sent", opening: "op-1", expected, at: 1 as Draft["at"] },
	});
	const UNSEEN = /^Pull request #12 was opened, but the forge does not show it\. No other one is opened/;
	const UNCLEAR = /^One was asked for, and it is not known whether it was opened/;

	it("never says there is none once it is opened: not while it reads again, nor before the forge shows it", async () => {
		const again = Promise.withResolvers<BranchNow>();
		await sent([NONE, again.promise, waiting(12)], { drafts: [] });
		await reads("[data-worktrees-sent=open]", /Pull request #12 is open/);
		await reads("[data-worktrees-pull=reading]", /Reading the branch and its pull request/);
		noneSaid();
		again.resolve(waiting(12));
		await reads("[data-worktrees-pull-unknown=sent]", UNSEEN);
		noneSaid();
		assert.ok(find("[data-worktrees-prepare]") === null, "nor offers another one");
		await press("[data-worktrees-refresh]");
		await waitFor(() => assert.ok(find("[data-worktrees-sent]") === null));
		await reads("[data-worktrees-pull-unknown=sent]", UNSEEN);
		noneSaid();
		await press("[data-worktrees-refresh]");
		await reads("[data-worktrees-pull-state=open]", /#12 Add a cart/);
		assert.ok(find("[data-worktrees-pull-unknown]") === null);
	});

	for (const [expected, words] of [
		[12, UNSEEN],
		[0, UNCLEAR],
	] as const)
		it(`nor sends a kept draft, on a new page too (${expected === 0 ? "not known" : "not shown"})`, async () => {
			const asked = await show({ now: waiting(expected), drafts: [byAgent] }, "pull");
			await reads("[data-worktrees-pull-unknown=sent]", words);
			noneSaid();
			assert.ok(isOff("[data-worktrees-review]"));
			await pressDisabled("[data-worktrees-review]");
			assert.deepEqual(asked, ["look"]);
		});

	it("until a person says there is none", async () => {
		const says = {
			drafts: [byAgent],
			looks: [waiting(0), waiting(0), NONE],
			giveUp: ["tooSoon", "givenUp"],
		} as const;
		const asked = await show({ ...says, looks: [...says.looks], giveUp: [...says.giveUp] }, "pull");
		await press("[data-worktrees-give-up]");
		await reads("[data-worktrees-give-up-sheet=op-1]", /Look on the forge first.*none from pi\/1a2b3c4d/);
		assert.deepEqual(asked, ["look"], "opening the question does nothing");
		await confirm("[data-worktrees-give-up-sheet]");
		await reads("[data-worktrees-given-up=tooSoon]", /Too soon to tell/);
		await reads("[data-worktrees-pull-unknown=sent]", UNCLEAR);
		assert.ok(isOff("[data-worktrees-review]"));
		await press("[data-worktrees-give-up]");
		await confirm("[data-worktrees-give-up-sheet]");
		await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
		await waitFor(() => assert.ok(!isOff("[data-worktrees-review]")));
		assert.deepEqual(asked, ["look", "give up op-1", "look", "give up op-1", "look"]);
	});

	it("nor what a look says that was under way while it was opened", async () => {
		const before = Promise.withResolvers<BranchNow>();
		await show({ drafts: [byAgent], looks: [before.promise, THERE] }, "pull");
		await press("[data-worktrees-review]");
		await confirm("[data-worktrees-plan]");
		await reads("[data-worktrees-pull-state=open]", /#12 Add a cart/);
		before.resolve(NONE);
		await new Promise((next) => setTimeout(next, 50));
		await reads("[data-worktrees-pull-state=open]", /#12 Add a cart/);
		noneSaid();
	});

	it("shows an open one with its checks, as a link to the forge", async () => {
		await show(
			{ now: { ...NOW, pull: PULL, onOrigin: "same", checks: { passed: 3, failed: 1, pending: 0 } } },
			"pull",
		);
		await reads(
			"[data-worktrees-pull-state=open]",
			/#12 Add a cart.*into main.*1 failed · 3 checks passed|#12 Add a cart/,
		);
		await reads("[data-worktrees-checks=failed]", /1 failed · 3 checks passed/);
		const row = find("[data-worktrees-pull-state=open]")!;
		const link = row.matches("a") ? row : row.querySelector("a");
		assert.equal(link?.getAttribute("href"), PULL.url);
		assert.equal(find("[data-worktrees-review]"), null, "nothing to push");
	});

	const checks = { passed: 3, failed: 0, pending: 0 };
	for (const [counts, words, mark] of [
		[{ passed: 0, failed: 0, pending: 0, skipped: 1 }, /1 check skipped, none passed/, "skipped"],
		[{ passed: 2, failed: 0, pending: 0, skipped: 3 }, /2 checks passed · 3 skipped/, "passed"],
		[{ passed: 0, failed: 1, pending: 0, skipped: 2 }, /1 failed · 2 skipped/, "failed"],
		[{ passed: 0, failed: 0, pending: 1, skipped: 2 }, /1 running · 2 skipped/, "pending"],
	] as const)
		it(`tells skipped checks apart from those that passed (${mark})`, async () => {
			await show({ now: { ...NOW, pull: PULL, onOrigin: "same", checks: counts } }, "pull");
			await reads(`[data-worktrees-checks=${mark}]`, words);
			if (counts.passed === 0) {
				assert.equal(find("[data-worktrees-checks=passed]"), null);
				assert.doesNotMatch(find("[data-worktrees-checks]")!.textContent!, /\d checks? passed/);
			}
		});

	it("says so when the checks are not of the last commit here", async () => {
		await show({ now: { ...NOW, commit: "f".repeat(40), pull: PULL, onOrigin: "behind", checks } }, "pull");
		await reads("[data-worktrees-checks-other]", /is at 01234567, not at the last commit here/);
	});

	it("says nothing of that when they are", async () => {
		await show({ now: { ...NOW, pull: PULL, onOrigin: "same", checks } }, "pull");
		await reads("[data-worktrees-checks=passed]", /3 checks passed/);
		assert.equal(find("[data-worktrees-checks-other]"), null);
		assert.equal(find("[data-worktrees-checks-part]"), null);
	});

	for (const [not, more, words] of [
		["an older commit", { commit: "f".repeat(40) }, /3 checks passed.*is at 01234567, not at the last commit here/],
		["files not committed", { uncommitted: 2 }, /3 checks passed.*Not checked: the files not committed here/],
		["none known", { checks: null, commit: "f".repeat(40) }, /is at 01234567, not at the last commit here/],
	] as const)
		it(`marks checks as passed only when they are of all there is here (${not})`, async () => {
			await show({ now: { ...NOW, pull: PULL, onOrigin: "same", checks, ...more } }, "pull");
			await reads("[data-worktrees-pull-state=open]", words);
			assert.equal(find("[data-worktrees-checks=passed]"), null);
		});

	it("keeps nothing it read before when a new look fails", async () => {
		await show({ now: { ...NOW, pull: PULL, onOrigin: "same", checks }, lost: true }, "pull");
		await reads("[data-worktrees-checks=passed]", /3 checks passed/);
		await press("[data-worktrees-refresh]");
		await reads("[data-worktrees-pull]", /stopped answering/);
		assert.equal(find("[data-worktrees-pull-state]"), null);
		assert.equal(find("[data-worktrees-checks]"), null);
		assert.doesNotMatch(find("[data-worktrees-pull]")!.textContent!, /As of/);
	});

	it("clears the pull, checks and reviews on a failed refresh and recovers on retry", async () => {
		const lost = Promise.reject(invalid("args", "worktrees: refresh failed"));
		lost.catch(() => {});
		await show({ looks: [{ ...NOW, pull: PULL, onOrigin: "same", checks }, lost, NOW] }, "pull");
		await reads("[data-worktrees-checks=passed]", /3 checks passed/);
		assert.ok(find("[data-worktrees-reviews]"));
		await press("[data-worktrees-refresh]");
		await reads("[data-worktrees-pull]", /refresh failed/);
		await waitFor(() => assert.equal(find("[data-worktrees-pull-state]"), null));
		assert.equal(find("[data-worktrees-checks]"), null);
		assert.equal(find("[data-worktrees-reviews]"), null);
		await press("[data-worktrees-refresh]");
		await waitFor(() => assert.ok(find("[data-worktrees-pull-state=none]")));
		assert.doesNotMatch(find("[data-worktrees-pull]")!.textContent!, /refresh failed/);
		assert.equal(find("[data-worktrees-checks]"), null);
		assert.equal(find("[data-worktrees-reviews]"), null);
	});

	it("never says there is none when it isn't known", async () => {
		const silent = { kind: "unknown", reason: "noTool", detail: "tea" } as const;
		await show({ now: { ...NOW, forge: silent, pull: silent, onOrigin: "unknown" } }, "pull");
		await reads("[data-worktrees-pull-unknown=noTool]", /Not known whether.*tea is not installed/);
		assert.equal(find("[data-worktrees-pull-state]"), null);
	});

	const SILENT = { kind: "unknown", reason: "unclear", detail: "HTTP 500" } as const;
	for (const [what, now] of [
		["whether there is one", { ...NOW, pull: SILENT }],
		["how the branch of an open one stands", { ...NOW, pull: PULL, onOrigin: "unknown" }],
		["how a branch without one stands", { ...NOW, onOrigin: "unknown" }],
		["what the worktree is at", { kind: "none" }],
	] as const)
		it(`offers to send nothing while it isn't known ${what}, and again once it is`, async () => {
			const asked = await show({ looks: [now] }, "pull");
			await reads("[data-worktrees-unsure]", /Nothing can be sent until this is known/);
			for (const act of ["prepare", "review", "plan"]) assert.ok(find(`[data-worktrees-${act}]`) === null, act);
			await press("[data-worktrees-refresh]");
			await waitFor(() => assert.ok(find("[data-worktrees-prepare]")));
			assert.ok(find("[data-worktrees-unsure]") === null);
			assert.deepEqual(asked, ["look", "look"], "nothing was planned or sent");
		});

	it("takes no reason not to know for there being none: each is asked again by Refresh, a refusal like 404, too", async () => {
		const reasons = FORGE_REASONS;
		assert.ok(reasons.includes("forgeRefused"));
		const looks = reasons.map((reason) => ({
			...NOW,
			pull: { kind: "unknown" as const, reason, detail: "HTTP 404" },
		}));
		await show({ looks }, "pull");
		for (const reason of reasons) {
			await waitFor(() => assert.ok(find(`[data-worktrees-pull-unknown=${reason}]`), reason));
			assert.ok(find("[data-worktrees-unsure]"), reason);
			for (const not of ["prepare", "review", "pull-state"])
				assert.ok(find(`[data-worktrees-${not}]`) === null, reason);
			await press("[data-worktrees-refresh]");
		}
		await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
		assert.ok(find("[data-worktrees-prepare]"), "only now that there is surely none");
	});

	it("sends nothing from a question that was open when it stopped being known", async () => {
		const later = Promise.withResolvers<BranchLook>();
		const asked = await show({ looks: [NOW, later.promise], drafts: [byAgent] }, "pull");
		await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
		await press("[data-worktrees-review]");
		await waitFor(() => assert.ok(find("[data-worktrees-plan]")));
		page.render(<PullRequestPart again={1} session={session} worktree={worktree} />);
		await waitFor(() => assert.equal(asked.filter((each) => each === "look").length, 2));
		await confirm("[data-worktrees-plan]");
		await reads("[data-worktrees-plan]", /is being read again\. Confirm once that is done/);
		later.resolve({ ...NOW, pull: SILENT });
		await waitFor(() => assert.ok(find("[data-worktrees-plan]") === null));
		assert.ok(find("[data-worktrees-unsure]"));
		assert.ok(!asked.some((each) => each.startsWith("open")), asked.join());
	});

	it("sends from it once it was read again and nothing is in doubt", async () => {
		const later = Promise.withResolvers<BranchLook>();
		const asked = await show({ looks: [NOW, later.promise], drafts: [byAgent] }, "pull");
		await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
		await press("[data-worktrees-review]");
		await waitFor(() => assert.ok(find("[data-worktrees-plan]")));
		page.render(<PullRequestPart again={1} session={session} worktree={worktree} />);
		await waitFor(() => assert.equal(asked.filter((each) => each === "look").length, 2));
		later.resolve(NOW);
		await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
		await waitFor(() => assert.equal(isOff("[data-worktrees-review]"), false));
		await confirm("[data-worktrees-plan]");
		await waitFor(() => assert.ok(asked.includes("open seal-1")));
	});

	it("asks nothing with a plan that comes back after it stopped being known", async () => {
		const plan = Promise.withResolvers<PlanAnswer>();
		const looks = [NOW, { ...NOW, pull: SILENT }];
		const asked = await show({ looks, drafts: [byAgent], preview: plan.promise }, "pull");
		await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
		await press("[data-worktrees-review]");
		await waitFor(() => assert.ok(asked.some((each) => each.startsWith("preview"))));
		await press("[data-worktrees-refresh]");
		await waitFor(() => assert.ok(find("[data-worktrees-unsure]")));
		plan.resolve({ kind: "plan", plan: PLAN });
		await new Promise((next) => setTimeout(next, 50));
		assert.ok(find("[data-worktrees-plan]") === null);
	});

	for (const expected of [0, 12])
		for (const early of [true, false])
			it(`sends nothing once one asked for here is not seen (${expected}), the plan ${early ? "before" : "after"} it`, async () => {
				const plan = Promise.withResolvers<PlanAnswer>();
				const pull = { kind: "sent" as const, opening: "op-1", expected, at: 1 as Draft["at"] };
				const asked = await show(
					{ looks: [NOW], now: { ...NOW, pull }, drafts: [byAgent], preview: plan.promise },
					"pull",
				);
				await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
				await press("[data-worktrees-review]");
				await waitFor(() => assert.equal(count(asked, "preview"), 1));
				if (early) {
					plan.resolve({ kind: "plan", plan: PLAN });
					await waitFor(() => assert.ok(find("[data-worktrees-plan]")));
				}
				page.render(<PullRequestPart again={1} session={session} worktree={worktree} />);
				await reads("[data-worktrees-pull-unknown=sent]", /./);
				plan.resolve({ kind: "plan", plan: PLAN });
				await settle();
				assert.ok(find("[data-worktrees-plan]") === null);
				assert.equal(count(asked, "open"), 0);
			});

	it("takes no yes while a second look is out, though the first never ended", async () => {
		const plan = Promise.withResolvers<PlanAnswer>();
		const [first, second] = [Promise.withResolvers<BranchLook>(), Promise.withResolvers<BranchLook>()];
		const looks = [first.promise, second.promise];
		const asked = await show({ looks, drafts: [byAgent], preview: plan.promise }, "pull");
		await press("[data-worktrees-review]");
		await waitFor(() => assert.equal(count(asked, "preview"), 1));
		page.render(<PullRequestPart again={1} session={session} worktree={worktree} />);
		await waitFor(() => assert.equal(count(asked, "look"), 2));
		first.resolve({ ...NOW, pull: SILENT });
		plan.resolve({ kind: "plan", plan: PLAN });
		await confirm("[data-worktrees-plan]");
		await reads("[data-worktrees-plan]", /is being read again\. Confirm once that is done/);
		assert.equal(count(asked, "open"), 0);
		second.resolve(NOW);
		await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
		await confirm("[data-worktrees-plan]");
		await waitFor(() => assert.equal(count(asked, "open seal-1"), 1));
	});

	it("shows no plan asked for before a doubt, not while it is read again nor once it is known", async () => {
		const plan = Promise.withResolvers<PlanAnswer>();
		const last = Promise.withResolvers<BranchLook>();
		const looks = [NOW, { ...NOW, pull: SILENT }, last.promise];
		const asked = await show({ looks, drafts: [byAgent], preview: plan.promise }, "pull");
		await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
		await press("[data-worktrees-review]");
		await waitFor(() => assert.equal(count(asked, "preview"), 1));
		await press("[data-worktrees-refresh]");
		await waitFor(() => assert.ok(find("[data-worktrees-unsure]")));
		await press("[data-worktrees-refresh]");
		await waitFor(() => assert.equal(count(asked, "look"), 3));
		plan.resolve({ kind: "plan", plan: PLAN });
		await settle();
		assert.ok(find("[data-worktrees-plan]") === null);
		last.resolve(NOW);
		await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
		assert.ok(find("[data-worktrees-plan]") === null);
	});

	for (const gone of [false, true])
		it(`keeps what is typed while what was there before is looked through${gone ? ", the part gone for a while" : ""}`, async () => {
			const plan = Promise.withResolvers<PlanAnswer>();
			const asked = await show({ preview: plan.promise }, "pull");
			page.render(<Pane />);
			await press("[data-worktrees-prepare]");
			await page.user.type(find("[data-worktrees-title]")!, "A");
			await press("[data-worktrees-review]");
			await waitFor(() => assert.equal(count(asked, "preview A|"), 1));
			await page.user.type(find("[data-worktrees-title]")!, "B");
			if (gone) {
				await amiss(true);
				await amiss(false);
			}
			plan.resolve({ kind: "plan", plan: PLAN });
			await settle();
			if (gone) {
				await amiss(true);
				await amiss(false);
			}
			// Where the press put the caret says which comes first.
			assert.match(title() ?? "", /^(AB|BA)$/);
		});

	it("shows no more what was thrown away while the part was gone", async () => {
		const drafted = Promise.withResolvers<void>();
		const asked = await show({ drafted: drafted.promise }, "pull");
		page.render(<Pane />);
		await press("[data-worktrees-prepare]");
		await page.user.type(find("[data-worktrees-title]")!, "Mine");
		await press("[data-worktrees-discard]");
		await waitFor(() => assert.equal(count(asked, "draft ||"), 1));
		await amiss(true);
		await amiss(false);
		drafted.resolve();
		await waitFor(() => assert.ok(find("[data-worktrees-draft]") === null));
	});

	it("offers what was read before to nobody while it is read again", async () => {
		const later = Promise.withResolvers<BranchLook>();
		await show({ looks: [NOW, later.promise] }, "pull");
		await waitFor(() => assert.ok(find("[data-worktrees-prepare]")));
		await press("[data-worktrees-refresh]");
		await waitFor(() => assert.equal(find("[data-worktrees-prepare]")!.getAttribute("aria-disabled"), "true"));
		await pressDisabled("[data-worktrees-prepare]");
		assert.ok(find("[data-worktrees-draft]") === null);
		later.resolve(NOW);
		await waitFor(() => assert.notEqual(find("[data-worktrees-prepare]")!.getAttribute("aria-disabled"), "true"));
	});

	it("says nothing of an earlier look that fails after a newer one", async () => {
		const early = Promise.withResolvers<BranchLook>();
		await show({ looks: [early.promise, NOW] }, "pull");
		await waitFor(() => assert.ok(find("[data-worktrees-pull=reading]")));
		page.render(<PullRequestPart again={1} session={session} worktree={worktree} />);
		await reads("[data-worktrees-pull-state=none]", /No pull request yet/);
		early.reject(invalid("args", "worktrees: too late"));
		await new Promise((next) => setTimeout(next, 50));
		assert.doesNotMatch(find("[data-worktrees-pull]")!.textContent!, /too late/);
		assert.ok(find("[data-worktrees-prepare]"));
	});

	it("keeps what is written when the pane takes the part away for a while", async () => {
		await show({}, "pull");
		const part = <Pane />;
		page.render(part);
		await press("[data-worktrees-prepare]");
		await page.user.type(find("[data-worktrees-title]")!, "Mine");
		await amiss(true);
		await amiss(false);
		await waitFor(() => assert.equal((find("[data-worktrees-title]") as HTMLInputElement | null)?.value, "Mine"));
	});

	it("keeps a draft written while it isn't known, and takes no press that would send it", async () => {
		const asked = await show({ looks: [{ ...NOW, pull: SILENT }], drafts: [byAgent] }, "pull");
		await reads("[data-worktrees-unsure]", /Nothing can be sent/);
		assert.ok(find("[data-worktrees-draft=agent]"));
		await page.user.type(find("[data-worktrees-title]")!, "My ");
		await pressDisabled("[data-worktrees-review]");
		await press("[data-worktrees-refresh]");
		await waitFor(() => assert.ok(find("[data-worktrees-unsure]") === null));
		assert.deepEqual(asked, ["look", "look"]);
		await press("[data-worktrees-review]");
		await waitFor(() => assert.ok(find("[data-worktrees-plan=seal-1]")));
		assert.deepEqual(asked.slice(2), ["draft My Add a cart|Why|", "preview My Add a cart|Why|"]);
		assert.ok(!asked.some((each) => each.startsWith("open")));
	});

	it("reads again when the pane says so, and keeps what is being written", async () => {
		const asked = await show({}, "pull");
		await press("[data-worktrees-prepare]");
		await page.user.type(find("[data-worktrees-title]")!, "Mine");
		page.render(<PullRequestPart again={1} session={session} worktree={worktree} />);
		await waitFor(() => assert.deepEqual(asked, ["look", "look"]));
		assert.equal((find("[data-worktrees-title]") as HTMLInputElement).value, "Mine");
	});

	it("says what is not committed as a warning, in words and with a sign", async () => {
		await show({ now: { ...NOW, uncommitted: 2 } }, "pull");
		await reads("[data-worktrees-uncommitted='2']", /^2 files not committed$/);
		assert.ok(find("[data-worktrees-uncommitted] svg"));
	});

	it("lists every reason against sending", async () => {
		const blockers = [
			{ reason: "noCommits", detail: "main" },
			{ reason: "diverged", detail: "pi/1a2b3c4d" },
		] as const;
		await show({ drafts: [byAgent], preview: { kind: "blocked", blockers: [...blockers] } }, "pull");
		await press("[data-worktrees-review]");
		await reads("[data-worktrees-plan-blocked]", /no commit that is not in main.*nothing is forced/);
		assert.equal(find("[data-worktrees-plan]"), null);
	});

	it("says what is not sure once it was sent", async () => {
		await show({ drafts: [byAgent], open: { kind: "unclear", what: "push", detail: "timeout" } }, "pull");
		await press("[data-worktrees-review]");
		await confirm("[data-worktrees-plan]");
		await reads("[data-worktrees-sent=unclear]", /not known whether the push arrived/);
	});
});

describe("the removal part", () => {
	const row = "[data-worktrees-kept-row=w1]";

	it("lists the worktrees when asked, and removes one after its question", async () => {
		const asked = await show({}, "removal");
		await press("[data-worktrees-clean-up] button, button[data-worktrees-clean-up]");
		await reads(row, /This session/);
		await reads("[data-worktrees-kept-row=w2]", /Archived session/);
		await press(`${row} [data-worktrees-remove]`);
		await reads("[data-worktrees-remove-sheet]", /The branch stays.*in main on origin/);
		assert.deepEqual(asked, ["inspect w1"]);
		await confirm("[data-worktrees-remove-sheet]");
		await reads("[data-worktrees-removed]", /Branch pi\/1a2b3c4d is kept/);
		assert.equal(find(row), null);
		assert.deepEqual(asked, ["inspect w1", "remove seal-2 false", "gone"]);
	});

	it("takes ignored files only when that is ticked", async () => {
		const asked = await show(
			{
				inspect: {
					...REMOVABLE,
					ignoredCount: 61,
					instructions: ["notes/CLAUDE.local.md"],
					ignored: [".env", "build/"],
					more: 58,
				} as RemovalAnswer,
			},
			"removal",
		);
		await press("[data-worktrees-clean-up] button, button[data-worktrees-clean-up]");
		await press(`${row} [data-worktrees-remove]`);
		await reads("[data-worktrees-remove-sheet]", /\.env.*build\/.*58 more/);
		await reads("[data-worktrees-remove-sheet]", /Delete 61 items permanently/);
		await reads("[data-worktrees-instructions]", /Local instructions for agents:notes\/CLAUDE\.local\.md$/);
		await reads("[data-worktrees-remove-sheet]", /Others:\.env/);
		await confirm("[data-worktrees-remove-sheet]");
		assert.deepEqual(asked, ["inspect w1"]);
		await press("[data-worktrees-ignored]");
		await confirm("[data-worktrees-remove-sheet]");
		await waitFor(() => assert.deepEqual(asked, ["inspect w1", "remove seal-2 true", "gone"]));
	});

	it("never says one stayed, or went, when that can't be told", async () => {
		const asked = await show({ remove: { kind: "unclear", detail: "git took too long" } }, "removal");
		await press("[data-worktrees-clean-up] button, button[data-worktrees-clean-up]");
		await press(`${row} [data-worktrees-remove]`);
		await confirm("[data-worktrees-remove-sheet]");
		await reads("[data-worktrees-against]", /can't be told whether it was removed.*git took too long/);
		assert.equal(asked.includes("gone"), false);
	});

	it("says at once which one a removal cut off left, and how a person finishes it", async () => {
		await show({ cutOff: [null, 4216, 0, null], remove: { kind: "unclear", detail: "" } }, "removal");
		const against = `${row} [data-worktrees-against]`;
		const refresh = () => press(`[data-worktrees-kept] button:not([data-worktrees-remove])`);
		await press("[data-worktrees-clean-up] button, button[data-worktrees-clean-up]");
		await press(`${row} [data-worktrees-remove]`);
		await confirm("[data-worktrees-remove-sheet]");
		await reads(against, /can't be told whether it was removed/);
		await refresh();
		await reads(
			against,
			/cut off, and 4216 committed files are missing\. git may still be deleting it.*agents stay out/,
		);
		await refresh();
		await reads(against, /was cut off\. git may still.*move this folder away.*“git worktree remove” with its path/);
		await refresh();
		await waitFor(() => assert.equal(find(against), null));
	});

	it("says every reason why one stays, with no question", async () => {
		const blockers = [
			{ reason: "changes", detail: "a.txt" },
			{ reason: "unmerged", detail: "2" },
		] as const;
		await show({ inspect: { kind: "blocked", blockers: [...blockers] } }, "removal");
		await press("[data-worktrees-clean-up] button, button[data-worktrees-clean-up]");
		await press(`${row} [data-worktrees-remove]`);
		await reads("[data-worktrees-against]", /Not committed: a\.txt.*2 of its commits not merged/);
		assert.equal(find("[data-worktrees-remove-sheet]"), null);
	});
});
