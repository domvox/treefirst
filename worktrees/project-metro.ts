// `ProjectMetro { project }` on the server: one person's map of the sessions right in a project that have a worktree of
// their own. Which sessions there are, their names, what their agents do and what they ask is Pi's answer to that very
// person (a Selection and the Inbox, held as them); nothing of any other session is told, not even that there is one.
//
// What was read of a worktree (`metro-reads.ts`, once for everybody) is told only to who may configure the session's
// agents and use its machine there: asked for each line right before it is told, with nothing awaited in between, and
// before a reading is wished for. A line leaves the map in the moment the person loses the session, as the map is worked
// out of Pi's live list (`mapOf`); what stands behind Configure and Use goes at the next telling, a look at the latest.

import {
	type Admission,
	type AdmitSelf,
	allow,
	type Ctx,
	constant,
	deny,
	type EpochMs,
	type FacetHost,
	isChordError,
	type PiRoamPrincipal,
	Question,
	RequestInbox,
	SelectionList,
	type SelectionRow,
	type SessionId,
	sessionOf,
	sleep,
	until,
	untilAborted,
	type Watchable,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { callerOfPrincipal, givesTo, ServerRuntime, serveSelections, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { WorktreeId } from "./contract.ts";
import { DraftStore } from "./drafts.ts";
import { mayUse } from "./machine.ts";
import { messages } from "./messages.ts";
import { type AgentNow, type MetroMap, type MetroRead, MOST_LINES, ProjectMetro } from "./metro-contract.ts";
import { type Ask, type GitFacts, type LineFacts, mapOf, notKnown, READING, sharedOf } from "./metro-lines.ts";
import { type Known, MetroReads, type Mode, serveMetroReads, type ToldJobs } from "./metro-reads.ts";
import { Turns } from "./metro-turns.ts";
import { below } from "./names.ts";
import { worktreesPlugin } from "./plugin.ts";
import { mainLocation, ticksOn } from "./session.ts";
import { type WorktreeRecord, WorktreeStore } from "./store.ts";
import { WorkersStore } from "./workers-store.ts";

/** The sessions right in a place, the last active first. */
const Sessions = worktreesPlugin.selection("metro-sessions", {
	kinds: [SessionWorkspace],
	depth: "here",
	sort: [{ by: "touchedAt", dir: "desc" }],
});

/** How many sessions are looked up at once. */
const AT_ONCE = 8;
/** How long a session may take to say where it works, and how long the map waits for one that was never asked. */
const WHERE_MS = 10_000;
const GRACE_MS = 300;
/** The Inbox's page, and how many of them are read. */
const PAGE = 100;
const PAGES = 20;

/** What the stores have of a session: the worktrees made for it, and whether it is a worker. */
type Found = {
	readonly made: readonly WorktreeRecord[];
	readonly worker: boolean;
	readonly unstarted: boolean;
	readonly workerAt: number;
};
/** Where a session's main conversation works (`null`: nowhere); `unsaid`: it did not say. */
type Where = { readonly at: Location | null } | "unsaid";
/**
 * What makes a session a line: its own worktree it works in, or that it is a worker that has none yet (`row`: `null`).
 * `place`: what is said in the place of git while it is not known that it works in `row`, the last made for it.
 */
type Own = Pick<Found, "worker" | "unstarted"> & {
	readonly row: WorktreeRecord | null;
	readonly createdAt: number;
	readonly place: "there" | GitFacts;
};
const UNSAID = { ...notKnown("unreachable", "where this session works can't be read"), at: null };

/**
 * A line as it was told: all but what Pi says of the session, live. `working` and `touchedAt`: as the
 * list had them when this was looked up.
 */
type ToldLine = Omit<LineFacts, "name" | "agent" | "shared"> & {
	readonly unstarted: boolean;
	readonly working: boolean;
	readonly touchedAt: number;
	readonly known: Known | undefined;
	/** Where git has it: only worktrees of one repository can share files. */
	readonly repository: string;
};
type Told = {
	readonly lines: readonly ToldLine[];
	/** The sessions that would be lines, had the map more. */
	readonly rest: readonly SessionId[];
	readonly asks: MetroRead["asks"];
};

type Doing = { readonly working: boolean; readonly touchedAt: EpochMs };
const doingOf = ({ attention, touchedAt }: SelectionRow): Doing => ({ working: attention === "working", touchedAt });

/** Serves `ProjectMetro` on `host`, with the reader behind it, which leaves alone what `jobs` has work under way for. */
export function serveProjectMetro(host: FacetHost<PiRoamPrincipal>, jobs: ToldJobs): void {
	serveSelections(host, [Sessions]);
	serveMetroReads(host, jobs);
	host.serve(
		ProjectMetro,
		({ project }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const runtime = self.registry(ServerRuntime);
			const store = self.get(WorktreeStore, {});
			const workers = self.get(WorkersStore, {});
			const drafts = self.get(DraftStore, {});
			const reads = self.get(MetroReads, {});
			const inbox = self.get(RequestInbox, {});
			const screen = worktreesPlugin.id("metro");
			const list = self.get(SelectionList, { workspace: project, selection: Sessions.name, screen });

			const told = self.writable<Told | undefined>(undefined);
			/** Counts what may have changed what is told. */
			const wake = self.writable(0);
			const again = () => wake.set(wake.value + 1);
			/** What was found of each session, and those to look up anew. */
			const found = new Map<SessionId, Found>();
			const stale = new Set<SessionId>();
			/** Where each works as it said last, those being asked, and those to be asked once more after that. */
			const wheres = new Map<SessionId, Where>();
			const asking = new Map<SessionId, Promise<void>>();
			const once = new Set<SessionId>();
			const turns = new Turns(AT_ONCE);
			/** This object's life: what a session is asked under, as no telling waits for it. */
			let live: Ctx<PiRoamPrincipal> | undefined;
			/** What the agents of each did when the list last said so. */
			const agents = new Map<SessionId, Doing>();
			let asks: ReadonlyMap<string, readonly Ask[]> | undefined;
			let areAsksOld = true;
			let mode: Mode = "new";

			/** Whether the person has both rights at `session`; what can't be told is a no. */
			const may = async (session: SessionId, row: WorktreeRecord | null, ctx: Ctx): Promise<boolean> => {
				try {
					if (!(await ticksOn(runtime.value.host, session, caller, ctx)).includes("configure")) return false;
					if (row !== null) await mayUse({ things }, session, row.machine as MachineId, caller, ctx);
					return true;
				} catch (error) {
					if (!isChordError(error)) throw error;
					ctx.abortSignal?.throwIfAborted();
					return false;
				}
			};
			const findOf = async (session: SessionId, ctx: Ctx): Promise<Found> => {
				const made = (await store.rows({ session }, ctx)).filter(({ ready }) => ready);
				const worker = await workers.workerOf({ session }, ctx);
				const unstarted = worker?.started === false;
				return { made, worker: worker !== null, unstarted, workerAt: worker?.createdAt ?? 0 };
			};
			/** Asks `session` where it works; the map is told once it has said, or has not in time. */
			const locate = (session: SessionId): void => {
				if (asking.has(session)) {
					once.add(session);
					return;
				}
				const ctx = live;
				if (ctx === undefined) return;
				const ask = async () => {
					const bound = withAbortSignal(AbortSignal.timeout(WHERE_MS), ctx);
					const said = mainLocation(runtime.value.host, session, bound).then(
						(at): Where => ({ at }),
						(): Where => "unsaid",
					);
					const late = untilAborted(bound).then((): Where => "unsaid");
					wheres.set(session, await Promise.race([said, late]));
				};
				const asked = turns.run("", ask).finally(() => {
					asking.delete(session);
					if (ctx.abortSignal?.aborted === true) return;
					if (once.delete(session)) locate(session);
					again();
				});
				asking.set(session, asked);
			};
			/** What `session` is, as far as it is known; `null`: no line. */
			const ownOf = (session: SessionId): Own | null => {
				const its = found.get(session);
				if (its === undefined) return null;
				const { made, worker, unstarted, workerAt } = its;
				const where = wheres.get(session);
				const last = made.at(-1);
				// One that has a worktree and does not say whether it works there is no session without one.
				if (last !== undefined && (where === undefined || where === "unsaid"))
					return {
						row: last,
						worker,
						unstarted,
						createdAt: last.createdAt,
						place: where === undefined ? READING : UNSAID,
					};
				const at = typeof where === "object" ? where.at : null;
				const row = made.find((e) => e.machine === at?.machine && below(e.path, at.folder) !== undefined);
				if (row !== undefined) return { row, worker, unstarted, createdAt: row.createdAt, place: "there" };
				return unstarted ? { row: null, worker, unstarted, createdAt: workerAt, place: "there" } : null;
			};
			/** The open requests the person may answer, by the session that asked, as Pi lists them for them. */
			const asked = async (ctx: Ctx): Promise<ReadonlyMap<string, readonly Ask[]> | undefined> => {
				const found = new Map<string, Ask[]>();
				let after: Parameters<typeof inbox.actionablePage>[0]["after"];
				for (let page = 0; page < PAGES; page++) {
					const { rows, next } = await inbox.actionablePage({ limit: PAGE, ...(after && { after }) }, ctx);
					for (const { conversation, canAnswer, request, type, description, why } of rows) {
						// Without its conversation the person may not read whose question it is.
						if (conversation === undefined || !canAnswer) continue;
						const text = description || why;
						const its = { request, question: type === Question.name, text };
						// The oldest first.
						found.set(conversation.session, [its, ...(found.get(conversation.session) ?? [])]);
					}
					if (next === undefined) return found;
					after = next;
				}
				return undefined;
			};

			/** Looks up what is not known any more, and tells the map; then wishes for what is to be read. */
			const tell = async (how: Mode, ctx: Ctx): Promise<void> => {
				// The list is there only once it is followed.
				await until(list.list, () => true, ctx);
				while (list.list.value.moreAfter) await list.more(ctx);
				const { rows } = list.list.value;
				const sessions = rows.map(({ row }) => sessionOf(row as WorkspaceId));
				const there = new Set(sessions);
				for (const session of found.keys())
					if (!there.has(session)) {
						found.delete(session);
						wheres.delete(session);
					}
				const unknown = sessions.filter((session) => stale.has(session) || !found.has(session));
				// What it was stays until it is known what it is: what happens to it meanwhile is noted all the same.
				for (const session of unknown) stale.delete(session);
				for (let at = 0; at < unknown.length; at += AT_ONCE) {
					const some = unknown.slice(at, at + AT_ONCE);
					const each = await Promise.all(some.map((session) => findOf(session, ctx)));
					for (const [i, session] of some.entries()) {
						found.set(session, each[i]!);
						if (each[i]!.made.length > 0) locate(session);
					}
				}
				// Mostly they say at once; one that does not holds up nobody, and is a line that is being read until then.
				const first = sessions.flatMap((session) => (wheres.has(session) ? [] : (asking.get(session) ?? [])));
				if (first.length > 0) await Promise.race([Promise.all(first), sleep(GRACE_MS, ctx)]);
				if (areAsksOld) {
					areAsksOld = false;
					asks = await asked(ctx).catch(() => {
						ctx.abortSignal?.throwIfAborted();
						return undefined;
					});
					// Tried again with the next telling.
					areAsksOld ||= asks === undefined;
				}
				const all = rows.flatMap((row, i) => {
					const session = sessions[i]!;
					const own = ownOf(session);
					return own === null ? [] : [{ session, own, ...doingOf(row), asks: asks?.get(session) ?? [] }];
				});
				// Those that ask, then the last active.
				const wanted = [
					...all.filter((each) => each.asks.length > 0),
					...all.filter((each) => each.asks.length === 0),
				];
				const ids = wanted.flatMap(({ own: { row } }) => (row === null ? [] : [row.worktree]));
				const known = new Map(
					((await reads.known({ worktrees: ids }, ctx)) as Known[]).map((each) => [each.worktree, each]),
				);
				const isGone = ({ own: { row, place } }: (typeof wanted)[number]) =>
					row !== null && place === "there" && known.get(row.worktree)?.gone === true;
				// One git has no more is no line: as many more are looked at.
				const some = wanted.slice(0, MOST_LINES + wanted.filter(isGone).length);
				const titles = await Promise.all(
					some.map(async ({ own: { row } }) =>
						row === null ? "" : ((await drafts.of({ worktree: row.worktree }, ctx))?.title ?? ""),
					),
				);
				const rights = await Promise.all(some.map(({ session, own }) => may(session, own.row, ctx)));
				// Nothing is awaited from here on until it is told.
				const shown = some
					.map((each, i) => ({ ...each, title: titles[i]!, may: rights[i]! }))
					.filter((each) => !(each.may && isGone(each)))
					.slice(0, MOST_LINES);
				const isShown = new Set(shown.map(({ session }) => session));
				const isLeftOut = new Set(
					some.filter((each, i) => rights[i] && isGone(each)).map(({ session }) => session),
				);
				told.set({
					lines: shown.map(({ session, own, working, touchedAt, asks: its, title, may: mayRead }): ToldLine => {
						const { row, worker, unstarted, createdAt, place } = own;
						const said = row === null || !mayRead || place !== "there" ? undefined : known.get(row.worktree);
						return {
							session,
							worktree: row?.worktree ?? null,
							branch: row?.branch ?? "",
							worker,
							unstarted,
							working,
							touchedAt,
							createdAt,
							may: mayRead,
							git: place === "there" ? (said?.git ?? READING) : place,
							forge: said?.forge ?? READING,
							settled: said?.settled === true,
							draft: mayRead ? title : "",
							asks: its,
							busy: said?.busy === true,
							known: said,
							repository: row === null || !mayRead ? "" : `${row.machine}\n${row.repository}`,
						};
					}),
					rest: wanted.map(({ session }) => session).filter((each) => !isShown.has(each) && !isLeftOut.has(each)),
					asks: asks === undefined ? "unknown" : "known",
				});
				// Those git has no more, too: it may have one again.
				const wishes = some.flatMap(({ session, own: { row, place }, working, touchedAt }, i) =>
					row !== null && place === "there" && rights[i] && (isShown.has(session) || isLeftOut.has(session))
						? [{ row, working, touchedAt }]
						: [],
				);
				if (wishes.length > 0) await reads.want({ wishes, mode: how }, ctx);
			};

			// A session given a worktree is a line from then on.
			self.onLive(async (ctx) => {
				live = ctx;
				for (const session of found.keys()) stale.add(session);
				again();
				const ends = (key: string) => {
					const session = key.startsWith("session\n") ? (key.slice("session\n".length) as SessionId) : undefined;
					if (session === undefined || !agents.has(session)) return;
					stale.add(session);
					again();
				};
				const stop = jobs.follow(() => undefined, ends);
				await untilAborted(ctx).finally(() => {
					live = undefined;
					stop();
				});
			});
			// What an agent does is noted as the list says it, however long a telling takes: a reading from before one stopped
			// must not pass for one from after.
			self.on(list.list, async ({ value: { rows } }, ctx) => {
				const changed: (Doing & { readonly worktree: WorktreeId })[] = [];
				const there = new Set<SessionId>();
				for (const row of rows) {
					const session = sessionOf(row.row as WorkspaceId);
					there.add(session);
					const [was, now] = [agents.get(session), doingOf(row)];
					if (was?.working === now.working && was.touchedAt === now.touchedAt) continue;
					agents.set(session, now);
					stale.add(session);
					const own = ownOf(session)?.row;
					if (own != null) changed.push({ worktree: own.worktree, ...now });
				}
				for (const session of agents.keys()) if (!there.has(session)) agents.delete(session);
				if (changed.length > 0) await reads.seen({ agents: changed }, ctx);
				again();
			});
			self.on(inbox.revision, () => {
				areAsksOld = true;
				again();
			});
			self.on(reads.revision, again);
			self.on(wake, async (_call, ctx) => {
				const how = mode;
				mode = "new";
				try {
					await tell(how, ctx);
				} catch (error) {
					// It is called again in a moment, for all that was asked of it.
					for (const session of agents.keys()) stale.add(session);
					if (mode === "new") mode = how;
					throw error;
				}
			});

			return {
				map: self.derive([list.list, told], ([{ rows }, now]): MetroMap => {
					if (now === undefined) return READING;
					const live = new Map(rows.map((row) => [sessionOf(row.row as WorkspaceId), row]));
					const lines = now.lines.filter(({ session }) => live.has(session));
					const facts = lines.map(({ unstarted, working, touchedAt, known, repository, ...line }): LineFacts => {
						const row = live.get(line.session)!;
						// In another repository there is nothing to share; of one the person may not read, that is not known.
						const others = lines.filter(
							(each) =>
								each.session !== line.session &&
								each.worktree !== null &&
								(each.repository === repository || !each.may),
						);
						return {
							...line,
							name: row.name,
							agent: agentOf(row, unstarted),
							// It was at work since this was looked up, or then.
							settled: line.settled && !working && row.touchedAt === touchedAt,
							shared: sharedOf(
								known?.changes ?? READING,
								others.map(({ session, worktree, may: mayRead }) => ({
									session,
									// Theirs is told of here as there: only with both rights.
									both: mayRead ? known?.pairs.find((pair) => pair.worktree === worktree)?.both : undefined,
								})),
							),
						};
					});
					return mapOf(facts, now.asks, now.rest.filter((session) => live.has(session)).length);
				}),
				look: async ({ now }) => {
					if (mode !== "now") mode = now ? "now" : "tick";
					for (const session of agents.keys()) stale.add(session);
					areAsksOld = true;
					again();
					return null;
				},
			};
		},
		{ admit: admitPerson },
	);
}

function agentOf({ attention }: SelectionRow, unstarted: boolean): AgentNow {
	if (attention === "working" || attention === "failed") return attention;
	return unstarted ? "unstarted" : "idle";
}

const NOT_HERE: Admission<never> = deny("worktrees: not present in this place", messages.message("notPresent"));
const PRESENT: Admission<Record<string, never>> = allow({});

/** The admission of a person present in place `project`, live; of nobody else, and no agent. */
function admitPerson(
	{ project }: { readonly project: WorkspaceId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	if (principal.kind !== "person") return constant(NOT_HERE);
	return self.derive([givesTo(self, project, callerOfPrincipal(principal))], ([given]) =>
		Object.hasOwn(given, project) ? PRESENT : NOT_HERE,
	);
}
