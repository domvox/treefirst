// The Worktree pane's part on the Reviewer. In an orchestrator's session: whether it is on, on which model and how many of
// its reviews are used; what waits for a person; how the review of each worker stands, with its rounds
// (`reviewer-rounds.tsx`). Turning it on is a person's: a model they picked, and what it costs, where the code goes and
// what it may do stand beside the button. In a worker's or a reviewer's own session: the reviews of its work, or the one
// it does. "Approved" is only what the server said, having held the commit to the worktree as it is, and it says when.

import { Button } from "@earendil-works/elanor-react";
import type { Context, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	ErrorLine,
	InputRow,
	RowList,
	useAction,
	useHeld,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useEffectEvent, useState } from "react";
import { messages } from "./messages.ts";
import { Drawing } from "./metro-line.tsx";
import { plain } from "./metro-quote.ts";
import styles from "./reviewer.module.css";
import {
	type ReviewLine,
	type ReviewMark,
	RUNS_FIRST,
	RUNS_MOST,
	SessionReviews,
	type Setting,
	type SettingAnswer,
} from "./reviewer-contract.ts";
import { type RoundCalls, Rounds, type Row, type Top, Workers } from "./reviewer-rounds.tsx";
import { SessionWorkers } from "./workers-contract.ts";

const READ = ["setting", "asked", "about", "does", "questions"] as const;
const READ_ROLE = ["role"] as const;
const READ_WORKERS = ["workers"] as const;

/** How many reviews are listed; older ones are still stored. */
const SHOWN = 20;

/** The part for session `session`; `may`: the person may configure its agents; `again`: counts up to read anew; `top`: where what waits stands. */
export function ReviewerPart({
	session,
	may,
	again,
	top,
}: {
	readonly session: SessionId;
	readonly may: boolean;
	readonly again: number;
	readonly top?: Top;
}) {
	const hold = useHeld(SessionReviews, { session }, READ);
	if (hold.kind !== "ready") return null;
	const { setting, asked, about, does, questions } = hold.held.data;
	const rows = { setting: setting.rows, asked: asked.rows, about: about.rows, does: does.rows };
	return (
		<Reviewing
			again={again}
			calls={hold.held.plain}
			may={may}
			questions={questions}
			rows={rows}
			session={session}
			top={top}
		/>
	);
}

/** What the reviews' server is asked. */
type Calls = RoundCalls & {
	readonly setReviewer: SetReviewer;
	readonly marks: (args: Record<string, never>, ctx: Context) => Promise<ReviewMark[]>;
	readonly workerModel: (args: Record<string, never>, ctx: Context) => Promise<ModelChoice | null>;
};

const newestFirst = (runs: readonly ReviewLine[]) =>
	[...runs].sort((one, two) => two.startedAt - one.startedAt).slice(0, SHOWN);

/** The part once its reviews are there: the role is followed only then. */
function Reviewing({
	session,
	may,
	again,
	rows: { setting, asked, about, does },
	questions,
	calls,
	top,
}: {
	readonly session: SessionId;
	readonly may: boolean;
	readonly again: number;
	readonly rows: {
		readonly setting: readonly Setting[];
		readonly asked: readonly ReviewLine[];
		readonly about: readonly ReviewLine[];
		readonly does: readonly ReviewLine[];
	};
	/** How many questions about its workers need an answer now. */
	readonly questions: number;
	readonly calls: Calls;
	readonly top: Top;
}) {
	const { t } = useMessages(messages);
	const roles = useHeld(SessionWorkers, { session }, READ_ROLE);
	if (roles.kind !== "ready") return null;
	const role = roles.held.data.role.rows[0];
	// Turned on under an earlier giving of the role it is off.
	const on = setting.find(({ grant }) => grant === role?.grant);
	const runs = newestFirst(asked);
	const used = asked.filter((run) => run.setting === on?.setting).length;
	const sets = role !== undefined && (on !== undefined || may);
	if (!sets && runs.length === 0 && about.length === 0 && does.length === 0) return null;
	return (
		<section className={styles.reviewer} data-worktrees-reviewer-part="">
			{sets ? (
				<ReviewerSetting
					key={on?.setting ?? ""}
					may={may}
					on={on}
					project={role.project}
					set={calls.setReviewer}
					used={used}
					workerModel={calls.workerModel}
				/>
			) : (
				<h3>{t("reviewerHeading")}</h3>
			)}
			{role === undefined ? (
				<Past calls={calls} may={may} runs={runs} />
			) : runs.length > 0 || on !== undefined ? (
				<Marks
					calls={calls}
					may={may}
					runs={runs}
					session={session}
					top={top}
					// Anything a review did, the agents here, or a person who answered elsewhere may have changed how it stands.
					turn={`${again} ${questions} ${asked.map(({ review, state, sent }) => `${review}${state}${sent}`).join()}`}
				/>
			) : null}
			<Own calls={calls} label={t("roundsAbout")} may={may} runs={newestFirst(about)} />
			<Own calls={calls} label={t("roundsDoes")} may={may} runs={newestFirst(does)} />
		</section>
	);
}

/** The reviews `runs` of this session's own work, or done by it. */
function Own({
	runs,
	label,
	may,
	calls,
}: {
	readonly runs: readonly ReviewLine[];
	readonly label: string;
	readonly may: boolean;
	readonly calls: RoundCalls;
}) {
	if (runs.length === 0) return null;
	return (
		<section aria-label={label}>
			<h4 className={styles.group}>{label}</h4>
			<div className={styles.board}>
				{/* How the work stands is not said here, so neither is that an approval of it still counts. */}
				<Rounds calls={calls} counts="unsure" label={label} may={may} runs={runs} />
			</div>
		</section>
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
	/** The reviewer and new workers on one model: none of their reviews would start. */
	const ownModel = model !== null && theirs?.model === model.model;
	const refusals = {
		noRole: "reviewerNoRole",
		notOffered: "reviewerNotOffered",
		overtaken: "reviewerOvertaken",
	} as const;
	const provider = models.kind === "ready" ? models.rows.find((each) => each.provider === model?.provider) : undefined;
	const body = (
		<div className={styles.setting}>
			<p>{t("reviewerWhat")}</p>
			<ul className={styles.costs} data-worktrees-reviewer-cost="">
				<li>{provider === undefined ? t("reviewerCode") : t("reviewerCodeTo", plain(provider.name))}</li>
				<li>{t("reviewerCost")}</li>
				<li>{t("reviewerQuotes")}</li>
				<li>{t("reviewerShell")}</li>
			</ul>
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
			{ownModel ? null : <p className={styles.note}>{t("reviewerModel")}</p>}
			{good ? null : <p className={styles.warn}>{t("reviewerRunsBad", RUNS_MOST)}</p>}
			{may ? (
				<div className={styles.acts}>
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
				<p className={styles.warn} data-worktrees-reviewer-refused={answer.reason} role="alert">
					{t(refusals[answer.reason])}
				</p>
			) : null}
			<ErrorLine text={action.error} />
		</div>
	);
	return (
		<div className={styles.head} data-worktrees-reviewer={on === undefined ? "off" : "on"}>
			<div className={styles.title}>
				<h3>{t("reviewerHeading")}</h3>
				<p data-worktrees-reviewer-used="">
					{on === undefined
						? t("reviewerIsOff")
						: [t("reviewerIsOn", used, on.runs), plain(on.model.model)].join(" · ")}
				</p>
			</div>
			{ownModel ? (
				<p className={styles.warn} data-worktrees-reviewer-same="">
					{t("reviewerSameModel")}
				</p>
			) : null}
			{on === undefined ? (
				body
			) : (
				<>
					<p className={styles.note}>{t("reviewerBrief")}</p>
					<details data-worktrees-reviewer-settings="">
						<summary>
							<Drawing of="chevron" />
							{t("reviewerSettings")}
						</summary>
						{body}
					</details>
				</>
			)}
		</div>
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

/** The reviews `runs` of workers that are not there any more, or that the session leads no longer: only what was. */
function Past({
	runs,
	may,
	calls,
}: {
	readonly runs: readonly ReviewLine[];
	readonly may: boolean;
	readonly calls: RoundCalls;
}) {
	const { t } = useMessages(messages);
	return [...new Set(runs.map(({ worker }) => worker))].map((worker) => {
		const its = runs.filter((run) => run.worker === worker);
		return <Own calls={calls} key={worker} label={t("roundsOf", its[0]!.key)} may={may} runs={its} />;
	});
}

/** How the review of each worker of `session` stands, read with each `turn` and when the person comes back to the page. */
function Marks({
	session,
	calls,
	turn,
	runs,
	may,
	top,
}: {
	readonly session: SessionId;
	readonly calls: Calls;
	readonly turn: string;
	readonly runs: readonly ReviewLine[];
	readonly may: boolean;
	readonly top: Top;
}) {
	const hold = useHeld(SessionWorkers, { session }, READ_WORKERS);
	const action = useAction();
	const [read, setRead] = useState<{ readonly marks: readonly ReviewMark[] | undefined; readonly at: number }>();
	const look = useEffectEvent(async (gone: () => boolean) => {
		const done = await action.overlap((ctx) => calls.marks({}, ctx));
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
	const rows = workers.map(
		({ worker, name }): Row => ({
			worker,
			name,
			mark: read?.marks?.find((each) => each.worker === worker),
			reading: read === undefined,
			runs: runs.filter((run) => run.worker === worker),
		}),
	);
	const others = runs.filter((run) => !workers.some(({ worker }) => worker === run.worker));
	const state = read === undefined ? "reading" : read.marks === undefined ? "unread" : "read";
	return (
		<>
			{rows.length === 0 ? null : (
				<Workers at={read?.at} calls={calls} may={may} rows={rows} state={state} top={top} />
			)}
			<Past calls={calls} may={may} runs={others} />
		</>
	);
}
