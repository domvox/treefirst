// Metro's six lines as the mockup has them, for the page's tests and as what the server's pure function has to answer for
// the same facts. One moment, one person with every right.

import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type { WorktreeId } from "../contract.ts";
import type { Line, MetroRead, Stations } from "../metro-contract.ts";

/** 27 December 2026, 14:02 in Warsaw. */
export const AT = Date.UTC(2026, 11, 27, 13, 2) as EpochMs;

/** A whole commit id that starts with `short`. */
const commit = (short: string) => short.padEnd(40, "0");
const url = (number: number) => `https://git.example.test/acme/shop/pulls/${number}`;
const NOT_YET = { kind: "notYet" } as const;
const SILENT = { kind: "unknown", reason: "unclear", detail: "tea took too long" } as const;
const SHARED = ["removal.ts", "store.ts"];

/** What every line here has in common: its worktree stands, nothing is pushed, nobody waits. */
const line = (n: number, name: string, stations: Partial<Stations>, more: Partial<Line>): Line => ({
	session: `s${n}` as SessionId,
	name,
	worktree: `w${n}` as WorktreeId,
	branch: `pi/${n}`,
	worker: true,
	agent: "idle",
	tree: { kind: "read", commit: commit(`${n}`), uncommitted: 0 },
	stations: {
		copy: { kind: "stands" },
		commits: NOT_YET,
		pull: NOT_YET,
		checks: NOT_YET,
		review: NOT_YET,
		merged: NOT_YET,
		...stations,
	},
	marks: { copy: "done", commits: "notYet", pull: "notYet", checks: "notYet", review: "notYet", merged: "notYet" },
	// Where nothing waits, both are the same.
	under: more.marks ?? {
		copy: "done",
		commits: "notYet",
		pull: "notYet",
		checks: "notYet",
		review: "notYet",
		merged: "notYet",
	},
	here: "copy",
	waits: [],
	says: "idle",
	turn: "nobody",
	shared: { kind: "read", with: [], unread: 0 },
	defaultBranch: "main",
	host: "git.example.test",
	gitAt: AT,
	forgeAt: AT,
	busy: false,
	...more,
});

/** Its open pull request `number`, at the last commit here. */
const open = (number: number, title: string, at: string) =>
	({ kind: "open", number, title, url: url(number), commit: at, stands: "same", into: "main", draft: false }) as const;

const [KEYS, CLEAN, WORDS] = [commit("8f31c0a"), commit("c02d9e1"), commit("51be7f4")];

export const LINES: readonly Line[] = [
	line(
		1,
		"Skróty klawiszowe",
		{
			commits: { kind: "some", count: 4 },
			pull: open(18, "Skróty klawiszowe", KEYS),
			checks: { kind: "passed", commit: KEYS, passed: 3, skipped: 0, failed: 0, pending: 0 },
			review: { kind: "approved", by: ["recenzent"], more: 0 },
		},
		{
			tree: { kind: "read", commit: KEYS, uncommitted: 0 },
			marks: { copy: "done", commits: "done", pull: "done", checks: "done", review: "done", merged: "you" },
			under: { copy: "done", commits: "done", pull: "done", checks: "done", review: "done", merged: "notYet" },
			here: "review",
			waits: [{ kind: "merge", at: "merged", number: 18, url: url(18), into: "main" }],
			says: "merge",
			turn: "you",
		},
	),
	line(
		2,
		"Eksport motywów",
		{ commits: { kind: "some", count: 2 } },
		{
			// A person's own session here; an orchestrator's worker may ask just so.
			worker: false,
			tree: { kind: "read", commit: commit("2a7d1f0"), uncommitted: 3 },
			marks: { copy: "done", commits: "you", pull: "notYet", checks: "notYet", review: "notYet", merged: "notYet" },
			under: { copy: "done", commits: "done", pull: "notYet", checks: "notYet", review: "notYet", merged: "notYet" },
			here: "commits",
			waits: [
				{
					kind: "asked",
					at: "commits",
					request: "r2",
					question: true,
					text: "Czy eksport motywu ma zawierać własne fonty?",
				},
			],
			says: "asked",
			turn: "you",
		},
	),
	line(
		3,
		"Sprzątanie worktree",
		{
			commits: { kind: "some", count: 6 },
			pull: open(17, "Sprzątanie worktree", CLEAN),
			checks: { kind: "old", commit: CLEAN, passed: 3, skipped: 0, failed: 0, pending: 0, why: "uncommitted" },
			review: { kind: "changes", by: ["recenzent"], more: 0, commit: CLEAN, others: 0 },
		},
		{
			agent: "working",
			tree: { kind: "read", commit: CLEAN, uncommitted: 1 },
			marks: { copy: "done", commits: "done", pull: "done", checks: "old", review: "failed", merged: "notYet" },
			here: "review",
			says: "changes",
			turn: "agent",
			shared: { kind: "read", with: [{ session: "s4" as SessionId, files: SHARED, more: 0 }], unread: 0 },
		},
	),
	line(
		4,
		"Panel wiki",
		{ commits: { kind: "some", count: 3 } },
		{
			agent: "working",
			tree: { kind: "read", commit: commit("4d90b3e"), uncommitted: 5 },
			marks: {
				copy: "done",
				commits: "working",
				pull: "notYet",
				checks: "notYet",
				review: "notYet",
				merged: "notYet",
			},
			here: "commits",
			says: "working",
			turn: "agent",
			shared: { kind: "read", with: [{ session: "s3" as SessionId, files: SHARED, more: 0 }], unread: 0 },
		},
	),
	line(
		5,
		"Tłumaczenia",
		{
			commits: { kind: "some", count: 5 },
			pull: open(16, "Tłumaczenia", WORDS),
			checks: { kind: "running", commit: WORDS, passed: 1, skipped: 0, failed: 0, pending: 2 },
			review: { kind: "old", by: ["recenzent"], more: 0, commit: commit("a90c2d3"), others: 0, why: "commit" },
		},
		{
			tree: { kind: "read", commit: WORDS, uncommitted: 0 },
			marks: { copy: "done", commits: "done", pull: "done", checks: "going", review: "old", merged: "notYet" },
			here: "review",
			says: "reviewOld",
			turn: "checks",
		},
	),
	line(
		6,
		"Instalator",
		{ commits: { kind: "some", count: 2 }, pull: SILENT, checks: SILENT, review: SILENT, merged: SILENT },
		{
			tree: { kind: "read", commit: commit("e7714b0"), uncommitted: 0 },
			marks: {
				copy: "done",
				commits: "done",
				pull: "unknown",
				checks: "unknown",
				review: "unknown",
				merged: "unknown",
			},
			here: "commits",
			says: "forgeUnknown",
			turn: "unknown",
		},
	),
];

/** Much going on: two lines wait, and of one it can't be told. */
export const BUSY: MetroRead = {
	kind: "read",
	lines: [...LINES],
	more: 0,
	asks: "known",
	unsure: 1,
	unplaced: 0,
	readAt: AT,
};

/** Nobody has a worktree. */
export const EMPTY: MetroRead = {
	kind: "read",
	lines: [],
	more: 0,
	asks: "known",
	unsure: 0,
	unplaced: 0,
	readAt: null,
};

/** The same six for a person who is in these sessions without Configure: names, branches and what agents do now. */
export const NO_RIGHTS: MetroRead = {
	...BUSY,
	unsure: 6,
	unplaced: 0,
	readAt: null,
	lines: LINES.map((each) => {
		const none = { kind: "unknown", reason: "noRight", detail: "" } as const;
		const { session, name, worktree, branch, worker, agent } = each;
		return {
			...line(0, name, {}, {}),
			session,
			worktree,
			branch,
			worker,
			agent,
			tree: none,
			stations: { copy: none, commits: none, pull: none, checks: none, review: none, merged: none },
			marks: {
				copy: "unknown",
				commits: "unknown",
				pull: "unknown",
				checks: "unknown",
				review: "unknown",
				merged: "unknown",
			},
			under: {
				copy: "unknown",
				commits: "unknown",
				pull: "unknown",
				checks: "unknown",
				review: "unknown",
				merged: "unknown",
			},
			says: "noRight",
			turn: agent === "working" ? "agent" : "unknown",
			shared: none,
			defaultBranch: "",
			host: "",
			gitAt: null,
			forgeAt: null,
		};
	}),
};

/**
 * What an agent may ask of real code, each in no more signs than the band has room for: with another quotation mark, or
 * one blank less, it is another question.
 */
export const TECHNICAL: readonly string[] = [
	`Use "$HOME" or '$HOME'?`,
	`Run \`rm -rf "$DIR"\` or \`rm -rf $DIR\`?`,
	`grep -E "^\\s+(foo|bar)$" *.ts -- or '\\s{2,}'?`,
	`SELECT "name" FROM t WHERE x = 'it''s' -- ok?`,
	`{"a": "b", "n": ["1", 2], "s": "\\"q\\""} or {'a': 'b'}?`,
	`A 12" or a 14" screen (5' 11")? I'd say 12".`,
	`/["'„“”«»]/g or /[\\u201c\\u201d]/g?`,
	`Indent by  two  blanks, or	a tab?`,
	`printf '%s\\n' "$@" | awk '{print $1}'?`,
	`Use „ä“, “b”, «c», ‘d’ or \`\`e\`\`?`,
	`a -- b, a --- b, a...b or a…b?`,
];
