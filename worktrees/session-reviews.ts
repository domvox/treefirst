// `SessionReviews { session }` on the server: who may ask what of the Reviewer, and what happens next. A person turns it
// on in an orchestrator's session; its agents ask for a review of one of their own workers; a session of its own on the
// person's model judges one exact commit, in a checkout above which it stands, and hands its verdict in here.
//
// `ask` decides by what is stored and what git says, never by what an agent claims (`review-rules.ts`), one decision of an
// orchestrator after the other. A start goes in this order, each step only after the one before is written down:
//   1. everything it stands on, and the worker's commit, its files, its base and its task as they are now;
//   2. the run's row, with all it is of and is given (`review-subject.ts`), which nothing after it reads anew: from here
//      on it counts against the person's limit, whatever becomes of it;
//   3. the checkout, looked at whole once git made it;
//   4. the session, in the name of the person who turned the reviewer on, in the folder above the checkout, where nothing
//      the commit brings reaches its prompt;
//   5. that session's own process says that its gate holds it to this very review (`ReviewGate`);
//   6. everything it stands on once more, and only then the assignment, by its id.
// One cut off after its session is known goes on at 5; before that nobody knows whether there is one, so it is over, and a
// second is never made for it. Turned off, or with the role gone, every run ends in the store first (`review-end.ts`).
//
// A verdict (`submit`) is held to itself, to the files and lines git has, and last of all to the checkout: not the commit
// any more, it is void. Nothing here merges, pushes or opens anything, and no verdict keeps a person from doing so.

import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Context,
	epochNow,
	type FacetHost,
	forbidden,
	invalid,
	isChordError,
	type PersonId,
	type PiRoamPrincipal,
	Question,
	type Reference,
	type SessionId,
	sessionOf,
	until,
	uuidv7,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { InputAuthor, Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	callerOfPrincipal,
	type ExecutionEnv,
	makeWorkspace,
	RequestOutcomeOf,
	raiseAsServer,
	ServerRuntime,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import { listOffers } from "@earendil-works/pi-roam/v1/server/providers";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { Jobs } from "./jobs.ts";
import { mayUse, type Reaching, reachedFor } from "./machine.ts";
import { messages } from "./messages.ts";
import { parentOf } from "./names.ts";
import { mayMakeIn, sessionNow } from "./places.ts";
import { worktreesPlugin } from "./plugin.ts";
import {
	type Checkout,
	changedBetween,
	folderFor,
	foundAt,
	fullLook,
	instructionsAbove,
	instructs,
	isSparse,
	makeCheckout,
	placed,
	removeCheckout,
	rulesAt,
	type Work as Worktree,
	workOf,
} from "./review-checkout.ts";
import { endReviews, stopReviewer } from "./review-end.ts";
import { isClear, isJudged, judged, knownOf, markOf, next, type Ruled, type Run } from "./review-rules.ts";
import {
	assignmentOf,
	type Given,
	givenOf,
	heardPart,
	sentOf,
	type Task,
	taskFrom,
	taskIsWhole,
} from "./review-subject.ts";
import { type Asked, forWorker, isAsked, missingWords, question, REMINDER, ruledBy, STOP } from "./review-task.ts";
import {
	type AskAnswer,
	type DiscardAnswer,
	type Earlier,
	MAX_AT_ONCE,
	type Missing,
	type NoVerdict,
	ReviewGate,
	type ReviewGateAnswer,
	type ReviewId,
	type ReviewMark,
	RUN_MINUTES,
	SessionReviews,
	type Setting,
	type SettingAnswer,
	type SettingId,
	type SubmitAnswer,
	type Verdict,
} from "./reviewer-contract.ts";
import {
	type AskedRow,
	isLive,
	isModel,
	isPlaced,
	isSame,
	type ReviewRow,
	ReviewsStore,
	reviewOf,
	settingOf,
	stillAsked,
} from "./reviews-store.ts";
import { givenModel, type Host, isWorking, mainLocation, mainModel, ticksOn } from "./session.ts";
import {
	authority,
	deliver,
	type Going,
	type Granted,
	goingUnder,
	isOurs,
	type No,
	no,
	ownOf,
	pause,
	type Root,
	STOPPED,
	sends,
	toldTo,
	type Work,
	workerFor,
	workerModel,
} from "./session-workers.ts";
import { admitPresent, wordsOf } from "./session-worktree.ts";
import { WorktreeStore } from "./store.ts";
import { type WorkerRow, WorkersStore } from "./workers-store.ts";

/** How long a session's process may take to start and answer, and how long a reviewer's gate may say no at first. */
const PROCESS_MS = 60_000;
const SETTLE_MS = 10_000;

/** How often a review is looked at while its orchestrator waits. */
const POLL_MS = 1_000;

/** How long a reviewer that is not at work, and said nothing since it was told, is given to begin. */
const QUIET_MS = 60_000;

/** How many of a session's newest entries are looked at for its answers. */
const ENTRIES = 100;

/** How many open questions of an orchestrator are waited for: one per worker at most. */
const QUESTIONS = 100;

/** How long the worktrees of all workers may take to be read for a person who looks. */
const MARKS_MS = 30_000;

/** How long a list of models may take to come. */
const MODELS_MS = 30_000;

/** The lock of a reviewer being turned on or off in the store. */
const writing = (session: SessionId) => `reviewer written\n${session}`;

/** What the calls work with. */
type Reviewing = Work & { readonly reviews: Reference<typeof ReviewsStore> };

/** Who writes to reviewers, and brings their findings to workers: this plugin, never a person or an agent. */
const AUTHOR: InputAuthor = { kind: "plugin", plugin: worktreesPlugin.name, name: "Worktrees" } as InputAuthor;

const OFF =
	"no reviewer is turned on for this session. A person turns it on in its Worktree pane; don't work around it";
const CHANGED = "a person changed the reviewer meanwhile, so nothing was started: ask again";
/** Why a run under way ends whose row does not say what it was given: nothing could be held to it. */
const UNGIVEN = "what it was given is not known any more";
const UNSURE = "ask for the review again: it gets them once";

/** What each run without a verdict says to its person beside the reason. */
const LOST: Readonly<Record<Exclude<NoVerdict, "none">, string>> = {
	checkoutChanged: "its checkout was changed",
	reviewerChanged: "the reviewer's model or place was changed",
	couldNot: "the reviewer could not judge",
	saidNothing: "the reviewer stopped without a verdict",
	tooLong: "it took too long",
	agentFailed: "the reviewer's model failed",
	modelGone: "the reviewer's model is not offered any more",
	sessionGone: "its session was not made, or is gone",
	workerGone: "the worker was archived, removed or moved",
	notHeld: "the reviewer was not held to its checkout",
	machineLost: "the machine was lost",
	cutOff: "its start was cut off",
	turnedOff: "it was turned off",
};

/** Serves `SessionReviews` on `host`, its work in flight in `jobs`. */
export function serveSessionReviews(host: FacetHost<PiRoamPrincipal>, jobs: Jobs): void {
	/** How often each session's reviewer was turned off: one being turned on meanwhile sees that it was. */
	const offs = new Map<SessionId, number>();
	/** When each worker was last touched as it was held against its notes: untouched since, it was told nothing more. */
	const heardAt = new Map<WorkerRow["worker"], number>();
	host.serve(
		SessionReviews,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const reviews = self.get(ReviewsStore, {});
			const runtime = self.registry(ServerRuntime);
			const reaching: Reaching = { things: self.get(Things, {}), keep: self.registry(MachineConnections).value };
			const [store, worktrees] = [self.get(WorkersStore, {}), self.get(WorktreeStore, {})];
			const work = (): Reviewing => ({
				session,
				reaching,
				store,
				worktrees,
				reviews,
				host: runtime.value.host,
				jobs,
			});
			/** `act` as the server, to its end whoever waits, with holds of its own. */
			const toItsEnd = <T>(act: (work: Reviewing, root: Root) => Promise<T>): Promise<T> => {
				const now = work();
				return now.host.root(async (root) => {
					const own = {
						...now,
						reaching: { things: await root.get(Things, {}), keep: now.reaching.keep },
						store: await root.get(WorkersStore, {}),
						worktrees: await root.get(WorktreeStore, {}),
						reviews: await root.get(ReviewsStore, {}),
					};
					return act(own, root);
				}, BACKGROUND_CONTEXT);
			};
			/**
			 * What `act` answers, for a caller that may go at any moment: a reviewer's gate as its agent is stopped, a page as
			 * it is closed. Only the waiting ends with the caller; what the store has begun is never cut off, which the
			 * server would have to report as work that was lost.
			 */
			const answerTo = <T>(ctx: Context, act: (work: Reviewing, root: Root) => Promise<T>): Promise<T> =>
				awaitWithContext(toItsEnd(act), ctx);
			/** Refused unless a person who may configure this session's agents asks. */
			const person = async (ctx: Context): Promise<PersonId> => {
				if (caller.kind !== "person")
					throw forbidden("worktrees: a person does this, in the Worktree pane", {
						message: messages.message("personOnlyReviewer"),
					});
				if (!(await ticksOn(work().host, session, caller, ctx)).includes("configure"))
					throw forbidden("worktrees: no Configure on the session's agents", {
						message: messages.message("needsConfigure"),
					});
				return caller.person;
			};
			const ownAgents = () => {
				if (caller.kind !== "agent" || caller.session !== session)
					throw forbidden("worktrees: only a session's own agents ask for reviews or hand one in", {
						message: messages.message("agentsOnlyReviews"),
					});
			};
			/** Run `review`, when it is one of this session's. */
			const its = async (review: ReviewId, ctx: Context): Promise<ReviewRow | null> => {
				const row = await answerTo(ctx, (own, root) => own.reviews.one({ review }, root));
				if (row === null) return null;
				const { orchestrator, session: reviewer } = row.line;
				return [orchestrator as string, row.about, reviewer].includes(session) ? row : null;
			};
			const questions = self.liveQuery(reviews.questions.open, { orchestrator: session }, { first: QUESTIONS });
			// Answered in the Inbox: written down at once, not only as somebody asks how it stands.
			self.onLive(async (ctx) => {
				for (;;) {
					const page = await until(questions, () => true, ctx);
					const over = new AbortController();
					const bound = withAbortSignal(over.signal, ctx);
					try {
						const answers = page.rows.map(({ request }) =>
							work().host.root((root) => outcomeOf(request, true, root), bound),
						);
						await Promise.race([until(questions, (now) => now !== page, bound), ...answers]);
					} finally {
						over.abort();
					}
					// Read again, one that was answered is no open one any more.
					const of = new Set(page.rows.map(({ worker }) => worker));
					if (of.size > 0) await answerTo(ctx, (own, root) => settledFor(own, of, root));
				}
			});
			return {
				questions: self.derive([questions], ([{ rows }]) => rows.length),
				setting: self.list("setting", [[reviews.settings.ofSession, { session }]]).value,
				asked: self.list("asked", [[reviews.lines.ofOrchestrator, { orchestrator: session }]]).value,
				about: self.list("about", [[reviews.lines.ofWorker, { about: session }]]).value,
				does: self.list("does", [[reviews.lines.ofReviewer, { session }]]).value,
				setReviewer: async ({ on }, ctx) => {
					const before = offs.get(session);
					const by = await person(ctx);
					if (on !== null) {
						const overtaken = () => offs.get(session) !== before;
						const giving = jobs.lock(`reviewer of\n${session}`, () =>
							toItsEnd((own, root) => turnOn(own, by, on, overtaken, root)),
						);
						return awaitWithContext(giving, ctx);
					}
					offs.set(session, (offs.get(session) ?? 0) + 1);
					// Behind one being written at this moment, which else would come after it.
					const off = jobs.lock(writing(session), () =>
						toItsEnd((own, root) => endReviews(own.host, session, undefined, root)),
					);
					await awaitWithContext(off, ctx);
					// Behind what is being sent at this moment: nothing goes out once this answered.
					await awaitWithContext(
						jobs.lock(sends(session), async () => undefined),
						ctx,
					);
					return { kind: "off" };
				},
				ask: async ({ key, waitSeconds }, ctx) => {
					ownAgents();
					const deadline = Date.now() + waitSeconds * 1000;
					for (;;) {
						const deciding = jobs.lock(`reviews\n${session}`, () =>
							toItsEnd((own, root) => decide(own, key, ctx.abortSignal, root)),
						);
						const answer = await awaitWithContext(deciding, ctx);
						if (answer.kind !== "reviewing" || Date.now() >= deadline) return answer;
						await pause(POLL_MS, ctx);
					}
				},
				submit: async (verdict, ctx) => {
					ownAgents();
					const judging = jobs.lock(`verdict\n${session}`, () =>
						toItsEnd((own, root) => submit(own, verdict, root)),
					);
					return awaitWithContext(judging, ctx);
				},
				strayed: async ({ why }, ctx) => {
					ownAgents();
					await answerTo(ctx, async (own, root) => {
						const run = await own.reviews.doneBy({ session }, root);
						if (run !== null && isLive(run.line)) await halted(own, run, "reviewerChanged", why, root);
					});
					return null;
				},
				held: (_args, ctx) => answerTo(ctx, (own, root) => own.reviews.held({ session }, root)),
				workerModel: async (_args, ctx) => {
					try {
						return await answerTo(ctx, async (own, root) => {
							const role = await own.store.role({ session }, root);
							return role === null ? null : workerModel(own, role.project, root);
						});
					} catch {
						ctx.abortSignal?.throwIfAborted();
						return null;
					}
				},
				report: async ({ review }, ctx) => {
					const row = await its(review, ctx);
					return row === null ? null : reviewOf(row);
				},
				marks: (_args, ctx) => answerTo(ctx, (own, root) => marks(own, caller, heardAt, ctx.abortSignal, root)),
				discard: async ({ review }, ctx) => {
					await person(ctx);
					const row = await its(review, ctx);
					if (row === null || caller.kind !== "person")
						return { kind: "kept", detail: "it is no review of this session" };
					const removing = toItsEnd((own, root) => discard(own, row, caller.person, root));
					return awaitWithContext(removing, ctx);
				},
			};
		},
		{ admit: admitPresent },
	);
}

/** Whether new sessions of `project` are offered `model`; `undefined`: that can't be told now. */
async function offers(host: Host, project: WorkspaceId, model: ModelChoice, root: Root): Promise<boolean | undefined> {
	try {
		return await host.root(
			async (ctx) => listOffers(await ctx.get(SessionModels, { workspace: project, agents: "new" }), model, ctx),
			withAbortSignal(AbortSignal.timeout(MODELS_MS), root),
		);
	} catch {
		root.abortSignal?.throwIfAborted();
		return undefined;
	}
}

/** Turns the reviewer on for person `person`, or changes it: theirs under the same role keeps what it used. */
async function turnOn(
	work: Reviewing,
	person: PersonId,
	{ model, runs }: { readonly model: ModelChoice; readonly runs: number },
	overtaken: () => boolean,
	root: Root,
): Promise<SettingAnswer> {
	const { session, reviews, store } = work;
	const refused = (reason: Extract<SettingAnswer, { kind: "refused" }>["reason"]): SettingAnswer => ({
		kind: "refused",
		reason,
	});
	const granted = await authority(work, root);
	if ("why" in granted) return refused("noRole");
	const { role } = granted;
	if (!(await personStands(work, person, role, root))) return refused("noRole");
	if ((await offers(work.host, role.project, model, root)) !== true) return refused("notOffered");
	// What can't be told now, each start asks again.
	const sparse = await reached(work, role.machine, root)
		.then((env) => isSparse(env, role.repository, root))
		.catch(() => undefined);
	if (sparse === true)
		throw invalid("args", "worktrees: no reviews in a repository with a sparse checkout", {
			message: messages.message("sparseReviewer"),
		});
	const before = await settingOf(role, root);
	const same = before?.person === person ? before : { setting: uuidv7() as SettingId, since: epochNow() };
	const setting: Setting = {
		setting: same.setting,
		since: same.since,
		grant: role.grant,
		session,
		person,
		model,
		runs,
	};
	return work.jobs.lock(writing(session), async () => {
		if (overtaken() || (await store.role({ session }, root))?.grant !== role.grant) return refused("overtaken");
		// Those under way of another person are in that person's name: they end as if that one had turned it off.
		for (const { line } of await reviews.turnOn(setting, root)) stopReviewer(work.host, line.session);
		if ((await store.role({ session }, root))?.grant === role.grant) return { kind: "on", setting };
		// The role went while that was written: it stays off.
		await endReviews(work.host, session, undefined, root);
		return refused("overtaken");
	});
}

/** Whether person `person` may still do all a reviewer in their name needs, beside what the role itself stands on. */
async function personStands(
	{ session, reaching, host }: Reviewing,
	person: PersonId,
	{ project, machine }: Granted["role"],
	root: Root,
): Promise<boolean> {
	const caller = { kind: "person", person } as const;
	if (!(await ticksOn(host, session, caller, root)).includes("configure")) return false;
	if (!(await mayMakeIn(reaching.things, project, person, root))) return false;
	const place = { workspace: session, machine: machine as MachineId };
	return (await placeReachNow(reaching.things, place, caller, root)).kind === "use";
}

/** Whether a call under `granted` and `setting` may go on now: the role, the reviewer and its person's rights. */
const goingWith =
	(work: Reviewing, granted: Granted, setting: Setting, signal: AbortSignal | undefined): Going =>
	async (root) => {
		const stopped = await goingUnder(work, granted, signal)(root);
		if (stopped !== undefined) return stopped;
		if (!(await personStands(work, setting.person, granted.role, root)))
			return no("the person who turned the reviewer on may no longer make its sessions here");
		const now = await settingOf(granted.role, root);
		if (now === null) return no(OFF);
		return isSame(now, setting) ? undefined : no(CHANGED);
	};

/**
 * Writes down that worker `row` was told something nobody wrote down: by a version of this plugin that writes nothing down,
 * by a person, or by another session's agent. What its own conversation has is held against what is noted, so that no
 * version, and no switch, can hide a word. Rejects when its process can't say. Nothing is on its way to it meanwhile.
 */
async function noteHeard(work: Reviewing, row: WorkerRow, root: Root): Promise<void> {
	const { worker, orchestrator } = row;
	await work.jobs.lock(toldTo(worker), () =>
		work.host.root(
			async (ctx) => {
				const noted = await work.reviews.task({ worker }, ctx);
				const gate = await ctx.get(ReviewGate, { session: row.session as SessionId });
				for (const entry of await gate.heard({ by: orchestrator, ...sentOf(noted) }, ctx)) {
					await work.reviews.note({ worker, orchestrator, part: heardPart(entry) }, ctx);
				}
			},
			withAbortSignal(AbortSignal.timeout(PROCESS_MS), root),
		),
	);
}

/** What worker `row` is asked now, as it was noted: for a new run, and to hold a finished one against. No run reads it. */
const taskOf = async (work: Reviewing, row: WorkerRow, root: Root): Promise<Task> =>
	taskFrom(row.digest, await work.reviews.task({ worker: row.worker }, root));

const runOf = ({ line }: ReviewRow): Run => line;
const roundsOf = (rows: readonly ReviewRow[]) =>
	rows.map(({ line, report }) => ({ ...report, commit: line.commit, state: line.state }));

/** The questions of turning on `setting`: what was asked for another says nothing, and spends nothing, of this one. */
const askedFor = (asked: readonly AskedRow[], setting: SettingId | undefined) =>
	asked.filter((each) => each.setting === setting);

/** What the owner ruled, of the questions `asked` about a worker. */
const rulings = (asked: readonly AskedRow[]): readonly Ruled[] =>
	asked.flatMap(({ after, reason, say }) => (say === "goOn" || say === "stop" ? [{ after, reason, say }] : []));

/** What `ask` comes to now for the worker of task `key` (see the file's head): one step further at most. */
async function decide(work: Reviewing, key: string, signal: AbortSignal | undefined, root: Root): Promise<AskAnswer> {
	const { reviews } = work;
	const found = await workerFor(work, key, root);
	if ("why" in found) return found;
	const { granted, row } = found;
	const setting = await settingOf(granted.role, root);
	if (setting === null) return no(OFF);
	const going = goingWith(work, granted, setting, signal);
	const stopped = await going(root);
	if (stopped !== undefined) return stopped;
	await endLost(work, root);
	if (!row.started) return no(`the worker of ${key} has not got its task yet: start it again with the same key`);
	if (!(await isOurs(work, row, root))) {
		// Where it was left, but in another worktree: its run is of nothing any more, either.
		for (const run of await reviews.live({ orchestrator: work.session }, root))
			if (run.line.worker === row.worker) await halted(work, run, "workerGone", "", root);
		await reviews.endAsks({ worker: row.worker, but: "" }, root);
		return no(`the worker of ${key} was archived, removed or moved by a person, or its worktree was replaced`);
	}
	const { worker } = row;
	let rows = await reviews.runs({ worker }, root);
	const last = rows.at(-1);
	if (last !== undefined && isLive(last.line)) {
		const now = await followed(work, granted, setting, row, last, going, root);
		if (isLive(now.line)) return { kind: "reviewing", review: now.line };
		rows = await reviews.runs({ worker }, root);
	}
	const at = await standsAt(work, granted, row, root);
	if (at.kind === "no") return no(`the worker of ${key} can't be reviewed now: ${at.why}`);
	try {
		await noteHeard(work, row, root);
	} catch {
		root.abortSignal?.throwIfAborted();
		return no(`what the worker of ${key} was told can't be read now: ask again`);
	}
	const task = await taskOf(work, row, root);
	const newest = rows.findLast(({ line }) => line.state === "changes");
	const facts = {
		commit: at.commit,
		tree: at.tree,
		base: at.base,
		task: task.digest,
		ended: newest === undefined || newest.sentAt === 0 || (await endedSince(work, row, newest.sentAt, root)),
	};
	// Read last: what is answered while git is asked still counts.
	const asked = askedFor(await settled(work, row, root), setting.setting);
	const then = next(rows.map(runOf), rulings(asked), facts);
	const after = then.kind === "owner" && then.reason === "noVerdict" ? rows.at(-1) : newest;
	const its = ({ say, reason, after: of }: AskedRow) =>
		say === "open" && then.kind === "owner" && reason === then.reason && of === after?.line.review;
	// It went on, or is stopped: no other question needs an answer. At work with the same files it may still change nothing.
	if (then.kind !== "fixing" || newest?.line.tree !== at.tree)
		await reviews.endAsks({ worker, but: asked.findLast(its)?.request ?? "" }, root);
	switch (then.kind) {
		case "running":
			return { kind: "reviewing", review: rows.at(-1)!.line };
		case "approved":
		case "incomplete": {
			const dirty = unfinished(key, at);
			const review = rows.at(-1)!.line;
			if (dirty !== undefined) return dirty;
			// Git was read since all this was asked: told only to whom it may still be told.
			const still = await going(root);
			if (still !== undefined) return still;
			if (then.kind === "approved") return { kind: "approved", review };
			return { kind: "incomplete", review, why: missingWords(review.missing) };
		}
		case "stopped":
			return { kind: "stopped" };
		case "fixing":
			return { kind: "changes", review: newest!.line, sure: true };
		case "send":
			return sendFindings(work, granted, row, rows, newest!, going, signal, root);
		case "owner": {
			if (!isAsked(then.reason)) return { kind: "owner", reason: then.reason, asked: false, why: "" };
			return askOwner(work, { row, rows, asked, after: after!, setting }, then.reason, root);
		}
		case "start":
			return startRun(work, { granted, setting, row, rows, at, task, round: then.round }, going, signal, root);
	}
}

/** Why a worktree at `at` is not what a commit of it is: words for the orchestrator, or `undefined`. */
const unfinished = (key: string, { uncommitted, underWay }: Worktree): No | undefined =>
	uncommitted > 0
		? no(`the worker of ${key} left ${uncommitted} files uncommitted: have it commit or remove them first`)
		: underWay === ""
			? undefined
			: no(`${underWay} is under way in the worktree of ${key}: have its worker finish it first`);

/** Where worker `row`'s worktree is now, read with the orchestrator's own access to the machine. */
async function standsAt(
	work: Reviewing,
	{ role }: Granted,
	row: WorkerRow,
	root: Root,
): Promise<Worktree | { readonly kind: "no"; readonly why: string }> {
	try {
		const own = await ownOf(work, row, root);
		if (own === undefined) return { kind: "no", why: "the worktree made for it is not known any more" };
		return await workOf(await reached(work, role.machine, root), own, root);
	} catch {
		root.abortSignal?.throwIfAborted();
		return { kind: "no", why: "its worktree can't be read now" };
	}
}

/** `machine` as the server reaches it for the agents of `work`'s session. */
const reached = ({ session, reaching }: Work, machine: string, root: Root): Promise<ExecutionEnv> =>
	reachedFor(reaching, session, machine as MachineId, { kind: "agent", session }, root);

/** Whether session `session`'s agent works now, and what it answered lately; its process may start for it. */
function answersOf(work: Work, session: string, root: Root) {
	const bound = withAbortSignal(AbortSignal.timeout(PROCESS_MS), root);
	return work.host.root(
		async (ctx) =>
			(await ctx.get(SessionControl, { session: session as SessionId })).answer({ entries: ENTRIES }, ctx),
		bound,
	);
}

/**
 * Whether worker `row` ended a run after `sentAt`, when it was sent the findings. An answer to them says so; one to
 * something else may be of a run that was under way then, so that it still does nothing is asked twice. A run that failed,
 * or was stopped, leaves no answer: a worker that does nothing and said nothing for a while is done with them, too.
 */
async function endedSince(work: Work, row: WorkerRow, sentAt: number, root: Root): Promise<boolean> {
	for (let look = 0; ; look++) {
		const { state, answers } = await answersOf(work, row.session, root);
		const since = answers.filter((each) => each.at >= sentAt);
		if (state === "working") return false;
		if (since.length === 0) {
			const [facts] = await work.reaching.things.factsOf({ rows: [row.session as string as WorkspaceId] }, root);
			if (facts?.attention !== "failed" && epochNow() - sentAt < QUIET_MS) return false;
		}
		const ours = since.some(({ author }) => author?.kind === "plugin" && author.plugin === worktreesPlugin.name);
		if (ours || look > 0) return true;
		await pause(POLL_MS, root);
	}
}

/** Sends the worker every problem that is open, word for word, and writes down that it was. */
async function sendFindings(
	work: Reviewing,
	granted: Granted,
	row: WorkerRow,
	rows: readonly ReviewRow[],
	newest: ReviewRow,
	going: Going,
	signal: AbortSignal | undefined,
	root: Root,
): Promise<AskAnswer> {
	const { line } = newest;
	const known = knownOf(roundsOf(rows)).filter(({ open }) => open);
	const open = known.map(({ finding, commit, open: still }) => ({
		finding: finding.finding,
		kind: finding.kind,
		file: finding.file,
		line: finding.line,
		what: finding.what,
		consequence: finding.consequence,
		shown: finding.shown,
		commit,
		open: still,
		touched: "notKnown" as const,
	}));
	const text = forWorker({ round: line.round, commit: line.commit, open, again: line.sent > 0 });
	const { review } = line;
	// Before it is sent, as an answer comes later, however fast; and the first time, however often it takes: the worker may
	// have got it then, and be done with it.
	const first = await work.reviews.sending({ review, at: epochNow() }, root);
	const input = { text, requestId: `findings:${line.review}:${line.sent}`, unsure: UNSURE, author: AUTHOR };
	const sent = await deliver(work, granted, row, input, going, signal, root);
	if (sent.kind === "refused" && sent.why.endsWith(UNSURE)) return { kind: "changes", review: line, sure: false };
	// Refused for sure, this time: an earlier try may have arrived all the same, and its time stays.
	if (sent.kind === "sent" || first) await work.reviews.sent({ review, arrived: sent.kind === "sent" }, root);
	if (sent.kind === "refused") return sent;
	return { kind: "changes", review: { ...line, sent: line.sent + 1 }, sure: true };
}

/** What became of request `request`; `isOver`: once that is known. */
async function outcomeOf(request: string, isOver: boolean, root: Root) {
	const held = await root.get(RequestOutcomeOf, { request: request as never });
	try {
		return isOver ? await until(held.outcome, ({ kind }) => kind !== "open", root) : held.outcome.value;
	} finally {
		held.release();
	}
}

/** What became of each open question about the worker of `row`, written down; all of them, oldest first. */
async function settled(work: Reviewing, row: WorkerRow, root: Root): Promise<readonly AskedRow[]> {
	const { reviews } = work;
	const { worker } = row;
	for (const each of await reviews.rulings({ worker }, root)) {
		if (each.say !== "open") continue;
		const { request, reason, asked } = each;
		if (!(await stillAsked(each, row, root))) {
			await reviews.rule({ request, say: "none", person: "" }, root);
			continue;
		}
		const outcome = await outcomeOf(request, false, root);
		if (outcome.kind === "open") continue;
		const rule = (how: "goOn" | "stop" | "none", person = "") => reviews.rule({ request, say: how, person }, root);
		if (outcome.kind === "resolved") {
			const { text } = outcome.result as { readonly text?: unknown };
			const by = outcome.answers[0]?.person ?? "";
			await rule(by === asked ? ruledBy(reason, text) : "stop", by);
		} else if (outcome.kind === "declined") await rule("stop", outcome.by);
		// Ran out, or gone with its place: nobody said anything, so it is asked anew.
		else await rule("none");
	}
	return reviews.rulings({ worker }, root);
}

/** Writes down what became of every open question about `workers`; one whose task was forgotten is asked nothing. */
async function settledFor(work: Reviewing, workers: ReadonlySet<WorkerRow["worker"]>, root: Root): Promise<void> {
	const rows = await work.store.rows({ orchestrator: work.session }, root);
	for (const worker of workers) {
		const row = rows.find((each) => each.worker === worker);
		if (row === undefined) await work.reviews.endAsks({ worker, but: "" }, root);
		else await settled(work, row, root);
	}
}

/** Asks the person who turned the reviewer on, once, whether it goes on. */
async function askOwner(
	work: Reviewing,
	of: {
		readonly row: WorkerRow;
		readonly rows: readonly ReviewRow[];
		readonly asked: readonly AskedRow[];
		readonly after: ReviewRow;
		readonly setting: Setting;
	},
	reason: Asked,
	root: Root,
): Promise<AskAnswer> {
	const { row, rows, asked, after, setting } = of;
	const { review, model, commit } = after.line;
	const waits = (is: boolean): AskAnswer => ({
		kind: "owner",
		reason,
		asked: is,
		why: is
			? "the person who turned the reviewer on has a question of it in their Inbox. Stop asking until they tell you to go on"
			: "the person who turned the reviewer on could not be asked: tell them to look at the Worktree pane",
	});
	const same = asked.filter((each) => each.after === review && each.reason === reason);
	if (same.some(({ say }) => say === "open")) return waits(true);
	const open = knownOf(roundsOf(rows)).filter((each) => each.open);
	const lately = rows.slice(rows.findLastIndex(({ line }) => isJudged(line.state)) + 1);
	const words = question({
		reason,
		name: row.name,
		key: row.key,
		rounds: rounds(rows),
		open: open.map(({ finding }) => finding),
		lost: lately.map(({ line: { why, detail } }) => {
			const reason = LOST[why as keyof typeof LOST];
			// The reviewer's own summary, or what may name files of the commit.
			return { why: reason, said: detail };
		}),
		model: model.model,
		commit,
		used: await work.reviews.used({ setting: setting.setting }, root),
		runs: setting.runs,
	});
	try {
		const raised = await raiseAsServer(
			work.reaching.things,
			Question,
			{
				workspace: work.session as string as WorkspaceId,
				input: { question: words.question, choices: [words.goOn, STOP] },
				why: "Worktrees: Reviewer",
				by: { kind: "plugin", plugin: worktreesPlugin.name } as never,
				key: `${worktreesPlugin.name} ${review} ${reason} ${setting.setting} ${same.length}`,
				to: [setting.person],
			},
			root,
		);
		const of = { setting: setting.setting, asked: setting.person };
		const about = { worker: row.worker, ...of, after: review, reason, number: same.length };
		await work.reviews.ask({ request: raised.request, ...about, say: "open", person: "", at: epochNow() }, root);
		return waits(true);
	} catch (error) {
		// They may not answer here any more, say.
		if (isChordError(error)) return waits(false);
		throw error;
	}
}

/** How many problems were open after each round since the last that left none. */
const rounds = (rows: readonly ReviewRow[]): readonly number[] =>
	rows
		.slice(rows.findLastIndex(({ line }) => isClear(line.state)) + 1)
		.flatMap(({ line }) => (line.state === "changes" ? [line.open] : []));

/** What a start is of. */
type Starting = {
	readonly granted: Granted;
	readonly setting: Setting;
	readonly row: WorkerRow;
	readonly rows: readonly ReviewRow[];
	readonly at: Worktree;
	readonly task: Task;
	readonly round: number;
};

/** Starts round `round`, or says why not: nothing is made, nor counted, before all of this is known (see the head). */
async function startRun(
	work: Reviewing,
	of: Starting,
	going: Going,
	signal: AbortSignal | undefined,
	root: Root,
): Promise<AskAnswer> {
	const { granted, setting, row, rows, at, task, round } = of;
	const { reviews } = work;
	const { role } = granted;
	const { key } = row;
	if ((await answersOf(work, row.session, root)).state === "working")
		return no(`the worker of ${key} is at work: read it with \`waitSeconds\`, and ask again once it ended`);
	const dirty = unfinished(key, at);
	if (dirty !== undefined) return dirty;
	if (at.commit === at.base) return no(`the worker of ${key} has no commit yet on top of origin's default branch`);
	if (task.text === undefined)
		return no(
			`what the worker of ${key} was asked is not known here: call \`start\` again with the same key and task`,
		);
	const used = await reviews.used({ setting: setting.setting }, root);
	if (used >= setting.runs)
		return {
			kind: "owner",
			reason: "runs",
			asked: false,
			why: `all ${setting.runs} reviews are used up. A person may allow more in this session's Worktree pane`,
		};
	if ((await reviews.live({ orchestrator: work.session }, root)).length >= MAX_AT_ONCE)
		return no(`${MAX_AT_ONCE} reviews are under way already, the most at once: ask again once one ended`);
	const offered = await offers(work.host, role.project, setting.model, root);
	if (offered === undefined) return no("whether the reviewer's model is offered can't be told now: ask again");
	const other = await mainModel(work.host, row.session as SessionId, root);
	const needs = (why: string): AskAnswer => ({ kind: "owner", reason: "model", asked: false, why });
	if (!offered)
		return needs(
			"the reviewer's model is not offered here any more. A person has to pick another in the Worktree pane",
		);
	if (other?.model === setting.model.model)
		return needs(
			`the worker of ${key} uses the reviewer's own model. A person has to pick another in the Worktree pane`,
		);
	const { commit, tree, base } = at;
	let rules: readonly string[];
	let folder: string;
	let given: Given;
	let missing: Missing[];
	try {
		const env = await reached(work, role.machine, root);
		const sparse = await isSparse(env, role.repository, root);
		if (sparse === undefined) return no("whether this repository can be laid out whole can't be told now: ask again");
		if (sparse) return no(SPARSE);
		folder = await folderFor(env, role.repository, root);
		const above = await instructionsAbove(env, role.repository, root);
		if (above !== undefined) return no(instructing(above));
		const changed = await changedBetween(env, row.path, base, commit, root);
		if (changed === undefined) return no(`what the worker of ${key} changed can't be read now`);
		const projectRules = await rulesAt(env, row.path, base, root);
		if ("kind" in projectRules) return no(`${projectRules.why} now: ask again`);
		rules = changed.filter((path) => instructs(path) || path === projectRules.at).slice(0, 100);
		const earlier: Given["earlier"] = [];
		for (const { finding, commit: foundIn, open } of knownOf(roundsOf(rows))) {
			const touched = await touchedSince(env, row.path, foundIn, commit, finding.file, root);
			earlier.push({ finding, commit: foundIn, open, touched });
		}
		const told = givenOf(task, projectRules);
		missing = told.missing;
		given = { ...told.given, earlier, opens: [...rounds(rows)] };
	} catch {
		root.abortSignal?.throwIfAborted();
		return no("the machine can't be used now");
	}
	const judgedBefore = rows.findLast(({ line }) => isJudged(line.state));
	const stopped = await going(root);
	if (stopped !== undefined) return stopped;
	const run = await reviews.begin(
		{
			setting,
			worker: row.worker,
			about: row.session,
			key,
			round,
			project: role.project,
			machine: role.machine,
			repository: role.repository,
			folder,
			subject: {
				commit,
				tree,
				base,
				task: task.digest,
				taskWhole: taskIsWhole(missing),
				missing,
				previous: judgedBefore?.line.commit ?? "",
				rules: [...rules],
			},
			given,
			open: judgedBefore?.line.state === "changes" ? judgedBefore.line.open : 0,
		},
		root,
	);
	if (run === null) return no("the reviewer was turned off or changed, or its reviews used up, meanwhile: ask again");
	const now = await carriedOn(work, { granted, setting, row, run }, going, signal, root);
	return "why" in now ? now : { kind: "reviewing", review: now.line };
}

const SPARSE =
	"this repository has a sparse checkout: files are left out of it on purpose, so the commit can't be laid out whole, and " +
	"no review can start here. None was counted. Don't work around it: tell the person that this work is not reviewed, and " +
	"that `git sparse-checkout disable` in the main checkout would allow it";
const instructing = (path: string) =>
	`${path} would instruct the reviewer. A person has to look at it and take it away: nothing belongs there but worktrees`;

/** What a run that began goes on with. */
type Carrying = Pick<Starting, "granted" | "setting" | "row"> & { readonly run: ReviewRow };

/** Ends run `run` as `why`; how it is then. */
async function ended(
	{ reviews }: Reviewing,
	{ line }: ReviewRow,
	why: NoVerdict,
	detail: string,
	root: Root,
): Promise<ReviewRow> {
	const { review } = line;
	const state = why === "reviewerChanged" ? "void" : "failed";
	const now = await reviews.end({ review, state, why, detail }, root);
	return now ?? (await reviews.one({ review }, root))!;
}

/** Ends run `run` as `why`, and stops its reviewer; how it is then. */
async function halted(work: Reviewing, run: ReviewRow, why: NoVerdict, detail: string, root: Root): Promise<ReviewRow> {
	const now = await ended(work, run, why, detail, root);
	stopReviewer(work.host, run.line.session);
	return now;
}

/**
 * Ends the runs under way of `work`'s session that nobody asks about any more, whichever worker is asked about now: one
 * whose worker is gone, or that took too long. Each would keep a place from the others for good.
 */
async function endLost(work: Reviewing, root: Root): Promise<void> {
	const live = await work.reviews.live({ orchestrator: work.session }, root);
	if (live.length === 0) return;
	const rows = await work.store.rows({ orchestrator: work.session }, root);
	for (const run of live) {
		const row = rows.find(({ worker }) => worker === run.line.worker);
		if (row === undefined || !(await isPlaced(row, root))) await halted(work, run, "workerGone", "", root);
		else if (isLate(run)) await halted(work, run, "tooLong", LATE, root);
	}
}

/** Whether run `run` took longer than any may. */
const isLate = ({ line }: ReviewRow): boolean => epochNow() - line.startedAt > RUN_MINUTES * 60_000;
const LATE = `${RUN_MINUTES} minutes`;

/**
 * Why run `of.run` may not begin any more, whatever its caller did: one that began is not left half-made for a stopped
 * call. The model the person picks now is the only one anything goes to.
 */
async function notAnyMore(
	work: Reviewing,
	{ granted, setting, run: { line } }: Carrying,
	root: Root,
): Promise<{ readonly why: NoVerdict; readonly detail: string } | undefined> {
	const on = await settingOf(granted.role, root);
	if (on?.setting === line.setting && !isModel(on.model, line.model))
		return { why: "reviewerChanged", detail: "a person picked another model before it began" };
	const stopped = await goingWith(work, granted, setting, undefined)(root);
	return stopped && { why: "turnedOff", detail: stopped.why };
}

/**
 * How reviewer session `session` is not what its run says any more: the model or the place a person gave it. By its
 * settings, which a change reaches at once; what it answered with before is its gate's to say (`ReviewGate`).
 */
async function strayed(
	work: Work,
	{ line, machine }: ReviewRow,
	session: string,
	root: Root,
): Promise<string | undefined> {
	const model = await givenModel(work.host, session as SessionId, root);
	if (model !== undefined && (model === null || !isModel(model, line.model)))
		return `it was given ${model?.model ?? "no model"}, and its review is by ${line.model.model}`;
	const at = await mainLocation(work.host, session as SessionId, root);
	const folder = parentOf(line.path);
	return at?.machine === machine && at.folder === folder ? undefined : `it no longer stands in ${folder}`;
}

/**
 * Brings run `of.run`, whose row is written, as far as its assignment: what is there is never made again. A failure ends
 * it; a call that was stopped leaves it for the next one, once its session is known.
 */
async function carriedOn(
	work: Reviewing,
	of: Carrying,
	going: Going,
	signal: AbortSignal | undefined,
	root: Root,
): Promise<ReviewRow | No> {
	const { granted, setting, run } = of;
	const { reviews, jobs } = work;
	const { role } = granted;
	const { line } = run;
	const { review, repository, path } = line;
	const over = (why: NoVerdict, detail: string) => ended(work, run, why, detail, root);
	let session = line.session;
	if (session === "") {
		try {
			const env = await reached(work, role.machine, root);
			const made = await jobs.lock(`repository\n${repository}`, () =>
				jobs.lock(`path\n${path}`, async () => {
					// Pi may stop while git makes it: until that is known, it may be there.
					await reviews.made({ review, checkout: "notKnown" }, root);
					const answer = await makeCheckout(env, line, root);
					const checkout = answer.kind === "made" ? "there" : answer.left ? "notKnown" : "none";
					await reviews.made({ review, checkout }, root);
					return answer;
				}),
			);
			if (made.kind === "no") return over("notHeld", made.why);
			const { look } = await fullLook(env, line, root);
			if (look.kind !== "intact") return over("notHeld", `right after git made its checkout: ${look.detail}`);
		} catch {
			return over("machineLost", "");
		}
		const against = await notAnyMore(work, of, root);
		if (against !== undefined) return over(against.why, against.detail);
		const location = { machine: role.machine, folder: parentOf(path) } as Location;
		try {
			const { workspace } = await makeWorkspace(
				work.reaching.things,
				SessionWorkspace,
				{
					workspace: role.project,
					name: `Review: ${of.row.name}`.slice(0, 200),
					input: { model: line.model, location: { kind: "folder", location } },
					by: { kind: "person", person: setting.person },
				},
				root,
			);
			session = sessionOf(workspace);
			await reviews.made({ review, session }, root);
		} catch (error) {
			const definite = (["forbidden", "invalid", "gone"] as const).some((code) => isChordError(error, code));
			return definite
				? over("sessionGone", wordsOf(error))
				: over("cutOff", "whether its session was made is not known");
		}
	}
	if (signal?.aborted === true) return no(STOPPED);
	const told = await assigned(work, of, session, going, root);
	if (told === "sent") {
		const now = await reviews.advance({ review, state: "reviewing", toldAt: epochNow() }, root);
		return now ?? (await reviews.one({ review }, root))!;
	}
	if (told === "stopped") return no(STOPPED);
	// Whether it got it is not known: it stays, and is sent it again by the same id.
	if (told === "unsure") return (await reviews.one({ review }, root))!;
	return halted(work, run, told.why, told.detail, root);
}

/**
 * Sends reviewer session `session` its assignment, once, when its own gate says that it holds it to this very review and
 * all the rest still holds; else why the run is over.
 */
async function assigned(
	work: Reviewing,
	of: Carrying,
	session: string,
	going: Going,
	root: Root,
): Promise<"sent" | "stopped" | "unsure" | { readonly why: NoVerdict; readonly detail: string }> {
	const { run } = of;
	const { line } = run;
	const { review } = line;
	// From its row alone, also after a restart: what it is told is what its verdict will count for.
	if (run.given === null) return { why: "cutOff", detail: UNGIVEN };
	const text = assignmentOf(line, run.given);
	/** Why it is not told now, for good. */
	const against = async (ctx: Root) => {
		const stopped = await notAnyMore(work, of, ctx);
		if (stopped !== undefined) return stopped;
		const stray = await strayed(work, run, session, ctx);
		if (stray !== undefined) return { why: "reviewerChanged", detail: stray } as const;
		const above = await instructionsAbove(await reached(work, run.machine, ctx), line.repository, ctx);
		if (above !== undefined) return { why: "notHeld", detail: instructing(above) } as const;
		return undefined;
	};
	const bound = withAbortSignal(AbortSignal.timeout(PROCESS_MS), root);
	let sending = false;
	try {
		return await work.host.root(async (ctx) => {
			const gate = await ctx.get(ReviewGate, { session: session as SessionId });
			const loose = async () => {
				const said = await gate.now({}, ctx);
				if (said.kind === "held" && said.review === review) return undefined;
				if (said.kind === "changed") return { why: "reviewerChanged", detail: said.why } as const;
				return {
					why: "notHeld",
					detail: said.kind === "not" ? said.why : "it holds it to another review",
				} as const;
			};
			for (const deadline = Date.now() + SETTLE_MS; ; ) {
				const not = await loose();
				if (not === undefined) break;
				if (Date.now() > deadline || not.why === "reviewerChanged") return not;
				await pause(500, ctx);
			}
			return work.jobs.lock(sends(work.session), async () => {
				const control = await ctx.get(SessionControl, { session: session as SessionId });
				const not = await loose();
				if (not !== undefined) return not;
				const no = await against(ctx);
				if (no !== undefined) return no;
				if ((await going(ctx)) !== undefined) return "stopped" as const;
				sending = true;
				await control.send({ text, requestId: `review:${review}`, author: AUTHOR, whenBusy: "followUp" }, ctx);
				return "sent" as const;
			});
		}, bound);
	} catch (error) {
		return sending ? "unsure" : { why: "sessionGone", detail: `it can't be reached: ${wordsOf(error)}` };
	}
}

/** Whether git has `file` changed between commits `from` and `to`. */
async function touchedSince(
	env: ExecutionEnv,
	cwd: string,
	from: string,
	to: string,
	file: string,
	root: Root,
): Promise<Earlier["touched"]> {
	const changed = file === "" ? undefined : await changedBetween(env, cwd, from, to, root);
	return changed === undefined ? "notKnown" : changed.includes(file) ? "yes" : "no";
}

/**
 * How the run under way `run` is now: gone on with where its start was cut off, reminded once when its reviewer stopped
 * without a verdict, or ended for what became of it. What can't be told leaves it as it is.
 */
async function followed(
	work: Reviewing,
	granted: Granted,
	setting: Setting,
	row: WorkerRow,
	run: ReviewRow,
	going: Going,
	root: Root,
): Promise<ReviewRow> {
	const { reviews } = work;
	const { line, reminded, toldAt } = run;
	const { review, session } = line;
	const over = (why: NoVerdict, detail = "") => halted(work, run, why, detail, root);
	// Nothing makes it at this moment: whoever does holds the lock this is asked behind.
	if (session === "") return over("cutOff", "Pi stopped while it was being made");
	if ((await sessionNow(session, root)) === undefined) return ended(work, run, "sessionGone", "", root);
	if (run.given === null) return over("cutOff", UNGIVEN);
	if (isLate(run)) return over("tooLong", LATE);
	if (line.state === "making") {
		const now = await carriedOn(work, { granted, setting, row, run }, going, undefined, root);
		return "why" in now ? run : now;
	}
	try {
		const stray = await strayed(work, run, session, root);
		if (stray !== undefined) return over("reviewerChanged", stray);
		const { state, answers } = await answersOf(work, session, root);
		if (state === "working") return run;
		const [facts] = await work.reaching.things.factsOf({ rows: [session as string as WorkspaceId] }, root);
		// Handed in meanwhile?
		const now = (await reviews.one({ review }, root)) ?? run;
		if (!isLive(now.line)) return now;
		if (facts?.attention === "failed") {
			const offered = await offers(work.host, granted.role.project, line.model, root);
			return over(offered === false ? "modelGone" : "agentFailed");
		}
		const said = answers.some(({ at }) => at >= toldAt);
		if (!said && epochNow() - toldAt < QUIET_MS) return run;
		if (reminded) return over("saidNothing");
		return await work.jobs.lock(sends(work.session), async () => {
			if ((await going(root)) !== undefined) return run;
			// Another model would get it, or one that reads what stands around it now.
			const moved = await strayed(work, run, session, root);
			if (moved !== undefined) return over("reviewerChanged", moved);
			// Written first: one that is lost is not sent again.
			const told = await reviews.advance({ review, reminded: true, toldAt: epochNow() }, root);
			if (told === null) return (await reviews.one({ review }, root)) ?? run;
			const control = await root.get(SessionControl, { session: session as SessionId });
			const input = { text: REMINDER, requestId: `remind:${review}`, author: AUTHOR, whenBusy: "followUp" } as const;
			await control.send(input, withAbortSignal(AbortSignal.timeout(PROCESS_MS), root));
			return told;
		});
	} catch {
		root.abortSignal?.throwIfAborted();
		return run;
	}
}

/** What the gate of reviewer session `session` says of it now; its process is at work. */
function held({ host }: Work, session: SessionId, root: Root): Promise<ReviewGateAnswer> {
	const bound = withAbortSignal(AbortSignal.timeout(PROCESS_MS), root);
	return host.root(async (ctx) => (await ctx.get(ReviewGate, { session })).now({}, ctx), bound);
}

/** Holds the verdict of `work`'s session to itself, to git, and last to its checkout, and writes it down. */
async function submit(work: Reviewing, verdict: Verdict, root: Root): Promise<SubmitAnswer> {
	const { session, reviews } = work;
	let run = await reviews.doneBy({ session }, root);
	// Sent, that is written down a moment later.
	for (const deadline = Date.now() + SETTLE_MS; run?.line.state === "making" && Date.now() < deadline; ) {
		await pause(200, root);
		run = await reviews.doneBy({ session }, root);
	}
	if (run === null) return no("this session reviews nothing");
	const { line } = run;
	const { review, base } = line;
	const over = no("this review is over: nothing more is taken for it");
	if (!isLive(line)) return over;
	if (line.state === "making")
		return no(
			"whether this review's assignment arrived is not known yet, so nothing was kept: call it again in a moment",
		);
	if (run.given === null) {
		await ended(work, run, "cutOff", UNGIVEN, root);
		return { kind: "void", why: `${UNGIVEN}. This review is over` };
	}
	// Held to what it was given, and to nothing that came since.
	const { earlier: known, opens } = run.given;
	const answer = judged(verdict, line.round, known, opens);
	if (typeof answer === "string") return no(`${answer}. Nothing was kept: call it again`);
	const unread = (why: string) => no(`${why}, so nothing was kept: call it again in a moment`);
	try {
		const env = await reached(work, run.machine, root);
		for (const each of answer.findings) {
			if (each.file === "") continue;
			// Missing proof may name a file as a whole.
			const why = await placed(env, line, base, { file: each.file, line: Math.max(each.line, 1) }, root);
			if (why !== undefined) return no(`${each.finding}: ${why}. Nothing was kept: call it again`);
		}
		const earlier = verdict.earlier.map((each): Earlier => {
			const { touched } = known.find(({ finding }) => finding.finding === each.finding)!;
			return { ...each, touched };
		});
		const { look, left } = await fullLook(env, line, root);
		if (look.kind === "unread") return unread(look.detail);
		if (look.kind === "changed") {
			const now = await reviews.end({ review, state: "void", why: "checkoutChanged", detail: look.detail }, root);
			if (now === null) return over;
			return { kind: "void", why: `the checkout is not the commit any more: ${look.detail}. This review is over` };
		}
		// Last of all: whose words these are, and that it stood where the commit instructs nobody.
		const gate = await held(work, session, root);
		if (gate.kind === "not") return unread(gate.why);
		const stray = gate.kind === "changed" ? gate.why : await strayed(work, run, session, root);
		if (gate.kind === "changed" || stray !== undefined) {
			const detail = stray ?? "";
			const now = await reviews.end({ review, state: "void", why: "reviewerChanged", detail }, root);
			return now === null ? over : { kind: "void", why: `${detail}. This review is over` };
		}
		const { summary, unverified, checks } = verdict;
		const report = { summary, unverified, checks, earlier, findings: [...answer.findings] };
		const { state, open, fewer } = answer;
		const now = await reviews.judge(
			{ review, by: gate.model, at: gate.folder, state, open, fewer, left, report },
			root,
		);
		if (now?.line.state === "void") return { kind: "void", why: `${now.line.detail}. This review is over` };
		return now === null ? over : { kind: "recorded", state: now.line.state, open };
	} catch {
		return unread("the checkout can't be read now");
	}
}

/**
 * One mark for each worker of the orchestrator, how its worktree stands read for `caller` now. Once the caller has `gone`
 * no other worker is looked at: nobody hears of it.
 */
async function marks(
	work: Reviewing,
	caller: ReturnType<typeof callerOfPrincipal>,
	heardAt: Map<WorkerRow["worker"], number>,
	gone: AbortSignal | undefined,
	root: Root,
): Promise<ReviewMark[]> {
	const { session, reviews, reaching, store } = work;
	await endLost(work, root);
	const workers = await store.rows({ orchestrator: session }, root);
	const setting = await reviews.setting({ session }, root);
	const role = await store.role({ session }, root);
	// Looked up beside the rest; what can't be told now is not said.
	const offering =
		setting === null || role === null
			? undefined
			: offers(work.host, role.project, setting.model, root).catch(() => undefined);
	/** Whether no review of `row` can start on the model that is picked, as `ask` would say (`startRun`). */
	const unfit = async (row: WorkerRow): Promise<boolean> => {
		if (setting === null) return false;
		if ((await offering) === false) return true;
		const own = await mainModel(work.host, row.session as SessionId, root).catch(() => null);
		return own?.model === setting.model.model;
	};
	// All of them together: a disk that hangs would keep the others from being told, and whoever waits.
	const bound = withAbortSignal(AbortSignal.timeout(MARKS_MS), root);
	const usedUp = setting !== null && (await reviews.used({ setting: setting.setting }, root)) >= setting.runs;
	/** Whether what `row` was told is all noted now (`noteHeard`): its process is asked only once it was touched since. */
	const hear = async (row: WorkerRow): Promise<boolean> => {
		const [facts] = await reaching.things.factsOf({ rows: [row.session as string as WorkspaceId] }, root);
		if (facts !== undefined && heardAt.get(row.worker) === facts.touchedAt) return true;
		await noteHeard(work, row, root);
		if (facts !== undefined) heardAt.set(row.worker, facts.touchedAt);
		return true;
	};
	/** Of those with a verdict that may count, all at once: the first look after a start wakes each. */
	const hearing = new Map<WorkerRow["worker"], Promise<boolean>>();
	for (const { worker, ...row } of workers) {
		const last = (await reviews.runs({ worker }, root)).at(-1);
		if (last !== undefined && isClear(last.line.state))
			hearing.set(
				worker,
				hear({ worker, ...row }).catch(() => false),
			);
	}
	const found: { readonly row: WorkerRow; readonly read: boolean; mark(read: boolean): ReviewMark }[] = [];
	for (const row of workers) {
		if (gone?.aborted === true) break;
		const rows = await reviews.runs({ worker: row.worker }, root);
		const last = rows.at(-1);
		const all = await settled(work, row, root);
		// Off, how it stood under the last one is still how it stands: the last to start a run, or to ask a question.
		const latest = all.at(-1);
		const off = latest !== undefined && latest.at > (last?.line.startedAt ?? 0) ? latest.setting : last?.line.setting;
		const asked = askedFor(all, setting?.setting ?? off);
		let now: Parameters<typeof markOf>[3];
		if (last !== undefined && isClear(last.line.state))
			try {
				const reading = work.host.root(async (ctx): Promise<typeof now> => {
					const env = await reachedFor(reaching, session, row.machine as MachineId, caller, ctx);
					const own = (await isOurs(work, row, ctx)) ? await ownOf(work, row, ctx) : undefined;
					const at = own === undefined ? undefined : await workOf(env, own, ctx);
					if ((await hearing.get(row.worker)) !== true) return undefined;
					const { digest: task } = await taskOf(work, row, ctx);
					if (at?.kind !== "work") return undefined;
					return { commit: at.commit, base: at.base, task, clean: at.uncommitted === 0 && at.underWay === "" };
				}, bound);
				now = await awaitWithContext(reading, bound);
			} catch {
				// No Use of the machine, it is lost, or takes too long: not known.
				root.abortSignal?.throwIfAborted();
			}
		const waits =
			asked.findLast(({ say }) => say === "open")?.reason ??
			(usedUp ? "runs" : (await unfit(row)) ? "model" : undefined);
		const isAsking = setting !== null && (await isPlaced(row, root));
		const lines = rows.map(({ line }) => line);
		const about = { worker: row.worker, session: row.session };
		const mark = (read: boolean) => ({
			...about,
			...markOf(lines, rulings(asked), waits, read ? now : undefined, isAsking),
		});
		found.push({ row, read: now !== undefined, mark });
	}
	// Reading takes a while: what git said is told only to whom may still use the machine it was read on.
	const may = new Map<string, boolean>();
	for (const { row, read } of found)
		if (read && !may.has(row.machine))
			may.set(
				row.machine,
				await mayUse(reaching, session, row.machine as MachineId, caller, root).then(
					() => true,
					() => false,
				),
			);
	return found.map(({ row, mark }) => mark(may.get(row.machine) === true));
}

/** Removes the checkout of run `run`, which is over, for person `person`; never forced. */
async function discard(work: Reviewing, run: ReviewRow, person: PersonId, root: Root): Promise<DiscardAnswer> {
	const { reviews, reaching, jobs, host, session: at } = work;
	const { review, repository, path, session } = run.line;
	const kept = (detail: string): DiscardAnswer => ({ kind: "kept", detail });
	const of: Checkout = run.line;
	return jobs.lock(`repository\n${repository}`, () =>
		jobs.lock(`path\n${path}`, async () => {
			const now = (await reviews.one({ review }, root))?.line;
			if (now === undefined || isLive(now)) return kept("its review is under way");
			if (now.checkout === "removed") return { kind: "removed" };
			if (now.checkout === "none") return kept("it was never made");
			const there = session !== "" && (await sessionNow(session, root)) !== undefined;
			if (there && (await isWorking(host, session as SessionId, root))) return kept("its reviewer is at work");
			const env = await reachedFor(reaching, at, run.machine as MachineId, { kind: "person", person }, root);
			if (now.checkout === "notKnown") {
				const found = await foundAt(env, of, root).catch(() => "unclear" as const);
				if (found === "unclear")
					return { kind: "unclear", detail: "how its making or an earlier removal ended is not known" };
				if (found === "gone") {
					await reviews.made({ review, checkout: "removed" }, root);
					return { kind: "removed" };
				}
			}
			const answer = await removeCheckout(
				env,
				of,
				async () => {
					await reviews.made({ review, checkout: "notKnown" }, root);
					// Last of all: both were asked for before anything here was looked at.
					const caller = { kind: "person", person } as const;
					if (!(await ticksOn(host, at, caller, root)).includes("configure"))
						return "you may no longer configure this session's agents";
					return mayUse(reaching, at, run.machine as MachineId, caller, root).then(
						() => undefined,
						() => "you may no longer use its machine",
					);
				},
				root,
			).catch((): DiscardAnswer => ({ kind: "unclear", detail: "the machine stopped answering" }));
			if (answer.kind !== "unclear")
				await reviews.made({ review, checkout: answer.kind === "removed" ? "removed" : "there" }, root);
			return answer;
		}),
	);
}
