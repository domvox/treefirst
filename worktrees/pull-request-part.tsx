// The Worktree pane's part on the branch's pull request, for a person who may configure the session's agents: how both
// stand, with when that was read; the draft, the agent's or their own; and sending it, after a question that shows
// exactly what goes where. What isn't known says so, and why. Who reviewed which commit is `reviews-row.tsx`'. What
// they wrote, checks one by one and merging are the forge's own pages': the pull request's row opens them.

import { Button, Chip, Field, TextArea } from "@earendil-works/elanor-react";
import { type Context, invalid, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	ConfirmSheet,
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	TaskAltIcon,
	useAction,
	useHeld,
	useMessages,
	ValueRow,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import type { WorktreeId } from "./contract.ts";
import {
	type BranchNow,
	type ChecksNow,
	type Draft,
	type GiveUpAnswer,
	type OpenAnswer,
	type Plan,
	type PlanBlocker,
	type PullRequest,
	type Sent,
	SessionLifecycle,
} from "./lifecycle-contract.ts";
import { messages } from "./messages.ts";
import { ReviewsRow } from "./reviews-row.tsx";
import { StatusChip } from "./status-chip.tsx";
import { useLook } from "./use-look.ts";
import styles from "./worktrees.module.css";

const READ = ["drafts"] as const;

const FORGES = { github: "GitHub", forgejo: "Forgejo" } as const;

/** What a person writes: a draft without who and when. */
type Written = Pick<Draft, "title" | "body" | "base">;
const NOTHING: Written = { title: "", body: "", base: "" };

/** Whether it is known what is there: whether there is a pull request, and how the branch stands on origin. */
const isSure = ({ pull, onOrigin }: BranchNow) => !("reason" in pull) && onOrigin !== "unknown";

/** Whether a yes may stand on it: that is known, and none asked for here is still not seen. */
const isSettled = (now: BranchNow) => isSure(now) && !("expected" in now.pull);

/** What a person wrote and did not send, by worktree. */
export type Unsent = {
	readonly of: (worktree: WorktreeId) => Written | undefined;
	readonly write: (worktree: WorktreeId, next: Written) => void;
	/** `was` is saved or thrown away; what was written since stays. */
	readonly settle: (worktree: WorktreeId, was: Written | undefined) => void;
};

/** Kept by whoever outlives the part: that one goes while the worktree is amiss, and its calls may end after it. */
export function useUnsent(): Unsent {
	const [rows, setRows] = useState<ReadonlyMap<WorktreeId, Written>>(new Map());
	return {
		of: (worktree) => rows.get(worktree),
		write: (worktree, next) => setRows((before) => new Map(before).set(worktree, next)),
		settle: (worktree, was) =>
			setRows((before) => {
				if (was === undefined || before.get(worktree) !== was) return before;
				const left = new Map(before);
				left.delete(worktree);
				return left;
			}),
	};
}

const isOpen = (pull: BranchNow["pull"]): pull is PullRequest =>
	"number" in pull && (pull.state === "open" || pull.state === "draft");

/**
 * The part for worktree `worktree`, which session `session` works in (see the file's head); read again whenever `again`
 * changes.
 */
export function PullRequestPart({
	session,
	worktree,
	again = 0,
	unsent,
}: {
	readonly session: SessionId;
	readonly worktree: WorktreeId;
	readonly again?: number;
	/** Without it what is written goes with this part. */
	readonly unsent?: Unsent;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(SessionLifecycle, { session }, READ);
	const sending = useAction();
	const [read, setRead] = useState<{ readonly now: BranchNow; readonly at: string }>();
	const [turn, setTurn] = useState(0);
	const own = useUnsent();
	const kept = unsent ?? own;
	const edited = kept.of(worktree);
	const [plan, setPlan] = useState<Plan>();
	const [blockers, setBlockers] = useState<readonly PlanBlocker[]>([]);
	/** What sending did, and whether its pull request was there before. */
	const [answer, setAnswer] = useState<{ readonly sent: OpenAnswer; readonly before: boolean }>();
	/** The opening a person is asked about, and what became of giving it up. */
	const [asked, setAsked] = useState<Sent>();
	const [givenUp, setGivenUp] = useState<GiveUpAnswer>();
	const calls = hold.kind === "ready" ? hold.held.plain : undefined;
	/** Whether what was read last leaves nothing in doubt, at this very moment. */
	const sure = useRef(true);
	/** How often a look left a doubt: a plan asked for before one is not shown after it. */
	const doubts = useRef(0);
	const looking = useLook(
		calls === undefined ? undefined : (ctx) => calls.look({}, ctx),
		`${turn} ${again}`,
		(found) => {
			// How it stood before is not how it stands now.
			const now = found?.kind === "branch" ? found : undefined;
			const at = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
			setRead(now === undefined ? undefined : { now, at });
			sure.current = now !== undefined && isSettled(now);
			// A question is about what was known when it was asked.
			if (!sure.current) {
				doubts.current += 1;
				setPlan(undefined);
			}
			setAsked((of) =>
				now !== undefined && "expected" in now.pull && now.pull.opening === of?.opening ? of : undefined,
			);
		},
	);
	/**
	 * Whether a person may send now. While the very first look is out they may: the server looks for itself, twice. While a
	 * later one is they wait, and what was read then says.
	 */
	const maySend = () => looking.stageNow() === "first" || (looking.stageNow() === "read" && sure.current);
	if (hold.kind !== "ready" || calls === undefined) return null;
	const draft = hold.held.data.drafts.rows.find((each) => each.worktree === worktree);
	const now = read?.now;
	const open = now !== undefined && isOpen(now.pull) ? now.pull : undefined;
	/** One was asked for that the forge does not show: no other one is offered; the server would not open it either. */
	const doubt = now !== undefined && "expected" in now.pull ? now.pull : undefined;
	/** Nothing is offered to be sent on a guess; the server would refuse it, too. */
	const unsure = now === undefined ? looking.stage === "read" : !isSure(now);
	/** What was read is asked for again: what it offered waits for the answer. */
	const waits = looking.stage === "again";
	const shown = edited ?? draft;
	const refresh = () => {
		setAnswer(undefined);
		setGivenUp(undefined);
		setBlockers([]);
		setTurn((count) => count + 1);
	};
	/** Keeps what is written and asks what sending it would do: the draft as it is shown now, not one that came since. */
	const review = async () => {
		setAnswer(undefined);
		setBlockers([]);
		const before = doubts.current;
		const mine = open === undefined ? edited : undefined;
		const { title, body, base } = mine ?? draft ?? NOTHING;
		const done = await sending.run(async (ctx) => {
			if (mine !== undefined) await calls.draft({ title, body, base, worktree }, ctx);
			return calls.preview({ title, body, base, worktree }, ctx);
		});
		if (done.kind !== "done") return;
		kept.settle(worktree, mine);
		if (done.value.kind === "plan" && doubts.current !== before) return;
		if (done.value.kind === "plan") setPlan(done.value.plan);
		else if (done.value.kind === "changed") setAnswer({ sent: done.value, before: false });
		else setBlockers(done.value.blockers);
	};
	const discard = async () => {
		const done = await sending.run((ctx) => calls.draft({ ...NOTHING, worktree }, ctx));
		if (done.kind !== "done") return;
		kept.settle(worktree, edited);
		setBlockers([]);
	};
	const send = async ({ seal, pull }: Plan, ctx: Context) => {
		if (!maySend()) throw invalid("args", "worktrees: being read again", { message: messages.message("pullWait") });
		const sent = await calls.open({ worktree, seal }, ctx);
		// What was read before it says nothing of how it stands since.
		setRead(undefined);
		setAnswer({ sent, before: pull !== null });
		if (sent.kind === "blocked") setBlockers(sent.blockers);
		setTurn((count) => count + 1);
	};
	const giveUp = async ({ opening }: Sent, ctx: Context) => {
		setGivenUp(await calls.giveUp({ worktree, opening }, ctx));
		setAnswer(undefined);
		setRead(undefined);
		setTurn((count) => count + 1);
	};
	return (
		<section className={styles.part} data-worktrees-pull={now === undefined ? "reading" : "read"}>
			<RowHeading>{t("pullHeading")}</RowHeading>
			{now === undefined ? (
				looking.pending ? (
					<RowNote>{t("pullReading")}</RowNote>
				) : null
			) : (
				<Standing now={now} session={session} />
			)}
			<ErrorLine text={looking.error} />
			<RowNote
				end={
					<Button
						aria-label={t("refreshOf", t("pullHeading"))}
						data-worktrees-refresh=""
						density="compact"
						hierarchy="tertiary"
						onClick={refresh}
						pending={looking.pending}
					>
						{t("refresh")}
					</Button>
				}
			>
				{read === undefined ? "" : t("readAt", read.at)}
			</RowNote>
			{doubt === undefined ? null : (
				<div className={styles.actions}>
					<Button
						data-worktrees-give-up=""
						density="compact"
						hierarchy="secondary"
						onClick={() => setAsked(doubt)}
					>
						{t("giveUp")}
					</Button>
				</div>
			)}
			{givenUp === "tooSoon" || givenUp === "unknown" ? (
				<output className={styles.said}>
					<RowNote data={{ "data-worktrees-given-up": givenUp }} Icon={WarningIcon}>
						{t(givenUp === "tooSoon" ? "giveUpTooSoon" : "giveUpUnknown")}
					</RowNote>
				</output>
			) : null}
			{unsure ? <RowNote data={{ "data-worktrees-unsure": "" }}>{t("pullUnsure")}</RowNote> : null}
			{open !== undefined ? (
				unsure || now?.onOrigin === "same" ? null : (
					<div className={styles.actions}>
						<Button
							data-worktrees-review=""
							density="compact"
							disabled={waits}
							focusableWhenDisabled
							hierarchy="secondary"
							onClick={() => void review()}
							pending={sending.pending}
						>
							{t("pushMore")}
						</Button>
					</div>
				)
			) : shown === undefined ? (
				now === undefined || unsure || doubt !== undefined ? null : (
					<div className={styles.actions}>
						<Button
							data-worktrees-prepare=""
							density="compact"
							disabled={waits}
							focusableWhenDisabled
							hierarchy="secondary"
							onClick={() => kept.write(worktree, NOTHING)}
						>
							{t("prepare")}
						</Button>
					</div>
				)
			) : (
				<DraftForm
					blocked={unsure || waits || doubt !== undefined}
					byAgent={edited === undefined && draft?.by === "agent"}
					onChange={(next) => kept.write(worktree, next)}
					onDiscard={() => void discard()}
					onReview={() => void review()}
					pending={sending.pending}
					written={shown}
				/>
			)}
			{blockers.length === 0 ? null : (
				<output className={styles.said} data-worktrees-plan-blocked="">
					<RowNote Icon={WarningIcon}>{t("blockedHeading")}</RowNote>
					<ul className={styles.reasons}>
						{blockers.map(({ reason, detail }) => (
							<li data-worktrees-reason={reason} key={`${reason}\n${detail}`}>
								{t(reason, detail).trim()}
							</li>
						))}
					</ul>
				</output>
			)}
			{answer === undefined ? null : <Answered answer={answer.sent} before={answer.before} />}
			<ErrorLine text={sending.error} />
			{plan === undefined ? null : (
				<PlanSheet onClose={() => setPlan(undefined)} onConfirm={(ctx) => send(plan, ctx)} plan={plan} />
			)}
			{asked === undefined || now === undefined ? null : (
				<ConfirmSheet
					act={t("giveUpAct")}
					danger={false}
					data={{ "data-worktrees-give-up-sheet": asked.opening }}
					onClose={() => setAsked(undefined)}
					onConfirm={(ctx) => giveUp(asked, ctx)}
					text={t("giveUpText", now.branch)}
					title={t("giveUpTitle")}
				>
					{"page" in now.forge ? (
						<RowList>
							<ValueRow
								description={now.forge.repository}
								href={`${now.forge.page}/pulls`}
								label={t("giveUpLook", FORGES[now.forge.kind])}
							/>
						</RowList>
					) : null}
				</ConfirmSheet>
			)}
		</section>
	);
}

/** The pull request and the branch's last commit, a row each. */
function Standing({ now, session }: { readonly now: BranchNow; readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const { pull, forge, checks, commit, onOrigin, uncommitted } = now;
	const where = "host" in forge ? `${FORGES[forge.kind]} · ${forge.repository}` : "";
	const origin = {
		absent: "originAbsent",
		same: "originSame",
		behind: "originBehind",
		diverged: "originDiverged",
		unknown: "originUnknown",
	} as const;
	const link = "number" in pull && pull.url !== "" ? { href: pull.url } : {};
	return (
		<>
			{"reason" in pull ? (
				<RowNote data={{ "data-worktrees-pull-unknown": pull.reason }} Icon={WarningIcon}>
					{t("pullUnknown", t(pull.reason, pull.detail).trim())}
				</RowNote>
			) : null}
			{"expected" in pull ? (
				<RowNote data={{ "data-worktrees-pull-unknown": "sent" }} Icon={WarningIcon}>
					{pull.expected === 0 ? t("openingUnclear", "") : t("openingUnseen", `#${pull.expected}`)}
				</RowNote>
			) : null}
			<RowList>
				{"reason" in pull || "expected" in pull ? null : "number" in pull ? (
					<ValueRow
						{...link}
						data={{ "data-worktrees-pull-state": pull.state }}
						description={
							<span className={styles.lines}>
								<span>{[where, t("into", pull.base)].join(" · ")}</span>
								{isOpen(pull) ? (
									<CheckWords
										checks={checks}
										of={pull.commit === commit ? (uncommitted === 0 ? "here" : "part") : "other"}
									/>
								) : null}
								{isOpen(pull) && pull.commit !== commit ? (
									<span data-worktrees-checks-other="">{t("checksOther", pull.commit.slice(0, 8))}</span>
								) : null}
								{isOpen(pull) && uncommitted > 0 ? (
									<span data-worktrees-checks-part="">{t("checksPart")}</span>
								) : null}
								<StatusChip weight="plain" word={t(STATES[pull.state])} />
							</span>
						}
						label={`#${pull.number} ${pull.title}`}
					/>
				) : (
					<ValueRow data={{ "data-worktrees-pull-state": "none" }} description={where} label={t("noPull")} />
				)}
				{isOpen(pull) ? <ReviewsRow now={now} pull={pull} session={session} /> : null}
				<ValueRow
					data={{ "data-worktrees-on-origin": onOrigin }}
					description={
						<span className={styles.lines}>
							<span>{t(origin[onOrigin])}</span>
							{uncommitted === 0 ? null : (
								<span className={styles.care} data-worktrees-uncommitted={uncommitted}>
									<span aria-hidden="true" className={styles.icon}>
										<WarningIcon />
									</span>
									<span>{t("uncommitted", uncommitted)}</span>
								</span>
							)}
						</span>
					}
					label={t("lastCommit")}
					value={<code className={styles.commit}>{commit.slice(0, 8)}</code>}
				/>
			</RowList>
		</>
	);
}

const STATES = {
	open: "stateOpen",
	draft: "stateDraft",
	merged: "stateMerged",
	closed: "stateClosed",
} as const;

/**
 * What the checks say, `of` the last commit here with nothing beside it, of that commit but not all there is (`part`), or
 * of an `other` commit: only the first is marked as passed, and only when one did pass.
 */
function CheckWords({ checks, of }: { readonly checks: BranchNow["checks"]; readonly of: "here" | "part" | "other" }) {
	const { t } = useMessages(messages);
	if (checks === null) return null;
	if ("reason" in checks) return <span title={t(checks.reason, checks.detail).trim()}>{t("checksUnknown")}</span>;
	const { passed, failed, pending, skipped = 0 }: ChecksNow = checks;
	if (passed + failed + pending === 0)
		return skipped === 0 ? (
			<span>{t("checksNone")}</span>
		) : (
			<span data-worktrees-checks="skipped">{t("checksOnlySkipped", skipped)}</span>
		);
	const words = [
		...(passed === 0 ? [] : [t("checksPassed", passed)]),
		...(pending === 0 ? [] : [t("checksPending", pending)]),
		...(skipped === 0 ? [] : [t("checksSkipped", skipped)]),
	];
	return (
		<span
			data-worktrees-checks={failed > 0 ? "failed" : pending > 0 ? "pending" : of === "here" ? "passed" : "stale"}
		>
			{failed === 0 ? null : <span className={styles.failed}>{t("checksFailed", failed)}</span>}
			{failed > 0 && words.length > 0 ? " · " : ""}
			{words.join(" · ")}
		</span>
	);
}

/** The draft's fields; nothing of it leaves here before Review and its question. */
function DraftForm({
	written,
	blocked,
	byAgent,
	pending,
	onChange,
	onReview,
	onDiscard,
}: {
	readonly written: Written;
	/** Whether nothing can be sent now, as the pane says above. */
	readonly blocked: boolean;
	readonly byAgent: boolean;
	readonly pending: boolean;
	readonly onChange: (next: Written) => void;
	readonly onReview: () => void;
	readonly onDiscard: () => void;
}) {
	const { t } = useMessages(messages);
	const { title, body, base } = written;
	const now = { title, body, base };
	return (
		<div className={styles.form} data-worktrees-draft={byAgent ? "agent" : "person"}>
			<RowNote>{t(byAgent ? "draftByAgent" : "draftNote")}</RowNote>
			<RowList>
				<InputRow
					data={{ "data-worktrees-title": "" }}
					label={t("draftTitle")}
					onChange={(next) => onChange({ ...now, title: next.slice(0, 250) })}
					value={title}
				/>
				<InputRow
					data={{ "data-worktrees-base": "" }}
					label={t("draftBase")}
					onChange={(next) => onChange({ ...now, base: next.slice(0, 300) })}
					placeholder={t("draftBasePlaceholder")}
					value={base}
				/>
			</RowList>
			<Field.Root>
				<Field.Label className={styles.bodyLabel}>{t("draftBody")}</Field.Label>
				<TextArea
					className={styles.body}
					data-worktrees-body=""
					maxLength={20_000}
					onValueChange={(next: string) => onChange({ ...now, body: next })}
					rows={7}
					value={body}
				/>
			</Field.Root>
			<div className={styles.actions}>
				<Button
					data-worktrees-review=""
					density="compact"
					disabled={blocked || title.trim() === ""}
					onClick={onReview}
					pending={pending}
				>
					{t("review")}
				</Button>
				<Button
					data-worktrees-discard=""
					density="compact"
					disabled={pending}
					hierarchy="tertiary"
					onClick={onDiscard}
				>
					{t("discard")}
				</Button>
			</div>
		</div>
	);
}

/** The question before anything is sent: what, the whole description too, from where, to where, and who can see it. */
function PlanSheet({
	plan,
	onConfirm,
	onClose,
}: {
	readonly plan: Plan;
	readonly onConfirm: (ctx: Context) => Promise<unknown>;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const { forge, to, pull, push, title, body, branch, base, commit, commits, files, uncommitted, visibility } = plan;
	const seen = { public: "planPublic", private: "planPrivate" } as const;
	const pushed = { new: "planPushNew", update: "planPushUpdate", none: "planPushNone" } as const;
	return (
		<ConfirmSheet
			act={t(pull !== null ? "actPush" : push === "none" ? "actOpen" : "actPushOpen")}
			danger={false}
			data={{ "data-worktrees-plan": plan.seal }}
			onClose={onClose}
			onConfirm={onConfirm}
			text={pull === null ? t("planTextOpen", title) : t("planTextPush")}
			title={pull === null ? t("planTitleOpen", FORGES[forge.kind]) : t("planTitlePush", `#${pull.number}`)}
		>
			{pull !== null ? null : body.trim() === "" ? (
				<RowNote data={{ "data-worktrees-plan-body": "none" }}>{t("planNoBody")}</RowNote>
			) : (
				<div className={styles.lines}>
					<span className={styles.bodyLabel}>{t("planBody", body.trimEnd().split("\n").length)}</span>
					<section
						aria-label={t("draftBody")}
						className={styles.planBody}
						data-worktrees-plan-body=""
						// biome-ignore lint/a11y/noNoninteractiveTabindex: a long one is scrolled by keyboard, too.
						tabIndex={0}
					>
						{body}
					</section>
				</div>
			)}
			<RowList>
				<ValueRow
					data={{ "data-worktrees-plan-where": visibility }}
					description={<span className={styles.path}>{to}</span>}
					label={t("planWhere")}
					value={
						<Chip.Root
							density="compact"
							semantic={visibility === "private" ? "neutral" : "warning"}
							variant="soft"
						>
							<Chip.Label>{t(seen[visibility])}</Chip.Label>
						</Chip.Root>
					}
				/>
				<ValueRow
					description={<span className={styles.path}>{`${branch} → ${base}`}</span>}
					label={t("planBranches")}
					value={t(pushed[push])}
				/>
				<ValueRow
					description={t("planSize", commits, files)}
					label={t("planCommit")}
					value={<code className={styles.commit}>{commit.slice(0, 8)}</code>}
				/>
			</RowList>
			{uncommitted === 0 ? null : (
				<RowNote data={{ "data-worktrees-plan-uncommitted": "" }} Icon={WarningIcon}>
					{t("planUncommitted", uncommitted)}
				</RowNote>
			)}
		</ConfirmSheet>
	);
}

const UNCLEAR = { push: "unclearPush", pull: "unclearPull", commits: "unclearCommits" } as const;

/** What sending did, in words; a refusal's reasons stand above. */
function Answered({ answer, before }: { readonly answer: OpenAnswer; readonly before: boolean }) {
	const { t } = useMessages(messages);
	const good = answer.kind === "open";
	const words = () => {
		switch (answer.kind) {
			case "open":
				return t(before ? "sentPush" : "sentOpen", `#${answer.pull.number}`);
			case "changed":
				return t("planChanged");
			case "blocked":
				return undefined;
			case "there":
				return t("sentThere", `#${answer.pull.number}`);
			case "notPushed":
			case "notOpened":
				return t(answer.kind, answer.detail);
			case "unclear":
				return t(UNCLEAR[answer.what], answer.detail);
		}
	};
	const text = words();
	if (text === undefined) return null;
	return (
		<output className={styles.said}>
			<RowNote data={{ "data-worktrees-sent": answer.kind }} Icon={good ? TaskAltIcon : WarningIcon}>
				{text.trim()}
			</RowNote>
		</output>
	);
}
