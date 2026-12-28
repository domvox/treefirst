// How the review of each worker stands, and each worker's rounds under it, the newest first and the older ones folded.
// How it stands now is only what the server said, with its time; a round is of the past: it names its commit and its sign
// has no colour, and an approval that counts no more, or of which that is not known, says so and has no tick. What the reviewer did not get stands in the row itself, unopened, and says that this is no approval.
// Above them, or at the top of the whole pane (`Top`), what waits for a person, each leading to its worker's row. A round opens to its report (`reviewer-report.tsx`).

import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ConfirmSheet, ErrorLine, useAction, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { messages } from "./messages.ts";
import { Bang, Drawing, timeOf } from "./metro-line.tsx";
import { plain } from "./metro-quote.ts";
import { isJudged } from "./review-rules.ts";
import styles from "./reviewer.module.css";
import type { DiscardAnswer, OwnerReason, Review, ReviewLine, ReviewMark } from "./reviewer-contract.ts";
import { verbatim } from "./reviewer-quote.ts";
import { Quote, Report } from "./reviewer-report.tsx";
import { ENDED, ReviewSign, type Stands } from "./reviewer-sign.tsx";

/** What a round is asked for. */
export type RoundCalls = {
	readonly report: (args: { readonly review: ReviewLine["review"] }, ctx: Context) => Promise<Review | null>;
	readonly discard: (args: { readonly review: ReviewLine["review"] }, ctx: Context) => Promise<DiscardAnswer>;
};

/** Where what waits for a person stands: `undefined`, above the workers; `null`, elsewhere, which is not there yet. */
export type Top = HTMLElement | null | undefined;

/** Each state's word: only one is an approval. */
const STATES = {
	reading: "markReading",
	none: "markNone",
	reviewing: "markReviewing",
	approved: "markApproved",
	caveat: "markApproved",
	incomplete: "markIncomplete",
	outOfDate: "markOutOfDate",
	changes: "markChanges",
	noVerdict: "markNoVerdict",
	owner: "markOwner",
	stopped: "markStopped",
	notKnown: "markNotKnown",
} as const satisfies Record<Stands, string>;

const ASKS = {
	stalled: "asksInbox",
	rounds: "asksInbox",
	sameCommit: "asksInbox",
	noVerdict: "asksInbox",
	runs: "asksRuns",
	model: "asksModel",
} as const satisfies Record<OwnerReason, string>;

/** A worker as its row shows it: `mark` `undefined`: nothing is said of it (`reading`: so far). */
export type Row = {
	readonly worker: string;
	readonly name: string;
	readonly mark: ReviewMark | undefined;
	readonly reading: boolean;
	readonly runs: readonly ReviewLine[];
};

/** How many commands failed by the word of the report of an approval; `undefined`: there is none to ask of. */
export type Failed = number | "reading" | "unread" | undefined;

/**
 * That of `run`, where it is an approval. A list has none of it, and a person should not have to open the report to learn of
 * it, so the report is read for it, once; again when they come back to the page where that failed.
 */
export function useFailed(run: ReviewLine | undefined, report: RoundCalls["report"]): Failed {
	const action = useAction();
	const [read, setRead] = useState<{ readonly of: string; readonly failed: Failed }>();
	const of = run?.state === "approved" ? run.review : undefined;
	const failed = of === undefined ? undefined : read?.of === of ? read.failed : "reading";
	/** The review whose report is being read, or was: nobody asks for it twice, but where it could not be read. */
	const asking = useRef<string>(undefined);
	const look = useEffectEvent(async () => {
		if (of === undefined || typeof failed === "number" || asking.current === of) return;
		asking.current = of;
		const done = await action.overlap((ctx) => report({ review: of }, ctx));
		const found = done.kind === "done" ? done.value : null;
		if (found === null && asking.current === of) asking.current = undefined;
		// Whatever is asked for by now, this is of the review it was asked of.
		setRead({ of, failed: found?.checks.filter(({ result }) => result === "failed").length ?? "unread" });
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: another review is another report.
	useEffect(() => {
		const again = () => void look();
		again();
		window.addEventListener("focus", again);
		return () => window.removeEventListener("focus", again);
	}, [of]);
	return failed;
}

/** That in words; nothing where none failed. */
function FailedLine({ failed }: { readonly failed: Failed }) {
	const { t } = useMessages(messages);
	if (failed === undefined || failed === 0) return null;
	return (
		<p className={typeof failed === "number" ? styles.failing : undefined} data-worktrees-failed={failed}>
			{typeof failed === "number"
				? t("runFailedCommands", failed)
				: t(failed === "reading" ? "runCommandsReading" : "runCommandsUnread")}
		</p>
	);
}

/** The sign of an approval that counts now, by what is known of its commands: the plain tick only where none failed. */
const approvalSign = (failed: Failed): Stands =>
	failed === 0 ? "approved" : failed === "reading" ? "reading" : "caveat";

/** Whether a past approval still counts: only what the server says of the work as it is makes it `now`. */
export type Counts = "now" | "old" | "unsure";

/** What waits for a person of `mark`, in a sentence; `undefined`: nothing does. */
const waitOf = (mark: ReviewMark | undefined) =>
	mark === undefined
		? undefined
		: mark.asks !== null
			? (`owner_${mark.asks}` as const)
			: mark.state === "incomplete"
				? ("owner_incomplete" as const)
				: undefined;

/** The workers `rows`, and above them what waits for a person. `at`: when how they stand was read. */
export function Workers({
	rows,
	at,
	may,
	calls,
	state,
	top,
}: {
	readonly rows: readonly Row[];
	readonly at: number | undefined;
	readonly may: boolean;
	readonly calls: RoundCalls;
	readonly state: "read" | "reading" | "unread";
	readonly top: Top;
}) {
	const { t, locale } = useMessages(messages);
	const shown = useRef(new Map<string, HTMLLIElement>());
	const waits = rows.flatMap((row) => {
		const what = waitOf(row.mark);
		return what === undefined ? [] : [{ row, what }];
	});
	const go = (worker: string) => {
		const row = shown.current.get(worker);
		row?.scrollIntoView({ block: "nearest" });
		row?.focus({ preventScroll: true });
	};
	const owner =
		waits.length === 0 ? null : (
			<section aria-label={t("ownerHeading")} className={styles.owner} data-worktrees-owner={waits.length}>
				<h4>
					<Bang />
					{t("ownerHeading")}
				</h4>
				<ul>
					{waits.map(({ row, what }) => (
						<li key={row.worker}>
							<button
								aria-label={t("ownerGo", plain(row.name), t(what))}
								className={styles.wait}
								data-worktrees-owner-go={row.worker}
								onClick={() => go(row.worker)}
								type="button"
							>
								<span>
									<b>
										<bdi>{plain(row.name)}</bdi>
									</b>
									<span>{t(what)}</span>
								</span>
								<Drawing of="arrow" />
							</button>
						</li>
					))}
				</ul>
			</section>
		);
	return (
		<>
			{top === undefined
				? owner
				: top !== null && owner !== null
					? createPortal(<div className={styles.reviewer}>{owner}</div>, top)
					: null}
			{state === "unread" ? (
				<p className={styles.fact} data-worktrees-marks="unread">
					{t("markUnread")}
				</p>
			) : null}
			<ul className={styles.board} data-worktrees-marks={state === "unread" ? undefined : state}>
				{rows.map((row) => (
					<WorkerRow
						calls={calls}
						key={row.worker}
						may={may}
						ref={(found: HTMLLIElement | null) => {
							if (found === null) shown.current.delete(row.worker);
							else shown.current.set(row.worker, found);
						}}
						row={row}
					/>
				))}
			</ul>
			{state === "read" && at !== undefined ? (
				<p className={styles.note} data-worktrees-marks-at="">
					{t("markAt", timeOf(at, locale))}
				</p>
			) : null}
		</>
	);
}

/** One worker: its sign, how its review stands and why, and its rounds. */
function WorkerRow({
	row,
	may,
	calls,
	ref,
}: {
	readonly row: Row;
	readonly may: boolean;
	readonly calls: RoundCalls;
	readonly ref: (found: HTMLLIElement | null) => void;
}) {
	const { t } = useMessages(messages);
	const { name, mark, reading, runs } = row;
	const state: Stands = mark?.state ?? (reading ? "reading" : "notKnown");
	const missing = mark?.missing ?? [];
	// What was no approval is no old one either.
	const word = state === "outOfDate" && missing.length > 0 ? "markOldIncomplete" : STATES[state];
	const why =
		mark === undefined
			? undefined
			: state === "outOfDate"
				? "markWhyOutOfDate"
				: state === "notKnown"
					? "markWhyNotKnown"
					: undefined;
	const newest = runs[0];
	const failed = useFailed(newest, calls.report);
	const counts: Counts = state === "approved" ? "now" : state === "outOfDate" ? "old" : "unsure";
	// The round right under it says so already.
	const said = mark === undefined || (newest?.round === mark.round && newest.commit === mark.commit);
	return (
		<li className={styles.worker} data-worktrees-mark={state} ref={ref} tabIndex={-1}>
			<ReviewSign state={state === "approved" ? approvalSign(failed) : state} />
			<div className={styles.stands}>
				<h4>
					<bdi>{plain(name)}</bdi>
				</h4>
				<p className={styles.word} data-worktrees-mark-word="">
					{t(word)}
				</p>
				{state === "approved" ? <FailedLine failed={failed} /> : null}
				{mark === undefined || mark.open === 0 ? null : <p>{t("markOpen", mark.open)}</p>}
				{mark === undefined || mark.round === 0 || said ? null : (
					<p>{t("markRound", mark.round, mark.commit.slice(0, 8))}</p>
				)}
				{mark === undefined || mark.asks === null ? null : <p>{t(ASKS[mark.asks])}</p>}
				{state === "incomplete" && newest?.missing.length !== missing.length ? <Missed missing={missing} /> : null}
				{why === undefined ? null : <p>{t(why)}</p>}
			</div>
			{runs.length === 0 ? null : (
				<Rounds
					calls={calls}
					counts={counts}
					failed={failed}
					label={t("roundsOf", plain(name))}
					may={may}
					runs={runs}
				/>
			)}
		</li>
	);
}

/** What the reviewer did not get, a line each, and who has to judge that. */
function Missed({ missing }: { readonly missing: ReviewLine["missing"] }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.missed} data-worktrees-missing={missing.join(" ")}>
			{missing.map((each) => (
				<p key={each}>{t(`missing_${each}`)}</p>
			))}
			<p>{t("missingJudge")}</p>
		</div>
	);
}

/**
 * The reviews `runs`, newest first; those before the newest are folded, and count no more. `counts`: whether the newest
 * does, where it is an approval; `failed`: what is known of its commands.
 */
export function Rounds({
	runs,
	may,
	calls,
	label,
	counts,
	failed,
}: {
	readonly runs: readonly ReviewLine[];
	readonly may: boolean;
	readonly calls: RoundCalls;
	readonly label: string;
	readonly counts: Counts;
	readonly failed: Failed;
}) {
	const { t } = useMessages(messages);
	const round = (run: ReviewLine, its: Counts, failing: Failed): ReactNode => (
		<Round
			counts={its}
			failed={failing}
			discard={(ctx) => calls.discard({ review: run.review }, ctx)}
			key={run.review}
			may={may}
			report={(ctx) => calls.report({ review: run.review }, ctx)}
			run={run}
		/>
	);
	const [newest, ...older] = runs;
	if (newest === undefined) return null;
	return (
		<div className={styles.rounds} data-worktrees-reviews-list={runs.length}>
			<ol aria-label={label}>{round(newest, counts, failed)}</ol>
			{older.length === 0 ? null : (
				<details data-worktrees-older={older.length}>
					<summary>
						<Drawing of="chevron" />
						{t("roundsOlder", older.length)}
					</summary>
					<ol>{older.map((run) => round(run, "old", undefined))}</ol>
				</details>
			)}
		</div>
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

/** An approval's words and sign by whether it still counts: only one that does looks like one. */
const APPROVED = { now: "runApproved", old: "runApprovedOld", unsure: "runApprovedUnsure" } as const;
const PAST = { old: "outOfDate", unsure: "notKnown" } as const;

/** As much as is kept of why a review has no verdict: one this long was cut. */
const DETAIL_HELD = 1000;

/** One review: how it ended on its commit; opened, its report and what can be done with it. */
function Round({
	run,
	may,
	report,
	discard,
	counts,
	failed,
}: {
	readonly run: ReviewLine;
	readonly counts: Counts;
	readonly failed: Failed;
	readonly may: boolean;
	readonly report: (ctx: Context) => Promise<Review | null>;
	readonly discard: (ctx: Context) => Promise<DiscardAnswer>;
}) {
	const { t, locale } = useMessages(messages);
	const links = useLinks();
	const action = useAction();
	const panel = useId();
	const [open, setOpen] = useState(false);
	const [shown, setShown] = useState<Review>();
	const [said, setSaid] = useState("");
	const [asked, setAsked] = useState(false);
	const { state, commit, round, model, why, detail, session, checkout, startedAt, endedAt, missing, rules } = run;
	const approval = state === "approved";
	const title = t("round", round, t(approval ? APPROVED[counts] : RUNS[state]));
	const name = `${title}, ${commit.slice(0, 8)}`;
	const over = endedAt !== null;
	/** Whether the reviewer handed anything in: a verdict, or why it could not give one. */
	const reported = over && (isJudged(state) || why === "couldNot");
	const flip = async () => {
		setSaid("");
		if (open) return setOpen(false);
		setOpen(true);
		if (shown !== undefined) return;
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
	const link =
		session === "" ? null : (
			<a
				className={styles.pill}
				data-worktrees-reviewer-session=""
				href={links.href({ kind: "workspace", workspace: session as unknown as WorkspaceId })}
			>
				{t("openReviewer")}
				<Drawing of="arrow" />
			</a>
		);
	const acts = (
		<div className={styles.acts}>
			{link}
			{may && (checkout === "there" || checkout === "notKnown") ? (
				<button
					aria-label={t("reportOf", t("discardAct"), name)}
					className={styles.pill}
					data-worktrees-discard=""
					onClick={() => setAsked(true)}
					type="button"
				>
					{t("discardAct")}
				</button>
			) : null}
		</div>
	);
	return (
		<li
			className={styles.round}
			data-counts={approval ? counts : undefined}
			data-open={open ? "" : undefined}
			data-worktrees-review={state}
		>
			<ReviewSign past state={approval ? (counts === "now" ? approvalSign(failed) : PAST[counts]) : ENDED[state]} />
			<div className={styles.roundBody}>
				<div className={styles.roundHead}>
					<h5>{title}</h5>
					{reported ? (
						<button
							aria-busy={action.pending}
							aria-controls={open ? panel : undefined}
							aria-expanded={open}
							aria-label={t("reportOf", t(open ? "reportHide" : "reportRead"), name)}
							className={styles.pill}
							data-worktrees-report=""
							onClick={() => void flip()}
							type="button"
						>
							{t("report")}
							<Drawing of="chevron" />
						</button>
					) : over ? null : (
						link
					)}
				</div>
				<p className={styles.note}>
					{[t("runBy", commit.slice(0, 8), plain(model.model)), timeOf(endedAt ?? startedAt, locale)].join(" · ")}
				</p>
				{/* Of one that counts now the worker's own words say it, right above. */}
				{counts === "now" ? null : <FailedLine failed={failed} />}
				{why === "none" ? null : <p>{t(`why_${why}`)}</p>}
				{why === "none" || plain(detail) === "" ? null : why === "couldNot" ? (
					// Its own word for it, which its report has as well.
					open ? null : (
						<p>
							<Quote held={DETAIL_HELD} text={detail} />
						</p>
					)
				) : (
					<p>
						<bdi className={styles.verbatim}>{verbatim(detail, DETAIL_HELD)}</bdi>
					</p>
				)}
				{missing.length === 0 ? null : <Missed missing={missing} />}
				{rules.length === 0 ? null : (
					<p className={styles.warn} data-worktrees-review-rules="">
						{t("reportRules")} <bdi className={styles.verbatim}>{plain(rules.join(", "))}</bdi>
					</p>
				)}
				{open ? (
					<div className={styles.panel} id={panel}>
						{action.pending && shown === undefined ? <p className={styles.note}>{t("loading")}</p> : null}
						{shown === undefined ? null : <Report review={shown} />}
						{acts}
					</div>
				) : null}
				{over && !reported ? acts : null}
				{said === "" ? null : (
					<output className={styles.fact} data-worktrees-review-said="">
						{said}
					</output>
				)}
				<ErrorLine text={action.error} />
			</div>
			{asked ? (
				<ConfirmSheet
					act={t("discardAct")}
					data={{ "data-worktrees-discard-sheet": "" }}
					onClose={() => setAsked(false)}
					onConfirm={remove}
					text={t("discardText")}
					title={t("discardTitle", name)}
				/>
			) : null}
		</li>
	);
}
