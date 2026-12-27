// `SessionLifecycle { session }` on the server: who may ask what (see `lifecycle-contract.ts`), which machine and which
// of the plugin's worktrees it is about, and what the server alone knows of one that is to go: whether its session's
// agents are at work, and which other sessions work in it. What is done with git and the forge is `pull-request.ts`' and
// `removal.ts`'. Sending and removing run to their end as the server, whoever waited, under the locks a make takes:
// the session's, then the repository's, then the path's.

import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Ctx,
	epochNow,
	type FacetHost,
	forbidden,
	invalid,
	isChordError,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	SelectionList,
	type SessionId,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	callerOfPrincipal,
	type ExecutionEnv,
	ServerRuntime,
	serveSelections,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { PlaceFoldersOf } from "@earendil-works/pi-roam/v1/server/files";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { DraftStore } from "./drafts.ts";
import { addressOf, forgeAt } from "./forge.ts";
import { succeeded } from "./git-run.ts";
import type { Jobs } from "./jobs.ts";
import { type KeptWorktree, type RemovalBlocker, SessionLifecycle } from "./lifecycle-contract.ts";
import { answering, mayUse, placed, type Reaching, reachedFor } from "./machine.ts";
import { messages } from "./messages.ts";
import { below } from "./names.ts";
import { OpeningStore, placeKey } from "./openings.ts";
import { worktreesPlugin } from "./plugin.ts";
import { giveUpOf, lookAt, type Openings, planOf, send } from "./pull-request.ts";
import { type Around, cutOff, inspect, takeAway } from "./removal.ts";
import { ResumeStore } from "./resume.ts";
import { type Host, isWorking, mainLocation, ticksOn } from "./session.ts";
import { admitPresent } from "./session-worktree.ts";
import { publicOf, type WorktreeRecord, WorktreeStore } from "./store.ts";
import { claimOf, git, recorded, standing, whereIs } from "./worktree-git.ts";

/** Every open session, for whether one works in a worktree that is to go. */
const Sessions = worktreesPlugin.selection("sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});

/**
 * `answer` of a removal, with the worktree's record dropped by `drop` if that is gone. It is gone, whatever becomes of its
 * record: one left is of no other worktree, and goes with its session.
 */
export async function cleared<T extends { readonly kind: string }>(
	answer: T,
	drop: () => Promise<unknown>,
): Promise<T> {
	if (answer.kind === "removed") await drop().catch(() => undefined);
	return answer;
}

/** The openings in `openings`, as worktree `own` of session `session` asks for one. */
export const openingsFor = (
	openings: Reference<typeof OpeningStore>,
	session: SessionId,
	{ worktree }: WorktreeRecord,
	ctx: Ctx,
): Openings => ({
	of: ({ forge }, branch) => openings.of({ place: placeKey(forge), branch }, ctx),
	begin: ({ forge }, { branch, base, commit }, after, seen) => {
		const asked = { base, commit, worktree, session, at: epochNow() };
		return openings.begin({ place: placeKey(forge), branch, ...asked, after, seen }, ctx);
	},
	settle: ({ forge }, branch, id, number) => openings.settle({ place: placeKey(forge), branch, id, number }, ctx),
	forget: ({ forge }, branch, id, last) => openings.forget({ place: placeKey(forge), branch, id, last }, ctx),
});

/** Serves `SessionLifecycle` on `host`, its work in flight in `jobs`. */
export function serveSessionLifecycle(host: FacetHost<PiRoamPrincipal>, jobs: Jobs): void {
	serveSelections(host, [Sessions]);
	host.serve(
		SessionLifecycle,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const reaching: Reaching = { things, keep: self.registry(MachineConnections).value };
			const store = self.get(WorktreeStore, {});
			const drafts = self.get(DraftStore, {});
			const openings = self.get(OpeningStore, {});
			const records = self.get(ResumeStore, {});
			const runtime = self.registry(ServerRuntime);

			const openingsOf = (row: WorktreeRecord, ctx: Ctx) => openingsFor(openings, session, row, ctx);
			/** Refused unless a person who may configure this session's agents asks. */
			const person = async (ctx: Ctx): Promise<Host> => {
				const { host: server } = runtime.value;
				if (caller.kind !== "person")
					throw forbidden("worktrees: a person does this, in the Worktree pane", {
						message: messages.message("personOnlyLifecycle"),
					});
				if (!(await ticksOn(server, session, caller, ctx)).includes("configure"))
					throw forbidden("worktrees: no Configure on the session's agents", {
						message: messages.message("needsConfigure"),
					});
				return server;
			};
			/** The machine this session works on, reached for the caller, and where it works there. */
			const reached = async (server: Host, ctx: Ctx) => {
				const at = await mainLocation(server, session, ctx);
				if (at === null)
					throw invalid("args", "worktrees: on no machine", { message: messages.message("nowhere", "") });
				return { at, env: await reachedFor(reaching, session, at.machine, caller, ctx) };
			};
			/** Refused unless both still hold, on machine `machine`: asked right before anything is sent or removed. */
			const allowed = async (machine: string, ctx: Ctx): Promise<void> => {
				await person(ctx);
				await mayUse(reaching, session, machine as MachineId, caller, ctx);
			};
			/** This session's own worktree `worktree` on `machine`. */
			const ownOf = async (worktree: string, machine: string, ctx: Ctx) => {
				const rows = await store.rows({ session }, ctx);
				const row = rows.find((each) => each.ready && each.worktree === worktree && each.machine === machine);
				if (row === undefined) throw goneRow();
				return row;
			};
			/**
			 * The worktrees of the repository this session works in that git has with their claim, and those a removal cut off
			 * left without it, `cutOff` as in `KeptWorktree`. Looking changes nothing: none is given back so.
			 */
			const kept = async (
				env: ExecutionEnv,
				folder: string,
				machine: string,
				ctx: Ctx,
			): Promise<readonly Kept[]> => {
				const repository = await repositoryAt(env, folder, machine, ctx);
				const rows = await store.made({ machine, repository }, ctx);
				const has = async () => {
					const records = await recorded(env, repository, ctx);
					if ("kind" in records) throw invalid("args", `worktrees: ${records.detail}`);
					return records;
				};
				const lost = (await has()).filter(
					({ path, locked }) => locked === undefined && rows.some((r) => r.path === path),
				);
				const cut = new Map<string, number>();
				for (const { path } of lost)
					for (const row of rows.filter((each) => each.path === path)) {
						// Not while one is being removed: under its lock.
						const left = await jobs.lock(`repository\n${repository}`, () => cutOff(env, row, ctx));
						if (left !== undefined) cut.set(row.worktree, left.missing ?? 0);
					}
				const records = await has();
				return rows.flatMap((row): Kept[] => {
					if (records.some(({ locked }) => locked === claimOf(row.worktree))) return [{ ...row, cutOff: null }];
					const missing = cut.get(row.worktree);
					return missing === undefined ? [] : [{ ...row, cutOff: missing }];
				});
			};
			/** The repository of `folder`: of a worktree made there, which may be gone from disk, or else as git has it. */
			const repositoryAt = async (env: ExecutionEnv, folder: string, machine: string, ctx: Ctx): Promise<string> => {
				const known = await store.repositoryAt({ machine, folder }, ctx);
				if (known !== "") return known;
				const real = await placed(env, folder, ctx);
				const where = await whereIs(env, real, await store.repositoryAt({ machine, folder: real }, ctx), ctx);
				if (where.kind === "refused")
					throw invalid("args", `worktrees: ${where.reason}`, {
						message: messages.message(where.reason, where.detail),
					});
				return where.repository;
			};
			/** What the server knows of worktree `row`, which is to go. */
			const aroundOf = (server: Host, env: ExecutionEnv, row: WorktreeRecord): Around => ({
				allowed: (ctx) => allowed(row.machine, ctx as Ctx),
				blockers: (ctx) => atWork(server, things, row, caller, ctx as Ctx),
				mergedAs: async (commit, ctx) => {
					const asked = await git(env, row.path, ["remote", "get-url", "origin"], ctx);
					const address = succeeded(asked) ? addressOf(asked.stdout.trim()) : undefined;
					if (address === undefined) return undefined;
					const forge = await forgeAt(env, row.path, address, ctx);
					if ("reason" in forge) return undefined;
					const pulls = await forge.pulls(row.branch, ctx);
					if (pulls.kind === "unknown") return undefined;
					const merged = pulls.value.find((pull) => pull.state === "merged" && pull.commit === commit);
					return merged === undefined ? undefined : `#${merged.number} → ${merged.base}`;
				},
			});
			const rowOf = async (
				worktree: string,
				env: ExecutionEnv,
				at: { folder: string; machine: string },
				ctx: Ctx,
			) => {
				const row = (await kept(env, at.folder, at.machine, ctx)).find((each) => each.worktree === worktree);
				if (row === undefined) throw goneRow();
				return row;
			};
			/** `work` on the draft of worktree `worktree`, after what was asked of it before. */
			const drafting = <T>(worktree: string, work: () => Promise<T>): Promise<T> =>
				jobs.lock(`draft\n${worktree}`, work);
			/** `work` as the server, to its end, whoever waits. */
			const toItsEnd = <T>(server: Host, work: (root: Ctx<PiRoamPrincipal>) => Promise<T>, ctx: Ctx): Promise<T> =>
				awaitWithContext(server.root(work, BACKGROUND_CONTEXT), ctx);

			return {
				drafts: self.list("drafts", [[drafts.drafts.ofSession, { session }]]).value,
				propose: async ({ folder, machine, ...draft }, ctx) => {
					if (caller.kind === "person") throw forbidden("worktrees: a person writes in the Worktree pane");
					const rows = await store.rows({ session }, ctx);
					const row = rows.find((e) => e.ready && e.machine === machine && below(e.path, folder) !== undefined);
					if (row === undefined) return "noWorktree";
					// The row stays when its worktree is removed.
					const env = await reachedFor(reaching, session, row.machine as MachineId, caller, ctx);
					if ((await answering(standing(env, row.path, row, ctx))) !== undefined) return "noWorktree";
					return drafts.write({ ...draft, worktree: row.worktree, session, by: "agent" }, ctx);
				},
				look: async (_args, ctx) => {
					const { at, env } = await reached(await person(ctx), ctx);
					const rows = await store.rows({ session }, ctx);
					const row = rows.find(
						(e) => e.ready && e.machine === at.machine && below(e.path, at.folder) !== undefined,
					);
					return row === undefined
						? { kind: "none" }
						: answering(lookAt(env, publicOf(row), openingsOf(row, ctx), ctx));
				},
				// In the order they were asked for, however long the machine takes for each: the later one is what stays.
				draft: ({ worktree, ...draft }, ctx) =>
					drafting(worktree, async () => {
						const { at } = await reached(await person(ctx), ctx);
						await ownOf(worktree, at.machine, ctx);
						await drafts.write({ ...draft, worktree, session, by: "person" }, ctx);
						return null;
					}),
				preview: async ({ worktree, ...seen }, ctx) => {
					const { at, env } = await reached(await person(ctx), ctx);
					const row = await ownOf(worktree, at.machine, ctx);
					const draft = (await drafts.of({ worktree }, ctx)) ?? EMPTY;
					if (!sameWords(draft, seen)) return { kind: "changed" };
					return answering(planOf(env, publicOf(row), draft, openingsOf(row, ctx), ctx));
				},
				open: async ({ worktree, seal }, ctx) => {
					const server = await person(ctx);
					return toItsEnd(
						server,
						(root) =>
							jobs.lock(`session\n${session}`, async () => {
								await person(root);
								const { at, env } = await reached(server, root);
								const row = await ownOf(worktree, at.machine, root);
								const draft = (await drafts.of({ worktree }, root)) ?? EMPTY;
								const still = () => allowed(at.machine, root);
								const { answer, drafted } = await answering(
									send(env, publicOf(row), draft, seal, still, openingsOf(row, root), root),
								);
								// The pull request has it now; what was written since stays, and so does one that no pull request got.
								if (drafted)
									await drafting(worktree, async () => {
										if (sameWords((await drafts.of({ worktree }, root)) ?? EMPTY, draft))
											await drafts.write({ ...EMPTY, worktree, session, by: "person" }, root);
									});
								return answer;
							}),
						ctx,
					);
				},
				giveUp: async ({ worktree, opening }, ctx) => {
					const server = await person(ctx);
					return toItsEnd(
						server,
						(root) =>
							jobs.lock(`session\n${session}`, async () => {
								await person(root);
								const { at, env } = await reached(server, root);
								const row = await ownOf(worktree, at.machine, root);
								const still = () => allowed(at.machine, root);
								return answering(giveUpOf(env, publicOf(row), opening, still, openingsOf(row, root), root));
							}),
						ctx,
					);
				},
				worktrees: async (_args, ctx) => {
					const { at, env } = await reached(await person(ctx), ctx);
					const rows = await answering(kept(env, at.folder, at.machine, ctx));
					const states = await statesOf(things, rows, ctx);
					return rows.map((row) => ({
						worktree: row.worktree,
						session: row.session,
						sessionState: states.get(row.session) ?? "removed",
						branch: row.branch,
						path: row.path,
						cutOff: row.cutOff,
					}));
				},
				inspect: async ({ worktree }, ctx) => {
					const server = await person(ctx);
					const { at, env } = await reached(server, ctx);
					return toItsEnd(
						server,
						async (root) => {
							const row = await answering(rowOf(worktree, env, at, root));
							if (row.cutOff !== null) return halfGone(row.cutOff);
							// Metro stops reading there meanwhile: its git would be a process in the way. Nothing else waits for it.
							return jobs.lock(`inspect\n${row.machine}\n${row.path}`, () =>
								answering(inspect(env, row, aroundOf(server, env, row), root)),
							);
						},
						ctx,
					);
				},
				remove: async ({ worktree, seal, ignoredToo }, ctx) => {
					const server = await person(ctx);
					return toItsEnd(
						server,
						async (root) => {
							const { at, env } = await reached(server, root);
							// Who works there, and what may be removed, is read again under the locks, and the rights right before.
							const found = await answering(rowOf(worktree, env, at, root));
							if (found.cutOff !== null) return halfGone(found.cutOff);
							const { session: owner, repository, path } = found;
							return jobs.lock(`session\n${owner}`, () =>
								jobs.lock(`repository\n${repository}`, () =>
									jobs.lock(`path\n${path}`, async () => {
										// It may have waited long: nothing more is read there without the rights, either.
										await allowed(at.machine, root);
										const [row] = (await store.made({ machine: at.machine, repository }, root)).filter(
											(each) => each.worktree === worktree,
										);
										if (row === undefined) throw goneRow();
										const around = aroundOf(server, env, row);
										const answer = await answering(takeAway(env, row, around, { seal, ignoredToo }, root));
										return cleared(answer, () => records.clear({ worktree: row.worktree }, root));
									}),
								),
							);
						},
						ctx,
					);
				},
			};
		},
		{ admit: admitPresent },
	);
}

const EMPTY = { title: "", body: "", base: "" };
type Words = Readonly<typeof EMPTY>;
const sameWords = (a: Words, b: Words) => a.title === b.title && a.body === b.body && a.base === b.base;

/** A worktree with how a removal cut off left it (see `KeptWorktree`). */
type Kept = WorktreeRecord & Pick<KeptWorktree, "cutOff">;

/** Why nothing is looked at or removed in one a removal cut off left, `missing` files less. */
const halfGone = (missing: number) => ({
	kind: "blocked" as const,
	blockers: [{ reason: "cutOff" as const, detail: missing === 0 ? "" : `${missing}` }],
});

const goneRow = () =>
	invalid("args", "worktrees: that worktree is not there any more", { message: messages.message("rowGone") });

/** How each session of `rows` stands. */
async function statesOf(
	things: Reference<typeof Things>,
	rows: readonly { readonly session: SessionId }[],
	ctx: Ctx,
): Promise<ReadonlyMap<string, KeptWorktree["sessionState"]>> {
	const workspaces = [...new Set(rows.map(({ session }) => session))] as unknown as WorkspaceId[];
	if (workspaces.length === 0) return new Map();
	const known = await things.archivedOf({ workspaces }, ctx);
	return new Map(known.map(({ workspace, archived }) => [workspace, archived ? "archived" : "open"]));
}

/**
 * What the server has against taking worktree `row` away for `caller`: its open session is not theirs to configure, or its
 * agents are at work; or another open session, or a subagent of one, works in it.
 */
export async function atWork(
	server: Host,
	things: Reference<typeof Things>,
	row: WorktreeRecord,
	caller: Parameters<typeof ticksOn>[2],
	ctx: Ctx,
): Promise<readonly RemovalBlocker[]> {
	const blockers: RemovalBlocker[] = [];
	if ((await statesOf(things, [row], ctx)).get(row.session) === "open") {
		if (!(await ticksOn(server, row.session, caller, ctx)).includes("configure"))
			blockers.push({ reason: "notYours", detail: "" });
		if (await isWorking(server, row.session, ctx)) blockers.push({ reason: "working", detail: "" });
	}
	const others = await server.root((root) => sessionsIn(row, root), ctx);
	if (others > 0) blockers.push({ reason: "otherSession", detail: `${others}` });
	return blockers;
}

/** How many open sessions other than its own work in worktree `row`. */
async function sessionsIn(row: WorktreeRecord, root: Ctx<PiRoamPrincipal>): Promise<number> {
	const listed = await root.get(SelectionList, {
		workspace: PI_WORKSPACE,
		selection: Sessions.name,
		screen: worktreesPlugin.id("removal"),
	});
	const watching = await listed.list.watch(root);
	try {
		while (listed.list.value.moreAfter) await listed.more(root);
		let found = 0;
		for (const { row: session } of listed.list.value.rows) {
			if (session === row.session) continue;
			try {
				const machine = row.machine as MachineId;
				const place = await root.get(PlaceFoldersOf, { workspace: session as WorkspaceId, machine });
				const folders = await until(place.folders, () => true, root);
				place.release();
				// A disk may ignore case: one that is alike counts as it.
				const alike = (path: string) => path.normalize("NFC").toLowerCase();
				if (folders.some((folder) => below(alike(row.path), alike(folder)) !== undefined)) found += 1;
			} catch (error) {
				// Archived or removed since the list was read.
				if (!isChordError(error, "forbidden")) throw error;
			}
		}
		return found;
	} finally {
		await watching.stop();
		listed.release();
	}
}
