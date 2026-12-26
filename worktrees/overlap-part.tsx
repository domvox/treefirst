// The Worktree pane's part on the other open worktrees of the repository: which of them change files this one changes, by
// name only and in commits only: the part says both. Read as the pane opens and at Refresh, for a person who may configure the session's
// agents. It only tells: nothing here merges, stops or writes anything.

import { Button, Link } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	useHeld,
	useLinks,
	useMessages,
	useTargetNames,
	ValueRow,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { messages } from "./messages.ts";
import { type Overlap, type OverlapLook, SessionOverlap } from "./overlap-contract.ts";
import { StatusChip } from "./status-chip.tsx";
import { useLook } from "./use-look.ts";
import styles from "./worktrees.module.css";

/** How many files a row names; the rest are counted. */
const SHOWN = 4;

/** The part in session `session`'s pane (see the file's head); read again whenever `again` changes. */
export function OverlapPart({ session, again = 0 }: { readonly session: SessionId; readonly again?: number }) {
	const { t } = useMessages(messages);
	const hold = useHeld(SessionOverlap, { session }, []);
	const [read, setRead] = useState<OverlapLook>();
	const [at, setAt] = useState("");
	const [turn, setTurn] = useState(0);
	const calls = hold.kind === "ready" ? hold.held.plain : undefined;
	const ready = calls !== undefined;
	const looking = useLook(
		calls === undefined ? undefined : (ctx) => calls.look({}, ctx),
		`${turn} ${again}`,
		(found) => {
			setAt(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
			// An answer from before is none for now.
			setRead(found);
		},
	);
	const overlaps = read?.kind === "read" ? read.overlaps : NONE;
	const names = useTargetNames({ workspaces: useMemo(() => overlaps.map((each) => each.session), [overlaps]) });
	if (!ready || read?.kind === "none") return null;
	const left = (count: number) => t("overlapMore", count);
	const said =
		read === undefined
			? looking.error === undefined
				? [t("overlapReading")]
				: []
			: read.kind === "unknown"
				? [t("overlapNone")]
				: [
						t("overlapCommitted"),
						...(overlaps.length === 0 ? [] : [t("overlapPossible")]),
						...(read.clear > 0 || (overlaps.length === 0 && read.unread.length === 0 && read.hidden === 0)
							? [t("overlapClear", read.clear)]
							: []),
						...(read.hidden === 0 ? [] : [t("overlapHidden", read.hidden)]),
						...(read.unread.length === 0
							? []
							: [t("overlapUnread", few(read.unread, read.unreadMore, left, read.unread.length))]),
					];
	return (
		<section className={styles.part} data-worktrees-overlap={read?.kind ?? "reading"}>
			<RowHeading>{t("overlapHeading")}</RowHeading>
			{overlaps.length === 0 ? null : (
				<RowList>
					{overlaps.map((each) => (
						<OverlapRow
							key={each.worktree}
							name={names.workspaces.get(each.session as unknown as WorkspaceId)?.name}
							overlap={each}
						/>
					))}
				</RowList>
			)}
			<ErrorLine text={looking.error} />
			<RowNote
				{...(read?.kind === "unknown" ? { Icon: WarningIcon } : {})}
				data={{ "data-worktrees-overlap-said": "" }}
				end={
					<Button
						aria-label={t("refreshOf", t("overlapHeading"))}
						data-worktrees-overlap-refresh=""
						density="compact"
						hierarchy="tertiary"
						onClick={() => setTurn((count) => count + 1)}
						pending={looking.pending}
					>
						{t("refresh")}
					</Button>
				}
			>
				{(read === undefined ? said : [...said, t("readAt", at)]).join(" ")}
			</RowNote>
		</section>
	);
}

const NONE: readonly Overlap[] = [];

/** The first `shown` of `all`, and in the words of `left` how many more there are, `rest` among them. */
function few(all: readonly string[], rest: number, left: (count: number) => string, shown = SHOWN): string {
	const count = Math.max(0, all.length - shown) + rest;
	return [all.slice(0, shown).join(", "), ...(count === 0 ? [] : [left(count)])].join(" ");
}

/** One worktree that changes the same files: its branch, its session, and the files. */
function OverlapRow({ overlap, name }: { readonly overlap: Overlap; readonly name: string | undefined }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { branch, session, files, more } = overlap;
	return (
		<ValueRow
			data={{ "data-worktrees-overlap-row": overlap.worktree }}
			description={
				<span className={styles.lines}>
					<Link
						className={styles.session}
						href={links.href({ kind: "workspace", workspace: session as unknown as WorkspaceId })}
					>
						{name ?? t("overlapSession")}
					</Link>
					<span title={files.join("\n")}>
						{t(
							"overlapFiles",
							few(files, more, (count) => t("overlapMore", count)),
						)}
					</span>
					<StatusChip weight="care" word={t("overlapSame")} />
				</span>
			}
			label={branch}
		/>
	);
}
