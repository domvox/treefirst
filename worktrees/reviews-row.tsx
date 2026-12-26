// The row on an open pull request's reviews, in the Worktree pane: which account said what of which commit, held against
// the last commit here. "Approved" is only what an account the forge names, and that is not the one it names as who opened
// it, said of this very commit, with nothing uncommitted and no request for changes left. Any new commit makes it out of
// date, and so does the forge's own word. Accounts are all a forge names.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useMessages, ValueRow } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useState } from "react";
import type { BranchNow, PullRequest } from "./lifecycle-contract.ts";
import { messages } from "./messages.ts";
import { type ReviewsLook, SessionReadiness } from "./readiness-contract.ts";
import { StatusChip } from "./status-chip.tsx";
import styles from "./worktrees.module.css";

/** How many reviews the row names; the rest are counted. */
const SHOWN = 4;

const SAYS = {
	approved: "reviewApproved",
	changes: "reviewChanges",
	commented: "reviewCommented",
	dismissed: "reviewDismissed",
} as const;
const CHIPS = {
	approved: ["chipApproved", "good"],
	changes: ["chipChanges", "care"],
	old: ["chipOld", "care"],
} as const;
/** What still holds something up is named first. */
const ORDER = ["changes", "approved", "dismissed", "commented"] as const;

type Read = Extract<ReviewsLook, { readonly kind: "read" }>;

/**
 * What the reviews in `read` come to for the worktree as it stood in `now`, before they were asked for, and once they were
 * read (`here`); `undefined`: no decision that says anything.
 */
export function verdictOf(
	{ reviews, commit: at, here }: Pick<Read, "reviews" | "commit" | "here">,
	now: BranchNow,
): keyof typeof CHIPS | undefined {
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

/** The reviews of `pull`, read again whenever the branch was (`now`). */
export function ReviewsRow({
	session,
	pull,
	now,
}: {
	readonly session: SessionId;
	readonly pull: PullRequest;
	readonly now: BranchNow;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(SessionReadiness, { session }, []);
	const action = useAction();
	const [read, setRead] = useState<{ readonly of: BranchNow; readonly said: ReviewsLook | string }>();
	const calls = hold.kind === "ready" ? hold.held.plain : undefined;
	const ready = calls !== undefined;
	const look = useEffectEvent(async (gone: () => boolean) => {
		if (calls === undefined) return;
		// Never refused as busy: one asked beside an earlier look at the branch may still be out, and the newest counts.
		const { worktree, forge } = now;
		if ("reason" in forge) return setRead({ of: now, said: { kind: "none" } });
		const about = { pull: pull.number, worktree, forge };
		const done = await action.overlap((ctx) => calls.reviews(about, ctx));
		if (gone()) return;
		setRead({ of: now, said: done.kind === "done" ? done.value : done.error });
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: each look at the branch is a new `now`.
	useEffect(() => {
		if (!ready) return;
		let gone = false;
		void look(() => gone);
		return () => {
			gone = true;
		};
	}, [ready, now]);
	// What was said beside an earlier look is not held against this one.
	const said = read?.of === now ? read.said : undefined;
	const row = (state: string, lines: readonly string[], verdict?: keyof typeof CHIPS) => (
		<ValueRow
			data={{ "data-worktrees-reviews": state }}
			description={
				<span className={styles.lines}>
					{lines.map((line, at) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: two may say the same, and none keeps anything.
						<span key={at}>{line}</span>
					))}
					{verdict === undefined ? null : <StatusChip weight={CHIPS[verdict][1]} word={t(CHIPS[verdict][0])} />}
				</span>
			}
			label={t("reviews")}
		/>
	);
	if (hold.kind === "failed") return row("unknown", [t("reviewsUnknown", hold.error)]);
	if (hold.kind === "unavailable") return row("unknown", [t("reviewsUnknown", hold.why ?? "").trim()]);
	if (said === undefined) return row("reading", [t("reviewsReading")]);
	if (typeof said === "string") return row("unknown", [t("reviewsUnknown", said)]);
	if (said.kind === "none") return row("unknown", [t("reviewsUnknown", t("reviewsMoved"))]);
	if (said.kind === "unknown") return row("unknown", [t("reviewsUnknown", t(said.reason, said.detail).trim())]);
	if (said.reviews.length === 0) return row("none", [t("reviewsNone")]);
	const sorted = [...said.reviews].sort((a, b) => ORDER.indexOf(a.said) - ORDER.indexOf(b.said));
	const lines = sorted.slice(0, SHOWN).map(({ by, said: what, commit, whose, stale }) => {
		const named = { author: t("reviewAuthor", by), unknown: t("reviewWhose", by), other: by };
		const name = by === "" ? t("reviewGone") : named[whose];
		const of =
			commit === ""
				? t("reviewNoCommit")
				: commit === now.commit
					? t("reviewHere")
					: t("reviewAt", commit.slice(0, 8));
		return [t(SAYS[what], name), of, ...(stale && what === "approved" ? [t("reviewStale")] : [])].join(" · ");
	});
	const left = sorted.length - lines.length;
	const verdict = verdictOf(said, now);
	return row(
		verdict ?? "undecided",
		[...lines, ...(left === 0 ? [] : [t("reviewMore", left)]), t("reviewWho")],
		verdict,
	);
}
