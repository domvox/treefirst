// The contract of the Reviewer (`domko-worktrees/reviewer-contract`): a fresh session on a model a person chose judges one
// exact commit of a worker against its task. `SessionReviews { session }`: the setting, and every review the session asked
// for, is about, or does. `ReviewGate { session }`: what the gate of a reviewer's process says of it now, for the server
// alone. The Worktree review tools kind. Data only. Beside `workers-contract.ts`, whose shapes stay as they were.
//
// A verdict is good for one commit, one base and one task, which the server reads and the reviewer never names. Nothing
// here merges, pushes or opens anything, and no verdict keeps a person from doing so. What can't be told is `notKnown`.

import {
	arr,
	type Brand,
	bool,
	EpochMs,
	int,
	listOf,
	lit,
	method,
	nul,
	obj,
	oneOf,
	PersonId,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { worktreesPlugin } from "./plugin.ts";
import { GrantId, Key, MAX_WAIT_SECONDS, WorkerId } from "./workers-contract.ts";

/** How many rounds in a row may leave no fewer blockers open than ever before, until the owner is asked. */
export const MAX_STALLED = 2;

/** How many rounds one piece of work gets, since its last approval, until the owner is asked. */
export const MAX_ROUNDS = 5;

/** How many runs in a row may end without a verdict until the owner is asked. */
export const MAX_FAILED = 2;

/** How many reviews of one orchestrator may be under way at once. */
export const MAX_AT_ONCE = 2;

/** How long one may take; looked at when it is asked for. */
export const RUN_MINUTES = 60;

/** How many reviewer sessions one turning on may start: what is offered first, and the most. Runs, not money. */
export const RUNS_FIRST = 10;
export const RUNS_MOST = 40;

/** A review's id: one run of one reviewer session on one commit. */
export type ReviewId = Brand<string, "domko.worktrees.review">;
export const ReviewId = str<ReviewId>({ min: 1, max: 100 });

/** One turning on of the reviewer: turned on anew it is another, and its runs are counted from none. */
export type SettingId = Brand<string, "domko.worktrees.reviewer">;
export const SettingId = str<SettingId>({ min: 1, max: 100 });

/** A finding's name, given by the server: the round it was found in, and its number there. */
export type FindingId = Brand<string, "domko.worktrees.finding">;
export const FindingId = str<FindingId>({ max: 20, pattern: "^R[0-9]+\\.[0-9]+$" });

const Path = str({ max: 4096 });
const Commit = str({ max: 64, pattern: "^([0-9a-f]{40}|[0-9a-f]{64})$" });
/** A commit, or `""`: none. */
const CommitOrNone = str({ max: 64, pattern: "^([0-9a-f]{40}|[0-9a-f]{64})?$" });
const Digest = str({ max: 64, pattern: "^[0-9a-f]{64}$" });
const Why = str({ max: 2000 });

/**
 * The reviewer, turned on by `person` for the orchestrator `session` under the giving `grant` of its role: sessions with
 * `model`, made in their name and at their cost, `runs` of them at most. It ends with that role.
 */
export const Setting = obj({
	setting: SettingId,
	grant: GrantId,
	session: SessionId,
	person: PersonId,
	model: ModelChoice,
	runs: int({ min: 1, max: RUNS_MOST }),
	since: EpochMs,
});
export type Setting = Static<typeof Setting>;

/**
 * What a reviewer did not get of what its commit has to hold to: of what the worker was told what is no text
 * (`unknown`); its oldest (`messagesCut`), or the end of the project's rules (`rulesCut`), for their length;
 * or rules the worker may have got and git alone does not give (`rulesUnread`).
 */
export const Missing = oneOf("unknown", "messagesCut", "rulesCut", "rulesUnread");
export type Missing = Static<typeof Missing>;

/**
 * What a review is of, all of it read by the server before the reviewer is made. `tree`: the commit's files, whatever its
 * message. `base`: where it left origin's default branch, as the repository remembers that. `task`: stands for the
 * every word that reached the worker from outside, its task first; `taskWhole` false: some of that did not reach the reviewer.
 * `missing`: what it did not get, of the task and of the project's rules; with any of it nothing is ever `approved`.
 * `previous`: the commit judged before it, `""` for none. `rules`: which files of instructions for agents it changes.
 */
const SUBJECT = {
	commit: Commit,
	tree: Commit,
	base: Commit,
	task: Digest,
	taskWhole: bool(),
	missing: arr(Missing, { max: 4 }),
	previous: CommitOrNone,
	rules: arr(Path, { max: 100 }),
};

/** A proven defect, a broken rule of the project, or required proof that is missing: each blocks. Advice never does. */
export const FindingKind = oneOf("defect", "rule", "proof", "advice");
export type FindingKind = Static<typeof FindingKind>;

/**
 * What a reviewer says of one place: `file` and `line` in the commit, or in the base for what it took away (`""` and 0
 * only for missing proof); what is wrong; what follows from it for whoever uses this; how it was shown.
 */
const SAID = {
	kind: FindingKind,
	file: Path,
	line: int({ min: 0 }),
	what: str({ min: 1, max: 500 }),
	consequence: str({ min: 1, max: 1000 }),
	shown: str({ min: 1, max: 4000 }),
};

/** A finding as it is kept. `blocking` follows from its kind, and from nothing else. */
export const Finding = obj({ finding: FindingId, blocking: bool(), ...SAID });
export type Finding = Static<typeof Finding>;

/**
 * What became of an earlier blocker, by the reviewer's look at this commit: only `fixed` closes it, and a closed one may
 * be `open` again. `touched` is git's word, not the reviewer's: whether its file changed since the commit it was found in.
 */
export const Earlier = obj({
	finding: FindingId,
	now: oneOf("fixed", "open", "notKnown"),
	shown: str({ min: 1, max: 2000 }),
	touched: oneOf("yes", "no", "notKnown"),
});
export type Earlier = Static<typeof Earlier>;

/** A check the reviewer says it ran. Its word: the server saw none of it. */
export const Check = obj({
	command: str({ min: 1, max: 1000 }),
	result: oneOf("passed", "failed", "notRun"),
	note: str({ max: 1000 }),
});
export type Check = Static<typeof Check>;

/**
 * How a run stands. `making`: its checkout or session is being made; `reviewing`: it has its assignment. Judged:
 * `approved`, no blocker is open, and the reviewer had all there is; `incomplete`, none is, but it had not (`missing`): a
 * person has to judge the rest; `changes`, some are. No verdict: `void`, its checkout was not the commit any more;
 * `failed`, it ended otherwise.
 */
export const ReviewState = oneOf("making", "reviewing", "approved", "incomplete", "changes", "void", "failed");
export type ReviewState = Static<typeof ReviewState>;

/** Why a run has no verdict; `none`: it has one, or is under way. */
export const NoVerdict = oneOf(
	"none",
	"checkoutChanged",
	"reviewerChanged",
	"couldNot",
	"saidNothing",
	"tooLong",
	"agentFailed",
	"modelGone",
	"sessionGone",
	"workerGone",
	"notHeld",
	"machineLost",
	"cutOff",
	"turnedOff",
);
export type NoVerdict = Static<typeof NoVerdict>;

/**
 * One run, as lists show it. `session`: the reviewer's (`""`: not known to be made), which stands above its checkout at
 * `path`. `open`: how many blockers are open after it, those of earlier rounds too. `fewer`: whether that is fewer than
 * after every round before (`first`: there is none; `notKnown`: no verdict). `sent`: how often its findings went to the
 * worker. `left`: new files the checkout had at the end, which git does not ignore; `null`: not known. `checkout`: whether
 * that is still there; `notKnown` once a removal had no clear end.
 */
const LINE = {
	review: ReviewId,
	setting: SettingId,
	orchestrator: SessionId,
	worker: WorkerId,
	key: Key,
	round: int({ min: 1 }),
	session: str({ max: 200 }),
	model: ModelChoice,
	repository: Path,
	path: Path,
	...SUBJECT,
	state: ReviewState,
	why: NoVerdict,
	detail: str({ max: 1000 }),
	open: int({ min: 0 }),
	fewer: oneOf("first", "yes", "no", "notKnown"),
	sent: int({ min: 0 }),
	left: union([int({ min: 0 }), nul()]),
	/** How many of the checks in its report the reviewer called failed, also beside an approval, whose notes say why. */
	failedChecks: int({ min: 0 }),
	checkout: oneOf("none", "there", "removed", "notKnown"),
	startedAt: EpochMs,
	endedAt: union([EpochMs, nul()]),
};
export const ReviewLine = obj(LINE);
export type ReviewLine = Static<typeof ReviewLine>;

/** A verdict's own words and findings: `unverified` is what the reviewer did not check. */
const REPORT = {
	summary: str({ max: 2000 }),
	unverified: str({ max: 2000 }),
	checks: arr(Check, { max: 50 }),
	earlier: arr(Earlier, { max: 200 }),
	findings: arr(Finding, { max: 50 }),
};

/** One run, whole. */
export const Review = obj({ ...LINE, ...REPORT });
export type Review = Static<typeof Review>;

/** Why the owner has to decide. The first four are asked in Pi's Inbox; the last two are settings of theirs. */
export const OwnerReason = oneOf("stalled", "rounds", "sameCommit", "noVerdict", "runs", "model");
export type OwnerReason = Static<typeof OwnerReason>;

/** What the owner answered to the question asked after `review`. No answer, or a declined one, is no yes. */
export const Ruling = obj({
	after: ReviewId,
	reason: OwnerReason,
	say: oneOf("goOn", "stop"),
	person: PersonId,
	at: EpochMs,
});
export type Ruling = Static<typeof Ruling>;

/** A call that did nothing further, and why, in words for the agent. */
const No = obj({ kind: lit("refused"), why: Why });

/**
 * What `ask` answered. `reviewing`: one is under way, ask again. `approved`: for the very commit, base and task as they
 * are now. `incomplete`: the same, but the reviewer did not get all of it (`why`), so it is not approved and a person has
 * to judge the rest. `changes`: the worker has the findings (`sure` false: whether it got them is not known) and has not ended its
 * work since. `owner`: nothing goes on until the owner decided; `asked`: a question of it is in their Inbox. `stopped`:
 * the owner ended the reviews of this worker.
 */
export const AskAnswer = union([
	obj({ kind: lit("reviewing"), review: ReviewLine }),
	obj({ kind: lit("approved"), review: ReviewLine }),
	obj({ kind: lit("incomplete"), review: ReviewLine, why: Why }),
	obj({ kind: lit("changes"), review: ReviewLine, sure: bool() }),
	obj({ kind: lit("owner"), reason: OwnerReason, asked: bool(), why: Why }),
	obj({ kind: lit("stopped") }),
	No,
]);
export type AskAnswer = Static<typeof AskAnswer>;

/**
 * A verdict as the reviewer hands it in. The server holds it to itself: `approve` with a blocker open, or `changes` with
 * none, is refused; so is an earlier open blocker without a word on it, one that is not there, and a file or line that is
 * neither in the commit nor in the base. `cannot`: it could not judge, and `summary` says why.
 */
export const Verdict = obj({
	verdict: oneOf("approve", "changes", "cannot"),
	summary: str({ min: 1, max: 2000 }),
	unverified: str({ max: 2000 }),
	checks: arr(Check, { max: 50 }),
	earlier: arr(
		obj({ finding: FindingId, now: oneOf("fixed", "open", "notKnown"), shown: str({ min: 1, max: 2000 }) }),
		{ max: 200 },
	),
	findings: arr(obj(SAID), { max: 50 }),
});
export type Verdict = Static<typeof Verdict>;

/** What `submit` did. `refused`: nothing is kept, and it may be called again. `void`: the run is over without a verdict. */
export const SubmitAnswer = union([
	obj({ kind: lit("recorded"), state: ReviewState, open: int({ min: 0 }) }),
	obj({ kind: lit("void"), why: Why }),
	No,
]);
export type SubmitAnswer = Static<typeof SubmitAnswer>;

/** What a reviewer's gate holds it to: it stands in `folder`, its checkout is `path`. `over`: its run ended. */
export const Held = obj({
	review: ReviewId,
	repository: Path,
	folder: Path,
	path: Path,
	commit: Commit,
	/** What its verdict is taken from; `null`: its run is gone, and it over. */
	model: union([ModelChoice, nul()]),
	/** The machine it stands on; `""`: its run is gone. */
	machine: str(),
	over: bool(),
});
export type Held = Static<typeof Held>;

/** What `setReviewer` answered. `notOffered`: new sessions of the project are offered no such model. */
export const SettingAnswer = union([
	obj({ kind: lit("on"), setting: Setting }),
	obj({ kind: lit("off") }),
	obj({ kind: lit("refused"), reason: oneOf("noRole", "notOffered", "overtaken") }),
]);
export type SettingAnswer = Static<typeof SettingAnswer>;

/** What `discard` did with a finished run's checkout. `kept`: git took nothing away. `unclear`: how it ended isn't known. */
export const DiscardAnswer = union([
	obj({ kind: lit("removed") }),
	obj({ kind: lit("kept"), detail: Why }),
	obj({ kind: lit("unclear"), detail: Why }),
]);
export type DiscardAnswer = Static<typeof DiscardAnswer>;

/**
 * One worker's review in short, for a view that only shows (Metro). `commit`: the one judged, or being judged (`""`:
 * none). `approved` is said only while the worker's worktree is read to be at that very commit with nothing uncommitted,
 * for the same task, of which the reviewer had all. `incomplete`: just so, but it had not (`missing`): this is no approval,
 * a person has to judge the rest. `outOfDate`: it was one of both, and that is no longer so; `notKnown`: it was one of
 * both, and how the worktree is now can't be read. `noVerdict`: the newest run ended without one. `owner`: the owner has to decide (`asks`).
 */
export const ReviewMark = obj({
	worker: WorkerId,
	session: str({ max: 200 }),
	state: oneOf(
		"none",
		"reviewing",
		"approved",
		"incomplete",
		"outOfDate",
		"changes",
		"noVerdict",
		"owner",
		"stopped",
		"notKnown",
	),
	missing: arr(Missing, { max: 4 }),
	/** How many checks the reviewer called failed in the run this is of. */
	failedChecks: int({ min: 0 }),
	commit: CommitOrNone,
	round: int({ min: 0 }),
	open: int({ min: 0 }),
	asks: union([OwnerReason, nul()]),
	at: union([EpochMs, nul()]),
});
export type ReviewMark = Static<typeof ReviewMark>;

/**
 * The reviews of session `session`, for a person or an agent present in it. State: its reviewer (one row or none), the
 * reviews it asked for (`asked`), those of its own work (`about`) and the one it does (`does`, one or none).
 *
 * `setReviewer` is a person's, with Configure on the session's agents and the role standing; `null` turns it off, which
 * stops the reviewers under way; asked while it is on, the model and the number of runs change, and those used stay used. `ask` is the orchestrator's own agents', `submit` the reviewer's own. `held` is for the
 * gate of the session's process: `null`, it was never made as a reviewer. `workerModel` is the one new workers of the
 * orchestrator start with; `null`: that can't be told. `report` is one of the reviews above, whole; `null`: none of
 * them. `marks` is one for each worker of an orchestrator, read anew; whoever may not use the machine gets `notKnown`
 * for what git would have to say. `discard` is a person's, with Configure and Use, and never forced.
 */
export const SessionReviews = worktreesPlugin.remote("session-reviews", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		setting: listOf(Setting),
		asked: listOf(ReviewLine),
		about: listOf(ReviewLine),
		does: listOf(ReviewLine),
		/** How many questions about this orchestrator's workers need an answer: with each asked or answered `marks` may differ. */
		questions: int({ min: 0 }),
	},
	methods: {
		setReviewer: method(
			obj({ on: union([obj({ model: ModelChoice, runs: int({ min: 1, max: RUNS_MOST }) }), nul()]) }),
			SettingAnswer,
		),
		ask: method(obj({ key: Key, waitSeconds: int({ min: 0, max: MAX_WAIT_SECONDS }) }), AskAnswer),
		submit: method(Verdict, SubmitAnswer),
		/** Written down for good by a reviewer's own process: another model is asked in it, or it stands elsewhere (`why`). */
		strayed: method(obj({ why: Why })),
		held: method(obj({}), union([Held, nul()])),
		workerModel: method(obj({}), union([ModelChoice, nul()])),
		report: method(obj({ review: ReviewId }), union([Review, nul()])),
		marks: method(obj({}), arr(ReviewMark)),
		discard: method(obj({ review: ReviewId }), DiscardAnswer),
	},
});

/**
 * A word that reached a worker from outside, in the order they came. `from`: whose it is; names are not told. `answer`: a
 * person's, to the `question` the worker asked them.
 */
export const Told = obj({
	from: oneOf("orchestrator", "person", "answer", "agent", "plugin", "other"),
	text: str(),
	question: str(),
});
export type Told = Static<typeof Told>;

/**
 * What a worker was told, which is its task: what a review is given and held to. `digest` stands for all of it. `waiting`:
 * how many more are still on their way to it. `whole`: none of it is a picture, say; `cut`: the oldest is left out for its length, but for the first words.
 */
export const Task = obj({ told: arr(Told), digest: str(), waiting: int({ min: 0 }), whole: bool(), cut: bool() });
export type Task = Static<typeof Task>;

/** What a reviewer's gate says: it holds the main conversation to review `review`, its checkout intact, or why not. */
export const ReviewGateAnswer = union([
	/** `model` asked and answered in it all along, and will at its next step; it stands in `folder`, and did.
	 * `assigned`: its newest answer came after the assignment did. */
	obj({ kind: lit("held"), review: ReviewId, model: ModelChoice, folder: Path, assigned: bool() }),
	/** Another model answered in it, or it stood elsewhere: nothing it says counts any more. */
	obj({ kind: lit("changed"), why: Why }),
	obj({ kind: lit("not"), why: Why }),
]);
export type ReviewGateAnswer = Static<typeof ReviewGateAnswer>;

/**
 * The gate of reviewer session `session`, and what a worker's conversation was told, on its worker process, for the server
 * alone (as `SessionGate`).
 */
export const ReviewGate = worktreesPlugin.remote("review-gate", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		now: method(obj({}), ReviewGateAnswer),
		/** What this session was told until now, any session's; `by`: whose agent is its orchestrator. */
		told: method(obj({ by: SessionId }), Task),
	},
});

/** The review tools' switches, in the order Settings shows them. */
export const REVIEW_SWITCHES = ["ask", "submit"] as const;

/**
 * The review tools (`domko__worktrees__reviews`): `ask` is refused in any session but an orchestrator with a reviewer,
 * `submit` in any but a reviewer's. A kind of its own: one more switch in the worker tools would change what an earlier
 * version of the plugin has stored.
 */
export const ReviewToolsKind = worktreesPlugin.thing("reviews", toolSwitches(REVIEW_SWITCHES, "Worktree review tools"));
