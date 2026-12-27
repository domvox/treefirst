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

/**
 * How a station is drawn: its mark, and under a wait (`you`), which has a branch and a sign of its own, what is known of
 * the station itself, by the same rules as every mark (`metro-contract.ts`).
 */
export type Under = Exclude<Mark, "you">;
export function underOf(line: Line, at: StationName): Under {
	const mark = line.marks[at];
	if (mark !== "you") return mark;
	const fact = line.stations[at];
	switch (fact.kind) {
		case "notYet":
		case "none":
			return "notYet";
		case "reading":
		case "unknown":
		case "old":
		case "failed":
			return fact.kind;
		case "broken":
		case "changes":
		case "closed":
			return "failed";
		case "running":
			return "going";
		case "open":
		case "merged":
			if ("stands" in fact && fact.stands !== "same") return "old";
	}
	return line.here === at && line.agent === "working" ? "working" : "done";
}

/** Whether something is there at `at`, so a branch can leave from it. */
const reached = (line: Line, at: StationName) => !["notYet", "reading", "unknown"].includes(line.stations[at].kind);

/**
 * How a station is drawn and named in the end: as `underOf` has it, but `notRead` where the pull request is merged or
 * closed. Checks and reviews are read of an open one only, so of another "not yet" would say more than is known.
 */
export type Drawn = Under | "notRead";
export function drawnOf(line: Line, at: StationName): Drawn {
	const { kind } = line.stations.pull;
	const over = kind === "merged" || kind === "closed";
	const read = at !== "checks" && at !== "review";
	return over && !read && line.stations[at].kind === "notYet" ? "notRead" : underOf(line, at);
}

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
	readonly asks: boolean;
};

export function seenOf(line: Line, asks: boolean): Seen {
	const under = {} as Record<StationName, Drawn>;
	for (const at of STATIONS) {
		const now = drawnOf(line, at);
		// An agent that starts or stops changes nothing of the station it stands at.
		under[at] = now === "working" ? "done" : now;
	}
	return { under, waits: line.waits.map(waitKey), asks };
}

/** One wait of a line, told from its others. */
export const waitKey = (wait: Wait) =>
	wait.kind === "asked" ? `asked ${wait.request}` : `${wait.kind} ${"number" in wait ? wait.number : ""}`;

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
		// What waited before it could be told is found now, not new: a question while nobody could say who asks, and all
		// that rests on what git and the forge say while part of that was not known. That an agent stopped is Pi's, live.
		if (wait.kind === "asked") return before.asks;
		return wait.kind === "stopped" || STATIONS.every((at) => read(before.under[at]));
	});
	if (fresh !== undefined) return { at: leavesAt(line, fresh.at), kind: "wait" };
	const at = STATIONS.findLast((station) => {
		const [was, is] = [before.under[station], now.under[station]];
		return was !== is && known(was) && known(is);
	});
	if (at === undefined) return undefined;
	const is = now.under[at];
	return { at, kind: is === "notYet" || is === "old" ? "turns" : "arrives" };
}
