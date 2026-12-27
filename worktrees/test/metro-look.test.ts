// What Metro's page plays, and what it only draws, with no page (`metro-look.ts`): a moment is worth a change of what is
// known, never one of whether an agent works. The lines are the server's own answers for the same facts (`metro-lines.ts`),
// each under everything its agent can do, so that no pair of marks is made up.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type { WorktreeId } from "../contract.ts";
import { addressOf } from "../forge.ts";
import type { PullRequest } from "../lifecycle-contract.ts";
import { type Line, STATIONS } from "../metro-contract.ts";
import { type GitRead, type LineFacts, lineOf, notKnown } from "../metro-lines.ts";
import { momentOf, type Seen, seenOf } from "../metro-look.ts";
import type { Review } from "../readiness-contract.ts";
import { AT } from "./metro-fixtures.ts";

const [HERE, OTHER] = ["a".repeat(40), "b".repeat(40)];

type Case = {
	readonly count: number;
	readonly uncommitted: number;
	readonly pull: "none" | PullRequest["state"];
	readonly stands: "same" | "ahead";
	/** `unread`: neither they nor the reviews could be read. */
	readonly checks: readonly [passed: number, failed: number, pending: number] | "unread";
	readonly review: "none" | "approved" | "other" | "changes";
};
type Agent = Pick<LineFacts, "agent" | "settled"> &
	Partial<Pick<LineFacts, "draft" | "busy">> & {
		/** When git and the forge were read, counted from the first time. */
		readonly read?: readonly [git: number, forge: number];
	};

/** The facts of `each`, whatever its agent does. */
function factsOf(
	{ count, uncommitted, pull, stands, checks, review }: Case,
	{ read = [0, 0], ...agent }: Agent,
): LineFacts {
	const [gitAt, forgeAt] = read.map((each) => (AT + each) as EpochMs) as [EpochMs, EpochMs];
	const at = stands === "same" ? HERE : OTHER;
	const silent = notKnown("unclear");
	const said: Review[] =
		review === "none"
			? []
			: [
					{
						by: "ania",
						whose: "other",
						said: review === "changes" ? "changes" : "approved",
						commit: review === "other" ? OTHER : at,
						stale: false,
					} as Review,
				];
	const request: PullRequest | null =
		pull === "none"
			? null
			: { number: 7, title: "Seven", state: pull, url: "https://git.example.test/7", commit: at, base: "main" };
	const git: GitRead = {
		kind: "read",
		at: gitAt,
		commit: HERE,
		uncommitted,
		base: "c".repeat(40),
		count,
		origin: addressOf("https://git.example.test/acme/shop.git")!,
	};
	return {
		session: "s1" as SessionId,
		name: "One",
		worktree: "w1" as WorktreeId,
		branch: "pi/1",
		worker: true,
		createdAt: 1,
		may: true,
		git,
		forge: {
			kind: "read",
			at: forgeAt,
			of: git,
			host: "git.example.test",
			pulls: request === null ? [] : [request],
			stands: request === null ? [] : [{ of: at, said: stands }],
			checks:
				request === null
					? null
					: {
							of: at,
							said: checks === "unread" ? silent : { passed: checks[0], failed: checks[1], pending: checks[2] },
						},
			reviews: request === null ? null : { of: at, said: checks === "unread" ? silent : said },
			whole: true,
		},
		parted: false,
		draft: "A draft",
		asks: [],
		shared: { kind: "read", with: [], unread: 0 },
		busy: false,
		...agent,
	};
}

/** Every case there is of these. */
const CASES: readonly Case[] = [0, 2].flatMap((count) =>
	[0, 1].flatMap((uncommitted) =>
		(["none", "open", "draft", "merged", "closed"] as const).flatMap((pull) =>
			(["same", "ahead"] as const).flatMap((stands) =>
				([[0, 0, 0], [3, 0, 0], [2, 1, 0], [1, 0, 2], "unread"] as const).flatMap((checks) =>
					(["none", "approved", "other", "changes"] as const).map((review) => ({
						count,
						uncommitted,
						pull,
						stands,
						checks,
						review,
					})),
				),
			),
		),
	),
);

/**
 * What a page is told one after the other as an agent works and stops. `settled` once both git and the forge were read
 * after that; the page sees only when they were.
 */
const [WORKS, STOPS, HALF, RESTS]: readonly Agent[] = [
	{ agent: "working", settled: false },
	{ agent: "idle", settled: false, busy: true },
	{ agent: "idle", settled: false, busy: true, read: [1, 0] },
	{ agent: "idle", settled: true, read: [1, 1] },
] as const;
const again = (agent: Agent): Agent => ({
	...agent,
	read: agent.read ? [agent.read[0] + 1, agent.read[1] + 1] : [1, 1],
});
const failed = (agent: Agent): Agent => ({ ...agent, agent: "failed" });
const WALKS: readonly (readonly Agent[])[] = [
	[WORKS!, STOPS!, HALF!, RESTS!, again(WORKS!), again(STOPS!), again(HALF!), again(RESTS!)],
	// It misses what is in between.
	[WORKS!, RESTS!, again(WORKS!), again(RESTS!)],
	[WORKS!, HALF!, RESTS!],
	// It comes in the middle.
	[STOPS!, RESTS!],
	[STOPS!, HALF!, RESTS!],
	// At work for a moment nobody saw: what waits goes, and comes back.
	[RESTS!, { ...RESTS!, settled: false }, RESTS!, { ...RESTS!, settled: false }, again(RESTS!)],
	[{ agent: "unstarted", settled: true }, WORKS!, RESTS!],
	[WORKS!, failed(STOPS!), failed(HALF!), failed(RESTS!), again(WORKS!), again(failed(RESTS!))],
];

/** The moments the lines `lines` play, told one after the other to a page. */
function played(lines: readonly Line[]) {
	let before: Seen | undefined;
	return lines.map((line) => {
		const now = seenOf(line, true, before);
		const moment = before === undefined ? undefined : momentOf(before, now, line);
		before = now;
		return moment;
	});
}
const between = (before: Line, now: Line) => played([before, now])[1];

describe("A change of what an agent does", () => {
	it("plays nothing over the same facts, whatever marks and waits come and go with it", () => {
		const pairs = new Set<string>();
		const waits = new Set<string>();
		for (const each of CASES)
			for (const walk of WALKS) {
				const lines = walk.map((agent) => lineOf(factsOf(each, agent)));
				played(lines).forEach((moment, step) => {
					const [before, now] = [lines[step - 1], lines[step]!];
					if (before === undefined) return;
					for (const at of STATIONS)
						if (before.under[at] !== now.under[at]) pairs.add(`${at}: ${before.under[at]} to ${now.under[at]}`);
					for (const { kind } of now.waits) if (!before.waits.some((wait) => wait.kind === kind)) waits.add(kind);
					// That it stopped with an error is told: nothing else says so.
					const stopped = now.agent === "failed" && before.agent !== "failed";
					const told = JSON.stringify({ ...each, step, walk: walk.map(({ agent, settled }) => [agent, settled]) });
					assert.equal(moment?.kind, stopped ? "wait" : undefined, told);
				});
			}
		// The table has what it is about: each mark an agent's work covers, and each wait it holds back.
		assert.deepEqual(
			[...pairs].sort(),
			[
				["checks", "done"],
				["checks", "notYet"],
				["commits", "done"],
				["copy", "done"],
				["merged", "done"],
				["pull", "done"],
				["review", "done"],
			]
				.flatMap(([at, mark]) => [`${at}: ${mark} to working`, `${at}: working to ${mark}`])
				.sort(),
		);
		assert.deepEqual([...waits].sort(), ["merge", "push", "send", "stopped", "unchecked"]);
	});
});

describe("A wait over the same facts", () => {
	const without = (agent: Agent) => ({ ...agent, draft: "" });
	/** The cases where a draft waits for a person to send it. */
	const free = CASES.filter((each) => {
		const kinds = (agent: Agent) => lineOf(factsOf(each, agent)).waits.map(({ kind }) => kind);
		return kinds(RESTS!).includes("send") && !kinds(without(RESTS!)).includes("send");
	});

	it("is new where the agent rested before and after, and all of the line was read: a person wrote a draft", () => {
		assert.ok(free.length > 50, `${free.length} cases`);
		for (const each of free) {
			const known = STATIONS.every((at) => lineOf(factsOf(each, RESTS!)).stations[at].kind !== "unknown");
			for (const walk of [[RESTS!], [WORKS!, STOPS!, HALF!, RESTS!], [WORKS!, RESTS!], [STOPS!, RESTS!]]) {
				const lines = [...walk.map(without), RESTS!, RESTS!].map((agent) => lineOf(factsOf(each, agent)));
				const [shows, stays] = played(lines).slice(-2);
				assert.equal(shows?.kind, known ? "wait" : undefined, JSON.stringify({ ...each, steps: walk.length }));
				assert.equal(stays, undefined, "once");
			}
		}
	});

	it("is not, where it was written while the agent worked, or shows before all was read since", () => {
		for (const each of free)
			for (const walk of [
				[without(WORKS!), STOPS!, HALF!, RESTS!],
				[without(WORKS!), without(STOPS!), RESTS!],
				[without(WORKS!), without(HALF!), RESTS!],
			]) {
				const lines = walk.map((agent) => lineOf(factsOf(each, agent)));
				assert.deepEqual(
					played(lines).filter((moment) => moment !== undefined),
					[],
					JSON.stringify(each),
				);
			}
	});
});

describe("A change of what is known", () => {
	const open: Case = { count: 2, uncommitted: 0, pull: "open", stands: "same", checks: [0, 0, 0], review: "none" };
	const steps: readonly (readonly [string, Case, Case, string])[] = [
		["the first commits", { ...open, count: 0, pull: "none" }, { ...open, pull: "none" }, "commits arrives"],
		["a pull request", { ...open, pull: "none" }, open, "pull arrives"],
		["checks that run", open, { ...open, checks: [0, 0, 2] }, "checks arrives"],
		["checks that passed", { ...open, checks: [0, 0, 2] }, { ...open, checks: [3, 0, 0] }, "checks arrives"],
		[
			"checks that are of another state",
			{ ...open, checks: [3, 0, 0] },
			{ ...open, checks: [3, 0, 0], uncommitted: 1 },
			"checks turns",
		],
		["a request for changes", open, { ...open, review: "changes" }, "review arrives"],
		["a merge", { ...open, review: "approved" }, { ...open, pull: "merged" }, "merged arrives"],
	];
	for (const agent of ["working", "idle"] as const)
		it(`plays at its own station while the agent is ${agent}, wherever the line stands by then`, () => {
			for (const [name, from, to, played] of steps) {
				const [before, now] = [from, to].map((each) =>
					lineOf(factsOf(each, { agent, settled: true, draft: "" })),
				) as [Line, Line];
				const moment = between(before, now);
				assert.equal(`${moment?.at} ${moment?.kind}`, played, name);
			}
		});

	it("plays what waits for a person once the last of it is there", () => {
		const idle: Agent = { agent: "idle", settled: true };
		const checked: Case = { ...open, checks: [3, 0, 0] };
		const [before, now] = [checked, { ...checked, review: "approved" as const }].map((each) =>
			lineOf(factsOf(each, idle)),
		) as [Line, Line];
		assert.deepEqual(
			now.waits.map(({ kind }) => kind),
			["merge"],
		);
		assert.deepEqual(between(before, now), { at: "review", kind: "wait" });
	});
});
