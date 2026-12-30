// The contract of a project's orchestrator (`domko-worktrees/workers-contract`): a session a person lets start worker
// sessions in its project, each in a worktree of its own. `SessionWorkers { session }`: the session's role, the workers
// it started and who started it; a person gives and takes the role, the session's agents start, message and read their
// own workers. `SessionGate { session }`: what the gate of a session's worker process says of it now, for the server
// alone. The Worktree worker tools kind. Data only. Beside `contract.ts`, whose shapes stay as they were.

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
	opt,
	PersonId,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { WorktreeId } from "./contract.ts";
import { worktreesPlugin } from "./plugin.ts";

/** The most workers of one orchestrator that may be there at once (archived and removed ones don't count). */
export const MAX_WORKERS = 8;

/** The longest `read` waits for a worker to end its run. */
export const MAX_WAIT_SECONDS = 120;

/** A worker's id in the plugin's store. */
export type WorkerId = Brand<string, "domko.worktrees.worker">;
export const WorkerId = str<WorkerId>({ min: 1, max: 100 });

const Path = str({ max: 4096 });

/** One giving of the role: given anew, by whomever, it is another, and a worker belongs to the one it was started under. */
export type GrantId = Brand<string, "domko.worktrees.grant">;
export const GrantId = str<GrantId>({ min: 1, max: 100 });

/**
 * The role: session `session` may start workers in project `project`, in the repository whose main folder is
 * `repository` on `machine`; it worked in `folder` when it was given. `person` gave it: the workers are made in their
 * name, while they may make them themselves. `grant`: this giving of it.
 */
export const Role = obj({
	grant: GrantId,
	session: SessionId,
	project: WorkspaceId,
	machine: str({ max: 200 }),
	repository: Path,
	folder: Path,
	person: PersonId,
	since: EpochMs,
});

/** The role (see `Role`). */
export type Role = Static<typeof Role>;

/** How a worker's task is named by its orchestrator: asked again with it, the same worker answers. */
export const Key = str({ min: 1, max: 100, pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$" });

/**
 * A worker of `orchestrator`'s: session `session` (`""`: not known to be made), for task `key`, in the worktree at `path`
 * on `branch` (`""`: none yet) of `repository` on `machine`. `started`: its task was sent to it. `grant`: the giving of
 * the role it was started under, whose calls alone reach it.
 */
export const Worker = obj({
	worker: WorkerId,
	orchestrator: SessionId,
	grant: GrantId,
	key: Key,
	name: str({ max: 200 }),
	session: str({ max: 200 }),
	machine: str({ max: 200 }),
	repository: Path,
	path: Path,
	branch: str({ max: 500 }),
	started: bool(),
	createdAt: EpochMs,
});

/** A worker (see `Worker`). */
export type Worker = Static<typeof Worker>;

/**
 * Why a session is not made its project's orchestrator: it is in no project, the person may not make sessions there, the
 * project's switch is not on (without it nothing holds the workers), it is a worker itself, another session has the role
 * (`detail`: its name), it works on no machine or in no git repository the plugin handles, the machine can't be used, or
 * the role was turned off or the session moved while it was being given (`overtaken`).
 */
export const RoleRefusal = oneOf(
	"noProject",
	"mayNotMake",
	"switchOff",
	"isWorker",
	"taken",
	"noRepository",
	"machineLost",
	"overtaken",
);

/** Why a session is not made its project's orchestrator (see `RoleRefusal`). */
export type RoleRefusal = Static<typeof RoleRefusal>;

/** What `setRole` answered: the session has the role, has none, or why it was not given. */
export const RoleAnswer = union([
	obj({ kind: lit("on"), role: Role }),
	obj({ kind: lit("off") }),
	obj({ kind: lit("refused"), reason: RoleRefusal, detail: str({ max: 1000 }) }),
]);

/** What `setRole` answered (see `RoleAnswer`). */
export type RoleAnswer = Static<typeof RoleAnswer>;

/** A call that did nothing further, and why, in words for the agent. */
const No = obj({ kind: lit("refused"), why: str({ max: 2000 }) });

/**
 * What a worker does now: `gone` archived, removed, or moved out of the project or its worktree (nothing of it is read
 * then); `unstarted` its task was not sent.
 */
export const WorkerState = oneOf("working", "idle", "failed", "needs-you", "unstarted", "gone");

/** What a worker does now (see `WorkerState`). */
export type WorkerState = Static<typeof WorkerState>;

/** What `start` answered: the worker, its task sent (`again`: before this call). */
export const StartAnswer = union([obj({ kind: lit("started"), worker: Worker, again: bool() }), No]);
export type StartAnswer = Static<typeof StartAnswer>;

export const MessageAnswer = union([obj({ kind: lit("sent") }), No]);
export type MessageAnswer = Static<typeof MessageAnswer>;

/** How many other workers one `read` compares with. */
export const MAX_NEEDS = MAX_WORKERS - 1;

/**
 * Whether the worker that was read has the work of worker `key`, which its orchestrator says it needs. `included`: its
 * commit `within` contains `commit`, where the needed one is now, which left nothing uncommitted. `uncommitted`: it
 * contains that commit, and the needed one has files that are in none. `missing`: it does not contain it, also when it has
 * an earlier one of it, or the same change as another commit. `empty`: the needed one has no commit on top of origin's
 * default branch. `notKnown`: that can't be told, also when either worktree or that branch changed while they were
 * compared, or the needed one did not get its task (`why`), and both commits are `""`. By commits alone, each read at its own moment and looked at again before
 * the answer, never all at one: whether the two work together is for tests to say. It only tells, and holds nothing up.
 */
export const Need = obj({
	key: Key,
	state: oneOf("included", "uncommitted", "missing", "empty", "notKnown"),
	commit: str({ max: 64 }),
	within: str({ max: 64 }),
	why: str({ max: 1000 }),
});
export type Need = Static<typeof Need>;

/**
 * What `read` answered: what the worker does now, its newest final answer (`""`: none), and what git says of its
 * worktree: how many files are changed and not committed, its newest commits on top of the base (at most 20, newest
 * first), and what is wrong with it (`""`: nothing). While git does not have the worktree as it was made, `answer` is `""`,
 * also when that became so during the read.
 * `needs`: one for each worker asked about, and there only when it was asked: an earlier version neither asks nor gets it.
 */
export const ReadAnswer = union([
	obj({
		kind: lit("read"),
		worker: Worker,
		state: WorkerState,
		answer: str(),
		uncommitted: int({ min: 0 }),
		commits: str(),
		amiss: str({ max: 1000 }),
		needs: opt(arr(Need)),
	}),
	No,
]);
export type ReadAnswer = Static<typeof ReadAnswer>;

/**
 * A session as its project's orchestrator, and as a worker, for a person or an agent present in it. State: its role (one
 * row or none), the workers it started and the row it is a worker by (one or none). `setRole` is a person's, with
 * Configure on the session's agents: once turning it off answered, no task or message goes out under it. `stands` says to
 * anyone present who gave the role (`by`: their name) and why it does nothing now (`why`, `""`: it stands); both `""`
 * without a role. The others are the session's own
 * agents', only under a role that stands, and only on the workers started under it: the server checks that before and
 * after each wait. Nothing here stops, merges, pushes or removes anything.
 */
export const SessionWorkers = worktreesPlugin.remote("session-workers", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { role: listOf(Role), workers: listOf(Worker), startedBy: listOf(Worker) },
	methods: {
		setRole: method(obj({ on: bool() }), RoleAnswer),
		stands: method(obj({}), obj({ by: str(), why: str({ max: 2000 }) })),
		start: method(
			obj({ key: Key, name: str({ min: 1, max: 200 }), task: str({ min: 1, max: 50_000 }) }),
			StartAnswer,
		),
		message: method(
			obj({ key: Key, message: str({ min: 1, max: 50_000 }), call: str({ min: 1, max: 100 }) }),
			MessageAnswer,
		),
		list: method(obj({}), obj({ role: union([Role, nul()]), why: str({ max: 2000 }), workers: arr(Worker) })),
		read: method(
			obj({
				key: Key,
				waitSeconds: int({ min: 0, max: MAX_WAIT_SECONDS }),
				needs: opt(arr(Key, { max: MAX_NEEDS })),
			}),
			ReadAnswer,
		),
	},
});

/** What a session's gate says: its main conversation is held to worktree `worktree`, standing now, or why not. */
export const GateAnswer = union([
	obj({ kind: lit("held"), worktree: WorktreeId }),
	obj({ kind: lit("not"), why: str({ max: 2000 }) }),
]);
export type GateAnswer = Static<typeof GateAnswer>;

/**
 * The gate of session `session`, on its worker process, for the server alone: what a file change by its main conversation
 * would meet now. Only a process with the gate in it serves this, so an answer also says that it is there.
 */
export const SessionGate = worktreesPlugin.remote("session-gate", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { now: method(obj({}), GateAnswer) },
});

/** The orchestrator's tools' switches, in the order Settings shows them. */
export const WORKER_SWITCHES = ["start", "message", "read", "list"] as const;

/** The orchestrator's tools (`domko__worktrees__workers`): refused in any session a person gave no role. */
export const WorkersToolsKind = worktreesPlugin.thing(
	"workers",
	toolSwitches(WORKER_SWITCHES, "Worktree worker tools"),
);
