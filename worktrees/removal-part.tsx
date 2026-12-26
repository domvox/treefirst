// The Worktree pane's part for clearing up, for a person who may configure the session's agents: the repository's
// worktrees this plugin made, read when they ask for them, each with its session. Remove first looks: every reason
// against it stands under its row, or a question says what goes, what stays, and names what git ignores there, which goes
// only when ticked.

import { Button, Link } from "@earendil-works/elanor-react";
import { type Context, invalid, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckRow,
	ConfirmSheet,
	DeleteIcon,
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	TaskAltIcon,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useTargetNames,
	ValueRow,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { type KeptWorktree, type RemovalAnswer, type RemoveAnswer, SessionLifecycle } from "./lifecycle-contract.ts";
import { messages } from "./messages.ts";
import styles from "./worktrees.module.css";

type Removable = Extract<RemovalAnswer, { readonly kind: "removable" }>;

/** The part in session `session`'s pane; `onRemoved`: one is gone (see the file's head). */
export function RemovalPart({ session, onRemoved }: { readonly session: SessionId; readonly onRemoved: () => void }) {
	const { t } = useMessages(messages);
	const hold = useHeld(SessionLifecycle, { session }, []);
	const action = useAction();
	const [rows, setRows] = useState<readonly KeptWorktree[]>();
	const [gone, setGone] = useState("");
	const [reads, setReads] = useState(0);
	const open = useMemo(
		() => [...new Set((rows ?? []).filter((row) => row.sessionState === "open").map((row) => row.session))],
		[rows],
	);
	const names = useTargetNames({ workspaces: open });
	if (hold.kind !== "ready") return null;
	const { worktrees, inspect, remove } = hold.held.plain;
	const read = async () => {
		setGone("");
		const done = await action.run((ctx) => worktrees({}, ctx));
		if (done.kind !== "done") return;
		setRows(done.value);
		setReads((now) => now + 1);
	};
	if (rows === undefined)
		return (
			<div>
				<RowList>
					<ActionRow
						data={{ "data-worktrees-clean-up": "" }}
						disabled={action.pending}
						Icon={DeleteIcon}
						label={t("cleanUp")}
						onChoose={() => void read()}
						plain
					/>
				</RowList>
				<ErrorLine text={action.error} />
			</div>
		);
	return (
		<section className={styles.part} data-worktrees-kept={rows.length}>
			<RowHeading>{t("keptHeading")}</RowHeading>
			<RowNote
				end={
					<Button
						aria-label={t("refreshOf", t("keptHeading"))}
						density="compact"
						hierarchy="tertiary"
						onClick={() => void read()}
						pending={action.pending}
					>
						{t("refresh")}
					</Button>
				}
			>
				{t("keptNote")}
			</RowNote>
			{rows.length === 0 ? <RowNote data={{ "data-worktrees-kept-none": "" }}>{t("keptEmpty")}</RowNote> : null}
			<RowList>
				{rows.map((row) => (
					<KeptRow
						inspect={(ctx) => inspect({ worktree: row.worktree }, ctx)}
						// What was said about it before is over with each new look.
						key={`${row.worktree} ${reads}`}
						name={names.workspaces.get(row.session as unknown as WorkspaceId)?.name}
						onGone={() => {
							setRows((now) => now?.filter((each) => each.worktree !== row.worktree));
							setGone(row.branch);
							onRemoved();
						}}
						own={row.session === session}
						remove={(seal, ignoredToo, ctx) => remove({ worktree: row.worktree, seal, ignoredToo }, ctx)}
						row={row}
					/>
				))}
			</RowList>
			{gone === "" ? null : (
				<output className={styles.said}>
					<RowNote data={{ "data-worktrees-removed": "" }} Icon={TaskAltIcon}>
						{t("removed", gone)}
					</RowNote>
				</output>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

/** One worktree: its branch, whose it is and where; what stands against removing it, once asked. */
function KeptRow({
	row,
	own,
	name,
	inspect,
	remove,
	onGone,
}: {
	readonly row: KeptWorktree;
	readonly own: boolean;
	readonly name: string | undefined;
	readonly inspect: (ctx: Context) => Promise<RemovalAnswer>;
	readonly remove: (seal: string, ignoredToo: boolean, ctx: Context) => Promise<RemoveAnswer>;
	readonly onGone: () => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const action = useAction();
	const [asked, setAsked] = useState<Removable>();
	const [said, setAgainst] = useState<readonly string[]>([]);
	const cut = row.cutOff === null ? [] : [t("cutOff", row.cutOff === 0 ? "" : `${row.cutOff}`)];
	// One cut off says so whatever became of asking about it.
	const against = said.length === 0 ? cut : said;
	const { branch, path, session, sessionState } = row;
	const reasonsOf = (answer: Extract<RemovalAnswer, { readonly kind: "blocked" }>) =>
		answer.blockers.map(({ reason, detail }) => t(reason, detail).trim());
	const look = async () => {
		setAgainst([]);
		const done = await action.run(inspect);
		if (done.kind !== "done") return;
		if (done.value.kind === "removable") setAsked(done.value);
		else setAgainst(reasonsOf(done.value));
	};
	const go = async (seal: string, ignoredToo: boolean, ctx: Context) => {
		const answer = await remove(seal, ignoredToo, ctx);
		switch (answer.kind) {
			case "removed":
				return onGone();
			case "blocked":
				return setAgainst(reasonsOf(answer));
			case "changed":
				return setAgainst([t("removeChanged")]);
			case "kept":
				return setAgainst([t("removeKept", answer.detail).trim()]);
			case "partly":
				return setAgainst([t("removePartly", answer.detail).trim()]);
			case "unclear":
				return setAgainst([t("removeUnclear", answer.detail).trim()]);
		}
	};
	const whose = own ? (
		t("keptOwn")
	) : sessionState !== "open" ? (
		t(sessionState === "archived" ? "keptArchived" : "keptRemoved")
	) : name === undefined ? (
		t("keptHidden")
	) : (
		<Link
			className={styles.session}
			href={links.href({ kind: "workspace", workspace: session as unknown as WorkspaceId })}
		>
			{name}
		</Link>
	);
	return (
		<>
			<ValueRow
				control={
					<Button
						aria-label={t("removeNamed", branch)}
						data-worktrees-remove=""
						density="compact"
						hierarchy="secondary"
						onClick={() => void look()}
						pending={action.pending}
					>
						{t("remove")}
					</Button>
				}
				data={{ "data-worktrees-kept-row": row.worktree }}
				description={
					<span className={styles.lines}>
						<span>{whose}</span>
						<span className={styles.path}>{path}</span>
						{against.length === 0 ? null : (
							<output className={styles.against} data-worktrees-against="">
								<span>{t("removeBlocked")}</span>
								{against.map((reason) => (
									<span className={styles.reason} key={reason}>
										{reason}
									</span>
								))}
							</output>
						)}
						<ErrorLine text={action.error} />
					</span>
				}
				label={branch}
			/>
			{asked === undefined ? null : (
				<RemoveSheet
					asked={asked}
					onClose={() => setAsked(undefined)}
					onConfirm={(ignoredToo, ctx) => go(asked.seal, ignoredToo, ctx)}
				/>
			)}
		</>
	);
}

/** The question before a worktree goes: what goes, how its commits are kept, and what git ignores there. */
function RemoveSheet({
	asked,
	onConfirm,
	onClose,
}: {
	readonly asked: Removable;
	readonly onConfirm: (ignoredToo: boolean, ctx: Context) => Promise<unknown>;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [ticked, setTicked] = useState(false);
	const { branch, path, merged, into, ignored, ignoredCount, instructions, more } = asked;
	return (
		<ConfirmSheet
			act={t("removeAct")}
			data={{ "data-worktrees-remove-sheet": "" }}
			onClose={onClose}
			onConfirm={async (ctx) => {
				if (ignoredCount > 0 && !ticked)
					throw invalid("args", "worktrees: ignored files", { message: messages.message("removeIgnoredFirst") });
				await onConfirm(ticked, ctx);
			}}
			text={t("removeText")}
			title={t("removeTitle", branch)}
		>
			<RowList>
				<ValueRow description={<span className={styles.path}>{path}</span>} label={t("folder")} />
				<ValueRow
					description={t(merged === "pullRequest" ? "removeMergedPull" : "removeMergedIn", into)}
					label={t("removeMerged")}
					value={<TaskAltIcon />}
				/>
				{ignoredCount === 0 ? null : (
					<CheckRow
						checked={ticked}
						data={{ "data-worktrees-ignored": `${ignoredCount}` }}
						description={
							<span className={styles.lines}>
								<span>{t("removeIgnoredWhat")}</span>
								{instructions.length === 0 ? null : (
									<span className={styles.instructions} data-worktrees-instructions="">
										<span className={styles.failed}>{t("removeInstructions")}</span>
										{instructions.map((name) => (
											<span className={styles.path} key={name}>
												{name}
											</span>
										))}
									</span>
								)}
								{ignored.length === 0 ? null : (
									<span className={styles.ignored}>
										{instructions.length === 0 ? null : <span>{t("removeOthers")}</span>}
										{ignored.map((name) => (
											<span key={name}>{name}</span>
										))}
										{more > 0 ? <span>{t("removeIgnoredMore", more)}</span> : null}
									</span>
								)}
							</span>
						}
						label={t("removeIgnored", ignoredCount)}
						onChange={setTicked}
					/>
				)}
			</RowList>
			{ignoredCount > 0 && !ticked ? <RowNote Icon={WarningIcon}>{t("removeIgnoredFirst")}</RowNote> : null}
		</ConfirmSheet>
	);
}
