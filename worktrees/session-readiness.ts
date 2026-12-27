// `SessionReadiness { session }` on the server (see `readiness-contract.ts`): who may ask, which of the plugin's worktrees
// it is about, and whether anybody is seen writing there. Each answer is given only after the rights were asked for again:
// reading takes a while. The worktree stays its session's: nothing here hands it to another.

import { type Ctx, epochNow, type FacetHost, forbidden, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, type ExecutionEnv, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { forgeAt, isOpen } from "./forge.ts";
import { contentsOf, filesOf, gitFolderOf, underWay } from "./git-state.ts";
import type { Jobs } from "./jobs.ts";
import type { PlanBlocker, RemovalBlocker } from "./lifecycle-contract.ts";
import { answering, mayUse, reachedFor } from "./machine.ts";
import { messages } from "./messages.ts";
import { below } from "./names.ts";
import { OpeningStore } from "./openings.ts";
import { commitOf, lookAt, originOf } from "./pull-request.ts";
import { type ResumeRecord, SessionReadiness } from "./readiness-contract.ts";
import { processesIn } from "./removal.ts";
import { countsOf, ResumeStore, resumeText } from "./resume.ts";
import { mainLocation, ticksOn } from "./session.ts";
import { atWork, openingsFor } from "./session-lifecycle.ts";
import { admitPresent } from "./session-worktree.ts";
import { publicOf, type WorktreeRecord, WorktreeStore } from "./store.ts";
import { standing } from "./worktree-git.ts";

/** Serves `SessionReadiness` on `host`; `serveSessionLifecycle` serves the list of sessions it looks through. */
export function serveSessionReadiness(host: FacetHost<PiRoamPrincipal>, jobs: Jobs): void {
	host.serve(
		SessionReadiness,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections).value;
			const store = self.get(WorktreeStore, {});
			const records = self.get(ResumeStore, {});
			const openings = self.get(OpeningStore, {});
			const runtime = self.registry(ServerRuntime);

			const person = async (ctx: Ctx): Promise<void> => {
				if (
					caller.kind !== "person" ||
					!(await ticksOn(runtime.value.host, session, caller, ctx)).includes("configure")
				)
					throw forbidden("worktrees: no Configure on the session's agents", {
						message: messages.message("needsConfigure"),
					});
			};
			/** This session's worktree it works in now; `undefined`: it is in none of its own. The machine may be out of reach. */
			const own = async (ctx: Ctx) => {
				await person(ctx);
				const at = await mainLocation(runtime.value.host, session, ctx);
				if (at === null) return person(ctx).then(() => undefined);
				const still = async () => {
					await person(ctx);
					await mayUse({ things }, session, at.machine, caller, ctx);
				};
				const rows = await store.rows({ session }, ctx);
				const row = rows.find((e) => e.ready && e.machine === at.machine && below(e.path, at.folder) !== undefined);
				await still();
				return row === undefined ? undefined : { row, still, machine: at.machine };
			};
			/** That, and its machine, reached. */
			const here = async (ctx: Ctx) => {
				const its = await own(ctx);
				if (its === undefined) return undefined;
				return { ...its, env: await reachedFor({ things, keep }, session, its.machine, caller, ctx) };
			};
			/** What `work` comes to, said only to one who still has the rights: an answer, a reason and an error alike. */
			const told = async <T>(still: () => Promise<void>, work: () => Promise<T>): Promise<T> => {
				try {
					return await answering(work());
				} finally {
					await still();
				}
			};
			/** Whether another session's Pi worktree job runs in this repository right now. */
			const besideIt = (row: WorktreeRecord) => jobs.busy(`repository\n${row.repository}`);
			/**
			 * Runs `work` while nothing else in Pi changes this session's worktree or sends its branch; `undefined`, and it did
			 * not run: something does right now. In the order every other job takes its turns in.
			 */
			const alone = <T>(row: WorktreeRecord, work: () => Promise<T>): Promise<T> | undefined => {
				const [its, path] = [`session\n${row.session}`, `path\n${row.path}`];
				if (jobs.busy(its) || besideIt(row) || jobs.busy(path)) return undefined;
				return jobs.lock(its, () => jobs.lock(path, work));
			};
			/** Everyone seen at work in worktree `row` now, and what is not finished there; what can't be told counts. */
			const writers = async (env: ExecutionEnv, row: WorktreeRecord, ctx: Ctx) => {
				const found: (RemovalBlocker | PlanBlocker)[] = [
					...(await atWork(runtime.value.host, things, row, caller, ctx)),
				];
				if (besideIt(row)) found.push(OTHER_JOB);
				const inside = await processesIn(env, row.path, ctx);
				if (inside === undefined) found.push({ reason: "unknown", detail: "which processes run there" });
				else if (inside.length > 0) found.push({ reason: "process", detail: inside.join(", ").slice(0, 1000) });
				const folder = await gitFolderOf(env, row.path, ctx);
				const busy = folder === undefined ? "something git can't name" : await underWay(env, folder, ctx);
				if (busy !== "") found.push({ reason: "underWay", detail: busy });
				return found;
			};
			/** The commit worktree `row` is at and how many files are not committed; `undefined`: it does not stand as made. */
			const standsAt = async (env: ExecutionEnv, row: WorktreeRecord, ctx: Ctx) => {
				if ((await standing(env, row.path, row, ctx, true)) !== undefined) return undefined;
				const commit = await commitOf(env, row.path, ctx);
				const files = await filesOf(env, row.path, ctx);
				return commit === "" || files === undefined ? undefined : { commit, uncommitted: files.changed.length };
			};
			/** That, and what those files hold (`contents`; `undefined`: that can't be told). */
			const stateOf = async (env: ExecutionEnv, row: WorktreeRecord, ctx: Ctx): Promise<State | undefined> => {
				const at = await standsAt(env, row, ctx);
				if (at === undefined) return undefined;
				return { ...at, contents: at.uncommitted === 0 ? "" : await contentsOf(env, row.path, ctx) };
			};

			return {
				reviews: async ({ pull, worktree, forge: asked }, ctx) => {
					const at = await here(ctx);
					if (at === undefined || at.row.worktree !== worktree) return { kind: "none" };
					const { env, row, still } = at;
					return told(still, async () => {
						if ((await standing(env, row.path, row, ctx, true)) !== undefined) return { kind: "none" as const };
						// The same one the branch is looked at through: none with a password in it, or that sends elsewhere.
						const origin = await originOf(env, row.path, ctx);
						if ("reason" in origin)
							return { kind: "unknown" as const, reason: "noAddress" as const, detail: origin.detail };
						const reached = await forgeAt(env, row.path, origin.address, ctx);
						if ("reason" in reached) return reached;
						// Its page, too: a host name may have a server on each of its ports.
						const { kind, host: name, repository, page } = reached.forge;
						if (
							kind !== asked.kind ||
							name !== asked.host ||
							repository !== asked.repository ||
							page !== asked.page
						)
							return { kind: "none" as const };
						const read = await reached.reviews(pull, row.branch, ctx);
						if (read.kind === "unknown") return read;
						// The forge takes its time: held against how it stands here once that answered, not before.
						const now = await standsAt(env, row, ctx);
						const after = await originOf(env, row.path, ctx);
						if (now === undefined || "reason" in after || after.address.url !== origin.address.url)
							return { kind: "none" as const };
						const { commit, reviews } = read.value;
						return { kind: "read" as const, commit, reviews, here: now };
					});
				},
				look: async (_args, ctx) => {
					const at = await here(ctx);
					if (at === undefined) return { kind: "none" };
					const { env, row, still } = at;
					return told(still, async () => {
						const kept = await records.of({ worktree: row.worktree }, ctx);
						const now = await stateOf(env, row, ctx);
						if (now === undefined && kept === null) return { kind: "none" as const };
						const same = kept !== null && now !== undefined && sameState(stateIn(kept), now);
						return { kind: "read" as const, worktree: row.worktree, record: kept?.record ?? null, same };
					});
				},
				record: async ({ note, worktree, last }, ctx) => {
					const at = await here(ctx);
					if (at === undefined) return { kind: "none" };
					const { env, row, still } = at;
					if (row.worktree !== worktree) return { kind: "changed" };
					const recording = alone(row, async () => {
						const found = await told(still, async () => {
							const before = await stateOf(env, row, ctx);
							const now = await lookAt(env, publicOf(row), openingsFor(openings, session, row, ctx), ctx);
							if (before === undefined || now.kind === "none") return { kind: "none" as const };
							// After the look, which takes long: one who began on the way is seen; also confirm state did not drift.
							const blockers = await writers(env, row, ctx);
							if (blockers.length > 0) return { kind: "blocked" as const, blockers };
							const after = await stateOf(env, row, ctx);
							// What can't be compared later is not recorded as if it could.
							if (after !== undefined && after.contents === undefined)
								return {
									kind: "blocked" as const,
									blockers: [{ reason: "unknown" as const, detail: "what the files not committed hold" }],
								};
							if (after === undefined || !sameState(before, after) || !sameState({ ...before, ...now }, after))
								return {
									kind: "blocked" as const,
									blockers: [{ reason: "underWay" as const, detail: "changes while reading the worktree" }],
								};
							return { ...now, contents: after.contents ?? "" };
						});
						if (found.kind !== "branch") return found;
						const { commit, uncommitted, contents, pull, checks } = found;
						const open = "number" in pull && isOpen(pull) ? pull : undefined;
						const record = {
							commit,
							uncommitted,
							contents,
							pull: open?.number ?? 0,
							// One that was sent and that the forge does not show yet is not none.
							pullKnown: "number" in pull || pull.kind === "noPull",
							pullCommit: open?.commit ?? "",
							checks: checks === null || "reason" in checks ? null : countsOf(checks),
							note,
							at: epochNow(),
						};
						const written = await records.write({ worktree, session, last, record }, ctx);
						return { kind: written ? ("recorded" as const) : ("changed" as const) };
					});
					return recording ?? BUSY;
				},
				resume: async (_args, ctx) => {
					const at = await here(ctx);
					if (at === undefined) return { kind: "changed" };
					const { env, row, still } = at;
					const reading = alone(row, () =>
						told(still, async () => {
							const now = await stateOf(env, row, ctx);
							// Check writers after reading git state, then confirm state stayed unchanged.
							const blockers = await writers(env, row, ctx);
							if (blockers.length > 0) return { kind: "blocked" as const, blockers };
							const after = now === undefined ? undefined : await stateOf(env, row, ctx);
							const kept = await records.of({ worktree: row.worktree }, ctx);
							if (now === undefined || after === undefined || kept === null) return { kind: "changed" as const };
							const then = stateIn(kept);
							if (!sameState(then, now) || !sameState(then, after)) return { kind: "changed" as const };
							return { kind: "ready" as const, text: resumeText(row.branch, kept.record) };
						}),
					);
					return reading ?? BUSY;
				},
				forget: async ({ worktree, last }, ctx) => {
					const at = await own(ctx);
					if (at === undefined || at.row.worktree !== worktree) return { kind: "changed" };
					return jobs.lock(`path\n${at.row.path}`, async () => {
						// It may have waited long.
						await at.still();
						return { kind: (await records.drop({ worktree, last }, ctx)) ? "forgotten" : "changed" };
					});
				},
			};
		},
		{ admit: admitPresent },
	);
}

type State = { readonly commit: string; readonly uncommitted: number; readonly contents: string | undefined };
/** Whether both are one state; what can't be told is the same as nothing. */
const sameState = (a: State, b: State) =>
	a.commit === b.commit && a.uncommitted === b.uncommitted && a.contents !== undefined && a.contents === b.contents;
/** The state a record was made in. */
const stateIn = ({ record, contents }: { readonly record: ResumeRecord; readonly contents: string }): State => ({
	commit: record.commit,
	uncommitted: record.uncommitted,
	contents,
});

const OTHER_JOB = { reason: "underWay", detail: "another worktree operation in Pi" } as const;
const BUSY = { kind: "blocked" as const, blockers: [OTHER_JOB] };
