// The Worktree pane's part on the Reviewer. In an orchestrator's session: turning it on, on a model and for a number of
// reviews a person picks, with what it costs and where the code goes said before; and how the review of each worker
// stands. "Approved" is only what the server said, having held the commit to the worktree as it is, and it says when. In
// any session with reviews of its own, a worker's or a reviewer's too: each review, its report when asked for, and its
// checkout, to remove. A past verdict is named with its commit and never drawn as the state of the work now. Whatever a
// reviewer wrote is a model's text: it is shown as text, without what nobody sees or what turns it round, and said to be
// its words.

import { Button } from "@earendil-works/elanor-react";
import type { Context, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	ConfirmSheet,
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	ValueRow,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useEffectEvent, useState } from "react";
import { messages } from "./messages.ts";
import { clean } from "./review-task.ts";
import {
	type DiscardAnswer,
	type OwnerReason,
	type Review,
	type ReviewLine,
	type ReviewMark,
	RUNS_FIRST,
	RUNS_MOST,
	SessionReviews,
	type Setting,
	type SettingAnswer,
} from "./reviewer-contract.ts";
import { StatusChip, type Weight } from "./status-chip.tsx";
import { SessionWorkers } from "./workers-contract.ts";
import styles from "./worktrees.module.css";

const READ = ["setting", "asked", "about", "does"] as const;
const READ_ROLE = ["role"] as const;
const READ_WORKERS = ["workers"] as const;

/** How many reviews are listed; older ones are still stored. */
const SHOWN = 20;

/** The part for session `session`; `may`: the person may configure its agents; `again`: counts up to read anew. */
export function ReviewerPart({
	session,
	may,
	again,
}: {
	readonly session: SessionId;
	readonly may: boolean;
	readonly again: number;
}) {
	const hold = useHeld(SessionReviews, { session }, READ);
	if (hold.kind !== "ready") return null;
	const { setting, asked, about, does } = hold.held.data;
	const rows = { setting: setting.rows, asked: asked.rows, others: [...about.rows, ...does.rows] };
	return <Reviewing again={again} calls={hold.held.plain} may={may} rows={rows} session={session} />;
}

/** What the reviews' server is asked. */
type Calls = {
	readonly setReviewer: SetReviewer;
	readonly marks: (args: Record<string, never>, ctx: Context) => Promise<ReviewMark[]>;
	readonly workerModel: (args: Record<string, never>, ctx: Context) => Promise<ModelChoice | null>;
	readonly report: (args: { readonly review: ReviewLine["review"] }, ctx: Context) => Promise<Review | null>;
	readonly discard: (args: { readonly review: ReviewLine["review"] }, ctx: Context) => Promise<DiscardAnswer>;
};

/** The part once its reviews are there: the role is followed only then. */
function Reviewing({
	session,
	may,
	again,
	rows: { setting, asked, others },
	calls: { setReviewer, marks, workerModel, report, discard },
}: {
	readonly session: SessionId;
	readonly may: boolean;
	readonly again: number;
	readonly rows: {
		readonly setting: readonly Setting[];
		readonly asked: readonly ReviewLine[];
		readonly others: readonly ReviewLine[];
	};
	readonly calls: Calls;
}) {
	const roles = useHeld(SessionWorkers, { session }, READ_ROLE);
	if (roles.kind !== "ready") return null;
	const role = roles.held.data.role.rows[0];
	// Turned on under an earlier giving of the role it is off.
	const on = setting.find(({ grant }) => grant === role?.grant);
	const runs = [...asked, ...others].sort((one, two) => two.startedAt - one.startedAt);
	const used = asked.filter((run) => run.setting === on?.setting).length;
	return (
		<>
			{role !== undefined && (on !== undefined || may) ? (
				<ReviewerSetting
					key={on?.setting ?? ""}
					may={may}
					on={on}
					project={role.project}
					set={setReviewer}
					used={used}
					workerModel={workerModel}
				/>
			) : null}
			{role !== undefined && (on !== undefined || runs.length > 0) ? (
				<Marks
					ask={marks}
					session={session}
					// Anything a review did, or the agents here, may have changed how it stands.
					turn={`${again} ${asked.map(({ review, state, sent }) => `${review}${state}${sent}`).join()}`}
				/>
			) : null}
			{runs.length === 0 ? null : <Runs discard={discard} may={may} report={report} runs={runs.slice(0, SHOWN)} />}
		</>
	);
}

type SetReviewer = (
	args: { readonly on: { readonly model: ModelChoice; readonly runs: number } | null },
	ctx: Context,
) => Promise<SettingAnswer>;

/** Turning it on and off, and changing it. Nothing is picked before a person did. */
function ReviewerSetting({
	on,
	used,
	may,
	project,
	set,
	workerModel,
}: {
	readonly on: Setting | undefined;
	readonly used: number;
	readonly may: boolean;
	readonly project: WorkspaceId;
	readonly set: SetReviewer;
	readonly workerModel: Calls["workerModel"];
}) {
	const { t } = useMessages(messages);
	const models = useSessionModels(project, "new");
	const theirs = useWorkerModel(workerModel);
	const action = useAction();
	const [model, setModel] = useState<ModelChoice | null>(on?.model ?? null);
	const [text, setText] = useState(`${on?.runs ?? RUNS_FIRST}`);
	const [answer, setAnswer] = useState<SettingAnswer>();
	const runs = /^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : 0;
	const good = runs >= 1 && runs <= RUNS_MOST;
	const go = async (next: { readonly model: ModelChoice; readonly runs: number } | null) => {
		setAnswer(undefined);
		const done = await action.run((ctx) => set({ on: next }, ctx));
		if (done.kind === "done") setAnswer(done.value);
	};
	const same =
		on !== undefined &&
		on.runs === runs &&
		(["provider", "model", "thinking"] as const).every((name) => on.model[name] === model?.[name]);
	const refusals = {
		noRole: "reviewerNoRole",
		notOffered: "reviewerNotOffered",
		overtaken: "reviewerOvertaken",
	} as const;
	return (
		<section className={styles.part} data-worktrees-reviewer={on === undefined ? "off" : "on"}>
			<RowHeading>{t("reviewerHeading")}</RowHeading>
			<RowNote>{t("reviewerWhat")}</RowNote>
			<RowNote data={{ "data-worktrees-reviewer-cost": "" }}>{t("reviewerCost")}</RowNote>
			<RowNote>{t("reviewerShell")}</RowNote>
			<RowList>
				{may ? (
					<ModelPicker
						models={models.kind === "ready" ? models.rows : undefined}
						onChange={setModel}
						value={model}
						variant="rows"
					/>
				) : (
					<ValueRow label={t("reviewerModelLabel")} value={model?.model ?? ""} />
				)}
				<ValueRow
					data={{
						"data-worktrees-worker-model":
							theirs === undefined ? "reading" : theirs === null ? "unknown" : "known",
					}}
					label={t("workerModelLabel")}
					value={theirs === undefined ? t("loading") : (theirs?.model ?? t("workerModelUnknown"))}
				/>
				{may ? (
					<InputRow
						data={{ "data-worktrees-reviewer-runs": "" }}
						label={t("reviewerRuns")}
						onChange={setText}
						value={text}
					/>
				) : (
					<ValueRow label={t("reviewerRuns")} value={text} />
				)}
			</RowList>
			{models.kind === "failed" ? <ErrorLine text={models.error} /> : null}
			{models.kind === "unavailable" ? <ErrorLine text={models.why} /> : null}
			{model !== null && theirs?.model === model.model ? (
				<RowNote data={{ "data-worktrees-reviewer-same": "" }} Icon={WarningIcon}>
					{t("reviewerSameModel")}
				</RowNote>
			) : (
				<RowNote>{t("reviewerModel")}</RowNote>
			)}
			{on === undefined ? null : (
				<RowNote data={{ "data-worktrees-reviewer-used": "" }}>{t("reviewerIsOn", used, on.runs)}</RowNote>
			)}
			{good ? null : <RowNote Icon={WarningIcon}>{t("reviewerRunsBad", RUNS_MOST)}</RowNote>}
			{may ? (
				<div className={styles.actions}>
					<Button
						data-worktrees-reviewer-on=""
						density="compact"
						disabled={model === null || !good || same}
						hierarchy="secondary"
						onClick={() => {
							if (model !== null) void go({ model, runs });
						}}
						pending={action.pending}
					>
						{t(on === undefined ? "reviewerOn" : "reviewerChange")}
					</Button>
					{on === undefined ? null : (
						<Button
							data-worktrees-reviewer-off=""
							density="compact"
							hierarchy="secondary"
							onClick={() => void go(null)}
							pending={action.pending}
						>
							{t("reviewerOff")}
						</Button>
					)}
				</div>
			) : null}
			{answer?.kind === "refused" ? (
				<RowNote data={{ "data-worktrees-reviewer-refused": answer.reason }} Icon={WarningIcon}>
					{t(refusals[answer.reason])}
				</RowNote>
			) : null}
			<ErrorLine text={action.error} />
		</section>
	);
}

/** The model new workers start with, asked as the part opens and when the person comes back; `undefined`: not said yet. */
function useWorkerModel(ask: Calls["workerModel"]): ModelChoice | null | undefined {
	const action = useAction();
	const [model, setModel] = useState<ModelChoice | null>();
	const look = useEffectEvent(async (gone: () => boolean) => {
		const done = await action.overlap((ctx) => ask({}, ctx));
		if (!gone()) setModel(done.kind === "done" ? done.value : null);
	});
	useEffect(() => {
		let gone = false;
		const again = () => void look(() => gone);
		again();
		window.addEventListener("focus", again);
		return () => {
			gone = true;
			window.removeEventListener("focus", again);
		};
	}, []);
	return model;
}

/** Each state's word and weight: only one is good, and none looks like another. */
const STATES = {
	none: ["markNone", "plain"],
	reviewing: ["markReviewing", "plain"],
	approved: ["markApproved", "good"],
	incomplete: ["markIncomplete", "care"],
	outOfDate: ["markOutOfDate", "care"],
	changes: ["markChanges", "care"],
	noVerdict: ["markNoVerdict", "care"],
	owner: ["markOwner", "care"],
	stopped: ["markStopped", "plain"],
	notKnown: ["markNotKnown", "care"],
} as const satisfies Record<ReviewMark["state"], readonly [string, Weight]>;

const ASKS = {
	stalled: "asksInbox",
	rounds: "asksInbox",
	sameCommit: "asksInbox",
	noVerdict: "asksInbox",
	runs: "asksRuns",
	model: "asksModel",
} as const satisfies Record<OwnerReason, string>;

/** How the review of each worker of `session` stands, read with each `turn` and when the person comes back to the page. */
function Marks({
	session,
	ask,
	turn,
}: {
	readonly session: SessionId;
	readonly ask: Calls["marks"];
	readonly turn: string;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(SessionWorkers, { session }, READ_WORKERS);
	const action = useAction();
	const [read, setRead] = useState<{ readonly marks: readonly ReviewMark[] | undefined; readonly at: number }>();
	const look = useEffectEvent(async (gone: () => boolean) => {
		const done = await action.overlap((ctx) => ask({}, ctx));
		// What was read before may no longer hold: a failure leaves none of it.
		if (!gone()) setRead({ marks: done.kind === "done" ? done.value : undefined, at: Date.now() });
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: each `turn` asks anew.
	useEffect(() => {
		let gone = false;
		const again = () => void look(() => gone);
		again();
		window.addEventListener("focus", again);
		return () => {
			gone = true;
			window.removeEventListener("focus", again);
		};
	}, [turn]);
	const workers = hold.kind === "ready" ? hold.held.data.workers.rows : [];
	if (workers.length === 0) return null;
	if (read === undefined) return <RowNote>{t("markReading")}</RowNote>;
	const { marks, at } = read;
	if (marks === undefined)
		return (
			<RowNote data={{ "data-worktrees-marks": "unread" }} Icon={WarningIcon}>
				{t("markUnread")}
			</RowNote>
		);
	return (
		<section className={styles.part} data-worktrees-marks="read">
			<RowList>
				{workers.map(({ worker, name }) => {
					const mark = marks.find((each) => each.worker === worker);
					const state = mark?.state ?? "notKnown";
					const missing = mark?.missing ?? [];
					const [says, weight] = STATES[state];
					// What was no approval is no old one either.
					const word = state === "outOfDate" && missing.length > 0 ? "markOldIncomplete" : says;
					const why =
						state === "outOfDate" ? "markWhyOutOfDate" : state === "notKnown" ? "markWhyNotKnown" : undefined;
					return (
						<ValueRow
							data={{ "data-worktrees-mark": state }}
							description={
								<span className={styles.lines}>
									{mark === undefined || mark.round === 0 ? null : (
										<span>{t("markRound", mark.round, mark.commit.slice(0, 8))}</span>
									)}
									{mark === undefined || mark.open === 0 ? null : <span>{t("markOpen", mark.open)}</span>}
									{mark === undefined || mark.asks === null ? null : <span>{t(ASKS[mark.asks])}</span>}
									{state === "incomplete" ? <Missed missing={missing} /> : null}
									{why === undefined || mark === undefined ? null : <span>{t(why)}</span>}
									<StatusChip weight={weight} word={t(word)} />
								</span>
							}
							key={worker}
							label={name}
						/>
					);
				})}
			</RowList>
			<RowNote>{t("markAt", new Date(at).toLocaleTimeString())}</RowNote>
		</section>
	);
}

/** What the reviewer did not get, a line each, and who has to judge that. */
function Missed({ missing }: { readonly missing: ReviewLine["missing"] }) {
	const { t } = useMessages(messages);
	return (
		<span className={styles.lines} data-worktrees-missing={missing.join(" ")}>
			{missing.map((each) => (
				<span key={each}>{t(`missing_${each}`)}</span>
			))}
			<span>{t("missingJudge")}</span>
		</span>
	);
}

const RUNS = {
	making: "runMaking",
	reviewing: "runReviewing",
	approved: "runApproved",
	incomplete: "runIncomplete",
	changes: "runChanges",
	void: "runVoid",
	failed: "runFailed",
} as const;

/** The reviews `runs`, newest first. */
function Runs({
	runs,
	may,
	report,
	discard,
}: {
	readonly runs: readonly ReviewLine[];
	readonly may: boolean;
	readonly report: Calls["report"];
	readonly discard: Calls["discard"];
}) {
	const { t } = useMessages(messages);
	return (
		<section className={styles.part} data-worktrees-reviews-list={runs.length}>
			<RowHeading>{t("runsHeading")}</RowHeading>
			<RowList>
				{runs.map((run) => (
					<RunRow
						discard={(ctx) => discard({ review: run.review }, ctx)}
						key={run.review}
						may={may}
						report={(ctx) => report({ review: run.review }, ctx)}
						run={run}
					/>
				))}
			</RowList>
		</section>
	);
}

/** One review: its verdict on its commit, its report once asked for, and its checkout's removal. */
function RunRow({
	run,
	may,
	report,
	discard,
}: {
	readonly run: ReviewLine;
	readonly may: boolean;
	readonly report: (ctx: Context) => Promise<Review | null>;
	readonly discard: (ctx: Context) => Promise<DiscardAnswer>;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const action = useAction();
	const [shown, setShown] = useState<Review>();
	const [said, setSaid] = useState("");
	const [asked, setAsked] = useState(false);
	const { state, commit, key, round, model, why, detail, session, checkout, endedAt } = run;
	const title = t(RUNS[state], commit.slice(0, 8));
	const read = async () => {
		setSaid("");
		if (shown !== undefined) return setShown(undefined);
		const done = await action.run(report);
		if (done.kind !== "done") return;
		if (done.value === null) setSaid(t("reportGone"));
		else setShown(done.value);
	};
	const remove = async (ctx: Context) => {
		const answer = await discard(ctx);
		setSaid(
			answer.kind === "removed"
				? ""
				: t(answer.kind === "kept" ? "discardKept" : "discardUnclear", answer.detail).trim(),
		);
	};
	return (
		<>
			<ValueRow
				control={
					endedAt === null ? undefined : (
						<Button
							aria-expanded={shown !== undefined}
							aria-label={t("reportOf", t(shown === undefined ? "reportRead" : "reportHide"), `${key} ${title}`)}
							data-worktrees-report=""
							density="compact"
							hierarchy="secondary"
							onClick={() => void read()}
							pending={action.pending}
						>
							{t(shown === undefined ? "reportRead" : "reportHide")}
						</Button>
					)
				}
				data={{ "data-worktrees-review": state }}
				description={
					<span className={styles.lines}>
						<span>{t("runLine", key, round, model.model)}</span>
						{why === "none" ? null : <span>{t(`why_${why}`)}</span>}
						{why === "none" || detail === "" ? null : <span className={styles.path}>{clean(detail)}</span>}
						{run.missing.length === 0 ? null : <Missed missing={run.missing} />}
						{run.rules.length === 0 ? null : (
							<span className={styles.care} data-worktrees-review-rules="">
								<span aria-hidden className={styles.icon}>
									<WarningIcon />
								</span>
								<span>{t("reportRules", clean(run.rules.join(", ")))}</span>
							</span>
						)}
						{session === "" ? null : (
							<a
								className={styles.session}
								href={links.href({ kind: "workspace", workspace: session as unknown as WorkspaceId })}
							>
								{t("openReviewer")}
							</a>
						)}
						{shown === undefined ? null : <Report review={shown} />}
						{said === "" ? null : (
							<output className={styles.said} data-worktrees-review-said="">
								{said}
							</output>
						)}
						{may && endedAt !== null && (checkout === "there" || checkout === "notKnown") ? (
							<span className={styles.actions}>
								<Button
									aria-label={t("reportOf", t("discardAct"), `${key} ${title}`)}
									data-worktrees-discard=""
									density="compact"
									hierarchy="tertiary"
									onClick={() => setAsked(true)}
								>
									{t("discardAct")}
								</Button>
							</span>
						) : null}
						<ErrorLine text={action.error} />
					</span>
				}
				label={title}
			/>
			{asked ? (
				<ConfirmSheet
					act={t("discardAct")}
					data={{ "data-worktrees-discard-sheet": "" }}
					onClose={() => setAsked(false)}
					onConfirm={remove}
					text={t("discardText")}
					title={t("discardTitle", `${key}, ${title}`)}
				/>
			) : null}
		</>
	);
}

const KINDS = { defect: "kindDefect", rule: "kindRule", proof: "kindProof", advice: "kindAdvice" } as const;
const CHECKS = { passed: "checkPassed", failed: "checkFailed", notRun: "checkNotRun" } as const;
const EARLIER = { fixed: "earlierFixed", open: "earlierOpen", notKnown: "earlierNotKnown" } as const;

/** What the reviewer wrote, as text, under a line that says whose words these are. */
function Report({ review }: { readonly review: Review }) {
	const { t } = useMessages(messages);
	const { summary, unverified, checks, earlier, findings, left } = review;
	return (
		<span className={styles.lines} data-worktrees-report-text="">
			{left === null || left === 0 ? null : <span>{t("reportLeft", left)}</span>}
			<span>{t("reportWords")}</span>
			{summary === "" ? null : (
				<span className={styles.planBody}>
					{t("reportSummary")}: {clean(summary)}
				</span>
			)}
			{unverified === "" ? null : (
				<span className={styles.planBody}>
					{t("reportUnverified")}: {clean(unverified)}
				</span>
			)}
			{findings.length === 0 ? null : <span>{t("reportFindings")}</span>}
			{findings.map(({ finding, kind, file, line, what, consequence, shown }) => (
				<span className={styles.planBody} data-worktrees-finding={kind} key={finding}>
					{clean(
						`${finding} ${t(KINDS[kind])}${file === "" ? "" : ` ${file}:${line}`}\n${what}\n${consequence}\n${shown}`,
					)}
				</span>
			))}
			{earlier.length === 0 ? null : <span>{t("reportEarlier")}</span>}
			{earlier.map(({ finding, now, shown, touched }) => (
				<span className={styles.planBody} data-worktrees-earlier={now} key={finding}>
					{`${finding} ${t(EARLIER[now])}${now === "fixed" && touched === "no" ? ` (${t("earlierUntouched")})` : ""}\n${clean(shown)}`}
				</span>
			))}
			{checks.length === 0 ? null : <span>{t("reportChecks")}</span>}
			{checks.map(({ command, result, note }, at) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: two may be the same, and none keeps anything.
				<span className={styles.planBody} key={at}>
					{clean(`${t(CHECKS[result])}: ${command}${note === "" ? "" : `\n${note}`}`)}
				</span>
			))}
		</span>
	);
}
