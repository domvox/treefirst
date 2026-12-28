// `SessionWorktree { session }` on the server, for a person or an agent present in the session. `create`: a new worktree
// for where the session works, and the session moved there. `attach`: one on an existing branch. Both a person's alone,
// with Configure on the session's agents: no agent and no worker makes or moves one. `own`: which of the session's own
// worktrees holds a location, for the gate; `amiss`: what git says is wrong with it. `where`: where a location is in git. The machine rule is checked for the
// caller first (Use, or Work for the agents). The folder a worktree is made for is the one the server knows the session
// works in, never one the caller names, so nobody acts outside the session's repository here. A make runs to its end as
// the server, whoever waited for it: a caller that leaves never cuts one in half. A refusal leaves the session where it
// is, and the gate shut.

import {
	type Admission,
	type AdmitSelf,
	allow,
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Caller,
	type Ctx,
	deny,
	type FacetHost,
	forbidden,
	isChordError,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	callerOfPrincipal,
	type ExecutionEnv,
	givesTo,
	ServerRuntime,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { type MakeAnswer, type Refused, SessionWorktree, type WhereAnswer, type Worktree } from "./contract.ts";
import { firstLine } from "./git-run.ts";
import type { Jobs } from "./jobs.ts";
import { answering, placed, type Reaching, reachedFor } from "./machine.ts";
import { messages } from "./messages.ts";
import { below, joinPath, namedBranch, slugOf } from "./names.ts";
import { type Host, mainLocation, moveSession, ticksOn } from "./session.ts";
import { publicOf, toldAgents, type WorktreeRecord, WorktreeStore } from "./store.ts";
import { type From, type Ledger, type MadeWorktree, makeNew, makeOnBranch, standing, whereIs } from "./worktree-git.ts";

/** A refusal (see `Refused`). */
function refused(reason: Refused["reason"], detail = ""): Refused {
	return { kind: "refused", reason, detail: detail.slice(0, 1000) };
}

/** A failure's words for a refusal's detail: a refusal's own text, else the error's first line. */
export function wordsOf(error: unknown): string {
	return firstLine(isChordError(error) ? error.message : String(error));
}

/** What a make works with: the machines, the store, the server's host and the work in flight. */
export type Making = {
	readonly session: SessionId;
	readonly caller: Caller;
	readonly reaching: Reaching;
	readonly store: Reference<typeof WorktreeStore>;
	readonly host: Host;
	readonly jobs: Jobs;
	/** The only machine it may be made on; any the session works on when left out. */
	readonly only?: string;
};

/** Makes, or finds made before, a worktree on `env` for the repository `from` is in. */
export type Make = (env: ExecutionEnv, from: From, ledger: Ledger, ctx: Ctx) => Promise<MadeWorktree | Refused>;

/** Serves `SessionWorktree` on `host`, its work in flight in `jobs`. */
export function serveSessionWorktree(host: FacetHost<PiRoamPrincipal>, jobs: Jobs): void {
	host.serve(
		SessionWorktree,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			// What git printed may repeat what is in a file: it is for people only.
			const person = caller.kind === "person";
			const told = (own: Worktree | null) => (own === null || person ? own : toldAgents(own));
			const reaching: Reaching = { things: self.get(Things, {}), keep: self.registry(MachineConnections).value };
			const store = self.get(WorktreeStore, {});
			const runtime = self.registry(ServerRuntime);
			/** `make` for this caller, one of the session's at a time, to its end; refused unless a person configures it. */
			const byPerson = async (make: Make, ctx: Ctx): Promise<MakeAnswer> => {
				const work: Making = { session, caller, reaching, store, host: runtime.value.host, jobs };
				if (caller.kind !== "person")
					throw forbidden("worktrees: a person makes a session's worktree, in its Worktree pane", {
						message: messages.message("personOnly"),
					});
				if (!(await ticksOn(work.host, session, caller, ctx)).includes("configure"))
					throw forbidden("worktrees: no Configure on the session's agents", {
						message: messages.message("needsConfigure"),
					});
				const making = jobs.lock(`session\n${session}`, () =>
					work.host.root((root) => makeAndMove(work, make, root), BACKGROUND_CONTEXT),
				);
				return awaitWithContext(making, ctx);
			};
			/**
			 * What `act` answers, for a caller that may go at any moment, a gate as its agent is stopped or a page as it is
			 * closed: only the waiting ends with it, and nothing the store has begun is cut off.
			 */
			const answerTo = <T>(
				ctx: Ctx,
				act: (reads: Pick<Making, "reaching" | "store">, root: Ctx<PiRoamPrincipal>) => Promise<T>,
			): Promise<T> => {
				const answer = runtime.value.host.root(async (root) => {
					const own = { things: await root.get(Things, {}), keep: reaching.keep };
					return act({ reaching: own, store: await root.get(WorktreeStore, {}) }, root);
				}, BACKGROUND_CONTEXT);
				return awaitWithContext(answer, ctx);
			};
			return {
				worktrees: self.list("worktrees", [
					[person ? store.worktrees.ofSession : store.told.ofSession, { session }],
				]).value,
				create: (_args, ctx) =>
					byPerson((env, from, ledger, root) => makeNew(env, from, slugOf(session), ledger, root), ctx),
				attach: ({ ref }, ctx) =>
					byPerson((env, from, ledger, root) => makeOnBranch(env, from, namedBranch(ref), ledger, root), ctx),
				own: ({ at }, ctx) =>
					answerTo(ctx, async (own, root) => told(ownAt(await own.store.rows({ session }, root), at))),
				amiss: ({ at }, ctx) =>
					answerTo(ctx, async (reads, root) => {
						const own = ownAt(await reads.store.rows({ session }, root), at);
						if (own === null) return "";
						let env: ExecutionEnv;
						try {
							env = await reachedFor(reads.reaching, session, at.machine, caller, root);
						} catch (error) {
							// The caller's own missing Use says nothing of the worktree, nor of the agents, who have theirs.
							if (isChordError(error) && error.code === "forbidden") return "";
							throw error;
						}
						const why = await answering(standing(env, at.folder, own, root, person));
						return (why ?? "").slice(0, 1000);
					}),
				where: ({ at }, ctx) =>
					answerTo(ctx, async (reads, root): Promise<WhereAnswer> => {
						const env = await reachedFor(reads.reaching, session, at.machine, caller, root);
						const folder = await placed(env, at.folder, root);
						const known = await reads.store.repositoryAt({ machine: at.machine, folder }, root);
						const where = await answering(whereIs(env, folder, known, root));
						// A worktree that lost its `.git` is in none, whatever is further up.
						if (where.kind === "refused" && where.reason === "changed") return { kind: "notRepository" };
						if (where.kind === "refused")
							return where.reason === "notRepository" || where.reason === "gitMissing"
								? { kind: where.reason }
								: { kind: "failed", detail: person ? where.detail : "git failed" };
						const own = ownAt(await reads.store.rows({ session }, root), {
							machine: at.machine,
							folder: where.top,
						});
						return {
							kind: "repository",
							repository: where.repository,
							folder: where.top,
							branch: where.branch,
							worktree: told(own),
						};
					}),
			};
		},
		{ admit: admitPresent },
	);
}

/** Which of `rows` (one session's) git made whole and holds `at`. */
function ownAt(
	rows: readonly WorktreeRecord[],
	at: { readonly machine: string; readonly folder: string },
): Worktree | null {
	const row = rows.find(
		(each) => each.ready && each.machine === at.machine && below(each.path, at.folder) !== undefined,
	);
	return row === undefined ? null : publicOf(row);
}

/**
 * Reaches the machine the session works on for the caller, makes a worktree there with `make` and moves the session to
 * it. Tried once: a machine lost on the way refuses, and the person's next ask goes on from what is there.
 */
export async function makeAndMove(work: Making, make: Make, ctx: Ctx<PiRoamPrincipal>): Promise<MakeAnswer> {
	const { session, caller, reaching, host } = work;
	const at = await mainLocation(host, session, ctx);
	if (at === null) return refused("nowhere");
	if (work.only !== undefined && at.machine !== work.only)
		return refused("changed", "it works on another machine now");
	let made: MadeWorktree | Refused;
	try {
		const env = await reachedFor(reaching, session, at.machine, caller, ctx);
		made = await make(env, await startOf(work, env, at, ctx), ledgerOf(work, at, ctx), ctx);
	} catch (error) {
		return refused("unreachable", wordsOf(error));
	}
	if (made.kind !== "made") return made;
	// Made before, and the session in it: it stays at its folder there.
	if (below(made.worktree.path, at.folder) !== undefined) return { ...made, location: at };
	try {
		const location = await moveSession(host, session, { machine: at.machine, folder: made.folder as never }, ctx);
		return { kind: "made", worktree: made.worktree, location };
	} catch (error) {
		return refused("moveFailed", `${made.worktree.path}: ${wordsOf(error)}`);
	}
}

/**
 * Where a make starts: where the session works; in a worktree of its own that is gone from disk, or its `.git`, the
 * repository's main checkout (only read there), so that the make can say so, or attach another branch. In a worktree made
 * here, another session's too, with the repository it was made for: the make asks git after this, and holds it to that.
 */
async function startOf(work: Making, env: ExecutionEnv, at: Location, ctx: Ctx<PiRoamPrincipal>): Promise<From> {
	const own = ownAt(await work.store.rows({ session: work.session }, ctx), at);
	if (own !== null) {
		const there = await env.exists(joinPath(own.path, ".git"), ctx);
		if (there.ok && !there.value) return { folder: own.repository, repository: own.repository };
	}
	const folder = await placed(env, at.folder, ctx);
	return { folder, repository: await work.store.repositoryAt({ machine: at.machine, folder }, ctx) };
}

/** The ledger of a session's makes on the machine of `at`: the session's rows, and the locks of `jobs`. */
function ledgerOf({ session, store, jobs }: Making, { machine }: Location, ctx: Ctx<PiRoamPrincipal>): Ledger {
	return {
		// Not by the machine: one may be reached as two (This device, and itself over SSH).
		lock: (what, folder, work) => jobs.lock(`${what}\n${folder}`, work),
		begun: async (path) =>
			(await store.rows({ session }, ctx)).find((row) => row.machine === machine && row.path === path),
		elsewhere: async (path, repository) => (await store.elsewhere({ machine, path, repository }, ctx))[0],
		begin: (making, place) => store.add({ session, machine, place, ...making }, ctx),
		distrust: async (worktree) => {
			await store.distrust({ worktree }, ctx);
		},
		finish: (worktree) => store.finish({ worktree }, ctx),
		drop: async (worktree) => {
			await store.forget({ worktree }, ctx);
		},
	};
}

/** The denial of a caller not present in the session. */
const NOT_HERE: Admission<never> = deny("worktrees: not present in this session", messages.message("notPresent"));

/** A present caller's admission: one value, so an unchanged one re-admits nobody. */
const PRESENT: Admission<Record<string, never>> = allow({});

/**
 * The admission of a person or an agent present in session `session` (a row of its own in the answers, live; `session`
 * is the caller's text, so an inherited property of the answers is no row).
 */
export function admitPresent(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const answers = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? PRESENT : NOT_HERE));
}
