// What Metro has to show beside the mockup's six lines (`metro-fixtures.ts`): the cases of a real day, each only what the
// server can say. For the page's tests, and for looking at them.

import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type { WorktreeId } from "../contract.ts";
import type { Line, Marks, MetroMap, MetroRead, Shared, Stations, Wait } from "../metro-contract.ts";
import { AT, BUSY, EMPTY, LINES, NO_RIGHTS } from "./metro-fixtures.ts";

const [SHORTCUTS, THEMES, CLEANING, WIKI, WORDS, INSTALLER] = LINES as readonly [Line, Line, Line, Line, Line, Line];

const NOT_YET = { kind: "notYet" } as const;
const commit = (short: string) => short.padEnd(40, "0");
const url = (number: number) => `https://git.example.test/acme/shop/pulls/${number}`;
const session = (n: number | string) => `s${n}` as SessionId;

/** `line` as another session's, sharing nothing. Where `more` has a wait at a station, it says what is under it. */
export const as = (line: Line, n: number, name: string, more: Partial<Line> = {}): Line => ({
	...line,
	session: session(n),
	worktree: `w${n}` as WorktreeId,
	branch: `pi/${n}`,
	name,
	shared: { kind: "read", with: [], unread: 0 },
	under: more.marks ?? line.under,
	...more,
});

/** `line`, changing `files` that the lines `others` change too. */
export const sharing = (line: Line, others: readonly number[], ...files: string[]): Line => ({
	...line,
	shared: {
		kind: "read",
		with: others.map((other): Shared => ({ session: session(other), files, more: 0 })),
		unread: 0,
	},
});

export const mapOf = (lines: Line[], more: Partial<MetroRead> = {}): MetroRead => ({
	kind: "read",
	lines,
	more: 0,
	asks: "known",
	unsure: 0,
	unplaced: 0,
	readAt: AT,
	...more,
});

const MERGED = commit("b14c2fa");
const pull = (number: number, at: string) => ({
	number,
	title: "Widok listy",
	url: url(number),
	commit: at,
	stands: "same" as const,
	into: "main",
});

export const LIST = as(WORDS, 7, "Widok listy", {
	tree: { kind: "read", commit: MERGED, uncommitted: 0 },
	stations: {
		copy: { kind: "stands" },
		commits: { kind: "some", count: null },
		pull: { kind: "merged", ...pull(15, MERGED) },
		checks: NOT_YET,
		review: NOT_YET,
		merged: { kind: "merged", into: "main" },
	},
	marks: { copy: "done", commits: "done", pull: "done", checks: "notYet", review: "notYet", merged: "done" },
	here: "merged",
	says: "merged",
	turn: "nobody",
});

const BROKEN = commit("d581c4a");
export const SEARCH = as(WORDS, 8, "Wyszukiwarka", {
	agent: "failed",
	tree: { kind: "read", commit: BROKEN, uncommitted: 0 },
	stations: {
		copy: { kind: "stands" },
		commits: { kind: "some", count: 7 },
		pull: { kind: "open", ...pull(19, BROKEN), draft: false },
		checks: { kind: "failed", commit: BROKEN, passed: 2, skipped: 0, failed: 1, pending: 0 },
		review: NOT_YET,
		merged: NOT_YET,
	},
	marks: { copy: "done", commits: "done", pull: "done", checks: "you", review: "notYet", merged: "notYet" },
	under: { copy: "done", commits: "done", pull: "done", checks: "failed", review: "notYet", merged: "notYet" },
	here: "checks",
	waits: [{ kind: "stopped", at: "checks" }],
	says: "stopped",
	turn: "you",
});

/** A worker that got its worktree this moment. */
export const FRESH = as(WIKI, 9, "Ikony stanu", {
	tree: { kind: "read", commit: commit("0c11d7a"), uncommitted: 0 },
	stations: { ...WIKI.stations, commits: NOT_YET },
	marks: { ...WIKI.marks, copy: "working", commits: "notYet" },
	here: "copy",
});

const DRAFTED = commit("71aa03e");
/** Approved, but the forge has no checks, and a draft of it: a station passed by without a stop. */
export const UNCHECKED = as(SHORTCUTS, 10, "Eksport CSV", {
	tree: { kind: "read", commit: DRAFTED, uncommitted: 0 },
	stations: {
		...SHORTCUTS.stations,
		commits: { kind: "some", count: 1 },
		pull: { kind: "open", ...pull(21, DRAFTED), draft: false },
		checks: { kind: "none", commit: DRAFTED },
		review: { kind: "approved", by: ["recenzent", "ania", "bartek"], more: 2 },
	},
	marks: { ...SHORTCUTS.marks, checks: "notYet" },
	under: { ...SHORTCUTS.under, checks: "notYet" },
	waits: [{ kind: "unchecked", at: "merged", number: 21, url: url(21), into: "main" }],
	says: "unchecked",
});

/** Written, tested here, and not sent: only a person sends it. */
export const UNSENT = as(WIKI, 11, "Powiadomienia", {
	agent: "idle",
	tree: { kind: "read", commit: commit("9be0f11"), uncommitted: 0 },
	stations: { ...WIKI.stations, commits: { kind: "some", count: 12 } },
	marks: { ...WIKI.marks, commits: "done", pull: "you" },
	under: { ...WIKI.under, commits: "done" },
	waits: [{ kind: "send", at: "pull", title: "Powiadomienia o końcu pracy" }],
	says: "send",
	turn: "you",
});

const PUSHED = commit("33f0b1c");
export const UNPUSHED = as(WORDS, 12, "Skala pisma", {
	stations: {
		...WORDS.stations,
		pull: { kind: "open", ...pull(14, PUSHED), stands: "ahead", draft: true },
		checks: { kind: "old", commit: PUSHED, passed: 4, skipped: 0, failed: 0, pending: 0, why: "commit" },
		review: NOT_YET,
	},
	marks: { ...WORDS.marks, pull: "you", checks: "old", review: "notYet" },
	under: { ...WORDS.under, pull: "old", checks: "old", review: "notYet" },
	here: "checks",
	waits: [{ kind: "push", at: "pull", number: 14, url: url(14) }],
	says: "push",
	turn: "you",
});

const LOST = { kind: "unknown", reason: "openingUnclear", detail: "" } as const;
export const UNCLEAR = as(INSTALLER, 13, "Kopia zapasowa", {
	stations: { ...INSTALLER.stations, pull: LOST, checks: LOST, review: LOST, merged: LOST },
	marks: { ...INSTALLER.marks, pull: "you" },
	under: INSTALLER.under,
	waits: [{ kind: "look", at: "pull", expected: 0 }],
	says: "look",
	turn: "you",
});

export const DAMAGED = as(INSTALLER, 14, "Stare API", {
	tree: { kind: "unknown", reason: "gitSilent", detail: "" },
	stations: {
		copy: { kind: "broken", detail: "folder jest pusty" },
		commits: { kind: "unknown", reason: "gitSilent", detail: "fatal: not a git repository" },
		pull: NOT_YET,
		checks: NOT_YET,
		review: NOT_YET,
		merged: NOT_YET,
	},
	marks: { copy: "you", commits: "unknown", pull: "notYet", checks: "notYet", review: "notYet", merged: "notYet" },
	under: { copy: "failed", commits: "unknown", pull: "notYet", checks: "notYet", review: "notYet", merged: "notYet" },
	here: "copy",
	waits: [{ kind: "broken", at: "copy" }],
	says: "broken",
	turn: "you",
});

const each = <V>(value: V) => ({
	copy: value,
	commits: value,
	pull: value,
	checks: value,
	review: value,
	merged: value,
});

/** `line` before anything of it was read. */
export const unread = (line: Line): Line => {
	const waits = line.waits.filter((wait: Wait) => wait.kind === "asked");
	return {
		...line,
		tree: { kind: "reading" },
		stations: each({ kind: "reading" } as const) as Stations,
		marks: { ...each("reading" as const), ...(waits.length > 0 ? { copy: "you" as const } : {}) } as Marks,
		under: each("reading" as const),
		here: "copy",
		waits,
		says: waits.length > 0 ? "asked" : "reading",
		turn: waits.length > 0 ? "you" : line.agent === "working" ? "agent" : "unknown",
		shared: { kind: "reading" },
		host: "",
		gitAt: null,
		forgeAt: null,
		busy: true,
	};
};

/** `line`, whose machine does not answer. */
export const lost = (line: Line): Line => {
	const none = { kind: "unknown", reason: "unreachable", detail: "connect ETIMEDOUT" } as const;
	return {
		...unread(line),
		tree: none,
		stations: each(none),
		marks: each("unknown" as const),
		under: each("unknown" as const),
		waits: [],
		says: "unreachable",
		turn: "unknown",
		shared: none,
		busy: false,
	};
};

const LONG =
	"Przenieś całą obsługę przypomnień o niezapłaconych fakturach do osobnego modułu i dopisz do niej testy integracyjne";
const UNBROKEN = `feature/${"bardzodługanazwabezżadnejspacji".repeat(4)}`;

const EIGHT = [SHORTCUTS, THEMES, SEARCH, CLEANING, WIKI, WORDS, INSTALLER, LIST];

const ASKED: Wait = {
	kind: "asked",
	at: "commits",
	request: "r9",
	question: false,
	text: "Dostęp do sieci na godzinę",
};
/** Two things wait where one line stands, and one waits at its very end. */
export const BOTH = as(UNSENT, 17, "Kolejka zadań", {
	marks: { ...UNSENT.marks, commits: "you" },
	under: UNSENT.under,
	waits: [ASKED, ...UNSENT.waits],
	says: "asked",
});
export const DONE_AND_STOPPED = as(LIST, 18, "Archiwum", {
	agent: "failed",
	marks: { ...LIST.marks, merged: "you" },
	under: LIST.under,
	waits: [{ kind: "stopped", at: "merged" }],
	says: "stopped",
	turn: "you",
});
/** Neighbours with a wait each, at every station a branch leaves from. */
const MET = [
	sharing(as(BOTH, 17, "Kolejka zadań"), [2, 10], "queue.ts"),
	sharing(as(UNCHECKED, 10, "Eksport CSV"), [17, 2], "queue.ts"),
	sharing(as(THEMES, 2, "Eksport motywów"), [17, 10], "queue.ts"),
	sharing(as(SEARCH, 8, "Wyszukiwarka"), [18], "index.ts"),
	sharing(as(DONE_AND_STOPPED, 18, "Archiwum"), [8], "index.ts"),
	BOTH,
	DONE_AND_STOPPED,
];

/** Every case, by a telling name. */
export const CASES = {
	busy: BUSY,
	calm: mapOf([
		as(WIKI, 4, "Panel wiki"),
		as(WORDS, 5, "Tłumaczenia", {
			says: "checksRunning",
			here: "checks",
			stations: { ...WORDS.stations, review: NOT_YET },
			marks: { ...WORDS.marks, review: "notYet" },
		}),
	]),
	waits: mapOf(MET.map((line, at) => (at < 5 ? line : { ...line, session: session(at + 30) }))),
	one: mapOf([as(CLEANING, 3, "Sprzątanie worktree")]),
	empty: EMPTY,
	eight: mapOf(EIGHT, { unsure: 1 }),
	sixteen: mapOf(
		[
			...EIGHT.slice(0, 3),
			UNCHECKED,
			UNSENT,
			UNPUSHED,
			UNCLEAR,
			DAMAGED,
			CLEANING,
			WIKI,
			FRESH,
			WORDS,
			INSTALLER,
			as(WIKI, 15, "Tryb offline"),
			as(CLEANING, 16, "Pasek postępu"),
			LIST,
		],
		{ more: 3, unsure: 5 },
	),
	interchanges: mapOf([
		sharing(as(SHORTCUTS, 1, "Skróty klawiszowe"), [6], "package.json"),
		sharing(CLEANING, [4], "removal.ts", "store.ts"),
		sharing(WIKI, [3], "removal.ts", "store.ts"),
		as(FRESH, 9, "Ikony stanu"),
		sharing(as(WORDS, 5, "Tłumaczenia"), [2], "messages.ts"),
		sharing(THEMES, [5], "messages.ts"),
		sharing(as(INSTALLER, 6, "Instalator"), [1], "package.json"),
	]),
	three: mapOf([
		sharing(as(SHORTCUTS, 1, "Skróty klawiszowe"), [3, 4], "messages.ts"),
		sharing(as(WORDS, 3, "Tłumaczenia"), [1, 4], "messages.ts"),
		sharing(as(WIKI, 4, "Panel wiki"), [1, 3], "messages.ts"),
		as(INSTALLER, 6, "Instalator"),
	]),
	long: mapOf([
		as(SHORTCUTS, 1, LONG),
		as(THEMES, 2, UNBROKEN),
		sharing(as(CLEANING, 3, `${LONG} (część druga)`), [4], "removal.ts"),
		sharing(as(WIKI, 4, LONG), [3], "removal.ts"),
	]),
	unknown: mapOf(LINES.map(lost), { unsure: 6, readAt: null }),
	noRights: NO_RIGHTS,
	first: { kind: "reading" } as MetroMap,
	partly: mapOf([SHORTCUTS, ...[THEMES, CLEANING, WIKI].map(unread)], { unsure: 2, readAt: null }),
	asksUnknown: mapOf([as(WIKI, 4, "Panel wiki")], { asks: "unknown" }),
	bothUnknown: { ...BUSY, asks: "unknown", unsure: 2 },
	quietUnsure: mapOf([as(WIKI, 4, "Panel wiki"), INSTALLER], { unsure: 1 }),
} as const satisfies Record<string, MetroMap>;

/** The busy map as it is a reading later: the checks of one line passed. */
export const LATER: MetroRead = {
	...BUSY,
	readAt: (AT + 60_000) as EpochMs,
	lines: BUSY.lines.map((line) =>
		line.session === WORDS.session && line.stations.checks.kind === "running"
			? {
					...line,
					stations: {
						...line.stations,
						checks: { ...line.stations.checks, kind: "passed", passed: 3, pending: 0 },
					},
					marks: { ...line.marks, checks: "done" },
					under: { ...line.under, checks: "done" },
					turn: "reviewer",
					forgeAt: (AT + 60_000) as EpochMs,
				}
			: line,
	),
};
