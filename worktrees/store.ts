// The plugin's store on the server (`WorktreeStore`): every worktree the plugin made (table `worktrees`: its session,
// machine, repository, path, branch, base, when; written before git makes it and `ready` once it is made, so one cut
// off is known and found again). It checks no caller: `SessionWorktree` does. Version 1; a change of a column is a new
// version with a migration.

import {
	and,
	arr,
	bool,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	method,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { Worktree, WorktreeId } from "./contract.ts";
import { below } from "./names.ts";
import { worktreesPlugin } from "./plugin.ts";

/** What a new worktree's row holds (its id and time the store gives). */
const NEW_FIELDS = {
	session: SessionId,
	machine: str(),
	repository: str(),
	path: str(),
	branch: str(),
	base: str(),
	note: str(),
	made: bool(),
	/** Whether its make makes its branch too. */
	newBranch: bool(),
	/** How its place stood right before git made it (`beside.ts`); `""` once it is made, when not known, or not safe. */
	place: str(),
};
const NewWorktree = obj(NEW_FIELDS);

/**
 * A worktree as the store keeps it: the public `Worktree`, whether git made it whole (`ready`; people see only those)
 * and whether its make makes its branch too (`newBranch`).
 */
export const WorktreeRecord = obj({ ...NEW_FIELDS, worktree: WorktreeId, createdAt: EpochMs, ready: bool() });

/** A worktree as the store keeps it (see `WorktreeRecord`). */
export type WorktreeRecord = Static<typeof WorktreeRecord>;

/** Every worktree; their named queries and every write. */
export const WorktreeStore = worktreesPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** Session `session`'s worktrees git made whole, oldest first. */
		worktrees: queries(Worktree, { ofSession: obj({ session: SessionId }) }),
		/** The same, as agents are told of them (`toldAgents`). */
		told: queries(Worktree, { ofSession: obj({ session: SessionId }) }),
		/** Every row of session `session`, oldest first, those never finished included. */
		rows: method(obj({ session: SessionId }), arr(WorktreeRecord)),
		/** The rows at `path` of `machine`, whichever session's, of other repositories than `repository`: one at most. */
		elsewhere: method(obj({ machine: str(), path: str(), repository: str() }), arr(WorktreeRecord)),
		/**
		 * The repository of the worktree made at `folder` of `machine` or above it, whichever session's (`""`: none was): what
		 * git has to find there.
		 */
		repositoryAt: method(obj({ machine: str(), folder: str() }), str()),
		/** The rows of repository `repository` on `machine` git made whole, whichever session's, oldest first. */
		made: method(obj({ machine: str(), repository: str() }), arr(WorktreeRecord)),
		/**
		 * A new worktree's row, before git makes it (not `ready`). It takes the place of any other of its machine and path,
		 * whichever session's (a path is one session's at most): its make asked git first, which has none of them there.
		 */
		add: method(NewWorktree, WorktreeId),
		/** Git made worktree `worktree`. */
		finish: method(obj({ worktree: WorktreeId }), Worktree),
		/** Git made worktree `worktree` in a place found unsafe after: its `place` is known no more. */
		distrust: method(obj({ worktree: WorktreeId })),
		/** Forgets worktree `worktree` (its row only): git made nothing of it. Safe to repeat. */
		forget: method(obj({ worktree: WorktreeId })),
	},
});

/** One row per worktree. Index `by_session`: a session's worktrees in the order they were made. */
const Worktrees = worktreesPlugin.table("worktrees", {
	version: 1,
	columns: {
		worktree: str<WorktreeId>(),
		session: SessionId,
		machine: str(),
		repository: str(),
		path: str(),
		branch: str(),
		base: str(),
		note: str(),
		made: bool(),
		createdAt: EpochMs,
		ready: bool(),
		newBranch: bool(),
	},
	key: ["worktree"],
	indexes: { by_session: ["session", "createdAt"] },
});

/**
 * How the places of those not finished stood (`WorktreeRecord.place`), from the make's start until its end. A table of
 * its own, so that an earlier version of the plugin reads the other as it is.
 */
const Places = worktreesPlugin.table("places", {
	version: 1,
	columns: { worktree: str<WorktreeId>(), place: str() },
	key: ["worktree"],
});

/** A stored worktree as people and agents see it. */
export function publicOf(row: Omit<WorktreeRecord, "place">): Worktree {
	return {
		worktree: row.worktree,
		session: row.session,
		machine: row.machine,
		repository: row.repository,
		path: row.path,
		branch: row.branch,
		base: row.base,
		note: row.note,
		made: row.made,
		createdAt: row.createdAt,
	};
}

/** `worktree` for agents: without what git printed when origin was not read. */
export const toldAgents = (worktree: Worktree): Worktree => ({
	...worktree,
	note: worktree.note === "" ? "" : "origin could not be read",
});

/** The columns `publicOf` reads. */
const PUBLIC_READS = [
	"worktree",
	"session",
	"machine",
	"repository",
	"path",
	"branch",
	"base",
	"note",
	"made",
	"createdAt",
] as const;

/** Serves `WorktreeStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(WorktreeStore, (_params, self) => {
		const worktrees = self.table(Worktrees);
		const places = self.table(Places);
		type Changes = Parameters<Parameters<typeof self.tx>[0]>[0];
		const withPlace = async (tx: Changes, row: Omit<WorktreeRecord, "place">): Promise<WorktreeRecord> => ({
			...row,
			place: (await tx.get(places, { worktree: row.worktree }))?.place ?? "",
		});
		const noPlace = async (tx: Changes, worktree: WorktreeId) => {
			if ((await tx.get(places, { worktree })) !== undefined) tx.delete(places, { worktree });
		};
		// Index `by_session`: the session fixed, then `createdAt`.
		const worktreesOf = ({ session }: { session: SessionId }) =>
			query(Worktrees)
				.where((w) => and(eq(w.session, session), eq(w.ready, true)))
				.orderBy((w) => w.createdAt, "asc");
		// Few rows, one per worktree made: read whole where a path is asked about, so that no index is needed for it.
		const everyRow = query(Worktrees).orderBy((w) => w.worktree, "asc");
		return {
			worktrees: self.queries(worktrees, { map: publicOf, reads: [...PUBLIC_READS] }, { ofSession: worktreesOf }),
			told: self.queries(
				worktrees,
				{ map: (row) => toldAgents(publicOf(row)), reads: [...PUBLIC_READS] },
				{ ofSession: worktreesOf },
			),
			rows: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const found: WorktreeRecord[] = [];
					const of = query(Worktrees)
						.where((w) => eq(w.session, session))
						.orderBy((w) => w.createdAt, "asc");
					for await (const row of tx.rows(worktrees, of)) found.push(await withPlace(tx, row));
					return found;
				}, ctx),
			elsewhere: ({ machine, path, repository }, ctx) =>
				self.tx(async (tx) => {
					const found: WorktreeRecord[] = [];
					for await (const row of tx.rows(worktrees, everyRow))
						if (row.machine === machine && row.path === path && row.repository !== repository)
							found.push(await withPlace(tx, row));
					return found;
				}, ctx),
			repositoryAt: ({ machine, folder }, ctx) =>
				self.tx(async (tx) => {
					let nearest = { path: "", repository: "" };
					for await (const { ready, machine: on, path, repository } of tx.rows(worktrees, everyRow))
						if (ready && on === machine && below(path, folder) !== undefined && path.length > nearest.path.length)
							nearest = { path, repository };
					return nearest.repository;
				}, ctx),
			made: ({ machine, repository }, ctx) =>
				self.tx(async (tx) => {
					const found: WorktreeRecord[] = [];
					for await (const row of tx.rows(worktrees, everyRow))
						if (row.ready && row.machine === machine && row.repository === repository)
							found.push(await withPlace(tx, row));
					return found.sort((one, two) => one.createdAt - two.createdAt);
				}, ctx),
			add: ({ place, ...input }, ctx) =>
				self.tx(async (tx) => {
					for await (const { worktree, machine, path } of tx.rows(worktrees, everyRow))
						if (machine === input.machine && path === input.path) {
							tx.delete(worktrees, { worktree });
							await noPlace(tx, worktree);
						}
					const row = { ...input, worktree: uuidv7() as WorktreeId, createdAt: epochNow(), ready: false };
					tx.put(worktrees, row);
					tx.put(places, { worktree: row.worktree, place });
					return row.worktree;
				}, ctx),
			finish: ({ worktree }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(worktrees, { worktree });
					if (row === undefined) throw new Error(`worktrees: no row ${worktree}`);
					tx.put(worktrees, { ...row, ready: true });
					await noPlace(tx, worktree);
					return publicOf(row);
				}, ctx),
			distrust: ({ worktree }, ctx) =>
				self.tx(async (tx) => {
					await noPlace(tx, worktree);
					return null;
				}, ctx),
			forget: ({ worktree }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(worktrees, { worktree })) !== undefined) tx.delete(worktrees, { worktree });
					await noPlace(tx, worktree);
					return null;
				}, ctx),
		};
	});
}
