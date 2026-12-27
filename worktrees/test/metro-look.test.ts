// What Metro's page plays, and what it only draws, with no page (`metro-look.ts`): a moment is worth a change of what is
// known, never one of whether an agent works. The lines are the server's own answers for the same facts (`metro-lines.ts`),
// each under everything its agent can do, so that no pair of marks is made up.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { WorktreeId } from "../contract.ts";
import type { PullRequest } from "../lifecycle-contract.ts";
import { type Line, STATIONS } from "../metro-contract.ts";
import { type LineFacts, lineOf, notKnown } from "../metro-lines.ts";
import { momentOf, seenOf } from "../metro-look.ts";
import type { Review } from "../readiness-contract.ts";
import { AT } from "./metro-fixtures.ts";

const [HERE, OLDER] = ["a".repeat(40), "b".repeat(40)];

type Case = {
	readonly count: number;
	readonly uncommitted: number;
	readonly pull: "none" | PullRequest["state"];
	readonly stands: "same" | "ahead";
	/** `unread`: neither they nor the reviews could be read. */
	readonly checks: readonly [passed: number, failed: number, pending: number] | "unread";
	readonly review: "none" | "approved" | "older" | "changes";
};
type Agent = Pick<LineFacts, "agent" | "settled"> & Partial<Pick<LineFacts, "draft">>;

/** The facts of `each`, whatever its agent does. */
function factsOf({ count, uncommitted, pull, stands, checks, review }: Case, agent: Agent): LineFacts {
	const at = stands === "same" ? HERE : OLDER;
	const silent = notKnown("unclear");
	const said: Review[] =
		review === "none"
			? []
			: [
					{
						by: "ania",
						whose: "other",
						said: review === "changes" ? "changes" : "approved",
						commit: review === "older" ? OLDER : at,
						stale: false,
					} as Review,
				];
	const request: PullRequest | null =
		pull === "none"
			? null
			: { number: 7, title: "Seven", state: pull, url: "https://git.example.test/7", commit: at, base: "main" };
	return {
		session: "s1" as SessionId,
		name: "One",
		worktree: "w1" as WorktreeId,
		branch: "pi/1",
		worker: true,
		createdAt: 1,
		may: true,
		git: { kind: "read", commit: HERE, uncommitted, at: AT, count: { of: HERE, said: count } },
		forge: {
			kind: "read",
			at: AT,
			host: "git.example.test",
			about: HERE,
			uncommitted,
			pull: request,
			bound: true,
			stands: request === null ? null : { of: HERE, to: at, said: stands },
			checks:
				request === null
					? null
					: {
							of: at,
							said: checks === "unread" ? silent : { passed: checks[0], failed: checks[1], pending: checks[2] },
						},
			reviews: request === null ? null : { of: at, said: checks === "unread" ? silent : said },
		},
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
					(["none", "approved", "older", "changes"] as const).map((review) => ({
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

/** All an agent can do, and once it stopped, before and after what it left was read. */
const AGENTS: readonly Agent[] = [
	{ agent: "working", settled: false },
	{ agent: "idle", settled: false },
	{ agent: "idle", settled: true },
	{ agent: "unstarted", settled: true },
	{ agent: "failed", settled: false },
	{ agent: "failed", settled: true },
];

const between = (before: Line, now: Line) => momentOf(seenOf(before, true), seenOf(now, true), now);

describe("A change of what an agent does", () => {
	it("plays nothing over the same facts, whatever marks and waits come and go with it", () => {
		const pairs = new Set<string>();
		const waits = new Set<string>();
		for (const each of CASES) {
			const lines = AGENTS.map((agent) => lineOf(factsOf(each, agent)));
			for (const before of lines)
				for (const now of lines) {
					for (const at of STATIONS)
						if (before.under[at] !== now.under[at]) pairs.add(`${at}: ${before.under[at]} to ${now.under[at]}`);
					for (const { kind } of now.waits) if (!before.waits.some((wait) => wait.kind === kind)) waits.add(kind);
					// That it stopped with an error is told: nothing else says so.
					const failed = now.agent === "failed" && before.agent !== "failed";
					const moment = between(before, now);
					const told = JSON.stringify({ ...each, from: before.agent, to: now.agent });
					assert.equal(moment?.kind, failed ? "wait" : undefined, told);
				}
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

describe("A change of what is known", () => {
	const open: Case = { count: 2, uncommitted: 0, pull: "open", stands: "same", checks: [0, 0, 0], review: "none" };
	const steps: readonly (readonly [string, Case, Case, string])[] = [
		["the first commits", { ...open, count: 0, pull: "none" }, { ...open, pull: "none" }, "commits arrives"],
		["a pull request", { ...open, pull: "none" }, open, "pull arrives"],
		["checks that run", open, { ...open, checks: [0, 0, 2] }, "checks arrives"],
		["checks that passed", { ...open, checks: [0, 0, 2] }, { ...open, checks: [3, 0, 0] }, "checks arrives"],
		[
			"checks that are of an older state",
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
