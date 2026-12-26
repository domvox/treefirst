// The worktree's chip: the branch of the session's own worktree it works in. It opens the Worktree pane. Nothing for a
// session in none: whether one is needed is the gate's to say, in the blocked call's result.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { CallSplitIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	type SessionPartProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { WorktreePane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { useSessionWorktree } from "./use-session-worktree.ts";
import styles from "./worktrees.module.css";

/** The chip in a session's header. */
export function HeaderChip({ session }: SessionPartProps) {
	return <WorktreeChip session={session} />;
}

/** The chip in a session's composer footer; nothing outside a session. */
export function ComposerChip({ where }: ComposerButtonProps) {
	return where.session === undefined ? null : <WorktreeChip session={where.session} />;
}

/** Session `session`'s chip (see the file's head). */
export function WorktreeChip({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const { placed, current } = useSessionWorktree(session);
	if (!placed || current === undefined) return null;
	const { branch, path } = current;
	const content = (
		<>
			<span aria-hidden="true" className={styles.icon}>
				<CallSplitIcon />
			</span>
			<span className={styles.chipText}>{branch}</span>
		</>
	);
	// Where the session shows without an area (its own view) there is no pane to open: the chip only says.
	if (side === undefined)
		return (
			<span className={styles.chip} data-worktrees-chip="" title={path}>
				{content}
			</span>
		);
	return (
		<button
			aria-label={t("chipLabel", branch)}
			className={styles.chip}
			data-worktrees-chip=""
			onClick={() => side.open(WorktreePane)}
			title={path}
			type="button"
		>
			{content}
		</button>
	);
}
