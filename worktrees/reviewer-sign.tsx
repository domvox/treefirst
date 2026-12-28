// The signs of the reviewer's part, which are Metro's own (`metro-line.tsx`): each state has a shape of its own, so that it
// is told without its colour, and the tick is that of an approval alone.

import { Bang, Sign } from "./metro-line.tsx";
import styles from "./reviewer.module.css";
import type { ReviewLine, ReviewMark } from "./reviewer-contract.ts";

/** How a worker's review stands (`ReviewMark`), or `reading`: it was not said yet. */
export type Stands = ReviewMark["state"] | "reading";

const SIGNS = {
	reading: "reading",
	none: "notYet",
	reviewing: "going",
	approved: "done",
	incomplete: "partly",
	outOfDate: "old",
	changes: "failed",
	stopped: "notRead",
	notKnown: "unknown",
} as const satisfies Partial<Record<Stands, string>>;

/** How a past review ended, as a sign. */
export const ENDED = {
	making: "reviewing",
	reviewing: "reviewing",
	approved: "approved",
	incomplete: "incomplete",
	changes: "changes",
	void: "noVerdict",
	failed: "noVerdict",
} as const satisfies Record<ReviewLine["state"], Stands>;

/** The sign of `state`; `past`: of one round, not of the work as it is now, and so without its colour. */
export function ReviewSign({ state, past = false }: { readonly state: Stands; readonly past?: boolean }) {
	return (
		<span
			aria-hidden="true"
			className={styles.sign}
			data-past={past ? "" : undefined}
			data-worktrees-review-sign={state}
		>
			{state === "owner" ? (
				<Bang />
			) : state === "noVerdict" ? (
				<span className={styles.blank} />
			) : (
				<Sign at="review" under={SIGNS[state]} />
			)}
		</span>
	);
}
