// How Metro places what the server says, for the page (`metro-map.tsx`): a letter and a colour that stay a line's own, the
// lines that meet in one interchange, where the branch of a wait leaves its line, and what of a line really changed.
// Pure: no React, no clock. What is true of a line is the server's alone; nothing here judges it anew.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { type Line, type Mark, type Shared, STATIONS, type StationName, type Wait } from "./metro-contract.ts";

/** How many colours there are. A line past them wears its colour in two rails (`metro.module.css`). */
export const COLORS = 8;

/** Each line's number, its letter and colour: its own for as long as it shows, wherever it moves to. */
export type Numbers = ReadonlyMap<SessionId, number>;

/** `before`, for the lines that show now: each keeps its number, a new one takes the lowest that is free. */
export function numbered(before: Numbers, lines: readonly Line[]): Numbers {
	const kept = lines.map(({ session }) => before.get(session));
	if (kept.every((number) => number !== undefined) && before.size === lines.length) return before;
	const taken = new Set(kept);
	let next = 0;
	return new Map(
		lines.map(({ session }, at) => {
			const own = kept[at];
			if (own !== undefined) return [session, own];
			while (taken.has(next)) next++;
			taken.add(next);
			return [session, next];
		}),
	);
}

/** A to Z, then A1, B1 and on: the server shows 16 at most. */
export const letterOf = (number: number) =>
	`${String.fromCharCode(65 + (number % 26))}${number < 26 ? "" : Math.floor(number / 26)}`;

/** What `a` shares with `b`, if anything. */
export function sharedWith(a: Line, b: Line): Shared | undefined {
	return a.shared.kind === "read" ? a.shared.with.find(({ session }) => session === b.session) : undefined;
}

/** How many files `shared` is about. */
export const filesOf = (shared: Shared) => shared.files.length + shared.more;

/**
 * The lines in the order they came, those that meet in one interchange together: neighbours that all share files with one
 * another. So an interchange never spans a line that has nothing to do with it, nor two that only have a third in common.
 */
export function stretches(lines: readonly Line[]): readonly (readonly Line[])[] {
	const all: Line[][] = [];
	for (const line of lines) {
		const last = all.at(-1);
		if (last?.every((each) => sharedWith(each, line) !== undefined)) last.push(line);
		else all.push([line]);
	}
	return all;
}

/** What `line` shares with lines on the map that are not in its interchange `stretch`. */
export function elsewhere(line: Line, stretch: readonly Line[], shown: Numbers): readonly Shared[] {
	if (line.shared.kind !== "read") return [];
	return line.shared.with.filter(
		({ session }) => shown.has(session) && !stretch.some((each) => each.session === session),
	);
}

/** How many of `line`'s checks passed, of how many, where none failed but `skipped` of them have no verdict. */
export function partlyOf({ stations: { checks } }: Line) {
	if (checks.kind !== "passed" || checks.skipped === 0) return undefined;
	const { passed, skipped } = checks;
	return { passed, skipped, all: passed + skipped };
}

/**
 * How a station is drawn and named: as the server marks it under all that waits, which has a branch and a sign of its own;
 * but `notRead` where the pull request is merged or closed. Checks and reviews are read of an open one only, so of another
 * "not yet" would say more than is known. And `partly` where checks passed but not all of them ran to a verdict: that is no
 * plain tick.
 */
export type Drawn = Mark | "notRead" | "partly";
export function drawnOf(line: Line, at: StationName): Drawn {
	const { kind } = line.stations.pull;
	const over = kind === "merged" || kind === "closed";
	const read = at !== "checks" && at !== "review";
	if (over && !read && line.stations[at].kind === "notYet") return "notRead";
	return at === "checks" && line.under[at] === "done" && partlyOf(line) !== undefined ? "partly" : line.under[at];
}

/** Whether something is there at `at`, so a branch can leave from it. */
const reached = (line: Line, at: StationName) => !["notYet", "reading", "unknown"].includes(line.stations[at].kind);

/** The last station before `at`, or `at`, that `line` has reached: where the branch of a wait at `at` leaves it. */
export function leavesAt(line: Line, at: StationName): StationName {
	for (let index = STATIONS.indexOf(at); index > 0; index--) {
		const station = STATIONS[index]!;
		if (reached(line, station)) return station;
	}
	return "copy";
}

/** The waits of `line`, by the station their branch leaves from. */
export function branches(line: Line): ReadonlyMap<StationName, readonly Wait[]> {
	const from = new Map<StationName, Wait[]>();
	for (const wait of line.waits) {
		const at = leavesAt(line, wait.at);
		from.set(at, [...(from.get(at) ?? []), wait]);
	}
	return from;
}

/** What a person sees of a line, to tell by it what changed. `asks`: whether it was known who asks. */
export type Seen = {
	readonly under: Readonly<Record<StationName, Drawn>>;
	readonly waits: readonly string[];
	/** What the server holds back at times (`isHeldBack`) and has shown over these very facts: it comes back, not new. */
	readonly held: readonly string[];
	/** Every fact of its stations, to tell whether any changed. */
	readonly facts: string;
	readonly asks: boolean;
	/** The readings that say nothing yet of how its agent left it, as it works or did since; `undefined`: it is at rest. */
	readonly stale: Stale | undefined;
};
type Stale = Pick<Line, "gitAt" | "forgeAt">;

/** What the server holds back while an agent works, and until both git and the forge were read after it stopped. */
const isHeldBack = ({ kind }: Wait) => kind !== "asked" && kind !== "reviewer" && kind !== "stopped";

/** Which readings of `line` are from before its agent stopped, as far as a page can tell that saw `before`. */
function staleOf(line: Line, before: Seen | undefined): Stale | undefined {
	const { agent, busy, gitAt, forgeAt } = line;
	// Of a line seen for the first time as it is read again, it is not known since when its agent rests.
	if (agent === "working" || (before === undefined && busy)) return { gitAt, forgeAt };
	const was = before?.stale;
	return was !== undefined && (was.gitAt === gitAt || was.forgeAt === forgeAt) ? was : undefined;
}

export function seenOf(line: Line, asks: boolean, before?: Seen): Seen {
	const under = {} as Record<StationName, Drawn>;
	for (const at of STATIONS) {
		const now = drawnOf(line, at);
		// Whether an agent works there says nothing of the station: what its fact alone would be marked, the only two marks
		// that its work covers.
		const { kind } = line.stations[at];
		under[at] = now === "working" ? (kind === "notYet" || kind === "none" ? "notYet" : "done") : now;
	}
	const facts = JSON.stringify(line.stations);
	const held = line.waits.filter(isHeldBack).map(waitKey);
	return {
		under,
		waits: line.waits.map(waitKey),
		held: before?.facts === facts ? [...new Set([...before.held, ...held])] : held,
		facts,
		asks,
		stale: staleOf(line, before),
	};
}

/** One wait of a line, told from its others. */
export const waitKey = (wait: Wait) =>
	`${wait.kind} ${"request" in wait ? wait.request : "number" in wait ? wait.number : ""}`;

/**
 * The one moment a change from `before` to `now` is worth: a new wait first, else the furthest station whose mark
 * changed. `arrives`: the line got there. `undefined`: nothing changed, or only what is known of it did.
 */
export type Moment = { readonly at: StationName; readonly kind: "wait" | "arrives" | "turns" };
export function momentOf(before: Seen, now: Seen, line: Line): Moment | undefined {
	const read = (under: Drawn) => under !== "reading" && under !== "unknown";
	const known = (under: Drawn) => read(under) && under !== "notRead";
	const fresh = line.waits.find((wait) => {
		if (before.waits.includes(waitKey(wait))) return false;
		// A question is Pi's, live, and new unless nobody could say before who asks. So is that an agent stopped with an error.
		if (!isHeldBack(wait)) return wait.kind === "stopped" || before.asks;
		// All else rests on what git and the forge say: with part of that not known before, it is found now, not new.
		if (!STATIONS.every((at) => read(before.under[at]))) return false;
		// Over the same facts it is new as well (a person wrote a draft), but not where it only shows because the agent
		// stopped: it was held back until then.
		return before.facts !== now.facts || (before.stale === undefined && !before.held.includes(waitKey(wait)));
	});
	if (fresh !== undefined) return { at: leavesAt(line, fresh.at), kind: "wait" };
	const changed = STATIONS.filter((station) => {
		const [was, is] = [before.under[station], now.under[station]];
		return was !== is && known(was) && known(is);
	});
	// Where it got to, before what it left behind: a new pull request also takes "merged" back.
	const isBack = (at: StationName) => now.under[at] === "notYet" || now.under[at] === "old";
	const at = changed.findLast((station) => !isBack(station)) ?? changed.at(-1);
	return at === undefined ? undefined : { at, kind: isBack(at) ? "turns" : "arrives" };
}
