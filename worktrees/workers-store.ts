// The store of the orchestrators and their workers (`WorkersStore`), beside `store.ts` and without a change to it, so an
// earlier version of the plugin runs on the same data. Table `orchestrators`: one row per session with the role. Table
// `workers`: one row per task an orchestrator asked for, written before its session is made and never made anew, so a
// task asked twice, also after a restart, finds its own worker. A worker's row outlives its session (its key stays
// taken); both go with the orchestrator's session. It checks no caller: `SessionWorkers` does.

import {
	and,
	arr,
	bool,
	type Context,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	gt,
	method,
	nul,
	obj,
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
import { Things } from "@earendil-works/pi-roam/v1/server";
import { worktreesPlugin } from "./plugin.ts";
import { forgetRemoved, type NextSession } from "./removed.ts";
import { GrantId, Role, Worker, WorkerId } from "./workers-contract.ts";

/**
 * What a new worker's row holds; `digest`: its task's, so another task under its key is told apart; `grant` and
 * `project`: the role it was asked for under.
 */
const NEW_FIELDS = {
	orchestrator: SessionId,
	grant: GrantId,
	project: WorkspaceId,
	key: str(),
	name: str(),
	digest: str(),
	machine: str(),
	repository: str(),
};

/** A worker as the store keeps it; `worktree`: its own one's id (`WorktreeId`), `""` until it has one. */
const Row = obj({
	...NEW_FIELDS,
	worker: WorkerId,
	session: str(),
	worktree: str(),
	path: str(),
	branch: str(),
	started: bool(),
	createdAt: EpochMs,
});

/** A worker as the store keeps it (see `Row`). */
export type WorkerRow = Static<typeof Row>;

/** The roles, the workers and every write. */
export const WorkersStore = worktreesPlugin.local("workers-store", {
	version: 1,
	params: {},
	members: {
		roles: queries(Role, { ofSession: obj({ session: SessionId }) }),
		workers: queries(Worker, {
			ofOrchestrator: obj({ orchestrator: SessionId }),
			ofSession: obj({ session: SessionId }),
		}),
		role: method(obj({ session: SessionId }), union([Role, nul()])),
		/** The roles held in project `project`: one at most, unless a session with one was moved there. */
		rolesIn: method(obj({ project: WorkspaceId }), arr(Role)),
		give: method(Role),
		/** Takes session `session`'s role; with `grant` only that giving of it. Safe to repeat. */
		take: method(obj({ session: SessionId, grant: opt(GrantId) })),
		/** Every worker of `orchestrator`, oldest first. */
		rows: method(obj({ orchestrator: SessionId }), arr(Row)),
		/** The row session `session` is a worker by. */
		workerOf: method(obj({ session: SessionId }), union([Row, nul()])),
		/** A new task's row, no session yet. Throws when the orchestrator has one under the key. */
		begin: method(obj(NEW_FIELDS), Row),
		/** What became known of worker `worker`: its session, its worktree, that its task was sent. */
		update: method(
			obj({ worker: WorkerId, session: str(), worktree: str(), path: str(), branch: str(), started: bool() }),
			Row,
		),
		/** Forgets a task whose session was surely not made. */
		drop: method(obj({ worker: WorkerId })),
		/** Forgets session `session` as an orchestrator: its role and its workers' rows. Safe to repeat. */
		forget: method(obj({ session: SessionId })),
	},
});

const Orchestrators = worktreesPlugin.table("orchestrators", {
	version: 1,
	columns: {
		grant: str<GrantId>(),
		session: SessionId,
		project: WorkspaceId,
		machine: str(),
		repository: str(),
		folder: str(),
		person: PersonId,
		since: EpochMs,
	},
	key: ["session"],
});

/** Index `by_orchestrator`: an orchestrator's workers as they were asked for; `by_session`: whose worker one is. */
const Workers = worktreesPlugin.table("workers", {
	version: 1,
	columns: {
		worker: str<WorkerId>(),
		orchestrator: SessionId,
		grant: str<GrantId>(),
		project: WorkspaceId,
		key: str(),
		name: str(),
		digest: str(),
		session: str(),
		worktree: str(),
		machine: str(),
		repository: str(),
		path: str(),
		branch: str(),
		started: bool(),
		createdAt: EpochMs,
	},
	key: ["worker"],
	indexes: { by_orchestrator: ["orchestrator", "createdAt"], by_session: ["session", "createdAt"] },
});

/** A stored worker as people and agents see it. */
export function publicWorker({
	digest: _digest,
	project: _project,
	worktree: _worktree,
	...worker
}: WorkerRow): Worker {
	return worker;
}

const PUBLIC_READS = [
	"worker",
	"orchestrator",
	"grant",
	"key",
	"name",
	"session",
	"machine",
	"repository",
	"path",
	"branch",
	"started",
	"createdAt",
] as const;

/** Serves `WorkersStore` on `host`. */
export function serveWorkersStore(host: FacetHost<PiRoamPrincipal>): void {
	let isSwept = false;
	host.serve(WorkersStore, (_params, self) => {
		const orchestrators = self.table(Orchestrators);
		const workers = self.table(Workers);
		const ofOrchestrator = ({ orchestrator }: { orchestrator: SessionId }) =>
			query(Workers)
				.where((w) => eq(w.orchestrator, orchestrator))
				.orderBy((w) => w.createdAt, "asc");
		const ofSession = ({ session }: { session: SessionId }) =>
			query(Workers)
				.where((w) => eq(w.session, session))
				.orderBy((w) => w.createdAt, "asc");
		const forget = (session: SessionId, ctx: Context) =>
			self.tx(async (tx) => {
				if ((await tx.get(orchestrators, { session })) !== undefined) tx.delete(orchestrators, { session });
				for await (const { worker } of tx.rows(workers, ofOrchestrator({ orchestrator: session })))
					tx.delete(workers, { worker });
				return null;
			}, ctx);
		const things = self.get(Things, {});
		self.open(
			async (ctx) => {
				if (isSwept) return;
				const roles: NextSession = (last, own) =>
					self.tx(async (tx) => {
						const next = query(Orchestrators)
							.where((o) => gt(o.session, last as SessionId))
							.orderBy((o) => o.session, "asc");
						return (await tx.page(orchestrators, next, 1)).items[0]?.session;
					}, own);
				const theirs: NextSession = (last, own) =>
					self.tx(async (tx) => {
						const next = query(Workers)
							.where((w) => gt(w.orchestrator, last as SessionId))
							.orderBy((w) => w.orchestrator, "asc");
						return (await tx.page(workers, next, 1)).items[0]?.orchestrator;
					}, own);
				await forgetRemoved(things, [roles, theirs], forget, ctx);
				isSwept = true;
			},
			() => undefined,
		);
		return {
			roles: self.queries(
				orchestrators,
				{
					map: (row): Role => ({ ...row }),
					reads: ["grant", "session", "project", "machine", "repository", "folder", "person", "since"],
				},
				{
					ofSession: ({ session }: { session: SessionId }) =>
						query(Orchestrators).where((o) => eq(o.session, session)),
				},
			),
			workers: self.queries(
				workers,
				{
					map: ({
						worker,
						orchestrator,
						grant,
						key,
						name,
						session,
						machine,
						repository,
						path,
						branch,
						started,
						createdAt,
					}) => ({
						worker,
						orchestrator,
						grant,
						key,
						name,
						session,
						machine,
						repository,
						path,
						branch,
						started,
						createdAt,
					}),
					reads: [...PUBLIC_READS],
				},
				{ ofOrchestrator, ofSession },
			),
			role: ({ session }, ctx) => self.tx(async (tx) => (await tx.get(orchestrators, { session })) ?? null, ctx),
			rolesIn: ({ project }, ctx) =>
				self.tx(async (tx) => {
					const found: Role[] = [];
					// One row per orchestrator, few: read whole, so that no index is needed.
					for await (const row of tx.rows(
						orchestrators,
						query(Orchestrators).orderBy((o) => o.session, "asc"),
					))
						if (row.project === project) found.push(row);
					return found;
				}, ctx),
			give: (role, ctx) =>
				self.tx(async (tx) => {
					tx.put(orchestrators, role);
					return null;
				}, ctx),
			take: ({ session, grant }, ctx) =>
				self.tx(async (tx) => {
					const role = await tx.get(orchestrators, { session });
					if (role !== undefined && (grant === undefined || role.grant === grant))
						tx.delete(orchestrators, { session });
					return null;
				}, ctx),
			rows: ({ orchestrator }, ctx) =>
				self.tx(async (tx) => {
					const found: WorkerRow[] = [];
					for await (const row of tx.rows(workers, ofOrchestrator({ orchestrator }))) found.push(row);
					return found;
				}, ctx),
			workerOf: ({ session }, ctx) =>
				self.tx(async (tx) => {
					for await (const row of tx.rows(workers, ofSession({ session }))) return row;
					return null;
				}, ctx),
			begin: (input, ctx) =>
				self.tx(async (tx) => {
					const same = query(Workers).where((w) =>
						and(eq(w.orchestrator, input.orchestrator), eq(w.key, input.key)),
					);
					for await (const row of tx.rows(workers, same)) throw new Error(`worktrees: ${row.key} has a worker`);
					const row = {
						...input,
						worker: uuidv7() as WorkerId,
						session: "",
						worktree: "",
						path: "",
						branch: "",
						started: false,
						createdAt: epochNow(),
					};
					tx.put(workers, row);
					return row;
				}, ctx),
			update: ({ worker, ...known }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(workers, { worker });
					if (row === undefined) throw new Error(`worktrees: no worker ${worker}`);
					const next = { ...row, ...known };
					tx.put(workers, next);
					return next;
				}, ctx),
			drop: ({ worker }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(workers, { worker })) !== undefined) tx.delete(workers, { worker });
					return null;
				}, ctx),
			forget: ({ session }, ctx) => forget(session, ctx),
		};
	});
}
