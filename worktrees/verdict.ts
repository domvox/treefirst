// What the reviews of an open pull request come to for a worktree: one judgement, for the Worktree pane
// (`reviews-row.tsx`) and for Metro on the server (`metro-lines.ts`), so that neither calls approved what the other does
// not. Nothing is read here.

import type { BranchNow } from "./lifecycle-contract.ts";
import type { ReviewsLook } from "./readiness-contract.ts";

type Read = Extract<ReviewsLook, { readonly kind: "read" }>;

/** What reviews can come to. */
export type Verdict = "approved" | "changes" | "old";

/**
 * What the reviews in `read` come to for the worktree as it stood in `now`, before they were asked for, and once they were
 * read (`here`); `undefined`: no decision that says anything.
 */
export function verdictOf(
	{ reviews, commit: at, here }: Pick<Read, "reviews" | "commit" | "here">,
	now: Pick<BranchNow, "pull" | "commit" | "uncommitted">,
): Verdict | undefined {
	if (reviews.some(({ said }) => said === "changes")) return "changes";
	const approvals = reviews.filter(({ said, whose }) => said === "approved" && whose === "other");
	if (approvals.length === 0) return undefined;
	const { pull, commit, uncommitted } = now;
	const current =
		"number" in pull &&
		(pull.state === "open" || pull.state === "draft") &&
		commit !== "" &&
		pull.commit === commit &&
		at === commit &&
		here.commit === commit &&
		uncommitted === 0 &&
		here.uncommitted === 0;
	return current && approvals.some((approval) => approval.commit === commit && !approval.stale) ? "approved" : "old";
}
