// `SessionOverlap { session }` on the server: a person who may configure the session's agents is told which other open
// sessions' worktrees of the repository change the same files in their commits (see `overlap.ts`). Asked, never watched:
// nothing runs by itself, no agent is told, stopped or held up. Another session's worktree is read, and told of, only with
// the same rights there as here: Configure on its agents, and Use of the machine at that session. Both, and that each
// worktree is still the one that was read, are asked again right before the answer. Of any other session only that there
// is one is said. A worktree git no longer has for its session counts as none.

import {
	type Ctx,
	type FacetHost,
	forbidden,
	isChordError,
	type PiRoamPrincipal,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { answering, mayUse, reachedFor } from "./machine.ts";
import { messages } from "./messages.ts";
import { below } from "./names.ts";
import { between, type Changes, changesOf, isStill, originDefault } from "./overlap.ts";
import { type OverlapLook, SessionOverlap } from "./overlap-contract.ts";
import { mainLocation, ticksOn } from "./session.ts";
import { admitPresent } from "./session-worktree.ts";
import { publicOf, type WorktreeRecord, WorktreeStore } from "./store.ts";
import { claimOf, recorded } from "./worktree-git.ts";

/** The most other worktrees read at one time, the newest ones; and the most named of those that were not. */
const MOST = 12;

/** Another worktree as it was read. `both`: `null`: they share no file; `undefined`, as `changes`: not known. */
type Seen = {
	readonly row: WorktreeRecord;
	readonly changes?: Changes | undefined;
	readonly both?: Awaited<ReturnType<typeof between>>;
};

/** Serves `SessionOverlap` on `host`. */
export function serveSessionOverlap(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		SessionOverlap,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections).value;
			const store = self.get(WorktreeStore, {});
			const runtime = self.registry(ServerRuntime);

			const mayConfigure = async (of: SessionId, ctx: Ctx) =>
				caller.kind === "person" && (await ticksOn(runtime.value.host, of, caller, ctx)).includes("configure");
			/** Whether the person has, at session `of`, both rights they need here. */
			const mayRead = async ({ session: of, machine }: WorktreeRecord, ctx: Ctx): Promise<boolean> => {
				if (!(await mayConfigure(of, ctx))) return false;
				try {
					await mayUse({ things }, of, machine as Parameters<typeof mayUse>[2], caller, ctx);
					return true;
				} catch (error) {
					if (!isChordError(error, "forbidden")) throw error;
					return false;
				}
			};
			const allowed = async (ctx: Ctx) => {
				if (!(await mayConfigure(session, ctx)))
					throw forbidden("worktrees: no Configure on the session's agents", {
						message: messages.message("needsConfigure"),
					});
			};
			/** Where this session works, and its own worktree there; `undefined`: in none. */
			const own = async (ctx: Ctx) => {
				const at = await mainLocation(runtime.value.host, session, ctx);
				const rows = at === null ? [] : await store.rows({ session }, ctx);
				const row = rows.find(
					(e) => e.ready && e.machine === at?.machine && below(e.path, at.folder) !== undefined,
				);
				return at === null || row === undefined ? undefined : { at, row };
			};
			/** The worktrees of the other open sessions of `row`'s repository, oldest first. */
			const others = async ({ machine, repository }: WorktreeRecord, ctx: Ctx) => {
				const rest = (await store.made({ machine, repository }, ctx)).filter((each) => each.session !== session);
				const workspaces = [...new Set(rest.map((each) => each.session))] as unknown as WorkspaceId[];
				const known = await things.archivedOf({ workspaces }, ctx);
				return rest.filter(({ session: of }) =>
					known.some(({ workspace, archived }) => (workspace as string) === of && !archived),
				);
			};

			return {
				look: async (_args, ctx) => {
					await allowed(ctx);
					const here = await own(ctx);
					if (here === undefined) return { kind: "none" };
					const { at, row } = here;
					const env = await reachedFor({ things, keep }, session, at.machine, caller, ctx);
					const read = async (): Promise<OverlapLook> => {
						const unknown = { kind: "unknown" } as const;
						/** Which worktrees git has now, each with its session's claim; `undefined`: that can't be told. */
						const claims = async () => {
							const records = await recorded(env, row.repository, ctx);
							if ("kind" in records) return undefined;
							return (each: WorktreeRecord) =>
								records.some(({ path, locked }) => path === each.path && locked === claimOf(each.worktree));
						};
						const isHeld = await claims();
						if (isHeld === undefined) return unknown;
						const base = isHeld(row) ? await originDefault(env, row.path, ctx) : undefined;
						const ours = base === undefined ? undefined : await changesOf(env, publicOf(row), base, ctx);
						if (ours === undefined || base === undefined) return unknown;
						const open = (await others(row, ctx)).filter(isHeld);
						const mine: WorktreeRecord[] = [];
						for (const each of open) if (await mayRead(each, ctx)) mine.push(each);
						const seen: Seen[] = mine.slice(0, -MOST).map((each) => ({ row: each }));
						for (const each of mine.slice(-MOST)) {
							// The ones before took a while.
							if (!(await mayRead(each, ctx))) continue;
							const changes = await changesOf(env, publicOf(each), base, ctx);
							const both =
								changes === undefined ? undefined : await between(env, publicOf(row), ours, changes, ctx);
							seen.push({ row: each, changes, both });
						}
						// Said is only what still holds, and what the person may still hear: the commits, then git's claims and the
						// store, which know of one removed or replaced meanwhile (it counts nowhere), and the rights last of all.
						const still = await isStill(env, publicOf(row), ours, ctx);
						const held = await Promise.all(
							seen.map(async ({ row: each, changes, both }): Promise<Seen> => {
								const stands = changes !== undefined && (await isStill(env, publicOf(each), changes, ctx));
								return stands ? { row: each, changes, both } : { row: each };
							}),
						);
						const isHeldNow = await claims();
						const now = await own(ctx);
						if (!still || isHeldNow === undefined || !isHeldNow(row)) return unknown;
						if (now === undefined || !isSame(now.row, row) || now.at.machine !== at.machine) return unknown;
						const openNow = (await others(row, ctx)).filter(isHeldNow);
						const isThere = (each: WorktreeRecord) => openNow.some((one) => isSame(one, each));
						const told: Seen[] = [];
						for (const each of held) if (isThere(each.row) && (await mayRead(each.row, ctx))) told.push(each);
						await allowed(ctx);
						await mayUse({ things }, session, at.machine, caller, ctx);
						const unread = told
							.filter(({ both }) => both === undefined)
							.map((each) => each.row.branch.slice(0, 500));
						return {
							kind: "read",
							overlaps: told.flatMap(({ row: { worktree, session: of, branch }, both }) =>
								both == null ? [] : [{ worktree, session: of, branch: branch.slice(0, 500), ...both }],
							),
							clear: told.filter(({ both }) => both === null).length,
							hidden: open.filter(isThere).length - told.length,
							// The newest of them.
							unread: unread.slice(-MOST),
							unreadMore: Math.max(0, unread.length - MOST),
						};
					};
					return answering(read());
				},
			};
		},
		{ admit: admitPresent },
	);
}

/** Whether both are the same worktree, of the same session, at the same place and on the same branch. */
const isSame = (a: WorktreeRecord, b: WorktreeRecord) =>
	a.worktree === b.worktree &&
	a.session === b.session &&
	a.machine === b.machine &&
	a.repository === b.repository &&
	a.path === b.path &&
	a.branch === b.branch;
