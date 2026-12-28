// What a person's map is made of: what a session is (`ownIn`), what is told of it with what the reader knows (`toldLine`),
// and the map of that and of Pi's live list (`mapTold`). Pure, so that it is tested with the reader, in the same small
// world: `project-metro.ts` only finds these out, and asks for the rights right before it tells.

import type { EpochMs, SelectionRow, SessionId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import type { AgentNow, MetroRead } from "./metro-contract.ts";
import {
	type End,
	type GitReading,
	type Left,
	type LineFacts,
	mapOf,
	notKnown,
	READING,
	sharedOf,
} from "./metro-lines.ts";
import type { Known } from "./metro-reads.ts";
import { below } from "./names.ts";
import type { WorktreeRecord } from "./store.ts";

/** What the stores have of a session: the worktrees made for it, and whether it is a worker. */
export type Found = {
	readonly made: readonly WorktreeRecord[];
	readonly worker: boolean;
	readonly unstarted: boolean;
	readonly workerAt: number;
	/** The orchestrator that asked for its reviews, and what is left of them for a person to judge. */
	readonly orchestrator: SessionId | null;
	readonly left: Left | null;
};
/** Where a session's main conversation works (`null`: nowhere); `unsaid`: it did not say. */
export type Where = { readonly at: Location | null } | "unsaid";
/**
 * What makes a session a line: its own worktree it works in, or that it is a worker that has none yet (`row`: `null`).
 * `place`: what is said in the place of git while it is not known that it works in `row`, the last made for it.
 */
export type Own = Pick<Found, "worker" | "unstarted"> & {
	readonly row: WorktreeRecord | null;
	readonly createdAt: number;
	readonly place: "there" | GitReading;
};
const UNSAID = { ...notKnown("unreachable", "where this session works can't be read"), at: null };

/**
 * A line as it was told: all but what Pi says of the session, live. `working` and `touchedAt`: as the
 * list had them when this was looked up.
 */
export type ToldLine = Omit<LineFacts, "name" | "agent" | "shared"> & {
	readonly unstarted: boolean;
	readonly working: boolean;
	readonly touchedAt: number;
	readonly known: Known | undefined;
	/** Where git has it: only worktrees of one repository can share files. */
	readonly repository: string;
};
export type Told = {
	readonly lines: readonly ToldLine[];
	/** The sessions that would be lines, had the map more. */
	readonly rest: readonly SessionId[];
	readonly asks: MetroRead["asks"];
	/** Of each open request that no line shows, the sessions it is told of through; `null`: the project itself. */
	readonly unplaced: readonly (readonly SessionId[] | null)[];
};

/** A line as one end of an overlap: one whose place is not known, or that may not be read, has nothing known of it. */
const endOf = ({
	session,
	worktree,
	repository,
	known,
}: Pick<ToldLine, "session" | "worktree" | "repository" | "known">): End => ({
	session,
	worktree,
	place: repository,
	isReadable: known !== undefined,
	changes: known?.changes ?? READING,
	pairs: known?.pairs ?? [],
});

export type Doing = { readonly working: boolean; readonly touchedAt: EpochMs };
export const doingOf = ({ attention, touchedAt }: Pick<SelectionRow, "attention" | "touchedAt">): Doing => ({
	working: attention === "working",
	touchedAt,
});

/** What a session is by what was `found` of it and `where` it works, `undefined`: not said so far; `null`: no line. */
export function ownIn({ made, worker, unstarted, workerAt }: Found, where: Where | undefined): Own | null {
	const last = made.at(-1);
	// One that has a worktree and does not say whether it works there is no session without one.
	if (last !== undefined && (where === undefined || where === "unsaid"))
		return { row: last, worker, unstarted, createdAt: last.createdAt, place: where === undefined ? READING : UNSAID };
	const at = typeof where === "object" ? where.at : null;
	const row = made.find((each) => each.machine === at?.machine && below(each.path, at.folder) !== undefined);
	if (row !== undefined) return { row, worker, unstarted, createdAt: row.createdAt, place: "there" };
	return unstarted ? { row: null, worker, unstarted, createdAt: workerAt, place: "there" } : null;
}

/**
 * What is told of a session: of what the reader knows of its worktree (`known`) and of its draft nothing unless the person
 * `may`, and nothing while it is not known that the session works there.
 */
export function toldLine({
	own: { row, worker, unstarted, createdAt, place },
	known,
	may,
	draft,
	left = null,
	...its
}: Doing &
	Pick<LineFacts, "session" | "may" | "draft" | "left" | "asks"> & {
		readonly own: Own;
		readonly known: Known | undefined;
	}): ToldLine {
	const said = row === null || !may || place !== "there" ? undefined : known;
	return {
		...its,
		worktree: row?.worktree ?? null,
		branch: row?.branch ?? "",
		worker,
		unstarted,
		createdAt,
		may,
		git: place === "there" ? (said?.git ?? READING) : place,
		forge: said?.forge ?? READING,
		parted: said?.parted === true,
		settled: said?.settled === true,
		draft: may ? draft : "",
		left: may ? left : null,
		busy: said?.busy === true,
		known: said,
		repository: row === null || !may ? "" : `${row.machine}\n${row.repository}`,
	};
}

/** The map of what was told and of `live`, Pi's list as it is right now: a session that left it is in no way on the map. */
export function mapTold(
	told: Told,
	live: ReadonlyMap<SessionId, Pick<SelectionRow, "name" | "attention" | "touchedAt">>,
): MetroRead {
	const lines = told.lines.filter(({ session }) => live.has(session));
	const ends = lines.map(endOf);
	const facts = lines.map(({ unstarted, working, touchedAt, known, repository, ...line }, i): LineFacts => {
		const row = live.get(line.session)!;
		return {
			...line,
			name: row.name,
			agent: agentOf(row, unstarted),
			// It was at work since this was looked up, or then.
			settled: line.settled && !working && row.touchedAt === touchedAt,
			shared: sharedOf(ends[i]!, ends),
		};
	});
	const unplaced = told.unplaced.filter((through) => through === null || through.some((session) => live.has(session)));
	return mapOf(facts, told.asks, told.rest.filter((session) => live.has(session)).length, unplaced.length);
}

function agentOf({ attention }: Pick<SelectionRow, "attention">, unstarted: boolean): AgentNow {
	if (attention === "working" || attention === "failed") return attention;
	return unstarted ? "unstarted" : "idle";
}
