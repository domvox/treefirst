// `SessionWorkers { session }` on the server: the orchestrator's role, given and taken by a person, and what the
// orchestrator's agents do with it. Off until a person turns it on in one session of a project.
//
// Who may do what is decided in one place, `authority`: the role as it was given (`Role.grant`) and all it stands on, the
// project, the person's Configure, right to make sessions and Use of the machine, the switch, the machine and the
// repository. Every call asks it when it arrives, after each wait, and last before it sends or answers anything. A call
// belongs to the giving of the role it arrived under, and a worker to the one it was started under: a role given anew
// reaches neither. A role whose session left its project, machine or repository ends for good.
//
// `start` makes a worker in this order, each step only after the one before is written down (`workers-store.ts`):
//   1. the row of the task's key, with no session;
//   2. a session right below the project, in the name of the person who gave the role, at the main checkout, where the
//      gate holds it;
//   3. its own worktree on a new branch, by the same code as a person's Create, and the session moved there;
//   4. the worker's own process says that its gate holds it to that very worktree (`SessionGate`);
//   5. `authority` once more, and only then the task is sent.
// Its instruction files must be those of the orchestrator's session (`instructions.ts`): looked at before anything is
// made, against the commit the worktree is made from, and in the worktree itself until the task is sent.
// Whatever fails leaves a session without a task, blocked by the gate. Asked again with the same key it goes on from
// where it was, and never makes a second session: one whose making was cut off, so that nobody knows whether it is
// there, stays refused. Starts of one orchestrator run one after the other. A call that was stopped goes no further than
// the step it is in: that one runs to its end, so that nothing is left half-made.
//
// Turning the role off takes it at once, wins over one being given meanwhile, and answers once no send is under way
// (`sends`), so nothing goes out after it. A reviewer turned on under it ends with it (`review-end.ts`). Nothing here stops a worker, merges, pushes, moves back or removes anything, and no
// caller names a session: a worker is named by its key among the orchestrator's own.

import { createHash } from "node:crypto";
import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	epochNow,
	type FacetHost,
	forbidden,
	isChordError,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	sessionOf,
	uuidv7,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { InputAuthor, Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	callerOfPrincipal,
	type ExecutionEnv,
	makeWorkspace,
	People,
	ServerRuntime,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { Refused } from "./contract.ts";
import { onlyHere, type Primary, unlikeBase, unlikeIn } from "./instructions.ts";
import type { Jobs } from "./jobs.ts";
import { placed, type Reaching, reachedFor } from "./machine.ts";
import { messages, refusalWords } from "./messages.ts";
import { below, branchOf, joinPath, parentOf, slugOf, worktreesFolderOf } from "./names.ts";
import { asMade, contains, originDefault } from "./overlap.ts";
import { mayMakeIn, sessionNow, switchAt } from "./places.ts";
import { type NoAnswer, type Work as Stood, workOf } from "./review-checkout.ts";
import { endReviews } from "./review-end.ts";
import { type Host, mainLocation, sessionModel, ticksOn } from "./session.ts";
import { admitPresent, type Make, makeAndMove, wordsOf } from "./session-worktree.ts";
import { type WorktreeRecord, WorktreeStore } from "./store.ts";
import {
	type GrantId,
	MAX_WORKERS,
	type MessageAnswer,
	type Need,
	type ReadAnswer,
	type Role,
	type RoleAnswer,
	type RoleRefusal,
	SessionGate,
	SessionWorkers,
	type StartAnswer,
	type WorkerState,
} from "./workers-contract.ts";
import { publicWorker, type WorkerRow, WorkersStore } from "./workers-store.ts";
import { makeNew, standing, whereIs, workIn } from "./worktree-git.ts";

/** How long a worker's process may take to start and answer. */
const PROCESS_MS = 60_000;

/** How long its gate may go on saying no before it is believed: the process hears of a move a moment later. */
const SETTLE_MS = 10_000;

/** How often a worker is asked while its orchestrator waits for it. */
const POLL_MS = 1_000;

/** How many of a worker's newest entries are looked at for its newest final answer. */
const ENTRIES = 50;

/** What the calls work with. */
export type Work = {
	readonly session: SessionId;
	readonly reaching: Reaching;
	readonly store: Reference<typeof WorkersStore>;
	readonly worktrees: Reference<typeof WorktreeStore>;
	readonly host: Host;
	readonly jobs: Jobs;
};

export type Root = Ctx<PiRoamPrincipal>;

/** Why a call did nothing further, in words for the agent. */
export type No = { readonly kind: "refused"; readonly why: string };
export const no = (why: string): No => ({ kind: "refused", why: why.slice(0, 2000) });

/** The locks of session `session`: its role's changes; what is sent under its role, with the last look before it. */
const roleOf = (session: SessionId) => `role of\n${session}`;
export const sends = (session: SessionId) => `sends\n${session}`;

/** Serves `SessionWorkers` on `host`, its work in flight in `jobs`. */
export function serveSessionWorkers(host: FacetHost<PiRoamPrincipal>, jobs: Jobs): void {
	/** How often each session's role was turned off: one being given meanwhile sees that it was. In this process, as `jobs`. */
	const offs = new Map<SessionId, number>();
	host.serve(
		SessionWorkers,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const store = self.get(WorkersStore, {});
			const runtime = self.registry(ServerRuntime);
			const reaching: Reaching = { things: self.get(Things, {}), keep: self.registry(MachineConnections).value };
			const worktrees = self.get(WorktreeStore, {});
			const work = (): Work => ({ session, reaching, store, worktrees, host: runtime.value.host, jobs });
			/**
			 * `act` as the server, to its end whoever waits, with holds of its own: this object's go with its last holder,
			 * and a call that is stopped lets go of it.
			 */
			const toItsEnd = <T>(act: (work: Work, root: Root) => Promise<T>): Promise<T> => {
				const now = work();
				return now.host.root(async (root) => {
					const things = await root.get(Things, {});
					const own = {
						...now,
						reaching: { things, keep: now.reaching.keep },
						store: await root.get(WorkersStore, {}),
						worktrees: await root.get(WorktreeStore, {}),
					};
					return act(own, root);
				}, BACKGROUND_CONTEXT);
			};
			/** `act` as the server for the session's own agents; refused for anyone else, a person too. */
			const byAgents = <T>(act: (work: Work, root: Root) => Promise<T>, ctx: Context): Promise<T> => {
				if (caller.kind !== "agent" || caller.session !== session)
					throw forbidden("worktrees: only a session's own agents work with its workers", {
						message: messages.message("agentsOnly"),
					});
				const now = work();
				return now.host.root((root) => act(now, root), ctx);
			};
			return {
				role: self.list("role", [[store.roles.ofSession, { session }]]).value,
				workers: self.list("workers", [[store.workers.ofOrchestrator, { orchestrator: session }]]).value,
				startedBy: self.list("startedBy", [[store.workers.ofSession, { session }]]).value,
				setRole: async ({ on }, ctx) => {
					const now = work();
					const before = offs.get(session);
					if (caller.kind !== "person")
						throw forbidden("worktrees: a person makes a session its project's orchestrator", {
							message: messages.message("personOnlyRole"),
						});
					if (!(await ticksOn(now.host, session, caller, ctx)).includes("configure"))
						throw forbidden("worktrees: no Configure on the session's agents", {
							message: messages.message("needsConfigure"),
						});
					if (on) {
						const overtaken = () => offs.get(session) !== before;
						const giving = toItsEnd((own, root) => giveRole(own, caller.person, overtaken, root));
						return awaitWithContext(giving, ctx);
					}
					offs.set(session, (offs.get(session) ?? 0) + 1);
					// To its end, whoever waits: behind a role just being written, not behind a start under way.
					const off = jobs.lock(roleOf(session), () =>
						toItsEnd(async (own, root) => {
							await own.store.take({ session }, root);
							await endReviews(own.host, session, undefined, root);
						}),
					);
					await awaitWithContext(off, ctx);
					await awaitWithContext(
						jobs.lock(sends(session), async () => undefined),
						ctx,
					);
					return { kind: "off" };
				},
				stands: (_args, ctx) => {
					const now = work();
					return now.host.root(async (root) => {
						const role = await store.role({ session }, root);
						if (role === null) return { by: "", why: "" };
						const named = await (await root.get(People, {})).named({ person: role.person }, root);
						const granted = await authority(now, root, undefined, caller.kind === "person");
						return { by: named?.name ?? "", why: "why" in granted ? granted.why : "" };
					}, ctx);
				},
				start: (task, ctx) =>
					byAgents(async (now, root) => {
						// Under the role as it is now, not as it is when its turn comes.
						const granted = await authority(now, root);
						if ("why" in granted) return granted;
						const starting = jobs.lock(`workers\n${session}`, () =>
							toItsEnd((own, background) => start(own, granted, task, ctx.abortSignal, background)),
						);
						return awaitWithContext(starting, ctx);
					}, ctx),
				message: (args, ctx) => byAgents((now, root) => message(now, args, root), ctx),
				list: (_args, ctx) =>
					byAgents(async (now, root) => {
						const rows = await store.rows({ orchestrator: session }, root);
						const granted = await authority(now, root);
						if ("why" in granted) return { role: null, why: granted.why, workers: [] };
						const { role } = granted;
						return { role, why: "", workers: rows.filter((row) => under(role, row)).map(publicWorker) };
					}, ctx),
				read: (args, ctx) => byAgents((now, root) => read(now, args, root), ctx),
			};
		},
		{ admit: admitPresent },
	);
}

/**
 * Makes the session its project's orchestrator in person `person`'s name, or says why not. The machine is asked for the
 * repository first, which may take long; everything else is read behind the role's lock, right before it is written, and
 * `overtaken` (it was turned off since this was asked) last.
 */
async function giveRole(work: Work, person: PersonId, overtaken: () => boolean, root: Root): Promise<RoleAnswer> {
	const { session, reaching, store, host, jobs } = work;
	const refused = (reason: RoleRefusal, detail = ""): RoleAnswer => ({
		kind: "refused",
		reason,
		detail: detail.slice(0, 1000),
	});
	/** The project the session is in, when the person may give it the role there now; else why not. */
	const placeNow = async (): Promise<{ readonly project: WorkspaceId } | { readonly not: RoleRefusal }> => {
		const live = await sessionNow(session, root);
		if (live === undefined || live.parent === (await reaching.things.pi({}, root))) return { not: "noProject" };
		if ((await store.workerOf({ session }, root)) !== null) return { not: "isWorker" };
		if (!(await mayMakeIn(reaching.things, live.parent, person, root))) return { not: "mayNotMake" };
		if ((await switchAt(live.parent, root)) !== true) return { not: "switchOff" };
		return { project: live.parent };
	};
	const before = await placeNow();
	if ("not" in before) return refused(before.not);
	const { project } = before;
	const at = await mainLocation(host, session, root);
	if (at === null) return refused("noRepository");
	const caller = { kind: "person", person } as const;
	let where: Awaited<ReturnType<typeof whereIs>>;
	try {
		const env = await reachedFor(reaching, session, at.machine, caller, root);
		// By its real path: a link to a worktree made here is that worktree.
		const folder = await placed(env, at.folder, root);
		const known = await work.worktrees.repositoryAt({ machine: at.machine, folder }, root);
		where = await whereIs(env, folder, known, root);
	} catch (error) {
		return refused("machineLost", wordsOf(error));
	}
	if (where.kind === "refused") return refused("noRepository", refusalWords(messages, where));
	const { repository } = where;
	return jobs.lock(roleOf(session), () =>
		jobs.lock(`role in\n${project}`, async () => {
			const again = await placeNow();
			if ("not" in again) return refused(again.not);
			const now = await mainLocation(host, session, root);
			if (again.project !== project || now?.machine !== at.machine || now.folder !== at.folder)
				return refused("overtaken");
			if (!(await ticksOn(host, session, caller, root)).includes("configure")) return refused("overtaken");
			const place = { workspace: session, machine: at.machine };
			if ((await placeReachNow(reaching.things, place, caller, root)).kind !== "use") return refused("overtaken");
			for (const other of await store.rolesIn({ project }, root)) {
				if (other.session === session) continue;
				const holder = await sessionNow(other.session, root);
				if (holder?.parent === project) return refused("taken", holder.name);
				// Archived, removed or moved away: it can't use the role any more.
				await store.take({ session: other.session, grant: other.grant }, root);
				await endReviews(host, other.session, other.grant, root);
			}
			const held = await store.role({ session }, root);
			const same =
				held?.person === person &&
				held.project === project &&
				held.machine === at.machine &&
				held.repository === repository;
			// Turned on while it is on: the same one, its workers still its own.
			const given = same ? held : { grant: uuidv7() as GrantId, since: epochNow() };
			const role: Role = {
				...given,
				session,
				project,
				machine: at.machine,
				repository,
				folder: at.folder,
				person,
			};
			if (overtaken()) return refused("overtaken");
			await store.give(role, root);
			// Another giving of it: the reviewer of the one before is off.
			if (!same) await endReviews(host, session, undefined, root);
			return { kind: "on", role };
		}),
	);
}

/** The role a call works under, and the session's name. */
export type Granted = { readonly role: Role; readonly name: string };

/**
 * The session's role, when everything it was given on still holds; else why not (see the file's head). `under`: what the
 * call arrived under; another giving of the role is not it. Every value is read anew. Git is asked each time which
 * repository the session's folder is in, as the same folder may become another's; that takes a while, so all the rest is
 * read once more after it, and the role itself as the last. `printed`: with what git printed, for people only.
 */
export async function authority(work: Work, root: Root, under?: Granted, printed = false): Promise<Granted | No> {
	const { session, reaching, store, host } = work;
	const role = await store.role({ session }, root);
	if (role === null)
		return no(
			"this session is not its project's orchestrator. A person makes it one in its Worktree pane; don't work around it",
		);
	if (under !== undefined && role.grant !== under.role.grant) return no(ANOTHER_ROLE);
	/** What the role was given for is gone: it ends, and doesn't come back with it. */
	const ended = async (why: string): Promise<No> => {
		// Both or none, whoever asked goes: a role taken alone would leave its reviewer at work, with nobody to stop it.
		await host.root(async (own) => {
			await (await own.get(WorkersStore, {})).take({ session, grant: role.grant }, own);
			await endReviews(host, session, role.grant, own);
		}, BACKGROUND_CONTEXT);
		return no(`${why}, so its role ended`);
	};
	const person = { kind: "person", person: role.person } as const;
	/** The session's name and place, when all but its repository holds. */
	const standsAt = async (): Promise<{ readonly name: string; readonly at: Location } | No> => {
		const live = await sessionNow(session, root);
		if (live === undefined) return no("this session is archived or removed");
		if (live.parent !== role.project)
			return ended("this session is no longer in the project it was made orchestrator of");
		if (!(await ticksOn(host, session, person, root)).includes("configure"))
			return no("the person who made this session the orchestrator may no longer configure it");
		if (!(await mayMakeIn(reaching.things, role.project, role.person, root)))
			return no("the person who made this session the orchestrator may no longer make sessions in this project");
		if ((await switchAt(role.project, root)) !== true)
			return no("the project's Worktrees switch is not on, so nothing would hold a worker to its worktree");
		const at = await mainLocation(host, session, root);
		if (at?.machine !== role.machine) return ended("this session works on another machine now, or on none");
		const place = { workspace: session, machine: at.machine };
		if ((await placeReachNow(reaching.things, place, person, root)).kind !== "use")
			return no("the person who made this session the orchestrator may no longer use its machine");
		if ((await placeReachNow(reaching.things, place, { kind: "agent", session }, root)).kind !== "use")
			return no("this session's agents may no longer work on its machine");
		return { name: live.name, at };
	};
	const before = await standsAt();
	if ("why" in before) return before;
	const { machine, folder } = before.at;
	let where: Awaited<ReturnType<typeof whereIs>>;
	try {
		where = await whereIs(await reachedFor(reaching, session, machine, person, root), folder, "", root);
	} catch (error) {
		return no(printed ? `${UNREAD}: ${wordsOf(error)}` : UNREAD);
	}
	// Git could not say: nothing goes on, and the role stays for when it can.
	if (where.kind === "refused" && ["failed", "gitMissing", "unsafePlace"].includes(where.reason))
		return no(printed ? `${UNREAD}: ${refusalWords(messages, where)}` : UNREAD);
	if (where.kind === "refused" || where.repository !== role.repository)
		return ended(`this session no longer works in ${role.repository}`);
	const now = await standsAt();
	if ("why" in now) return now;
	if (now.at.folder !== folder) return no("this session was moved meanwhile, so this call stopped");
	if ((await store.role({ session }, root))?.grant !== role.grant) return no(ANOTHER_ROLE);
	return { role, name: now.name };
}

const UNREAD = "whether this session is still in its repository can't be read";
const ANOTHER_ROLE = "this session's role was turned off or given anew meanwhile, so this call stopped";

/** Whether worker `row` was started under `role`, for what it was given for. */
const under = (role: Role, row: WorkerRow) =>
	row.grant === role.grant &&
	row.project === role.project &&
	row.machine === role.machine &&
	row.repository === role.repository;

/**
 * Where worker `row`'s session is in its worktree (`""`: at its top, or it has none yet) while it is where its
 * orchestrator left it, right below the project. `undefined`: moved by a person, archived or removed it is theirs, and
 * nothing of it is read or sent any more.
 */
async function whereIn({ host }: Work, row: WorkerRow, root: Root): Promise<string | undefined> {
	if (row.session === "" || (await sessionNow(row.session, root))?.parent !== row.project) return undefined;
	if (row.path === "") return "";
	try {
		const at = await mainLocation(host, row.session as SessionId, root);
		return at?.machine === row.machine ? below(row.path, at.folder) : undefined;
	} catch (error) {
		// Archived since.
		if (isChordError(error)) return undefined;
		throw error;
	}
}

/** Whether worker `row`'s session is where its orchestrator left it (`whereIn`). */
const isThere = async (work: Work, row: WorkerRow, root: Root) => (await whereIn(work, row, root)) !== undefined;

/** The very worktree worker `row` was given, by its id; one made later in its place is not it. */
export async function ownOf({ worktrees }: Work, row: WorkerRow, root: Root): Promise<WorktreeRecord | undefined> {
	if (row.worktree === "") return undefined;
	return (await worktrees.rows({ session: row.session as SessionId }, root)).find(
		(each) =>
			each.worktree === row.worktree &&
			each.ready &&
			each.path === row.path &&
			each.branch === row.branch &&
			each.machine === row.machine &&
			each.repository === row.repository,
	);
}

/** Whether worker `row` is where it was left and, once it was given a worktree, that very one is still its own. */
export async function isOurs(work: Work, row: WorkerRow, root: Root): Promise<boolean> {
	if (!(await isThere(work, row, root))) return false;
	return row.worktree === "" || (await ownOf(work, row, root)) !== undefined;
}

/** Whether a call may go on now: why not, or `undefined`. */
export type Going = (root: Root) => Promise<No | undefined>;

export const STOPPED = "the call was stopped, so it went no further";

/** Whether a call under `granted`, stopped by `signal`, may go on now. */
export function goingUnder(work: Work, granted: Granted, signal: AbortSignal | undefined): Going {
	return async (root) => {
		const now = await authority(work, root, granted);
		if ("why" in now) return now;
		return signal?.aborted === true ? no(STOPPED) : undefined;
	};
}

/** Starts, or goes on starting, the worker of task `key` (see the file's head). */
async function start(
	work: Work,
	granted: Granted,
	{ key, name, task }: { readonly key: string; readonly name: string; readonly task: string },
	signal: AbortSignal | undefined,
	root: Root,
): Promise<StartAnswer> {
	const { session: orchestrator, store } = work;
	const { role } = granted;
	const allowed = goingUnder(work, granted, signal);
	const stopped = await allowed(root);
	if (stopped !== undefined) return stopped;
	const digest = createHash("sha256").update(task).digest("hex");
	const rows = await store.rows({ orchestrator }, root);
	const known = rows.find((row) => row.key === key);
	if (known !== undefined) {
		if (!under(role, known)) return no(earlier(key));
		if (known.digest !== digest)
			return no(`${key} is another task's key already. Use a new key for a new task, or message its worker`);
		if (known.session === "")
			return no(
				`an earlier start of ${key} was cut off, and an empty session of it may be in the project. Nothing runs for ` +
					"it. Start the task with a new key",
			);
		if (!(await isThere(work, known, root))) return no(away(key));
		if (known.started) return { kind: "started", worker: publicWorker(known), again: true };
	} else {
		let there = 0;
		for (const row of rows) if (row.session !== "" && (await sessionNow(row.session, root)) !== undefined) there++;
		if (there >= MAX_WORKERS)
			return no(`${there} workers are there already, the most at once. A person archives those that are done`);
	}
	/**
	 * Whether the worker reads what this session does, in its worktree once it has it (`placed`), and the call may go on:
	 * asked last, as reading the files takes a while.
	 */
	const going =
		(placed?: WorkerRow): Going =>
		async (ctx) => {
			const unlike = await alike(work, role, ctx, async (env, primary) => {
				const workers = placed === undefined ? worktreesFolderOf(role.repository) : parentOf(placed.path);
				const only = await onlyHere(env, primary, workers, ctx);
				return only ?? (placed && unlikeIn(env, primary, placed.path, ctx));
			});
			return (await allowed(ctx)) ?? unlike;
		};
	const told = await going()(root);
	if (told !== undefined) return told;
	const row = known ?? (await makeSession(work, role, { key, name, digest }, going(), root));
	if ("kind" in row) return row;
	const placed = (await going()(root)) ?? (await placeWorker(work, role, row, root));
	if ("kind" in placed) return placed;
	const sent = await deliver(
		work,
		granted,
		placed,
		{
			text: task,
			requestId: `start:${placed.worker}`,
			unsure: "start it again with the same key: it gets its task once",
		},
		going(placed),
		signal,
		root,
	);
	if (sent.kind === "refused") return sent;
	const started = await store.update({ ...stateOf(placed), started: true }, root);
	return { kind: "started", worker: publicWorker(started), again: false };
}

/**
 * What `look` says of the instruction files where the orchestrator's session works now, read with its own agents' access
 * to the machine: why its worker would not get the same, or `undefined`. What can't be read is a no, without the words
 * of git or the machine for it.
 */
async function alike(
	{ session, reaching, host }: Work,
	role: Role,
	root: Root,
	look: (env: ExecutionEnv, primary: Primary) => Promise<Refused | undefined>,
): Promise<No | undefined> {
	try {
		const at = await mainLocation(host, session, root);
		if (at?.machine !== role.machine) return no("this session was moved meanwhile, so this call stopped");
		const env = await reachedFor(reaching, session, at.machine, { kind: "agent", session }, root);
		const where = await whereIs(env, at.folder, "", root);
		if (where.kind === "refused") return no(UNTOLD);
		const { repository, top, prefix } = where;
		if (repository !== role.repository) return no("this session was moved meanwhile, so this call stopped");
		const refused = await look(env, { repository, top, folder: joinPath(top, prefix) });
		return refused && no(refusalWords(messages, refused));
	} catch {
		return no(UNTOLD);
	}
}

const UNTOLD = "which instructions its worker would get can't be read now";

/**
 * Why there is no worktree, in words for an agent. What git printed stays out: its filters may print a file's text. A
 * person sees it in the Worktree pane.
 */
const wordsFor = ({ reason, detail }: Refused) =>
	refusalWords(messages, { reason, detail: PRINTED.includes(reason) ? "" : detail });
const PRINTED: readonly Refused["reason"][] = ["failed", "noBase", "noBranch", "unreachable", "moveFailed"];

const earlier = (key: string) =>
	`${key} is a task of an earlier role of this session, whose workers it no longer reaches. Use a new key`;
const away = (key: string) => `the worker of ${key} was archived, removed or moved by a person, so it is theirs now`;

/** What `WorkersStore.update` takes of `row`. */
const stateOf = ({ worker, session, worktree, path, branch, started }: WorkerRow) => ({
	worker,
	session,
	worktree,
	path,
	branch,
	started,
});

/** The model a new worker in `project` starts with: the project's sessions' own, else the orchestrator's; `null`: none. */
export const workerModel = async (
	{ host, session }: Pick<Work, "host" | "session">,
	project: WorkspaceId,
	root: Root,
): Promise<ModelChoice | null> =>
	(await nearestDefaults(project, root)).model ?? (await sessionModel(host, session, root));

/** The worker's session, right below the project at the main checkout, where its agents change nothing. */
async function makeSession(
	{ session: orchestrator, reaching, store, host }: Work,
	role: Role,
	task: { readonly key: string; readonly name: string; readonly digest: string },
	going: Going,
	root: Root,
): Promise<WorkerRow | No> {
	const machine = role.machine as MachineId;
	try {
		// With the orchestrator's own access to the machine: a role gives its agents no machine they can't work on.
		const env = await reachedFor(reaching, orchestrator, machine, { kind: "agent", session: orchestrator }, root);
		const where = await whereIs(env, role.repository, "", root);
		if (where.kind === "refused") return no(wordsFor(where));
		if (where.repository !== role.repository || where.top !== role.repository)
			return no(`${role.repository} is no longer the main checkout this session was made orchestrator for`);
	} catch {
		return no("the machine or the folder can't be used now");
	}
	const model = await workerModel({ host, session: orchestrator }, role.project, root);
	if (model === null) return no("neither the project's session defaults nor this session have a model for a worker");
	const stopped = await going(root);
	if (stopped !== undefined) return stopped;
	const { grant, project, machine: on, repository } = role;
	const row = await store.begin({ orchestrator, grant, project, ...task, machine: on, repository }, root);
	const location = { machine, folder: repository } as Location;
	try {
		const { workspace } = await makeWorkspace(
			reaching.things,
			SessionWorkspace,
			{
				workspace: role.project,
				name: task.name,
				input: { model, location: { kind: "folder", location } },
				by: { kind: "person", person: role.person },
			},
			root,
		);
		return await store.update({ ...stateOf(row), session: sessionOf(workspace) }, root);
	} catch (error) {
		const definite = ["forbidden", "invalid", "gone"] as const;
		if (!definite.some((code) => isChordError(error, code)))
			return no(`whether the session of ${task.key} was made is not known. Nothing runs for it`);
		await store.drop({ worker: row.worker }, root);
		return no(`the session of ${task.key} could not be made: ${wordsOf(error)}`);
	}
}

/** The worker's own worktree on its own new branch, made or found made before, and the worker moved there. */
async function placeWorker(work: Work, role: Role, row: WorkerRow, root: Root): Promise<WorkerRow | No> {
	const { reaching, worktrees, host, jobs, store } = work;
	const session = row.session as SessionId;
	let unfit: No | undefined;
	/** Whether the files are the same in commit `base`, asked with nothing made yet. */
	const fits = async (base: string): Promise<Refused | undefined> => {
		unfit = await alike(work, role, root, (env, primary) => unlikeBase(env, primary, base, root));
		return unfit && { kind: "refused", reason: "instructions", detail: "" };
	};
	// Only where the worker's folder is in the role's repository still: a person may have moved it.
	const make: Make = async (env, { folder, repository }, ledger, ctx) =>
		repository === "" || repository === role.repository
			? makeNew(env, { folder, repository: role.repository }, slugOf(session), ledger, ctx, fits)
			: { kind: "refused", reason: "changed", detail: `it works in ${repository} now` };
	const caller = { kind: "agent", session } as const;
	const making = { session, caller, reaching, store: worktrees, host, jobs, only: role.machine };
	const answer = await jobs.lock(`session\n${session}`, () => makeAndMove(making, make, root));
	if (unfit !== undefined) return unfit;
	if (answer.kind === "refused") return no(`the worker of ${row.key} has no worktree: ${wordsFor(answer)}`);
	const { worktree, path, branch, repository } = answer.worktree;
	if (repository !== role.repository || branch !== branchOf(slugOf(session)))
		return no(`the worker of ${row.key} works in ${path} on ${branch}, not in the worktree made for it`);
	if (row.worktree !== "" && row.worktree !== worktree)
		return no(`the worktree made for the worker of ${row.key} was replaced by another one`);
	return store.update({ ...stateOf(row), worktree, path, branch }, root);
}

/**
 * Sends `input` to worker `row` in the orchestrator's name, once its own gate says that it holds it to the worktree it
 * was given and the call may still go on; else why nothing was sent, or, when nobody can tell, `unsure`, what to do then.
 * The last look and the send are one behind the lock `sends`, and the caller's own `signal` is looked at with nothing
 * awaited between it and the send. A send seen again (`requestId`) is placed once. `author`: another than the orchestrator.
 */
export async function deliver(
	work: Work,
	granted: Granted,
	row: WorkerRow,
	{
		unsure,
		author,
		...input
	}: {
		readonly text: string;
		readonly requestId: string;
		readonly unsure: string;
		readonly author?: InputAuthor;
	},
	going: Going,
	signal: AbortSignal | undefined,
	root: Root,
): Promise<MessageAnswer> {
	const session = row.session as SessionId;
	const bound = withAbortSignal(AbortSignal.timeout(PROCESS_MS), root);
	let sending = false;
	/** Whether it may be sent to now, before its process is asked anything. */
	const ready = async (ctx: Root): Promise<No | undefined> => {
		const stopped = await going(ctx);
		if (stopped !== undefined) return stopped;
		const own = await ownOf(work, row, ctx);
		const at = await whereIn(work, row, ctx);
		if (at === undefined) return no(away(row.key));
		if (own === undefined)
			return no(`the worker of ${row.key} no longer has the worktree made for it, so nothing was sent`);
		// Below the top it would get more instruction files than were compared; later a person may have it there.
		if (!row.started && at !== "")
			return no(`the worker of ${row.key} works in ${joinPath(row.path, at)}, not at the top of its worktree`);
		return undefined;
	};
	try {
		return await work.host.root(async (ctx) => {
			const first = await ready(ctx);
			if (first !== undefined) return first;
			const gate = await ctx.get(SessionGate, { session });
			/** Why its gate does not hold it to its worktree now; `undefined`: it does. */
			const loose = async () => {
				const said = await gate.now({}, ctx);
				if (said.kind === "held" && said.worktree === row.worktree) return undefined;
				return no(
					`the worker of ${row.key} is not held to its worktree, so nothing was sent: ` +
						(said.kind === "not" ? said.why : "it works in another one"),
				);
			};
			for (const deadline = Date.now() + SETTLE_MS; ; ) {
				const not = await loose();
				if (not === undefined) break;
				if (Date.now() > deadline) return not;
				await pause(500, ctx);
				const stopped = await going(ctx);
				if (stopped !== undefined) return stopped;
			}
			return work.jobs.lock(sends(work.session), async (): Promise<MessageAnswer> => {
				const by = author ?? ({ kind: "agent", session: work.session, name: granted.name } as const);
				const control = await ctx.get(SessionControl, { session });
				const not = (await loose()) ?? (await ready(ctx));
				if (not !== undefined) return not;
				if (signal?.aborted === true) return no(STOPPED);
				sending = true;
				await control.send({ ...input, author: by, whenBusy: "followUp" }, ctx);
				return { kind: "sent" };
			});
		}, bound);
	} catch {
		if (!sending) return no(`the worker of ${row.key} can't be reached, so nothing was sent`);
		return no(`whether the worker of ${row.key} got it is not known: ${unsure}`);
	}
}

/** The orchestrator's own worker of task `key`, started under the role it has now; else why there is none. */
export async function workerFor(
	work: Work,
	key: string,
	root: Root,
): Promise<{ granted: Granted; row: WorkerRow } | No> {
	const granted = await authority(work, root);
	if ("why" in granted) return granted;
	const row = rowOf(granted.role, await work.store.rows({ orchestrator: work.session }, root), key);
	return "why" in row ? row : { granted, row };
}

/** The row of task `key` among `rows`, when it was started under `role`; else why there is none. */
function rowOf(role: Role, rows: readonly WorkerRow[], key: string): WorkerRow | No {
	const row = rows.find((each) => each.key === key);
	if (row === undefined) return no(`this session started no worker for ${key}`);
	return under(role, row) ? row : no(earlier(key));
}

/** Sends the worker of task `key` more words. */
async function message(
	work: Work,
	{ key, message: text, call }: { readonly key: string; readonly message: string; readonly call: string },
	root: Root,
): Promise<MessageAnswer> {
	const found = await workerFor(work, key, root);
	if ("why" in found) return found;
	const { granted, row } = found;
	if (!row.started) return no(`the worker of ${key} has not got its task yet: start it again with the same key`);
	const input = { text, requestId: `message:${call}`, unsure: "read it before you send this again" };
	const signal = root.abortSignal;
	return deliver(work, granted, row, input, goingUnder(work, granted, signal), signal, root);
}

/** A worker that is not there, or not in the worktree made for it: nothing of it is read. */
const GONE = { state: "gone", answer: "", uncommitted: 0, commits: "", amiss: "" } as const;

/** What `read` is asked. */
type Reading = {
	readonly key: string;
	readonly waitSeconds: number;
	readonly needs?: readonly string[] | undefined;
};

/**
 * What the worker of task `key` does and did, once it is no longer working or `waitSeconds` are over. The whole call is of
 * the giving of the role it arrived under: every row is held to that one, and it is asked again before git is, between the
 * workers compared, and last of all, with nothing awaited before the answer. `needs`: the tasks whose work it is said to
 * need; a key that is none of this role's other workers refuses the call before it waits.
 */
async function read(work: Work, { key, waitSeconds, needs }: Reading, root: Root): Promise<ReadAnswer> {
	const granted = await authority(work, root);
	if ("why" in granted) return granted;
	const going = goingUnder(work, granted, root.abortSignal);
	const before = await rowsFor(work, granted, key, needs, root);
	if ("why" in before) return before;
	let said = await saidBy(work, before.row, waitSeconds, going, root);
	if ("why" in said) return said;
	// A start may have gone on while it waited: from here on all is of the rows as they are now.
	const now = await rowsFor(work, granted, key, needs, root);
	if ("why" in now) return now;
	const { row, needed } = now;
	if (JSON.stringify(stateOf(row)) !== JSON.stringify(stateOf(before.row))) {
		said = await saidBy(work, row, 0, going, root);
		if ("why" in said) return said;
	}
	const off = await going(root);
	if (off !== undefined) return off;
	const done = said.state === "gone" ? undefined : await doneIn(work, row, needed, going, root);
	if (done !== undefined && "why" in done) return done;
	const told: Need[] = [];
	for (const [at, each] of needed.entries()) {
		const need = (await isOurs(work, each, root)) ? done?.needs[at] : undefined;
		told.push(need ?? untold(each.key, lost(each)));
	}
	const isHere = done !== undefined && (await isOurs(work, row, root));
	const stopped = await going(root);
	if (stopped !== undefined) return stopped;
	const worker = publicWorker(row);
	const compared = isHere ? told : needed.map((each) => untold(each.key, lost(row)));
	const asked = needs === undefined ? {} : { needs: compared };
	if (done === undefined || !isHere) return { kind: "read", worker, ...GONE, ...asked };
	const { stands, uncommitted, commits, amiss } = done;
	// Not in the worktree made for it, as git has it: what it says may be of other work.
	const answer = stands ? said.answer : "";
	return { kind: "read", worker, state: said.state, answer, uncommitted, commits, amiss, ...asked };
}

/** The rows of task `key` and of those it `needs`, all of one moment and started under `granted`; else why not. */
async function rowsFor(
	{ session, store }: Work,
	{ role }: Granted,
	key: string,
	needs: readonly string[] | undefined,
	root: Root,
): Promise<{ readonly row: WorkerRow; readonly needed: readonly WorkerRow[] } | No> {
	const rows = await store.rows({ orchestrator: session }, root);
	const row = rowOf(role, rows, key);
	if ("why" in row) return row;
	const needed: WorkerRow[] = [];
	for (const each of new Set(needs)) {
		if (each === key) return no(`${key} can't need itself`);
		const other = rowOf(role, rows, each);
		if ("why" in other) return other;
		needed.push(other);
	}
	return { row, needed };
}

/** Why nothing is told of worker `row`, which is not where it was left. */
const lost = ({ key, session }: WorkerRow) =>
	session === "" ? `the worker of ${key} is not known to have a session` : away(key);

/** What is said of a needed worker `key` that can't be compared. */
const untold = (key: string, why: string): Need => ({
	key,
	state: "notKnown",
	commit: "",
	within: "",
	why: why.slice(0, 1000),
});

/** The same of all of `needed`, for what is so of worker `row`, which needs them. */
const noneTold = (row: WorkerRow, needed: readonly WorkerRow[], why: string): readonly Need[] =>
	needed.map(({ key }) => untold(key, `the worker of ${row.key}: ${why}`));

/**
 * Why what was compared of a worktree at `then` no longer holds `now`; `undefined`: it does. `files`: also when it has
 * uncommitted files now and had none, or the other way round.
 */
function since(then: Stood, now: Stood | NoAnswer, files: boolean): string | undefined {
	if (now.kind === "no") return now.why;
	if (now.commit !== then.commit || now.base !== then.base) return "it moved while they were compared: read again";
	if (now.underWay !== "") return `${now.underWay} is under way in its worktree`;
	if (files && now.uncommitted > 0 !== then.uncommitted > 0)
		return "its uncommitted files changed while they were compared: read again";
	return undefined;
}

/**
 * What `needed` came to; `of`: what the worker that needs them was held to, when any was compared. `strayed`: why its own
 * worktree was seen not to be its own, or could not be read: nothing of it may be told, also when it is its own again.
 */
type Compared = {
	readonly needs: readonly Need[];
	readonly of?: { readonly tip: string; readonly its: Stood };
	readonly strayed?: string;
};

/**
 * Whether the commit worker `row`, in worktree `own`, is at contains those the workers `needed` are at, one answer for
 * each in their order (see `Need`); a refusal when the call may not go on. All are held to one commit of origin's default
 * branch. Once all are compared each needed one is looked at again: of one that changed meanwhile nothing is said. That
 * `own` and that branch are still the same is for the caller to ask after.
 */
async function comparedWith(
	work: Work,
	env: ExecutionEnv,
	{ row, own }: { readonly row: WorkerRow; readonly own: WorktreeRecord },
	needed: readonly WorkerRow[],
	going: Going,
	root: Root,
): Promise<Compared | No> {
	if (needed.length === 0) return { needs: [] };
	const none = (why: string): Compared => ({ needs: noneTold(row, needed, why) });
	// What fails here is of its own worktree, and the caller's to tell: only what is compared after may fail alone.
	const tip = await originDefault(env, own.path, root);
	if (tip === undefined) return none("the repository does not know origin's default branch");
	const its = await workOf(env, own, root, tip);
	if (its.kind === "no") return { ...none(its.why), ...(its.unsure === true ? { strayed: its.why } : {}) };
	try {
		if (its.underWay !== "") return none(`${its.underWay} is under way in its worktree`);
		type One = { readonly need: Need; readonly seen?: { readonly theirs: WorktreeRecord; readonly at: Stood } };
		const one = async (each: WorkerRow): Promise<One> => {
			const { key } = each;
			const not = (why: string): One => ({ need: untold(key, why) });
			if (!(await isOurs(work, each, root))) return not(lost(each));
			const theirs = await ownOf(work, each, root);
			if (theirs === undefined) return not("it has no worktree yet");
			// Whatever is committed there is not the work it was asked for.
			if (!each.started) return not("its task was not sent");
			const at = await workOf(env, theirs, root, tip);
			if (at.kind === "no") return not(at.why);
			if (at.underWay !== "") return not(`${at.underWay} is under way in its worktree`);
			const has = await contains(env, own.path, at.commit, its.commit, root);
			if (has === undefined) return not("git can't compare the two commits");
			const contained = !has ? "missing" : at.uncommitted > 0 ? "uncommitted" : "included";
			// Every worker contains where it began: that is no work of the other one.
			const state = at.commit === at.base ? "empty" : contained;
			return { need: { key, state, commit: at.commit, within: its.commit, why: "" }, seen: { theirs, at } };
		};
		const found: One[] = [];
		for (const each of needed) {
			const stopped = await going(root);
			if (stopped !== undefined) return stopped;
			found.push(await one(each));
		}
		const stopped = await going(root);
		if (stopped !== undefined) return stopped;
		const needs = await Promise.all(
			found.map(async ({ need, seen }): Promise<Need> => {
				if (seen === undefined) return need;
				const files = need.state === "included" || need.state === "uncommitted";
				const why = since(seen.at, await workOf(env, seen.theirs, root, tip), files);
				return why === undefined ? need : untold(need.key, why);
			}),
		);
		return { needs, of: { tip, its } };
	} catch {
		root.abortSignal?.throwIfAborted();
		return none("the worktrees can't be read now");
	}
}

/** What worker `row` does now and its newest answer, waiting for the end of its run as long as asked and `going`. */
async function saidBy(
	work: Work,
	row: WorkerRow,
	waitSeconds: number,
	going: Going,
	root: Root,
): Promise<{ readonly state: WorkerState; readonly answer: string } | No> {
	const session = row.session as SessionId;
	const gone = { state: "gone", answer: "" } as const;
	if (!(await isOurs(work, row, root))) return gone;
	if (!row.started) return { state: "unstarted", answer: "" };
	const deadline = Date.now() + waitSeconds * 1000;
	const bound = withAbortSignal(AbortSignal.timeout(PROCESS_MS + waitSeconds * 1000), root);
	try {
		return await work.host.root(async (ctx) => {
			const control = await ctx.get(SessionControl, { session });
			for (;;) {
				const { state, answers } = await control.answer({ entries: ENTRIES }, ctx);
				const answer = answers.at(-1)?.text ?? "";
				if (state !== "working") {
					const [facts] = await work.reaching.things.factsOf({ rows: [session] }, ctx);
					const asks = facts?.attention;
					return { state: asks === "failed" || asks === "needs-you" ? asks : "idle", answer };
				}
				if (Date.now() >= deadline) return { state, answer };
				await pause(POLL_MS, ctx);
				const stopped = await going(ctx);
				if (stopped !== undefined) return stopped;
				if (!(await isOurs(work, row, ctx))) return gone;
			}
		}, bound);
	} catch (error) {
		// Archived or removed while it was asked.
		if (isChordError(error) && !(await isOurs(work, row, root))) return gone;
		throw error;
	}
}

/** What git says of a worker's worktree; `stands`: git has it as the one made for the worker. */
type Done = {
	readonly stands: boolean;
	readonly uncommitted: number;
	readonly commits: string;
	readonly amiss: string;
	readonly needs: readonly Need[];
};

/**
 * What git says of worker `row`'s worktree, and what those `needed` come to, read with the orchestrator's own access to the
 * machine; a refusal when the call may not go on. That it is still the worktree made for the worker is asked again after
 * all the rest: where it is not, or git can't say, nothing read of it is told.
 */
async function doneIn(
	work: Work,
	row: WorkerRow,
	needed: readonly WorkerRow[],
	going: Going,
	root: Root,
): Promise<Done | No> {
	const { session: orchestrator, reaching } = work;
	const nothing = { uncommitted: 0, commits: "" };
	const none = (why: string): Done => ({
		...nothing,
		stands: false,
		amiss: why.slice(0, 1000),
		needs: noneTold(row, needed, why),
	});
	if (row.worktree === "") return none("it has no worktree yet");
	try {
		const own = await ownOf(work, row, root);
		if (own === undefined) return none("the worktree made for it is not known any more");
		const caller = { kind: "agent", session: orchestrator } as const;
		const env = await reachedFor(reaching, orchestrator, row.machine as MachineId, caller, root);
		const amiss = await standing(env, own.path, own, root);
		if (amiss !== undefined) return none(amiss);
		const made = asMade(env);
		const compared = await comparedWith(work, made, { row, own }, needed, going, root);
		if ("why" in compared) return compared;
		const { needs, of, strayed } = compared;
		// Comparing takes a while: what it did is read only of a worktree that is still its own.
		const other = strayed ?? (needed.length === 0 ? undefined : await standing(env, own.path, own, root));
		if (other !== undefined) return none(other);
		const done = await workIn(env, own, root);
		const facts =
			done.kind === "refused"
				? { ...nothing, stands: true, amiss: wordsFor(done).slice(0, 1000) }
				: { stands: true, uncommitted: done.uncommitted, commits: done.commits, amiss: "" };
		if (of === undefined) {
			const moved = await standing(env, own.path, own, root);
			return moved === undefined ? { ...facts, needs } : none(moved);
		}
		const tip = await originDefault(made, own.path, root);
		const now = await workOf(made, own, root, of.tip);
		if (now.kind === "no") return none(now.why);
		const why = since(of.its, now, false);
		if (why !== undefined) {
			// At another commit the facts may be of either; the worktree is the worker's still, and so is its answer.
			const its = now.commit === of.its.commit ? facts : { ...nothing, stands: true, amiss: why };
			return { ...its, needs: noneTold(row, needed, why) };
		}
		if (tip === of.tip) return { ...facts, needs };
		const moved = "origin's default branch moved, or is not known any more, while they were compared: read again";
		return { ...facts, needs: needed.map(({ key }) => untold(key, moved)) };
	} catch {
		root.abortSignal?.throwIfAborted();
		return none("its worktree can't be read now");
	}
}

/** Waits `ms`, or until `context` ends (then rejects). */
export function pause(ms: number, context: Context): Promise<void> {
	return awaitWithContext(new Promise((next) => setTimeout(next, ms)), context);
}
