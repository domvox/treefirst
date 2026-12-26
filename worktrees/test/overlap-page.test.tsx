// The pane's part on the other open worktrees, in a real browser (`page-world.tsx`): the same files, and what is not known,
// each in its own words, never one for the other.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { allow, constant, invalid } from "@earendil-works/pi-roam/v1";
import { DESKTOP, ids } from "@earendil-works/pi-roam/v1/testing";
import type { ComponentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import type { WorktreeId } from "../contract.ts";
import { type Overlap, type OverlapLook, SessionOverlap } from "../overlap-contract.ts";
import { OverlapPart } from "../overlap-part.tsx";
import { closeWorld, pageWith, sessionIn } from "./page-world.tsx";

let page: ComponentPage;
afterEach(closeWorld);

/** The other session, real: the page knows its name from the server. */
let other = ids.session("s2");

/** The part, given `answers` one after the other, those of the other session's worktree with its id; `undefined`: it fails. */
async function show(...answers: (OverlapLook | Promise<OverlapLook> | undefined)[]) {
	page = await pageWith(
		{
			names: [SessionOverlap],
			serve: (host) =>
				host.serve(
					SessionOverlap,
					() => ({
						look: async () => {
							const answer = await answers.shift();
							if (answer === undefined) throw invalid("args", "worktrees: the machine stopped answering");
							if (answer.kind !== "read") return answer;
							return { ...answer, overlaps: answer.overlaps.map((each) => ({ ...each, session: other })) };
						},
					}),
					{ admit: () => constant(allow({})) },
				),
		},
		{ viewport: DESKTOP },
	);
	other = await sessionIn(page, "Fix login");
	page.render(<OverlapPart session={ids.session("s1")} />);
}

const reads = (selector: string, words: RegExp) =>
	waitFor(() => assert.match(document.querySelector(selector)?.textContent ?? "", words));
const SAID = "[data-worktrees-overlap-said]";
const one: Overlap = {
	worktree: "w2" as WorktreeId,
	session: ids.session("s2"),
	branch: "pi/2",
	files: ["a", "b", "c", "d", "e"],
	more: 2,
};
const answer = (more: Partial<Extract<OverlapLook, { kind: "read" }>>): OverlapLook => ({
	kind: "read",
	overlaps: [],
	clear: 0,
	hidden: 0,
	unread: [],
	unreadMore: 0,
	...more,
});

describe("the other open worktrees", () => {
	it("each say which files are shared, and that a conflict is possible, not found", async () => {
		await show(answer({ overlaps: [one, { ...one, worktree: "w3" as WorktreeId, more: 0 }], clear: 2 }));
		await reads(
			"[data-worktrees-overlap-row=w2]",
			/pi\/2.*Fix login.*Changed here too: a, b, c, d and 3 more.*Same files/,
		);
		await reads("[data-worktrees-overlap-row=w3]", /a, b, c, d and 1 more.*Same files/);
		assert.ok(document.querySelector("[data-worktrees-overlap-row=w2] [data-semantic=warning] svg"), "with a sign");
		await reads(
			SAID,
			/^Only committed changes are compared\. They may conflict: only file names are compared\. 2 others change none.*As of /,
		);
	});

	it("say nothing of an earlier look that fails after a newer one", async () => {
		const early = Promise.withResolvers<OverlapLook>();
		await show(early.promise, answer({ clear: 2 }));
		await waitFor(() => assert.ok(document.querySelector("[data-worktrees-overlap=reading]")));
		page.render(<OverlapPart again={1} session={ids.session("s1")} />);
		await reads(SAID, /2 others change none/);
		early.reject(invalid("args", "worktrees: too late"));
		await new Promise((next) => setTimeout(next, 50));
		assert.doesNotMatch(document.querySelector("[data-worktrees-overlap]")!.textContent!, /too late/);
	});

	it("are not called clear when they were not compared", async () => {
		await show(answer({ unread: ["pi/3"], unreadMore: 2, hidden: 1 }));
		await reads(
			SAID,
			/^Only committed changes are compared\. 1 more in sessions where you lack the rights: not compared\. Not compared, so not known: pi\/3 and 2 more\. As of /,
		);
	});

	it("are not said to be none beside hidden ones", async () => {
		await show(answer({ hidden: 1 }));
		await reads(
			SAID,
			/^Only committed changes are compared\. 1 more in sessions where you lack the rights: not compared\. As of /,
		);
	});

	it("are said to be none, or not comparable", async () => {
		await show(answer({}), { kind: "unknown" });
		await reads(SAID, /No other open worktree/);
		await page.user.click(document.querySelector("[data-worktrees-overlap-refresh]")!);
		await reads(SAID, /can't be compared/);
	});

	it("show nothing old when a new look fails", async () => {
		await show(answer({ overlaps: [one] }), undefined);
		await reads("[data-worktrees-overlap-row]", /pi\/2/);
		await page.user.click(document.querySelector("[data-worktrees-overlap-refresh]")!);
		await reads("[data-worktrees-overlap]", /stopped answering/);
		assert.equal(document.querySelector("[data-worktrees-overlap-row]"), null);
	});
});
