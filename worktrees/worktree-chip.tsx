// The conversation's chosen folder and Treefirst assignment. Only the Worktree pane asks about the checkout.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { CallSplitIcon, FolderIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	type SessionPartProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { WorktreePane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { useSessionWorktree } from "./use-session-worktree.ts";
import styles from "./worktrees.module.css";

export function HeaderChip({ session, conversation }: SessionPartProps) {
	return <WorktreeChip conversation={conversation} session={session} />;
}

export function ComposerChip({ where }: ComposerButtonProps) {
	return where.session === undefined ? null : (
		<WorktreeChip conversation={where.conversation} session={where.session} />
	);
}

type ChipProps = { readonly session: SessionId; readonly conversation?: ConversationKey | undefined };

/** Read both holds on this render. A known folder can be shown even while its assignment is unknown. */
function chipOf(
	{ hold, location, at, current, name }: ReturnType<typeof useSessionWorktree>,
	t: ReturnType<typeof messages.in>,
) {
	if (at === null) {
		const text = t(location === "ready" ? "chipNoFolder" : location === "loading" ? "loading" : "chipFolderUnknown");
		return { name: text, title: text };
	}
	const chosen = t("chipChosen", at.folder);
	if (current !== undefined)
		return { name, branch: current.branch, title: `${chosen}\n${t("chipAssigned", current.branch)}` };

	if (hold.kind !== "ready" || hold.held.data.worktrees.moreAfter) {
		const pending = hold.kind === "loading";
		return {
			name,
			status: t(pending ? "loading" : "chipUnknown"),
			title: `${chosen}\n${t(pending ? "chipLoading" : "chipAssignmentUnknown")}`,
		};
	}
	const elsewhere = hold.held.data.worktrees.rows.length > 0;
	return {
		name,
		status: t("chipNone"),
		title: `${chosen}\n${t(elsewhere ? "chipElsewhere" : "chipUnassigned")}`,
	};
}

export function WorktreeChip({ session, conversation }: ChipProps) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const { name, branch, status, title } = chipOf(useSessionWorktree(session, conversation), t);
	const content = (
		<>
			<span className={styles.chipPart}>
				<span aria-hidden="true" className={styles.icon}>
					<FolderIcon />
				</span>
				<bdi className={styles.chipText}>{name}</bdi>
			</span>
			{branch !== undefined || status !== undefined ? (
				<span className={styles.chipPart}>
					{branch === undefined ? (
						<span aria-hidden="true">·</span>
					) : (
						<span aria-hidden="true" className={styles.icon}>
							<CallSplitIcon />
						</span>
					)}
					<bdi className={styles.chipText}>{branch ?? status}</bdi>
				</span>
			) : null}
		</>
	);
	if (side === undefined)
		return (
			<span aria-label={title} className={styles.chip} data-worktrees-chip="" role="note" title={title}>
				{content}
			</span>
		);
	const label = `${title}\n${t("chipOpen")}`;
	return (
		<button
			aria-label={label}
			className={styles.chip}
			data-worktrees-chip=""
			onClick={() => side.open(WorktreePane)}
			title={label}
			type="button"
		>
			{content}
		</button>
	);
}
