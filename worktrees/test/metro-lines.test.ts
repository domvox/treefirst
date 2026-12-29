// What Metro's facts come to, with no server, git or forge: the mockup's six lines, each reason why something is not
// known at each place it can come from, and every condition of what waits for a person, turned around one at a time.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import { checkValue } from "@earendil-works/pi-roam/v1";
import type { WorktreeId } from "../contract.ts";
import { addressOf } from "../forge.ts";
import { type Line, MetroMap, NOT_KNOWN, type Stations, type Wait } from "../metro-contract.ts";
import { type End, type ForgeRead, type LineFacts, lineOf, mapOf, notKnown, sharedOf } from "../metro-lines.ts";
import type { Review } from "../readiness-contract.ts";
import { factsOf, forgeOf, gitOf, pullOf, type Reads, reviewOf, type Says } from "./metro-facts.ts";
import { AT, BUSY, EMPTY, LINES, NO_RIGHTS } from "./metro-fixtures.ts";

const commit = (short: string) => short.padEnd(40, "0");
const [HERE, OTHER] = [commit("aa"), commit("bb")];

/** What the reader and Pi have to say for the mockup's six lines. */
function mockup(): LineFacts[] {
	const [keys, clean, words] = [commit("8f31c0a"), commit("c02d9e1"), commit("51be7f4")];
	const shares = (session: string) => ({
		kind: "read" as const,
		with: [{ session: session as SessionId, files: ["removal.ts", "store.ts"], more: 0 }],
		unread: 0,
	});
	return [
		factsOf(
			1,
			gitOf(keys, { count: 4 }),
			forgeOf(keys, {
				pull: pullOf(18, "Skróty klawiszowe", keys),
				checks: { passed: 3, failed: 0, pending: 0 },
				reviews: { commit: keys, reviews: [reviewOf(keys)] },
			}),
			{ name: "Skróty klawiszowe" },
		),
		factsOf(2, gitOf(commit("2a7d1f0"), { count: 2, uncommitted: 3 }), forgeOf(commit("2a7d1f0")), {
			name: "Eksport motywów",
			worker: false,
			asks: [{ request: "r2", question: true, text: "Czy eksport motywu ma zawierać własne fonty?" }],
		}),
		factsOf(
			3,
			gitOf(clean, { count: 6, uncommitted: 1 }),
			forgeOf(clean, {
				uncommitted: 1,
				pull: pullOf(17, "Sprzątanie worktree", clean),
				checks: { passed: 3, failed: 0, pending: 0 },
				reviews: { commit: clean, reviews: [reviewOf(clean, { said: "changes" })] },
			}),
			{ name: "Sprzątanie worktree", agent: "working", settled: false, shared: shares("s4") },
		),
		factsOf(4, gitOf(commit("4d90b3e"), { count: 3, uncommitted: 5 }), forgeOf(commit("4d90b3e")), {
			name: "Panel wiki",
			agent: "working",
			settled: false,
			shared: shares("s3"),
		}),
		factsOf(
			5,
			gitOf(words, { count: 5 }),
			forgeOf(words, {
				pull: pullOf(16, "Tłumaczenia", words),
				checks: { passed: 1, failed: 0, pending: 2 },
				reviews: { commit: words, reviews: [reviewOf(commit("a90c2d3"))] },
			}),
			{ name: "Tłumaczenia" },
		),
		factsOf(
			6,
			gitOf(commit("e7714b0"), { count: 2 }),
			forgeOf(commit("e7714b0"), { pull: notKnown("unclear", "tea took too long") }),
			{ name: "Instalator" },
		),
	];
}

/** A line all of whose conditions for `merge` hold. */
const ready = (git: Reads = {}, forge: Says = {}, more: Partial<LineFacts> = {}) =>
	factsOf(
		1,
		gitOf(HERE, { count: 2, ...git }),
		forgeOf(HERE, {
			pull: pullOf(7, "Ready", HERE),
			checks: { passed: 2, failed: 0, pending: 0 },
			reviews: { commit: HERE, reviews: [reviewOf(HERE)] },
			...forge,
		}),
		more,
	);
const kinds = (waits: readonly Wait[]) => waits.map(({ kind }) => kind);
const waitsIn = (facts: LineFacts) => kinds(lineOf(facts).waits);

describe("the mockup", () => {
	it("1: its facts give exactly its lines, and its map", () => {
		const facts = mockup();
		for (const [i, each] of facts.entries()) assert.deepEqual(lineOf(each), LINES[i]);
		assert.deepEqual(mapOf(facts, "known"), BUSY);
		assert.deepEqual(mapOf([...facts].reverse(), "known"), BUSY, "in whichever order they came");
		assert.deepEqual(mapOf([], "known"), EMPTY);
		checkValue(MetroMap, mapOf(facts, "known"));
	});

	it("and without the rights only what Pi shows anyway, whatever was read", () => {
		const facts = mockup().map((each) => ({ ...each, may: false, asks: [], draft: "Theirs", busy: true }));
		const map = mapOf(facts, "known");
		const inOrder = (lines: readonly Line[]) => [...lines].sort((a, b) => (a.session < b.session ? -1 : 1));
		assert.deepEqual({ ...map, lines: inOrder(map.lines) }, { ...NO_RIGHTS, lines: inOrder(NO_RIGHTS.lines) });
	});
});

describe("something not known", () => {
	/** Each place it comes from: the facts with `reason` there, and the stations that hang on it. */
	const sources: Readonly<Record<string, (reason: (typeof NOT_KNOWN)[number]) => LineFacts>> = {
		git: (reason) => ({ ...ready(), git: { ...notKnown(reason), at: AT } }),
		pull: (reason) => ready({}, { pull: notKnown(reason) }),
		checks: (reason) => ready({}, { checks: notKnown(reason) }),
		reviews: (reason) => ready({}, { reviews: notKnown(reason) }),
	};
	const HANGING: Readonly<Record<string, readonly (keyof Stations)[]>> = {
		git: ["copy", "commits", "pull", "checks", "review", "merged"],
		pull: ["pull", "checks", "review", "merged"],
		checks: ["checks"],
		reviews: ["review"],
	};

	it("2: is never shown as not yet, done or passed, and nothing is said to be ready for a merge", () => {
		for (const reason of NOT_KNOWN)
			for (const [source, facts] of Object.entries(sources)) {
				const line = lineOf(facts(reason));
				const what = `${reason} from ${source}`;
				for (const at of HANGING[source]!) {
					assert.deepEqual([line.stations[at].kind, line.marks[at]], ["unknown", "unknown"], `${what}: ${at}`);
					const fact = line.stations[at];
					assert.equal(fact.kind === "unknown" && fact.reason, reason, what);
				}
				assert.deepEqual(kinds(line.waits), [], what);
				assert.notEqual(line.turn, "nobody", what);
				assert.equal(mapOf([facts(reason)], "known").unsure, 1, what);
			}
	});

	it("of the count of commits is its own: what the forge has of this very commit stays", () => {
		for (const reason of ["noBase", "gitSilent"] as const) {
			const line = lineOf(ready({ count: notKnown(reason) }));
			assert.deepEqual([line.stations.commits.kind, line.marks.commits], ["unknown", "unknown"]);
			assert.equal(line.stations.pull.kind, "open");
			const drafted = factsOf(1, gitOf(HERE, { count: notKnown(reason) }), forgeOf(HERE), { draft: "New" });
			assert.deepEqual(waitsIn(drafted), [], "whether there is anything to send is not known");
		}
	});

	it("of an opening: it has to be looked at, and hides whatever the list had", () => {
		for (const [expected, reason] of [
			[0, "openingUnclear"],
			[9, "openingUnseen"],
		] as const) {
			const line = lineOf(ready({}, { pull: { kind: "sent", opening: "o", expected, at: AT }, checks: null }));
			for (const at of ["pull", "checks", "review", "merged"] as const) {
				const fact = line.stations[at];
				assert.equal(fact.kind === "unknown" && fact.reason, reason);
			}
			assert.deepEqual(line.waits, [{ kind: "look", at: "pull", expected }]);
		}
	});

	it("of a merged one whose commits are neither those here nor before them", () => {
		const pull = pullOf(7, "Gone on", OTHER, { state: "merged" });
		const { merged } = lineOf(ready({}, { pull, stands: "other" })).stations;
		assert.deepEqual([merged.kind, "reason" in merged && merged.reason], ["unknown", "gitSilent"]);
		// Read of another commit than the one here by now.
		const later = lineOf(ready({ commit: commit("cc") }, { pull, stands: "ahead" })).stations.merged;
		assert.deepEqual([later.kind, "reason" in later && later.reason], ["unknown", "moved"]);
	});
});

describe("ready for a merge", () => {
	it("3: when all of it holds, and not with any one condition turned around", () => {
		assert.deepEqual(lineOf(ready()).waits, [
			{ kind: "merge", at: "merged", number: 7, url: "https://git.example.test/acme/shop/pulls/7", into: "main" },
		]);
		const pull = pullOf(7, "Ready", HERE);
		const checks = { passed: 2, failed: 0, pending: 0 };
		const review = (more: Partial<Review>) => ({ reviews: { commit: HERE, reviews: [reviewOf(HERE, more)] } });
		const turned: Readonly<Record<string, LineFacts>> = {
			"a right is missing": ready({}, {}, { may: false }),
			"the agent works": ready({}, {}, { agent: "working" }),
			"it was read before the agent stopped": ready({}, {}, { settled: false }),
			"it does not belong together": ready({}, { whole: notKnown("moved") }),
			"another number of files was here then": ready({}, { uncommitted: 2 }),
			"it was asked about another commit": ready({}, { about: OTHER }),
			"a draft": ready({}, { pull: { ...pull, state: "draft" } }),
			closed: ready({}, { pull: { ...pull, state: "closed" } }),
			"merged already": ready({}, { pull: { ...pull, state: "merged" } }),
			"another commit is here": ready({ commit: OTHER }),
			"the pull request is at another commit": ready({}, { pull: { ...pull, commit: OTHER }, stands: "ahead" }),
			"a file is not committed": ready({ uncommitted: 1 }),
			"a file was not committed before the forge was asked": ready({}, { uncommitted: 1 }),
			"a check failed": ready({}, { checks: { ...checks, failed: 1 } }),
			"a check runs": ready({}, { checks: { ...checks, pending: 1 } }),
			"no review": ready({}, { reviews: { commit: HERE, reviews: [] } }),
			"approved by its author": ready({}, review({ whose: "author" })),
			"approved by who knows whom": ready({}, review({ whose: "unknown" })),
			"approved at another commit": ready({}, review({ commit: OTHER })),
			"approved, and stale": ready({}, review({ stale: true })),
			"the reviews are of another commit": ready({}, { reviews: { commit: OTHER, reviews: [reviewOf(HERE)] } }),
			"changes asked for as well": ready(
				{},
				{
					reviews: {
						commit: HERE,
						reviews: [reviewOf(HERE), reviewOf(OTHER, { by: "bo", said: "changes" })],
					},
				},
			),
		};
		for (const [what, facts] of Object.entries(turned)) {
			const said = waitsIn(facts);
			assert.ok(!said.includes("merge") && !said.includes("unchecked"), `${what}: ${said}`);
		}
	});

	it("is not said to have passed or to be approved by what does not belong together, and that is not known", () => {
		for (const facts of [ready({}, { whole: notKnown("moved") }), ready({}, { uncommitted: 1 })]) {
			const { stations, turn } = lineOf(facts);
			for (const at of ["checks", "review"] as const)
				assert.deepEqual(stations[at], notKnown("moved"), JSON.stringify(stations[at]));
			assert.deepEqual([turn, mapOf([facts], "known").unsure], ["unknown", 1]);
		}
		// What failed, or was asked for, is said all the same.
		const failed = ready({}, { whole: notKnown("moved"), checks: { passed: 1, failed: 1, pending: 0 } });
		assert.equal(lineOf(failed).stations.checks.kind, "failed");
		// Nothing is ready to be sent or pushed on it, either.
		const whole = notKnown("moved");
		const drafted = factsOf(1, gitOf(HERE, { count: 1 }), forgeOf(HERE, { whole }), { draft: "New" });
		const behind = ready({}, { whole, pull: pullOf(7, "Open", OTHER), stands: "ahead" });
		for (const facts of [drafted, behind])
			assert.deepEqual([waitsIn(facts), mapOf([facts], "known").unsure], [[], 1]);
	});

	it("4: without any check it is unchecked, never passed", () => {
		const line = lineOf(ready({}, { checks: { passed: 0, failed: 0, pending: 0 } }));
		assert.deepEqual(line.stations.checks, { kind: "none", commit: HERE });
		assert.equal(line.marks.checks, "notYet");
		assert.deepEqual([kinds(line.waits), line.says], [["unchecked"], "unchecked"]);
	});
});

describe("25: checks that were skipped", () => {
	it("are none that passed: with no other it is unchecked, and says why", () => {
		const line = lineOf(ready({}, { checks: { passed: 0, skipped: 2, failed: 0, pending: 0 } }));
		assert.deepEqual(line.stations.checks, { kind: "skipped", commit: HERE, skipped: 2 });
		assert.deepEqual([line.marks.checks, kinds(line.waits), line.says], ["notYet", ["unchecked"], "skipped"]);
	});

	it("are told beside those that passed, failed or run", () => {
		for (const [checks, kind] of [
			[{ passed: 1, skipped: 2, failed: 0, pending: 0 }, "passed"],
			[{ passed: 0, skipped: 2, failed: 1, pending: 0 }, "failed"],
			[{ passed: 0, skipped: 2, failed: 0, pending: 1 }, "running"],
		] as const) {
			const line = lineOf(ready({}, { checks }));
			assert.deepEqual(line.stations.checks, { kind, commit: HERE, ...checks });
			assert.deepEqual(kinds(line.waits), kind === "passed" ? ["merge"] : []);
		}
	});
});

describe("26: where a pull request goes", () => {
	it("is told of one that is open, merged or closed, with the default branch beside it", () => {
		for (const state of ["open", "merged", "closed"] as const)
			for (const base of ["release", "main", ""]) {
				const line = lineOf(ready({ main: "trunk" }, { pull: pullOf(7, "Seven", HERE, { state, base }) }));
				const { pull, merged } = line.stations;
				assert.ok(pull.kind === state && pull.into === base);
				if (state === "merged") assert.deepEqual(merged, { kind: "merged", into: base });
				if (state === "open")
					assert.deepEqual(
						line.waits.map((each) => "into" in each && each.into),
						[base],
					);
				assert.equal(line.defaultBranch, "trunk");
			}
		assert.equal(lineOf(ready({}, {}, { may: false })).defaultBranch, "", "that is behind the same right");
	});
});

describe("a merged branch", () => {
	const pull = pullOf(7, "Done", HERE, { state: "merged" });

	it("5: stays done once origin's default branch has its commits; one more commit makes it old", () => {
		const { stations, marks, waits, says } = lineOf(ready({ count: 0 }, { pull }));
		assert.deepEqual(stations.commits, { kind: "some", count: null });
		assert.deepEqual(stations.merged, { kind: "merged", into: "main" });
		assert.deepEqual([marks.commits, marks.pull, marks.merged, says], ["done", "done", "done", "merged"]);
		assert.deepEqual(waits, []);
		const later = lineOf(ready({ commit: OTHER, count: 1 }, { about: OTHER, pull, stands: "ahead" }));
		assert.deepEqual(later.stations.merged, { kind: "old", into: "main" });
		assert.equal(later.marks.merged, "old");
		// 22: also when origin's default branch has that one, too: into where it went the merge says nothing of it.
		const release = { ...pull, base: "release" };
		const caught = lineOf(ready({ commit: OTHER, count: 0 }, { about: OTHER, pull: release, stands: "ahead" }));
		assert.deepEqual(caught.stations.merged, { kind: "old", into: "release" });
		// Nor of what is not committed.
		assert.equal(lineOf(ready({ uncommitted: 1 }, { uncommitted: 1, pull })).stations.merged.kind, "old");
	});
});

describe("a draft that is approved", () => {
	it("says so, not that it waits for a review", () => {
		const draft = lineOf(ready({}, { pull: { ...pullOf(17, "Dokumentacja", HERE), state: "draft" } }));
		assert.equal(draft.stations.review.kind, "approved");
		assert.equal(draft.says, "approvedDraft");
		assert.deepEqual(draft.waits, []);
	});
});

describe("19: checks of a reading that is not whole", () => {
	it("are not said to have passed, not even for another commit", () => {
		const whole = notKnown("moved");
		for (const git of [{}, { commit: OTHER }, { uncommitted: 1 }])
			assert.deepEqual(lineOf(ready(git, { ...git, about: HERE, whole })).stations.checks, whole);
	});
});

describe("a review by the Reviewer that is incomplete", () => {
	const FROM = gitOf(HERE).from;
	const of = (more: Partial<LineFacts> = {}, git: Reads = {}, forge: Says = {}) =>
		waitsIn(
			factsOf(1, gitOf(HERE, { count: 1, ...git }), forgeOf(HERE, forge), {
				left: { commit: HERE, base: FROM },
				...more,
			}),
		);

	it("waits for a person while its commit is what is here, and nobody judged it on the forge", () => {
		assert.deepEqual(of(), ["incomplete"]);
		assert.deepEqual(of({}, {}, { pull: notKnown("noSignIn"), whole: notKnown("noSignIn") }), ["incomplete"]);
		const pull = pullOf(7, "Seven", HERE);
		const reviews = { commit: HERE, reviews: [reviewOf(HERE)] };
		for (const [what, waits] of Object.entries({
			"no right": of({ may: false }),
			"its agent works": of({ agent: "working" }),
			"read before it stopped": of({ settled: false }),
			"another commit": of({ left: { commit: OTHER, base: FROM } }),
			"part of it landed since": of({}, { from: OTHER }),
			"not committed": of({}, { uncommitted: 1 }),
			"approved on the forge": of({}, {}, { pull, reviews, checks: { passed: 0, failed: 1, pending: 0 } }),
			merged: of({}, {}, { pull: { ...pull, state: "merged" } }),
		}))
			assert.deepEqual(waits, [], what);
	});
});

describe("24: what is of another commit", () => {
	it("is said to be so, whichever of the two is the older one", () => {
		const pull = pullOf(17, "Dokumentacja", OTHER);
		for (const stands of ["ahead", "other"] as const) {
			const { checks, review } = lineOf(
				ready({}, { pull, stands, reviews: { commit: OTHER, reviews: [reviewOf(OTHER)] } }),
			).stations;
			assert.ok(checks.kind === "old" && review.kind === "old");
			assert.deepEqual([checks.why, checks.commit, review.why, review.commit], ["commit", OTHER, "commit", OTHER]);
		}
	});
});

describe("reviews of several commits", () => {
	it("17: name each account with the commit it was given on, and count those of others apart", () => {
		const old = commit("cc");
		const review = (reviews: readonly Review[]) =>
			lineOf(ready({}, { reviews: { commit: HERE, reviews } })).stations.review;
		const wanted = [reviewOf(OTHER, { by: "bob", said: "changes" }), reviewOf(HERE, { by: "cy", said: "changes" })];
		const said = { kind: "changes", by: ["cy"], more: 0, commit: HERE, others: 1 };
		assert.deepEqual([review(wanted), review([...wanted].reverse())], [said, said]);
		const approvals = [reviewOf(old, { by: "bob" }), reviewOf(OTHER, { by: "cy" }), reviewOf(OTHER, { by: "di" })];
		const { kind, ...more } = review(approvals);
		assert.deepEqual([kind, more], ["old", { by: ["cy", "di"], more: 0, commit: OTHER, others: 1, why: "commit" }]);
	});
});

it("the marks under what waits are those of the same line with nothing waiting", () => {
	for (const line of mapOf(mockup(), "known").lines) assert.ok(!Object.values(line.under).includes("you"));
	const asks = [{ request: "r", question: true, text: "Which?" }];
	for (const facts of [ready(), ready({ uncommitted: 1 }), ready({}, { checks: notKnown("unclear") })]) {
		const { under, marks } = lineOf(facts);
		assert.deepEqual(lineOf({ ...facts, asks }).under, under);
		if (lineOf(facts).waits.length === 0) assert.deepEqual(under, marks);
	}
});

describe("an agent at work", () => {
	it("6: hides nothing that failed, is out of date or not known", () => {
		const at = { agent: "working", settled: false } as const;
		const checks = { passed: 1, failed: 0, pending: 0 };
		const cases: readonly (readonly [LineFacts, keyof Stations, string])[] = [
			[
				ready({}, { checks: { ...checks, failed: 1 }, reviews: { commit: HERE, reviews: [] } }, at),
				"checks",
				"failed",
			],
			[ready({ uncommitted: 1 }, { reviews: { commit: HERE, reviews: [] } }, at), "checks", "old"],
			[ready({ uncommitted: 1 }, {}, at), "review", "old"],
			[ready({}, { pull: pullOf(7, "Closed", HERE, { state: "closed" }) }, at), "pull", "failed"],
			[ready({}, { reviews: notKnown("unclear") }, at), "review", "unknown"],
			[ready({ commit: OTHER }, { about: OTHER, stands: "ahead", checks: null, reviews: null }, at), "pull", "old"],
			[
				ready({}, { reviews: { commit: HERE, reviews: [reviewOf(HERE, { said: "changes" })] } }, at),
				"review",
				"failed",
			],
		];
		for (const [facts, station, mark] of cases) {
			const line = lineOf(facts);
			assert.equal(line.marks[station], mark, JSON.stringify(line.stations[station]));
			assert.deepEqual([line.waits, line.turn], [[], "agent"]);
		}
		assert.equal(lineOf(factsOf(1, gitOf(HERE), forgeOf(HERE), at)).marks.copy, "working");
	});
});

describe("whether nothing waits", () => {
	it("7: is not said whenever a line could, and that is not known", () => {
		const unsure = (facts: readonly LineFacts[], more = 0) => mapOf(facts, "known", more).unsure;
		const quiet = factsOf(2, gitOf(HERE), forgeOf(HERE));
		assert.equal(unsure([quiet]), 0);
		assert.equal(unsure([quiet], 3), 3, "each that is not shown");
		assert.equal(unsure([{ ...quiet, git: { kind: "reading" } }]), 1);
		assert.equal(unsure([{ ...quiet, forge: { kind: "reading" } }]), 1);
		assert.equal(unsure([{ ...quiet, git: { ...notKnown("unreachable"), at: AT } }]), 1);
		assert.equal(unsure([{ ...quiet, may: false }]), 1);
		assert.equal(unsure([{ ...quiet, settled: false }]), 1, "the agent stopped, and it is not read yet");
		assert.equal(unsure([{ ...quiet, settled: false, agent: "working" }]), 0);
		assert.equal(unsure([ready()]), 0, "it waits, which is known");
		assert.equal(unsure([ready({}, { checks: notKnown("unclear") })]), 1);
	});
});

describe("the other waits", () => {
	const bare = (more: Partial<LineFacts> = {}, git: Reads = {}, forge: Says = {}) =>
		factsOf(1, gitOf(HERE, { count: 1, ...git }), forgeOf(HERE, forge), { draft: " New ", ...more });
	const merged = { pull: pullOf(7, "Merged", HERE, { state: "merged" }) };

	it("send: a draft, commits, and no pull request in its way", () => {
		assert.deepEqual(lineOf(bare()).waits, [{ kind: "send", at: "pull", title: "New" }]);
		assert.deepEqual(waitsIn(bare({}, {}, { pull: pullOf(7, "Closed", HERE, { state: "closed" }) })), ["send"]);
		const gone = { ...merged, about: OTHER, stands: "ahead" } as const;
		assert.deepEqual(waitsIn(bare({}, { commit: OTHER }, gone)), ["send"], "commits since the merge");
		for (const facts of [
			bare({ draft: " " }),
			bare({ agent: "working" }),
			bare({ settled: false }),
			bare({ may: false }),
			bare({}, { count: 0 }),
			bare({}, {}, merged),
			bare({}, {}, { pull: pullOf(7, "Open", HERE) }),
			bare({}, {}, { pull: notKnown("unclear") }),
		])
			assert.ok(!waitsIn(facts).includes("send"));
	});

	it("push: an open pull request without the commits here", () => {
		const behind = { pull: pullOf(7, "Open", OTHER), stands: "ahead" } as const;
		assert.deepEqual(waitsIn(ready({}, behind)), ["push"]);
		for (const facts of [
			ready({ uncommitted: 1 }, behind),
			ready({}, behind, { agent: "working" }),
			ready({}, behind, { settled: false }),
			ready({}, { ...behind, stands: "other" }),
			ready({}, { ...behind, pull: { ...behind.pull, state: "merged" } }),
		])
			assert.ok(!waitsIn(facts).includes("push"));
	});

	it("stopped and broken; a worktree that is broken says nothing of what comes after it", () => {
		const line = lineOf(bare({ agent: "failed", git: { kind: "broken", detail: "not on disk", at: AT } }));
		assert.deepEqual(line.waits, [
			{ kind: "stopped", at: "copy" },
			{ kind: "broken", at: "copy" },
		]);
		assert.equal(line.stations.pull.kind, "unknown");
		assert.deepEqual(waitsIn(bare({ agent: "failed", may: false })), [], "not theirs to settle");
	});

	it("a question waits also for one without the rights", () => {
		const asks = [{ request: "r", question: true, text: "Which?" }];
		const line = lineOf(bare({ may: false, asks }));
		assert.deepEqual([kinds(line.waits), line.says, line.turn], [["asked"], "asked", "you"]);
		assert.equal(JSON.stringify(line).includes(HERE), false);
	});

	it("a worker before its worktree is not started, and holds no time of reading back", () => {
		const none = bare({ worktree: null, branch: "", agent: "unstarted", git: { kind: "reading" } });
		const line = lineOf(none);
		assert.deepEqual([line.stations.copy.kind, line.says, line.gitAt], ["notYet", "unstarted", null]);
		const older = factsOf(2, gitOf(HERE), forgeOf(HERE, { at: (AT - 5) as EpochMs }));
		assert.equal(mapOf([none, older], "known").readAt, AT - 5);
	});
});

it("shared files are told of what both ends can be read of now, and every other line is counted", () => {
	const end = (n: number, more: Partial<End> = {}): End => ({
		session: `s${n}` as SessionId,
		worktree: `w${n}` as WorktreeId,
		place: "shop",
		isReadable: true,
		changes: { kind: "read" },
		pairs: [],
		...more,
	});
	const both = { files: ["x"], more: 2 };
	const pairs = [2, 3, 5, 6].map((n) => ({ worktree: `w${n}` as WorktreeId, both: n === 3 ? null : both }));
	const own = end(1, { pairs });
	const ends = [
		own,
		end(2),
		end(3),
		end(4),
		// Compared once, and out of reach by now: what was shared then is not told.
		end(5, { isReadable: false, changes: { kind: "reading" } }),
		end(6, { changes: notKnown("unreachable") }),
		end(7, { place: "another repository" }),
		end(8, { worktree: null }),
	];
	assert.deepEqual(sharedOf(own, ends), {
		kind: "read",
		with: [{ session: "s2", files: ["x"], more: 2 }],
		unread: 3,
	});
	assert.deepEqual(sharedOf(end(1, { changes: notKnown("noBase"), pairs }), ends), notKnown("noBase"));
});

describe("what was said of one commit", () => {
	it("is said of no other one, good or bad", () => {
		const pull = pullOf(7, "Moved", HERE);
		const checks = { passed: 1, failed: 0, pending: 0 };
		for (const more of [
			checks,
			{ ...checks, failed: 1 },
			{ ...checks, pending: 1 },
			{ passed: 0, failed: 0, pending: 0 },
		]) {
			const line = lineOf(ready({}, { pull, checks: more, checked: OTHER }));
			assert.deepEqual(line.stations.checks, notKnown("moved"), JSON.stringify(more));
		}
		for (const said of ["approved", "changes"] as const) {
			const reviews = { commit: OTHER, reviews: [reviewOf(OTHER, { said })] };
			assert.deepEqual(lineOf(ready({}, { pull, reviews })).stations.review, notKnown("moved"));
		}
		const forge = forgeOf(HERE, { pull: pullOf(7, "Moved", OTHER), stands: "ahead" });
		const line = { ...ready(), forge: { ...forge, stands: [{ of: commit("cc"), said: "ahead" as const }] } };
		assert.deepEqual([waitsIn(line), mapOf([line], "known").unsure], [[], 1], "how it stood to an earlier one");
	});

	it("14: is said of no other repository: with origin elsewhere nothing its forge said counts", () => {
		const origin = addressOf("https://git.example.test/fork/shop.git")!;
		const facts = ready({ origin });
		const { stations, waits } = lineOf(facts);
		for (const at of ["pull", "checks", "review", "merged"] as const)
			assert.deepEqual(stations[at], notKnown("moved"));
		assert.deepEqual([waits, mapOf([facts], "known").unsure], [[], 1]);
	});

	it("15: is said of every pull request of the branch: one merged here is not hidden by a later one", () => {
		const merged = pullOf(1, "Merged", HERE, { state: "merged" });
		const closed = pullOf(2, "Closed", HERE, { state: "closed", base: "release" });
		const facts = { ...ready({}, { pull: merged }), draft: "Again" };
		const line = lineOf({ ...facts, forge: { ...(facts.forge as ForgeRead), pulls: [closed, merged] } });
		assert.deepEqual(
			[line.stations.pull.kind, line.stations.merged, line.waits],
			["merged", { kind: "merged", into: "main" }, []],
		);
		// A commit since: that one is merged no more, and the new commit may be sent.
		const git = gitOf(OTHER, { count: 1 });
		const forge = {
			...(facts.forge as ForgeRead),
			of: git,
			pulls: [closed, merged],
			stands: [{ of: HERE, said: "ahead" as const }],
		};
		const later = lineOf({ ...facts, git, forge });
		assert.deepEqual([later.stations.merged.kind, kinds(later.waits)], ["old", ["send"]]);
	});
});
