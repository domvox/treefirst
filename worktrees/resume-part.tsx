// The Worktree pane's part to go on later in the same session: how the worktree stood when a person recorded it, whether it
// still does, and the text for the agent, shown whole before it is copied. Nothing is sent to an agent from here, and no
// other session gets the worktree.

import { Button, Field, TextArea } from "@earendil-works/elanor-react";
import { type Context, invalid, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	ConfirmSheet,
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	useAction,
	useHeld,
	useMessages,
	ValueRow,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { WorktreeId } from "./contract.ts";
import { messages } from "./messages.ts";
import { type Busy, NOTE_MAX, type ResumeLook, type ResumeRecord, SessionReadiness } from "./readiness-contract.ts";
import { StatusChip } from "./status-chip.tsx";
import { useLook } from "./use-look.ts";
import styles from "./worktrees.module.css";

/** Which record a person saw when they began: its id, or `""` for none. */
type Seen = { readonly worktree: WorktreeId; readonly last: string };

/** The part in session `session`'s pane (see the file's head); read again whenever `again` changes. */
export function ResumePart({
	session,
	amiss = false,
	again: over = 0,
}: {
	readonly session: SessionId;
	readonly amiss?: boolean;
	readonly again?: number;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(SessionReadiness, { session }, []);
	const acting = useAction();
	const [read, setRead] = useState<ResumeLook>();
	const [at, setAt] = useState("");
	/** Whether the newest look answered: else how the worktree stands now is not known, and the record says nothing of it. */
	const [known, setKnown] = useState(true);
	const [turn, setTurn] = useState(0);
	/** The note being written; `undefined`: none is. */
	const [note, setNote] = useState<string>();
	const [text, setText] = useState<string>();
	/** The record the note was begun beside; `undefined`: the one shown when it is saved. */
	const [beside, setBeside] = useState<Seen>();
	const [dropping, setDropping] = useState<Seen>();
	const [blockers, setBlockers] = useState<Busy["blockers"]>([]);
	const [said, setSaid] = useState("");
	/** Whether what the last act failed with is still about what the person sees. */
	const [failed, setFailed] = useState(false);
	const calls = hold.kind === "ready" ? hold.held.plain : undefined;
	// Again after each act or Refresh, counted by `turn`, and once it stands again.
	const looking = useLook(
		calls === undefined ? undefined : (ctx) => calls.look({}, ctx),
		`${turn} ${amiss} ${over}`,
		(found) => {
			setKnown(found !== undefined);
			if (found === undefined) return;
			setAt(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
			setRead(found);
		},
	);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (calls === undefined || read?.kind === "none") return null;
	const record = read?.record ?? undefined;
	const same = !amiss && known && (read?.same ?? false);
	if (amiss && record === undefined) return null;
	const seen: Seen | undefined = read === undefined ? undefined : { worktree: read.worktree, last: record?.id ?? "" };
	const busy = looking.pending || acting.pending;
	const begin = () => {
		setBlockers([]);
		setSaid("");
		setFailed(false);
	};
	const again = () => setTurn((count) => count + 1);
	const refresh = () => {
		begin();
		again();
	};
	const save = async () => {
		const last = beside ?? seen;
		if (last === undefined) return;
		begin();
		const done = await acting.run((ctx) => calls.record({ ...last, note: note ?? "" }, ctx));
		if (done.kind === "busy") return;
		setFailed(done.kind !== "done");
		if (done.kind !== "done") return setSaid(t("resumeUnclear"));
		if (done.value.kind === "blocked") return setBlockers(done.value.blockers);
		if (done.value.kind === "none") return setSaid(t("resumeNowhere"));
		if (done.value.kind === "changed") {
			// Nothing was written over. The note stays, and is saved beside what is shown next.
			setBeside(undefined);
			setSaid(t("resumeNewer"));
			return again();
		}
		setNote(undefined);
		again();
	};
	const goOn = async () => {
		begin();
		const done = await acting.run((ctx) => calls.resume({}, ctx));
		setFailed(done.kind !== "done");
		if (done.kind !== "done") return;
		if (done.value.kind === "ready") return setText(done.value.text);
		if (done.value.kind === "blocked") return setBlockers(done.value.blockers);
		setSaid(t("resumeChanged"));
		again();
	};
	/** Re-checks freshness and writers at confirm time; refuses stale or busy state, keeps sheet open on clipboard error. */
	const confirmCopy = async (shown: string, ctx: Context) => {
		const fresh = await calls.resume({}, ctx);
		if (fresh.kind === "blocked") {
			setBlockers(fresh.blockers);
			return;
		}
		if (fresh.kind !== "ready" || fresh.text !== shown) {
			setSaid(t("resumeChanged"));
			again();
			return;
		}
		try {
			if (navigator.clipboard?.writeText === undefined) throw new Error("unavailable");
			await navigator.clipboard.writeText(fresh.text);
		} catch {
			throw invalid("args", "worktrees: clipboard unavailable", {
				message: messages.message("resumeCopyFailed"),
			});
		}
		setSaid(t("resumeCopied"));
	};
	const confirmDrop = async (of: Seen, ctx: Context) => {
		const { kind } = await calls.forget(of, ctx);
		setSaid(t(kind === "forgotten" ? "resumeDropped" : "resumeNewer"));
		again();
	};
	return (
		<section
			className={styles.part}
			data-worktrees-resume={
				read === undefined ? "reading" : !known ? "unknown" : record === undefined ? "none" : same ? "same" : "old"
			}
		>
			<RowHeading>{t("resumeHeading")}</RowHeading>
			{read === undefined ? (
				looking.error === undefined ? (
					<RowNote>{t("loading")}</RowNote>
				) : null
			) : record === undefined ? (
				<RowNote>{t("resumeWhat")}</RowNote>
			) : (
				<>
					<RecordRow record={record} same={known ? same : undefined} />
					{amiss ? (
						<RowNote Icon={WarningIcon}>{t("resumeAmissWhy")}</RowNote>
					) : known && !same ? (
						<RowNote>{t("resumeOldWhy")}</RowNote>
					) : null}
				</>
			)}
			<ErrorLine text={looking.error} />
			<RowNote
				end={
					<Button
						aria-label={t("refreshOf", t("resumeHeading"))}
						data-worktrees-resume-refresh=""
						density="compact"
						disabled={acting.pending}
						hierarchy="tertiary"
						onClick={refresh}
						pending={looking.pending}
					>
						{t("refresh")}
					</Button>
				}
			>
				{at === "" || !known ? "" : t("readAt", at)}
			</RowNote>
			{note === undefined || amiss ? (
				read === undefined ? null : (
					<div className={styles.actions}>
						{!amiss && record !== undefined && same ? (
							<Button
								data-worktrees-resume-go=""
								density="compact"
								disabled={looking.pending}
								hierarchy="secondary"
								onClick={() => void goOn()}
								pending={acting.pending}
							>
								{t("resumeGo")}
							</Button>
						) : null}
						{amiss ? null : (
							<Button
								data-worktrees-resume-record=""
								density="compact"
								disabled={busy}
								hierarchy={record !== undefined && same ? "tertiary" : "secondary"}
								onClick={() => {
									begin();
									setBeside(seen);
									setNote(record?.note ?? "");
								}}
							>
								{t(record === undefined ? "resumeRecord" : "resumeAgain")}
							</Button>
						)}
						{record === undefined ? null : (
							<Button
								data-worktrees-resume-drop=""
								density="compact"
								disabled={busy}
								hierarchy="tertiary"
								semantic="negative"
								onClick={() => {
									begin();
									setDropping(seen);
								}}
							>
								{t("resumeDrop")}
							</Button>
						)}
					</div>
				)
			) : (
				<div className={styles.form}>
					<Field.Root>
						<Field.Label className={styles.bodyLabel}>{t("resumeNote")}</Field.Label>
						<TextArea
							className={styles.body}
							data-worktrees-resume-note=""
							maxLength={NOTE_MAX}
							onValueChange={(next: string) => setNote(next)}
							rows={3}
							value={note}
						/>
					</Field.Root>
					<RowNote>{t("resumeNoteHint")}</RowNote>
					<div className={styles.actions}>
						<Button
							data-worktrees-resume-save=""
							density="compact"
							disabled={looking.pending}
							onClick={() => void save()}
							pending={acting.pending}
						>
							{t("resumeSave")}
						</Button>
						<Button
							data-worktrees-resume-cancel=""
							density="compact"
							disabled={acting.pending}
							hierarchy="tertiary"
							onClick={() => {
								begin();
								setNote(undefined);
							}}
						>
							{t("resumeCancel")}
						</Button>
					</div>
				</div>
			)}
			{blockers.length === 0 ? null : (
				<output className={styles.said} data-worktrees-resume-blocked="">
					<RowNote Icon={WarningIcon}>{t("resumeBlocked")}</RowNote>
					<ul className={styles.reasons}>
						{blockers.map(({ reason, detail }) => (
							<li data-worktrees-reason={reason} key={`${reason}\n${detail}`}>
								{t(reason, detail).trim()}
							</li>
						))}
					</ul>
				</output>
			)}
			{said === "" ? null : (
				<output className={styles.said} data-worktrees-resume-said="">
					<RowNote>{said}</RowNote>
				</output>
			)}
			<ErrorLine text={failed ? acting.error : undefined} />
			{text === undefined ? null : (
				<ConfirmSheet
					act={t("resumeCopy")}
					danger={false}
					data={{ "data-worktrees-resume-sheet": "" }}
					onClose={() => setText(undefined)}
					onConfirm={(ctx) => confirmCopy(text, ctx)}
					text={t("resumeText")}
					title={t("resumeTitle")}
				>
					<section
						aria-label={t("resumeHeading")}
						className={styles.planBody}
						data-worktrees-resume-text=""
						// biome-ignore lint/a11y/noNoninteractiveTabindex: a long one is scrolled by keyboard, too.
						tabIndex={0}
					>
						{text}
					</section>
				</ConfirmSheet>
			)}
			{dropping === undefined ? null : (
				<ConfirmSheet
					act={t("resumeDropAct")}
					danger={true}
					data={{ "data-worktrees-resume-drop-sheet": "" }}
					onClose={() => setDropping(undefined)}
					onConfirm={(ctx) => confirmDrop(dropping, ctx)}
					text={t("resumeDropText")}
					title={t("resumeDropTitle")}
				/>
			)}
		</section>
	);
}

/** How the worktree stood then, and whether it still does; `undefined`: not known. */
function RecordRow({ record, same }: { readonly record: ResumeRecord; readonly same: boolean | undefined }) {
	const { t } = useMessages(messages);
	const { commit, uncommitted, pull, pullKnown, note, at } = record;
	const when = new Date(at).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
	const stood = [
		commit.slice(0, 8),
		uncommitted === 0 ? t("resumeClean") : t("uncommitted", uncommitted),
		...(pull === 0 ? (pullKnown ? [] : [t("resumePullUnknown")]) : [t("resumePull", `#${pull}`)]),
	];
	return (
		<RowList>
			<ValueRow
				data={{ "data-worktrees-resume-commit": commit }}
				description={
					<span className={styles.lines}>
						<span>{stood.join(" · ")}</span>
						{note.trim() === "" ? null : <span>{note.trim()}</span>}
						{same === undefined ? null : (
							<StatusChip weight={same ? "good" : "care"} word={t(same ? "resumeSame" : "resumeOld")} />
						)}
					</span>
				}
				label={t("resumeAt", when)}
			/>
		</RowList>
	);
}
