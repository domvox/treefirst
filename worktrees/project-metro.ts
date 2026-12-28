// `ProjectMetro { project }` on the server: one person's map of the sessions right in a project that have a worktree of
// their own. Which sessions there are, their names, what their agents do and what they ask is Pi's answer to that very
// person (a Selection and the Inbox, held as them); nothing of any other session is told, not even that there is one. An open
// request of theirs that no line can show is counted, so that it is never said that nothing waits.
//
// What was read of a worktree (`metro-reads.ts`, once for everybody) is told only to who may configure the session's
// agents and use its machine there: asked for each line right before it is told, with nothing awaited in between, and
// before a reading is wished for. A line leaves the map in the moment the person loses the session, as the map is worked
// out of Pi's live list (`mapTold`); what stands behind Configure and Use goes at the next telling, a look at the latest.

import {
	type Admission,
	type AdmitSelf,
	allow,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	isChordError,
	type PiRoamPrincipal,
	Question,
	RequestInbox,
	reportError,
	SelectionList,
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
import { callerOfPrincipal, givesTo, ServerRuntime, serveSelections, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { WorktreeId } from "./contract.ts";
import { DraftStore } from "./drafts.ts";
import { mayUse } from "./machine.ts";
import { messages } from "./messages.ts";
import { type MetroMap, MOST_LINES, ProjectMetro } from "./metro-contract.ts";
import { type Ask, type Left, READING } from "./metro-lines.ts";
import { type Known, MetroReads, type Mode, serveMetroReads, type ToldJobs } from "./metro-reads.ts";
import { asksNow, leftOf, ReviewsChanged, serveReviewsChanged } from "./metro-reviews.ts";
import {
	type Doing,
	doingOf,
	type Found,
	mapTold,
	type Own,
	ownIn,
	type Told,
	toldLine,
	type Where,
} from "./metro-told.ts";
import { Turns } from "./metro-turns.ts";
import { worktreesPlugin } from "./plugin.ts";
import { ReviewsStore } from "./reviews-store.ts";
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
/**
 * An open request the person may answer. `of`: the session at whose line it shows, as `ask`; without them it shows at
 * none. `through`: the sessions it belongs to, and `workspace` where it is placed: it is told of while one of them is there.
 */
type Open = {
	readonly request: string;
	readonly workspace: WorkspaceId | null;
	readonly of?: SessionId;
	readonly ask?: Ask;
	readonly through: readonly SessionId[];
};

/** Serves `ProjectMetro` on `host`, with the reader behind it, which leaves alone what `jobs` has work under way for. */
export function serveProjectMetro(host: FacetHost<PiRoamPrincipal>, jobs: ToldJobs): void {
	serveSelections(host, [Sessions]);
	serveMetroReads(host, jobs);
	serveReviewsChanged(host);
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
			const reviews = self.get(ReviewsStore, {});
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
			let open: readonly Open[] | undefined;
			let areAsksOld = true;
			/** Whose reviews are followed. */
			const followed = new Set<SessionId>();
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
			/** Looks at the reviews `orchestrator` asked for again whenever one changes, for this object's life. */
			const follow = (orchestrator: SessionId): void => {
				const ctx = live;
				if (ctx === undefined || followed.has(orchestrator)) return;
				followed.add(orchestrator);
				const watching = async () => {
					const changed = await ctx.get(ReviewsChanged, { orchestrator });
					const said = await changed.said.watch(ctx);
					const look = async () => {
						areAsksOld = true;
						for (const [session, its] of found) if (its.orchestrator === orchestrator) stale.add(session);
						again();
					};
					said.start(look);
					// What changed before it was followed.
					await look();
					await untilAborted(ctx);
				};
				void watching().catch((error: unknown) => {
					followed.delete(orchestrator);
					if (ctx.abortSignal?.aborted !== true)
						reportError("worktrees: Metro can't follow the reviews", error, ctx);
				});
			};
			const findOf = async (session: SessionId, ctx: Ctx): Promise<Found> => {
				const made = (await store.rows({ session }, ctx)).filter(({ ready }) => ready);
				const worker = await workers.workerOf({ session }, ctx);
				const unstarted = worker?.started === false;
				const orchestrator = worker?.orchestrator ?? null;
				if (orchestrator !== null) follow(orchestrator);
				const left = worker === null ? null : await leftOf(reviews, worker, ctx);
				return { made, worker: worker !== null, unstarted, workerAt: worker?.createdAt ?? 0, orchestrator, left };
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
				return its === undefined ? null : ownIn(its, wheres.get(session));
			};
			/** The open requests the person may answer, as Pi lists them for them, the oldest first; none is left out. */
			const asked = async (ctx: Ctx): Promise<readonly Open[] | undefined> => {
				const all: Open[] = [];
				let after: Parameters<typeof inbox.actionablePage>[0]["after"];
				for (let page = 0; page < PAGES; page++) {
					const { rows, next } = await inbox.actionablePage({ limit: PAGE, ...(after && { after }) }, ctx);
					for (const row of rows) if (row.canAnswer) all.unshift(await openOf(row, ctx));
					if (next === undefined) return all;
					after = next;
				}
				return undefined;
			};
			type Row = Awaited<ReturnType<typeof inbox.actionablePage>>["rows"][number];
			/** Whose request `row` is. Without its conversation it is no agent's whose words the person may read. */
			const openOf = async (
				{ request, workspace, conversation, type, asker, description, why }: Row,
				ctx: Ctx,
			): Promise<Open> => {
				const place = sessionOf(workspace);
				if (conversation !== undefined) {
					const ask = { request, question: type === Question.name, text: description || why };
					return { request, workspace, of: conversation.session, ask, through: [conversation.session, place] };
				}
				const about = type === Question.name ? await reviewerAsks(request, place, ctx) : undefined;
				// Of an agent whose session is not shown to the person the place alone would tell: only a session there may.
				const hidden = asker === "Agent" && workspace === project;
				return { request, workspace: hidden ? null : workspace, through: [place], ...about };
			};
			/** What question `request`, placed at session `orchestrator`, asks as the Reviewer about one of its workers. */
			const reviewerAsks = async (
				request: string,
				orchestrator: SessionId,
				ctx: Ctx,
			): Promise<Pick<Open, "of" | "ask" | "through"> | undefined> => {
				const its = await workers.rows({ orchestrator }, ctx);
				const { host } = runtime.value;
				const asks = await host.root((root) => asksNow(reviews, request, its, root), ctx);
				if (its.length > 0) follow(orchestrator);
				// None of the Reviewer's: it may be written down as one yet, and then its reviews changed. `null`: one that needs
				// no answer any more, though Pi still has it open. Neither is a wait at a line.
				if (asks === undefined || asks === null) return undefined;
				return { of: asks.of, ask: { request, reviewer: asks.why }, through: [asks.of, orchestrator] };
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
					open = await asked(ctx).catch(() => {
						ctx.abortSignal?.throwIfAborted();
						return undefined;
					});
					// Tried again with the next telling.
					areAsksOld ||= open === undefined;
				}
				const leftAt = (session: SessionId): Left | null => {
					const { orchestrator = null, left = null } = found.get(session) ?? {};
					return orchestrator !== null && there.has(orchestrator) ? left : null;
				};
				const asksOf = (session: SessionId): readonly Ask[] =>
					(open ?? []).flatMap(({ of, ask }) => (of === session && ask !== undefined ? [ask] : []));
				const all = rows.flatMap((row, i) => {
					const session = sessions[i]!;
					const own = ownOf(session);
					return own === null ? [] : [{ session, own, ...doingOf(row), asks: asksOf(session) }];
				});
				// Those that ask, then the last active.
				const wanted = [
					...all.filter((each) => each.asks.length > 0),
					...all.filter((each) => each.asks.length === 0),
				];
				const ids = wanted.flatMap(({ own: { row } }) => (row === null ? [] : [row.worktree]));
				// One whose place was not known for a while may have stopped meanwhile: what was read before says nothing then.
				const doings = all.flatMap(({ own: { row }, working, touchedAt }) =>
					row === null ? [] : [{ worktree: row.worktree, working, touchedAt }],
				);
				if (doings.length > 0) await reads.seen({ agents: doings }, ctx);
				const known = new Map(
					((await reads.known({ worktrees: ids }, ctx)) as Known[]).map((each) => [each.worktree, each]),
				);
				const isGone = ({ own: { row, place } }: (typeof wanted)[number]) =>
					row !== null && place === "there" && known.get(row.worktree)?.gone === true;
				// One git has no more is no line. Of those as many are asked about as the map has lines, whose rights they may
				// lack; however many there are, no more is done for them.
				const lost = wanted.filter(isGone);
				const looked = new Set([
					...wanted.filter((each) => !isGone(each)).slice(0, MOST_LINES),
					...lost.slice(0, MOST_LINES),
				]);
				const some = wanted.filter((each) => looked.has(each));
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
				const isLeftOut = new Set(lost.map(({ session }) => session).filter((session) => !isShown.has(session)));
				const unplaced = (open ?? []).flatMap(({ of, ask, workspace, through }) => {
					if (of !== undefined && ask !== undefined && isShown.has(of)) return [];
					if (workspace === project) return [null];
					const here = through.filter((session) => there.has(session));
					return here.length === 0 ? [] : [here];
				});
				told.set({
					lines: shown.map(({ own, title, may: mayRead, ...its }) =>
						toldLine({
							...its,
							own,
							// Of an orchestrator the person can't see they are told nothing.
							left: leftAt(its.session),
							draft: title,
							may: mayRead,
							known: own.row === null ? undefined : known.get(own.row.worktree),
						}),
					),
					rest: wanted.map(({ session }) => session).filter((each) => !isShown.has(each) && !isLeftOut.has(each)),
					asks: open === undefined ? "unknown" : "known",
					unplaced,
				});
				const wishes = shown.flatMap(({ own: { row, place }, working, touchedAt, may: mayRead }) =>
					row !== null && place === "there" && mayRead ? [{ row, working, touchedAt }] : [],
				);
				// Git may have one of these again. The others are forgotten in time, and then looked at like any.
				const gone = some.flatMap((each, i) => (rights[i] && isGone(each) ? [each.own.row!.worktree] : []));
				if (wishes.length > 0 || gone.length > 0) await reads.want({ wishes, gone, mode: how }, ctx);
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
					followed.clear();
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
					return mapTold(now, new Map(rows.map((row) => [sessionOf(row.row as WorkspaceId), row])));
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
