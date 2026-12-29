// The store of the Reviewer (`ReviewsStore`), beside the others and without a change to them, so an earlier version of the
// plugin runs on the same data. Table `reviewers`: one row per orchestrator with one turned on. `review-tasks`: what a
// worker was asked, its task and each later message, noted only while a reviewer is on; of one sent while it is off only
// that there was one, so that nobody takes the rest for all of it. `reviews`: one row per run,
// written before anything of it is made, so it counts whatever becomes of it; its report is one `json` column that no
// list reads. `review-rulings`: one row per question the owner was asked. All go with the orchestrator's session.
// `reviewer-sessions`: every session ever made as a reviewer, which goes only with that session itself: its gate holds it
// for good, whatever became of its orchestrator and of its review.
//
// What two calls at once must not both do is refused in the transaction that writes, whatever locks are held: a second
// live run of a worker (`begin`), a verdict for a run that is over (`judge`), any state of one that ended (`advance`).
// It checks no caller: `SessionReviews` does.

import {
	and,
	arr,
	bool,
	type Context,
	type Ctx,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	gt,
	int,
	json,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	union,
	uuidv7,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { parentOf } from "./names.ts";
import { sessionNow } from "./places.ts";
import { worktreesPlugin } from "./plugin.ts";
import { forgetRemoved, type NextSession } from "./removed.ts";
import { failedIn, heldTo, isJudged } from "./review-rules.ts";
import { Given, TaskPart } from "./review-subject.ts";
import {
	Check,
	Earlier,
	Finding,
	Held,
	Missing,
	NoVerdict,
	OwnerReason,
	type Review,
	ReviewId,
	ReviewLine,
	type ReviewState,
	Setting,
	SettingId,
} from "./reviewer-contract.ts";
import { GrantId, type Role, WorkerId } from "./workers-contract.ts";
import type { WorkerRow } from "./workers-store.ts";

/** What a verdict says beside its state. */
const Report = obj({
	summary: str(),
	unverified: str(),
	checks: arr(Check),
	earlier: arr(Earlier),
	findings: arr(Finding),
});
export type Report = Static<typeof Report>;
const NO_REPORT: Report = { summary: "", unverified: "", checks: [], earlier: [], findings: [] };

/** What the server keeps of a run beside what people see. */
const PRIVATE = {
	grant: GrantId,
	project: WorkspaceId,
	machine: str(),
	/** The worker's session. */
	about: str(),
	/** When it was last told something: its assignment, or the reminder. 0: it was not. */
	toldAt: int(),
	reminded: bool(),
	/** When its findings were first tried to be sent to the worker, the time last asked for. 0: they were not. */
	sentAt: int(),
	/** Which sending of them that was, from 1 on; 0: none may be out. */
	trying: int(),
	/** What it was given (`review-subject.ts`), while it is under way; `null`: it is over, and nobody needs it any more. */
	given: union([Given, nul()]),
};

/** A run as the store has it, its report too. */
export const ReviewRow = obj({ line: ReviewLine, report: Report, ...PRIVATE });
export type ReviewRow = Static<typeof ReviewRow>;

/**
 * A question the owner was asked after `after`. `say`: `open` while it needs an answer (`stillAsked`); `none`: it ended
 * without one, or something else decided it first. Pi lets no plugin take a request back, so that one stays open in the
 * Inbox: here it is over, in the very write that made it needless, and what is answered to it later changes nothing.
 */
const Asked = obj({
	request: str(),
	worker: WorkerId,
	/** The turning on it was asked for, and whom: an answer is good for no other. */
	setting: SettingId,
	asked: str(),
	after: ReviewId,
	reason: OwnerReason,
	number: int(),
	say: oneOf("open", "goOn", "stop", "none"),
	person: str(),
	at: EpochMs,
});
export type AskedRow = Static<typeof Asked>;

/** What a new run's row holds. */
const NewRun = obj({
	setting: Setting,
	worker: WorkerId,
	about: str(),
	key: str(),
	round: int(),
	project: WorkspaceId,
	machine: str(),
	repository: str(),
	folder: str(),
	subject: obj({
		commit: str(),
		tree: str(),
		base: str(),
		task: str(),
		taskWhole: bool(),
		missing: arr(Missing),
		previous: str(),
		rules: arr(str()),
	}),
	given: Given,
	open: int(),
});
export type NewRun = Static<typeof NewRun>;

const Of = obj({ review: ReviewId });

export const ReviewsStore = worktreesPlugin.local("reviews-store", {
	version: 1,
	params: {},
	members: {
		settings: queries(Setting, { ofSession: obj({ session: SessionId }) }),
		lines: queries(ReviewLine, {
			ofOrchestrator: obj({ orchestrator: SessionId }),
			ofWorker: obj({ about: str() }),
			ofReviewer: obj({ session: str() }),
		}),
		setting: method(obj({ session: SessionId }), union([Setting, nul()])),
		/** The questions about the workers of `orchestrator` that need an answer. */
		questions: queries(Asked, { open: obj({ orchestrator: SessionId }) }),
		/** Turns it on, and ends the runs under way and the questions of any other turning on; answers those runs. */
		turnOn: method(Setting, arr(ReviewRow)),
		/**
		 * Turns the reviewer of `session` off, with `grant` only that of this giving of the role, and ends its runs under way
		 * and its questions; answers those runs. Safe to repeat.
		 */
		turnOff: method(obj({ session: SessionId, grant: opt(GrantId) }), arr(ReviewRow)),
		/** Notes a part of what `worker` was asked; `false`: one of the same call is noted, and stays. */
		note: method(obj({ worker: WorkerId, orchestrator: SessionId, part: TaskPart }), bool()),
		/** Forgets the part of call `call`: it surely was not sent. */
		unnote: method(obj({ worker: WorkerId, call: str() })),
		/** What `worker` was asked, its task first, then each message as it was sent. */
		task: method(obj({ worker: WorkerId }), arr(TaskPart)),
		/** The runs about `worker`, oldest first. */
		runs: method(obj({ worker: WorkerId }), arr(ReviewRow)),
		/** The runs `orchestrator` has under way. */
		live: method(obj({ orchestrator: SessionId }), arr(ReviewRow)),
		/** How many runs turning on `setting` started. */
		used: method(obj({ setting: SettingId }), int()),
		one: method(Of, union([ReviewRow, nul()])),
		/** What session `session` was ever made to review, `over` unless that is under way; `null`: it is no reviewer. */
		held: method(obj({ session: str() }), union([Held, nul()])),
		/** The run session `session` does or did. */
		doneBy: method(obj({ session: str() }), union([ReviewRow, nul()])),
		/**
		 * A new run's row, which ends the questions about the worker; `null`: the worker has one under way, or the reviewer
		 * is not on as `setting` any more (`isSame`), or as many as it allows now were started.
		 */
		begin: method(NewRun, union([ReviewRow, nul()])),
		/** What became known of a run under way; `null`: it is over, and stays as it is. */
		advance: method(
			obj({
				review: ReviewId,
				state: opt(oneOf("reviewing")),
				toldAt: opt(int()),
				reminded: opt(bool()),
			}),
			union([ReviewRow, nul()]),
		),
		/** Ends a run under way without a verdict; `null`: it was over before. */
		end: method(
			obj({ review: ReviewId, state: oneOf("void", "failed"), why: NoVerdict, detail: str() }),
			union([ReviewRow, nul()]),
		),
		/**
		 * Writes the verdict of a run under way, given by model `by` in a session that stands in `at`: `approved` as
		 * `incomplete` where the reviewer did not get everything, and void where that is not the model or the place of the
		 * run. `null`: it was over before, or is not known to have its assignment, and nothing is kept.
		 */
		judge: method(
			obj({
				review: ReviewId,
				by: ModelChoice,
				at: str(),
				state: oneOf("approved", "changes", "failed"),
				open: int(),
				fewer: oneOf("first", "yes", "no", "notKnown"),
				left: union([int(), nul()]),
				report: Report,
			}),
			union([ReviewRow, nul()]),
		),
		/**
		 * Right before the findings of `review` are sent, at `at`: tried again after a lost answer, the first time stays.
		 * Whether this is the first try: of an earlier one nobody knows whether it arrived, whatever becomes of this.
		 */
		sending: method(obj({ review: ReviewId, at: int() }), bool()),
		/** What became of that: the worker has them, or surely not. Of one nobody knows of nothing is said. */
		sent: method(obj({ review: ReviewId, arrived: bool() })),
		/** What was made for a run, or became of it: written also once the run is over, as it is there all the same. */
		made: method(
			obj({
				review: ReviewId,
				session: opt(str()),
				checkout: opt(oneOf("none", "there", "removed", "notKnown")),
			}),
		),
		/** The questions asked about `worker`, oldest first. */
		rulings: method(obj({ worker: WorkerId }), arr(Asked)),
		/** Writes down question `asked`: as over, where something decided it since. */
		ask: method(Asked),
		/** Ends the questions about `worker` that need an answer, but for request `but`. */
		endAsks: method(obj({ worker: WorkerId, but: str() })),
		/** What became of question `request`; when it was asked stays, and with it which is the newest. */
		rule: method(obj({ request: str(), say: oneOf("goOn", "stop", "none"), person: str() })),
		/** Forgets session `session`, removed for good, as an orchestrator and as a reviewer. Safe to repeat. */
		forget: method(obj({ session: SessionId })),
	},
});

const Reviewers = worktreesPlugin.table("reviewers", {
	version: 1,
	columns: {
		session: SessionId,
		setting: str<SettingId>(),
		grant: str<GrantId>(),
		person: PersonId,
		provider: str(),
		model: str(),
		thinking: str(),
		runs: int(),
		since: EpochMs,
	},
	key: ["session"],
});

/** `number`: 0 for the task, then as they were sent. */
const Tasks = worktreesPlugin.table("review-tasks", {
	version: 1,
	columns: {
		worker: str<WorkerId>(),
		number: int(),
		orchestrator: SessionId,
		call: str(),
		text: str(),
		known: bool(),
		whole: bool(),
	},
	key: ["worker", "number"],
	indexes: { by_orchestrator: ["orchestrator", "worker", "number"] },
});

const Runs = worktreesPlugin.table("reviews", {
	version: 1,
	columns: {
		review: str<ReviewId>(),
		setting: str<SettingId>(),
		orchestrator: SessionId,
		worker: str<WorkerId>(),
		about: str(),
		key: str(),
		round: int(),
		session: str(),
		provider: str(),
		model: str(),
		thinking: str(),
		repository: str(),
		path: str(),
		commit: str(),
		tree: str(),
		base: str(),
		task: str(),
		taskWhole: bool(),
		missing: json(arr(Missing), { version: 1 }),
		previous: str(),
		rules: json(arr(str()), { version: 1 }),
		state: str(),
		why: str(),
		detail: str(),
		open: int(),
		fewer: str(),
		sent: int(),
		/** -1: not known. */
		left: int(),
		failedChecks: int(),
		checkout: str(),
		startedAt: EpochMs,
		/** 0: it is under way. */
		endedAt: int(),
		grant: str<GrantId>(),
		project: WorkspaceId,
		machine: str(),
		toldAt: int(),
		reminded: bool(),
		sentAt: int(),
		trying: int(),
		given: json(union([Given, nul()]), { version: 1 }),
		report: json(Report, { version: 1 }),
	},
	key: ["review"],
	indexes: {
		by_orchestrator: ["orchestrator", "startedAt"],
		by_worker: ["worker", "startedAt"],
		by_about: ["about", "startedAt"],
		by_session: ["session", "startedAt"],
		by_setting: ["setting", "startedAt"],
	},
});

const Sessions = worktreesPlugin.table("reviewer-sessions", {
	version: 1,
	columns: { session: str(), review: str<ReviewId>(), repository: str(), folder: str(), path: str(), commit: str() },
	key: ["session"],
});

const Rulings = worktreesPlugin.table("review-rulings", {
	version: 1,
	columns: {
		request: str(),
		orchestrator: SessionId,
		worker: str<WorkerId>(),
		setting: str<SettingId>(),
		asked: str(),
		after: str<ReviewId>(),
		reason: str(),
		number: int(),
		say: str(),
		person: str(),
		at: EpochMs,
	},
	key: ["request"],
	indexes: { by_worker: ["worker", "at"], by_orchestrator: ["orchestrator", "request"] },
});

type StoredReport = { readonly report: Report };
type StoredRun = {
	readonly [name in Exclude<
		keyof ReviewLine,
		"model" | "left" | "endedAt" | "state" | "why" | "fewer" | "checkout"
	>]: ReviewLine[name];
} & {
	readonly provider: string;
	readonly model: string;
	readonly thinking: string;
	readonly left: number;
	readonly endedAt: number;
	readonly state: string;
	readonly why: string;
	readonly fewer: string;
	readonly checkout: string;
};

const choiceOf = ({ provider, model, thinking }: Record<"provider" | "model" | "thinking", string>): ModelChoice =>
	({ provider, model, thinking }) as ModelChoice;

/** A stored run as people see it. */
function lineOf(row: StoredRun): ReviewLine {
	return {
		review: row.review,
		setting: row.setting,
		orchestrator: row.orchestrator,
		worker: row.worker,
		key: row.key,
		round: row.round,
		session: row.session,
		model: choiceOf(row),
		repository: row.repository,
		path: row.path,
		commit: row.commit,
		tree: row.tree,
		base: row.base,
		task: row.task,
		taskWhole: row.taskWhole,
		missing: row.missing,
		previous: row.previous,
		rules: row.rules,
		state: row.state as ReviewState,
		why: row.why as NoVerdict,
		detail: row.detail,
		open: row.open,
		fewer: row.fewer as ReviewLine["fewer"],
		sent: row.sent,
		left: row.left < 0 ? null : row.left,
		failedChecks: row.failedChecks,
		checkout: row.checkout as ReviewLine["checkout"],
		startedAt: row.startedAt,
		endedAt: row.endedAt === 0 ? null : (row.endedAt as EpochMs),
	};
}

const LINE_READS = [
	"review",
	"setting",
	"orchestrator",
	"worker",
	"key",
	"round",
	"session",
	"provider",
	"model",
	"thinking",
	"repository",
	"path",
	"commit",
	"tree",
	"base",
	"task",
	"taskWhole",
	"missing",
	"previous",
	"rules",
	"state",
	"why",
	"detail",
	"open",
	"fewer",
	"sent",
	"left",
	"failedChecks",
	"checkout",
	"startedAt",
	"endedAt",
] as const;

const rowOf = (row: StoredRun & StoredReport & Omit<ReviewRow, "line" | "report">): ReviewRow => ({
	line: lineOf(row),
	report: row.report,
	grant: row.grant,
	project: row.project,
	machine: row.machine,
	about: row.about,
	toldAt: row.toldAt,
	reminded: row.reminded,
	sentAt: row.sentAt,
	trying: row.trying,
	given: row.given,
});

const ASKED_READS = [
	"request",
	"worker",
	"setting",
	"asked",
	"after",
	"reason",
	"number",
	"say",
	"person",
	"at",
] as const;

/** Run `row`, whole, as people see it. */
export const reviewOf = ({ line, report }: ReviewRow): Review => ({ ...line, ...report });

type Change = Partial<Omit<StoredRun, "review"> & StoredReport & Omit<ReviewRow, "line" | "report">>;

/** A run whose verdict was given by another model than its own, or from another place. */
const OTHER = {
	state: "void",
	why: "reviewerChanged",
	detail: "its verdict was given by another model, or from another place",
	given: null,
	get endedAt() {
		return epochNow();
	},
} as const;

/** Whether two choices are one model at one level of thinking. */
export const isModel = (one: ModelChoice, other: ModelChoice): boolean =>
	(["provider", "model", "thinking"] as const).every((name) => one[name] === other[name]);

/** Whether the reviewer that is on is still the one that was read: the same model in the same person's name. */
export const isSame = (now: Setting, read: Setting): boolean =>
	(["setting", "grant", "person"] as const).every((name) => now[name] === read[name]) &&
	isModel(now.model, read.model);

/** Whether a run is under way. */
export const isLive = ({ state }: Pick<ReviewLine, "state">): boolean => state === "making" || state === "reviewing";

/** The questions asked about `worker`, oldest first, and those of all workers of `orchestrator`. */
const asksOf = (worker: WorkerId) =>
	query(Rulings)
		.where((r) => eq(r.worker, worker))
		.orderBy((r) => r.at, "asc");
const asksUnder = (orchestrator: SessionId) => query(Rulings).where((r) => eq(r.orchestrator, orchestrator));

/** Serves `ReviewsStore` on `host`. */
export function serveReviewsStore(host: FacetHost<PiRoamPrincipal>): void {
	/** Whether what was removed while this did not run is dropped: once in each start is enough. */
	let isSwept = false;
	host.serve(ReviewsStore, (_params, self) => {
		const reviewers = self.table(Reviewers);
		const tasks = self.table(Tasks);
		const runs = self.table(Runs);
		const rulings = self.table(Rulings);
		const sessions = self.table(Sessions);
		type Tx = Parameters<Parameters<typeof self.tx>[0]>[0];
		/** Ends the questions of `asked` that need an answer, but for `but`: whatever is answered to them now changes nothing. */
		const endAsks = async (tx: Tx, asked: ReturnType<typeof asksOf>, but = ""): Promise<void> => {
			for await (const row of tx.rows(rulings, asked))
				if (row.say === "open" && row.request !== but) tx.put(rulings, { ...row, say: "none" });
		};
		/** Drops what is stored of session `session`, removed for good. */
		const forget = (session: SessionId, ctx: Context) =>
			self.tx(async (tx) => {
				if ((await tx.get(sessions, { session })) !== undefined) tx.delete(sessions, { session });
				if ((await tx.get(reviewers, { session })) !== undefined) tx.delete(reviewers, { session });
				for await (const { review } of tx.rows(runs, ofOrchestrator({ orchestrator: session })))
					tx.delete(runs, { review });
				const its = query(Tasks).where((t) => eq(t.orchestrator, session));
				for await (const { worker, number } of tx.rows(tasks, its)) tx.delete(tasks, { worker, number });
				for await (const { request } of tx.rows(rulings, asksUnder(session))) tx.delete(rulings, { request });
				return null;
			}, ctx);
		const things = self.get(Things, {});
		self.open(
			async (ctx) => {
				if (isSwept) return;
				const first =
					(find: (tx: Tx, last: SessionId) => Promise<string | undefined>): NextSession =>
					(last, own) =>
						self.tx((tx) => find(tx, last as SessionId), own);
				const finds = [
					first(async (tx, last) => {
						const next = query(Reviewers)
							.where((r) => gt(r.session, last))
							.orderBy((r) => r.session, "asc");
						return (await tx.page(reviewers, next, 1)).items[0]?.session;
					}),
					first(async (tx, last) => {
						const next = query(Sessions)
							.where((r) => gt(r.session, last))
							.orderBy((r) => r.session, "asc");
						return (await tx.page(sessions, next, 1)).items[0]?.session;
					}),
					first(async (tx, last) => {
						const next = query(Tasks)
							.where((r) => gt(r.orchestrator, last))
							.orderBy((r) => r.orchestrator, "asc");
						return (await tx.page(tasks, next, 1)).items[0]?.orchestrator;
					}),
					first(async (tx, last) => {
						const next = query(Runs)
							.where((r) => gt(r.orchestrator, last))
							.orderBy((r) => r.orchestrator, "asc");
						return (await tx.page(runs, next, 1)).items[0]?.orchestrator;
					}),
					first(async (tx, last) => {
						const next = query(Rulings)
							.where((r) => gt(r.orchestrator, last))
							.orderBy((r) => r.orchestrator, "asc");
						return (await tx.page(rulings, next, 1)).items[0]?.orchestrator;
					}),
				];
				await forgetRemoved(things, finds, forget, ctx);
				isSwept = true;
			},
			() => undefined,
		);
		const publicSetting = (row: {
			setting: SettingId;
			grant: GrantId;
			session: SessionId;
			person: PersonId;
			provider: string;
			model: string;
			thinking: string;
			runs: number;
			since: EpochMs;
		}): Setting => ({
			setting: row.setting,
			grant: row.grant,
			session: row.session,
			person: row.person,
			model: choiceOf(row),
			runs: row.runs,
			since: row.since,
		});
		const ofOrchestrator = ({ orchestrator }: { orchestrator: SessionId }) =>
			query(Runs)
				.where((r) => eq(r.orchestrator, orchestrator))
				.orderBy((r) => r.startedAt, "asc");
		const ofWorker = ({ about }: { about: string }) =>
			query(Runs)
				.where((r) => eq(r.about, about))
				.orderBy((r) => r.startedAt, "asc");
		const ofReviewer = ({ session }: { session: string }) =>
			query(Runs)
				.where((r) => eq(r.session, session))
				.orderBy((r) => r.startedAt, "asc");
		const taskOf = (worker: WorkerId) =>
			query(Tasks)
				.where((t) => eq(t.worker, worker))
				.orderBy((t) => t.number, "asc");
		const all = async (tx: Tx, of: ReturnType<typeof ofOrchestrator>): Promise<ReviewRow[]> => {
			const found: ReviewRow[] = [];
			for await (const row of tx.rows(runs, of)) found.push(rowOf(row as Parameters<typeof rowOf>[0]));
			return found;
		};
		const aboutWorker = (worker: WorkerId) =>
			query(Runs)
				.where((r) => eq(r.worker, worker))
				.orderBy((r) => r.startedAt, "asc");
		const runsAbout = (tx: Tx, worker: WorkerId) => all(tx, aboutWorker(worker));
		/** Ends the runs under way of `orchestrator` that `which` picks, as turned off; answers them. */
		const endRuns = async (
			tx: Tx,
			orchestrator: SessionId,
			which: (run: { readonly setting: SettingId; readonly grant: GrantId }) => boolean,
		): Promise<ReviewRow[]> => {
			const ended: ReviewRow[] = [];
			const off = { state: "failed", why: "turnedOff", detail: "", given: null, endedAt: epochNow() } as const;
			for await (const each of tx.rows(runs, ofOrchestrator({ orchestrator }))) {
				if (each.endedAt !== 0 || !which(each)) continue;
				const next = { ...each, ...off };
				tx.put(runs, next);
				ended.push(rowOf(next as Parameters<typeof rowOf>[0]));
			}
			return ended;
		};
		/** Changes run `review` while it is under way; `null`: it is over. */
		const change = (review: ReviewId, what: Change | ((row: StoredRun) => Change | null), ctx: Ctx) =>
			self.tx(async (tx) => {
				const row = await tx.get(runs, { review });
				if (row === undefined || row.endedAt !== 0) return null;
				const by = typeof what === "function" ? what(row as StoredRun) : what;
				if (by === null) return null;
				// Whoever says it is approved: not where the reviewer did not get everything.
				const state = heldTo((by.state ?? row.state) as ReviewState, row.missing);
				const next = { ...row, ...by, state };
				tx.put(runs, next as typeof row);
				return rowOf(next as Parameters<typeof rowOf>[0]);
			}, ctx);
		return {
			settings: self.queries(
				reviewers,
				{
					map: publicSetting,
					reads: ["session", "setting", "grant", "person", "provider", "model", "thinking", "runs", "since"],
				},
				{
					ofSession: ({ session }: { session: SessionId }) =>
						query(Reviewers).where((r) => eq(r.session, session)),
				},
			),
			lines: self.queries(
				runs,
				{ map: (row) => lineOf(row as StoredRun), reads: [...LINE_READS] },
				{ ofOrchestrator, ofWorker, ofReviewer },
			),
			questions: self.queries(
				rulings,
				{
					map: ({ orchestrator: _orchestrator, ...row }) => row as AskedRow,
					reads: [...ASKED_READS, "orchestrator"],
				},
				{
					open: ({ orchestrator }: { orchestrator: SessionId }) =>
						query(Rulings).where((r) => and(eq(r.orchestrator, orchestrator), eq(r.say, "open"))),
				},
			),
			setting: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(reviewers, { session });
					return row === undefined ? null : publicSetting(row);
				}, ctx),
			turnOn: ({ model, ...rest }, ctx) =>
				self.tx(async (tx) => {
					const before = await tx.get(reviewers, { session: rest.session });
					if (before?.setting !== rest.setting) await endAsks(tx, asksUnder(rest.session));
					tx.put(reviewers, { ...rest, provider: model.provider, model: model.model, thinking: model.thinking });
					return endRuns(tx, rest.session, (run) => run.setting !== rest.setting);
				}, ctx),
			turnOff: ({ session, grant }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(reviewers, { session });
					if (row !== undefined && (grant === undefined || row.grant === grant)) {
						tx.delete(reviewers, { session });
						await endAsks(tx, asksUnder(session));
					}
					return endRuns(tx, session, (run) => grant === undefined || run.grant === grant);
				}, ctx),
			note: ({ worker, orchestrator, part }, ctx) =>
				self.tx(async (tx) => {
					let newest = -1;
					for await (const row of tx.rows(tasks, taskOf(worker))) {
						if (row.call === part.call) return false;
						newest = row.number;
					}
					// A task noted after a message of it: it still comes first.
					const number = part.call === "" ? 0 : Math.max(newest, 0) + 1;
					tx.put(tasks, { worker, number, orchestrator, ...part });
					return true;
				}, ctx),
			unnote: ({ worker, call }, ctx) =>
				self.tx(async (tx) => {
					for await (const row of tx.rows(tasks, taskOf(worker)))
						if (row.call === call) tx.delete(tasks, { worker, number: row.number });
					return null;
				}, ctx),
			task: ({ worker }, ctx) =>
				self.tx(async (tx) => {
					const found: TaskPart[] = [];
					for await (const { call, text, known, whole } of tx.rows(tasks, taskOf(worker)))
						found.push({ call, text, known, whole });
					return found;
				}, ctx),
			runs: ({ worker }, ctx) => self.tx((tx) => all(tx, aboutWorker(worker)), ctx),
			live: ({ orchestrator }, ctx) =>
				self.tx(
					async (tx) => (await all(tx, ofOrchestrator({ orchestrator }))).filter(({ line }) => isLive(line)),
					ctx,
				),
			used: ({ setting }, ctx) =>
				self.tx(async (tx) => {
					let count = 0;
					const its = query(Runs).where((r) => eq(r.setting, setting));
					for await (const _row of tx.rows(runs, its)) count++;
					return count;
				}, ctx),
			one: ({ review }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(runs, { review });
					return row === undefined ? null : rowOf(row as Parameters<typeof rowOf>[0]);
				}, ctx),
			held: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const made = await tx.get(sessions, { session });
					if (made === undefined) return null;
					const { session: _session, ...of } = made;
					// Its run gone with its orchestrator, it is over.
					const run = await tx.get(runs, { review: made.review });
					return {
						...of,
						model: run === undefined ? null : choiceOf(run),
						machine: run?.machine ?? "",
						over: run?.endedAt !== 0,
					};
				}, ctx),
			doneBy: ({ session }, ctx) =>
				self.tx(
					async (tx) => (session === "" ? null : ((await all(tx, ofReviewer({ session }))).at(-1) ?? null)),
					ctx,
				),
			begin: ({ setting, subject, folder, ...rest }, ctx) =>
				self.tx(async (tx) => {
					const now = await tx.get(reviewers, { session: setting.session });
					if (now === undefined || !isSame(publicSetting(now), setting)) return null;
					let used = 0;
					const its = query(Runs).where((r) => eq(r.setting, setting.setting));
					for await (const _row of tx.rows(runs, its)) used++;
					if (used >= now.runs) return null;
					for (const { line } of await runsAbout(tx, rest.worker)) if (isLive(line)) return null;
					const review = uuidv7() as ReviewId;
					const row = {
						...rest,
						...subject,
						review,
						setting: setting.setting,
						orchestrator: setting.session,
						grant: setting.grant,
						session: "",
						provider: setting.model.provider,
						model: setting.model.model,
						thinking: setting.model.thinking,
						path: `${folder}/review-${review}`,
						state: "making",
						why: "none",
						detail: "",
						fewer: "notKnown",
						sent: 0,
						left: -1,
						failedChecks: 0,
						checkout: "none",
						startedAt: epochNow(),
						endedAt: 0,
						toldAt: 0,
						reminded: false,
						sentAt: 0,
						trying: 0,
						report: NO_REPORT,
					};
					tx.put(runs, row);
					await endAsks(tx, asksOf(rest.worker));
					return rowOf(row as Parameters<typeof rowOf>[0]);
				}, ctx),
			advance: ({ review, ...known }, ctx) => change(review, known, ctx),
			end: ({ review, state, why, detail }, ctx) =>
				change(review, { state, why, detail: detail.slice(0, 1000), given: null, endedAt: epochNow() }, ctx),
			judge: ({ review, state, left, by, at, ...rest }, ctx) =>
				change(
					review,
					(row) => {
						// Whatever was said to its session, it was not the assignment: nothing is kept.
						if (row.state !== "reviewing") return null;
						if (!isModel(choiceOf(row), by) || parentOf(row.path) !== at) return OTHER;
						return {
							...rest,
							state,
							left: left ?? -1,
							failedChecks: failedIn(rest.report.checks),
							given: null,
							endedAt: epochNow(),
							...(state === "failed" ? { why: "couldNot", detail: rest.report.summary.slice(0, 1000) } : {}),
						};
					},
					ctx,
				),
			sending: ({ review, at }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(runs, { review });
					if (row === undefined || row.trying === row.sent + 1) return false;
					tx.put(runs, { ...row, trying: row.sent + 1, sentAt: at });
					return true;
				}, ctx),
			sent: ({ review, arrived }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(runs, { review });
					if (row !== undefined) tx.put(runs, { ...row, trying: 0, sent: row.sent + (arrived ? 1 : 0) });
					return null;
				}, ctx),
			made: ({ review, ...known }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(runs, { review });
					if (row === undefined) return null;
					tx.put(runs, { ...row, ...known });
					const { repository, path, commit } = row;
					if (known.session !== undefined)
						tx.put(sessions, {
							session: known.session,
							review,
							repository,
							// As the disk spells it, which its session stands in.
							folder: parentOf(path),
							path,
							commit,
						});
					return null;
				}, ctx),
			rulings: ({ worker }, ctx) =>
				self.tx(async (tx) => {
					const found: AskedRow[] = [];
					for await (const { orchestrator: _orchestrator, ...row } of tx.rows(rulings, asksOf(worker)))
						found.push(row as AskedRow);
					return found;
				}, ctx),
			ask: (asked, ctx) =>
				self.tx(async (tx) => {
					const run = await tx.get(runs, { review: asked.after });
					// The same question asked again keeps what is known of it.
					if (run === undefined || (await tx.get(rulings, { request: asked.request })) !== undefined) return null;
					const on = await tx.get(reviewers, { session: run.orchestrator });
					const all = await runsAbout(tx, asked.worker);
					const later = all.slice(all.findIndex(({ line }) => line.review === asked.after) + 1);
					// Written down only after something decided it: turned off, given anew, or the next round.
					const over =
						on?.setting !== asked.setting || later.some(({ line }) => isLive(line) || isJudged(line.state));
					const say = over && asked.say === "open" ? "none" : asked.say;
					tx.put(rulings, { ...asked, say, orchestrator: run.orchestrator });
					return null;
				}, ctx),
			endAsks: ({ worker, but }, ctx) =>
				self.tx(async (tx) => {
					await endAsks(tx, asksOf(worker), but);
					return null;
				}, ctx),
			rule: ({ request, ...said }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(rulings, { request });
					if (row?.say === "open") tx.put(rulings, { ...row, ...said });
					return null;
				}, ctx),
			forget: ({ session }, ctx) => forget(session, ctx),
		};
	});
}

/** Whether worker `row` is where its orchestrator left it, right below the project: archived, removed or moved it is not. */
export const isPlaced = async (row: Pick<WorkerRow, "session" | "project">, root: Ctx<PiRoamPrincipal>) =>
	row.session !== "" && (await sessionNow(row.session, root))?.parent === row.project;

/**
 * Whether question `asked` about worker `row` still needs an answer. Everyone who shows or counts one asks this: that it
 * is open in the Inbox does not say so.
 */
export const stillAsked = async (
	asked: Pick<AskedRow, "say">,
	row: Pick<WorkerRow, "session" | "project">,
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> => asked.say === "open" && (await isPlaced(row, root));

/** The reviewer that is on under `role`, or none: one of an earlier giving of the role is none. */
export async function settingOf(
	role: Pick<Role, "session" | "grant">,
	root: Ctx<PiRoamPrincipal>,
): Promise<Setting | null> {
	const setting = await (await root.get(ReviewsStore, {})).setting({ session: role.session }, root);
	return setting?.grant === role.grant ? setting : null;
}

/**
 * Notes what `worker` is asked under `role`; `whole`: nothing before it is unknown. While no reviewer is on, only that
 * something was asked, and only of a worker something is noted of already. Whether it was noted now, and not before.
 */
export async function noteTask(
	role: Pick<Role, "session" | "grant">,
	worker: WorkerId,
	{ call, text, whole }: { readonly call: string; readonly text: string; readonly whole: boolean },
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const store = await root.get(ReviewsStore, {});
	const on = (await settingOf(role, root)) !== null;
	// The task itself can be told later: `start` with the same key brings it again.
	if (!on && (call === "" || (await store.task({ worker }, root)).length === 0)) return false;
	const part = on ? { call, text, known: true, whole } : { call, text: "", known: false, whole: false };
	return store.note({ worker, orchestrator: role.session, part }, root);
}
