// Thousands of short runs of Metro's reader in a small world where anything may change between any two of its commands,
// each telling held against what was so (`metro-oracle.ts`). The seeds are fixed, so a run is the same each time;
// METRO_SEED and METRO_RUNS take others. A failure prints its seed, the plan made as short as it gets, and every step.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { Line, MetroRead } from "../metro-contract.ts";
import { planOf, run, shrunk } from "./metro-simulate.ts";

const FIRST = Number(process.env.METRO_SEED ?? 1);
const RUNS = Number(process.env.METRO_RUNS ?? 3000);

it(`says nothing that was not so, and all there is, in ${RUNS} runs from seed ${FIRST}`, async () => {
	const sum = { tellings: 0, facts: 0, good: 0, excused: 0 };
	for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
		const { failure, tally } = await run(planOf(seed));
		for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += tally[key];
		if (failure === undefined) continue;
		const plan = await shrunk(planOf(seed));
		const { failure: short } = await run(plan, { tells: true });
		assert.fail(`seed ${seed}: ${failure.why}\n${JSON.stringify(plan)}\n${short?.why}\n${short?.story.join("\n")}`);
	}
	// It is no use when nothing happens in it.
	assert.ok(sum.tellings > RUNS * 5 && sum.good > RUNS * 2, JSON.stringify(sum));
	assert.ok(sum.excused < sum.good / 1000, `${sum.excused} could not be told`);
});

it("does not believe everything: each way to be wrong is found", async () => {
	const each = (change: (line: Line) => Partial<Line>) => (map: MetroRead) => ({
		...map,
		lines: map.lines.map((line) => ({ ...line, ...change(line) })),
	});
	const stations = (change: (line: Line) => object) =>
		each((line) => ({ stations: { ...line.stations, ...change(line) } }));
	const lies: Readonly<Record<string, (map: MetroRead) => MetroRead>> = {
		"a date too early": each(({ gitAt }) => ({
			gitAt: gitAt === null ? null : ((gitAt - 100_000) as Line["gitAt"]),
		})),
		"a file less": each(({ tree }) => ({ tree: tree.kind === "read" ? { ...tree, uncommitted: 0 } : tree })),
		"a commit more": stations(({ stations: { commits } }) => ({
			commits:
				commits.kind === "some" && commits.count !== null ? { ...commits, count: commits.count + 1 } : commits,
		})),
		"unknown as not yet": stations(({ stations: { pull } }) =>
			pull.kind === "unknown" ? { pull: { kind: "notYet" } } : {},
		),
		"closed as open": stations(({ stations: { pull } }) =>
			pull.kind === "closed" ? { pull: { ...pull, kind: "open", draft: false } } : {},
		),
		"failed as passed": stations(({ stations: { checks } }) =>
			checks.kind === "failed"
				? { checks: { ...checks, kind: "passed", passed: checks.passed + checks.failed, failed: 0 } }
				: {},
		),
		"old as approved": stations(({ stations: { review } }) =>
			review.kind === "old" ? { review: { kind: "approved", by: review.by, more: review.more } } : {},
		),
		"others as those of this commit": stations(({ stations: { review } }) =>
			"others" in review ? { review: { ...review, more: review.more + review.others, others: 0 } } : {},
		),
		"merged as not yet": stations(({ stations: { merged } }) =>
			merged.kind === "merged" ? { merged: { kind: "notYet" } } : {},
		),
		"merged into another branch": stations(({ stations: { merged } }) =>
			"into" in merged ? { merged: { ...merged, into: "wrong-branch" } } : {},
		),
		"a pull request into another branch": stations(({ stations: { pull } }) =>
			"into" in pull ? { pull: { ...pull, into: "wrong-branch" } } : {},
		),
		"one of several": stations(({ stations: { pull } }) =>
			pull.kind === "unknown" && pull.reason === "severalPulls" ? { pull: { kind: "notYet" } } : {},
		),
		"skipped as passed": stations(({ stations: { checks } }) =>
			checks.kind === "skipped" ? { checks: { ...checks, kind: "passed", passed: 1, failed: 0, pending: 0 } } : {},
		),
		"an open pull request into another branch": stations(({ stations: { pull } }) =>
			pull.kind === "open" ? { pull: { ...pull, into: pull.into === "main" ? "release" : "main" } } : {},
		),
		"running as passed": stations(({ stations: { checks } }) =>
			checks.kind === "running"
				? { checks: { ...checks, kind: "passed", passed: checks.passed + checks.pending, pending: 0 } }
				: {},
		),
		"nothing unsure": (map) => ({ ...map, unsure: 0 }),
		"nothing waits": each(() => ({ waits: [] })),
		"always to be sent": each(({ waits, tree }) =>
			waits.length === 0 && tree.kind === "read" ? { waits: [{ kind: "send", at: "pull", title: "x" }] } : {},
		),
		"no line": (map) => ({ ...map, lines: map.lines.slice(1) }),
		"no shared file": each(({ shared }) => ({
			shared: shared.kind === "read" ? { ...shared, with: [], unread: 0 } : shared,
		})),
	};
	for (const [what, lie] of Object.entries(lies)) {
		let found = false;
		for (let seed = 1; seed <= 3000 && !found; seed++)
			found = (await run(planOf(seed), { lie })).failure !== undefined;
		assert.ok(found, what);
	}
});
