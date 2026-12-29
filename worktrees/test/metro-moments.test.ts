// What Metro must not put together from different moments: something changes between two exact commands of the reader, and
// nothing is said to be passed, approved or ready that no one complete reading had. The reader is real, and so are git and
// the worktrees (`metro-desk.ts`); each case is one an independent review found.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { claimOf } from "../worktree-git.ts";
import { type Command, type Desk, desk, until } from "./metro-desk.ts";
import { commit, git, pushElsewhere } from "./repositories.ts";

let d: Desk;
afterEach(() => d?.close());

const MIN = 60_000;
const isLook = ({ args }: Command) => args.startsWith("status ") || args.startsWith("rev-parse --verify HEAD");
/** That nothing of line `i` says it is ready, passed or approved. */
function nothingReady(i = 0): void {
	const { stations, waits } = d.line(i);
	assert.deepEqual(
		[stations.checks.kind === "passed", stations.review.kind === "approved", waits],
		[false, false, []],
	);
}

describe("a verdict", () => {
	it("holds when nothing changed: the same desk says so", async () => {
		d = await desk();
		await d.read();
		assert.deepEqual([d.waits(), d.line().says, d.map().unsure], [["merge"], "merge", 0]);
		assert.deepEqual(d.errors, []);
	});

	it("is not given on a commit made between what says the commit and what says the files", async () => {
		d = await desk();
		let [reviewed, looked, next] = [false, 0, ""];
		d.before = async (command) => {
			if (command.args.includes("/reviews")) reviewed = true;
			else if (reviewed && isLook(command) && ++looked === 2) next = await commit(d.rows[0]!.path, "late");
		};
		await d.read();
		assert.notEqual(next, "");
		const { tree, stations } = d.line();
		assert.deepEqual([stations.checks.kind, stations.review.kind], ["old", "old"]);
		// Read once more, all of it of the later commit: that one is not on the pull request, which is true.
		assert.deepEqual(d.waits(), ["push"]);
		assert.equal(tree.kind === "read" && tree.commit, next);
		assert.deepEqual(stations.commits, { kind: "some", count: 2 });
	});

	it("is not given on a pull request made a draft while it was read", async () => {
		d = await desk();
		let once = true;
		d.before = ({ args }) => {
			if (!once || !args.includes("/check-runs")) return;
			once = false;
			d.forge.pulls[0] = { ...d.forge.pulls[0]!, draft: true };
		};
		await d.read();
		assert.equal(once, false);
		assert.deepEqual(d.waits(), []);
		const { pull } = d.line().stations;
		assert.equal(pull.kind === "open" && pull.draft, true, "as it is by now");
	});

	it("nor on one that got another commit, or was closed, while it was read", async () => {
		for (const change of [{ head: "other" }, { state: "closed" }] as const) {
			d = await desk();
			d.before = ({ args }) => {
				if (!args.includes("/check-runs")) return;
				const was = d.forge.pulls[0]!;
				d.forge.pulls[0] =
					"head" in change ? { ...was, head: { ...was.head, sha: "1".repeat(40) } } : { ...was, ...change };
			};
			await d.read();
			nothingReady();
			await d.close();
		}
		d = await desk();
	});

	it("nor is a failure, or a check that runs: what was asked of one commit is said of no other", async () => {
		for (const conclusion of ["failure", "success"]) {
			d = await desk();
			d.forge.checks = [conclusion];
			const [first] = d.heads;
			const [second, third] = ["1".repeat(40), "2".repeat(40)];
			const asked: string[] = [];
			d.before = ({ args }) => {
				const [, of] = /\/commits\/([0-9a-f]+)\/check-runs/.exec(args) ?? [];
				if (of === undefined) return;
				asked.push(of);
				// Pushed to by someone each time its checks are asked for.
				const next = of === first ? second : third;
				const was = d.forge.pulls[0]!;
				d.forge.pulls[0] = { ...was, head: { ...was.head, sha: next } };
			};
			await d.read();
			assert.deepEqual(asked, [first, second]);
			const { pull, checks } = d.line().stations;
			assert.equal(pull.kind === "open" && pull.commit, third);
			assert.deepEqual([checks.kind, d.waits()], ["unknown", []], conclusion);
			// Asked about the one it has, that one has failed.
			await d.read("now", 20_000);
			const { checks: now } = d.line().stations;
			assert.equal("commit" in now && now.commit, third);
			assert.equal(now.kind, conclusion === "failure" ? "failed" : "old");
			await d.close();
		}
		d = await desk();
	});

	it("does not come back when what was not committed is gone, before the forge was asked again", async () => {
		d = await desk();
		const file = join(d.rows[0]!.path, "scratch");
		let dirty = false;
		d.before = async ({ args }) => {
			if (dirty || !args.includes("/check-runs")) return;
			dirty = true;
			await writeFile(file, "x");
		};
		await d.read();
		nothingReady();
		assert.equal(d.line().stations.checks.kind, "old");
		await rm(file);
		const from = d.ran.length;
		// Everything it says until the forge has answered in full.
		let held = 0;
		d.before = ({ program }) => {
			if (program !== "gh") return;
			held += 1;
			nothingReady();
		};
		await d.read("now", 7000);
		const calls = d.since(from, "gh").length;
		if (d.waits().includes("merge"))
			assert.ok(calls >= 5 && held === calls, `ready after ${calls} calls of the forge`);
	});

	it("is asked for once more by itself when something changed, not in a circle", async () => {
		d = await desk();
		let files = 0;
		const asked = () => d.since(0, "gh").filter(({ args }) => args.includes("/reviews")).length;
		d.before = async ({ args }) => {
			if (args.includes("/check-runs")) await writeFile(join(d.rows[0]!.path, `new-${files++}`), "x");
		};
		await d.read();
		assert.equal(asked(), 2);
		nothingReady();
		assert.equal(d.map().unsure, 1);
		await d.read();
		assert.equal(asked(), 2, "and then when someone looks");
	});

	it("nor after a later look at git alone saw another file", async () => {
		d = await desk();
		await d.read();
		assert.deepEqual(d.waits(), ["merge"]);
		const file = join(d.rows[0]!.path, "scratch");
		// The forge can't be asked for now: whatever git says, what it had said is of another moment.
		await writeFile(file, "x");
		d.before = ({ program }) => (program === "gh" ? "timeout" : undefined);
		await d.read("now", 7000);
		nothingReady();
		await rm(file);
		await d.read("now", 7000);
		nothingReady();
		assert.equal(d.map().unsure, 1);
	});

	it("does not mix the commit of one look with the count of another", async () => {
		const main = () => git(d.at.shop, "rev-parse", "origin/main");
		for (const moved of [false, true]) {
			d = await desk();
			d.drafts[0] = "Ready to send";
			await d.read();
			assert.deepEqual(d.waits(), ["merge"]);
			d.forge.pulls[0] = { ...d.forge.pulls[0]!, state: "closed" };
			if (moved) git(d.rows[0]!.path, "reset", "--quiet", "--hard", main());
			// An open pull request is due, git by itself is not.
			await d.read("tick", 6 * MIN);
			const { stations, tree } = d.line();
			if (moved) assert.equal(tree.kind === "read" && tree.commit, main());
			assert.deepEqual(stations.commits, { kind: "some", count: moved ? null : 1 });
			assert.deepEqual(d.waits(), moved ? [] : ["send"]);
			if (!moved) await d.close();
		}
	});
});

describe("a pull request that was asked for", () => {
	it("is looked for before anything is said to be ready, also when git is read again", async () => {
		for (const later of [7000, 4000]) {
			d = await desk();
			d.forge.pulls.splice(0);
			d.drafts[0] = "Ready to send";
			await d.read();
			assert.deepEqual(d.waits(), ["send"]);
			// Another session asked for one from this branch, and nobody knows what became of it.
			const [commit, { worktree, session, branch }] = [d.heads[0]!, d.rows[0]!];
			const key = { place: "github.com/acme/shop", branch, base: "main", commit, worktree, session };
			d.opening = { ...key, id: "o1", at: 1 as EpochMs, last: 0, pending: true };
			const said: (readonly string[])[] = [];
			d.before = ({ program }) => {
				if (program === "gh") said.push(d.waits());
			};
			await d.read("now", later);
			assert.deepEqual([d.waits(), d.map().unsure], [["look"], 0], `after ${later} ms`);
			assert.deepEqual(said, [[]], "nothing is ready while the forge is asked");
			await d.close();
		}
		d = await desk();
	});
});

describe("a reading of the forge", () => {
	it("14: is of the repository origin is at after it as well: with another one there nothing it said counts", async () => {
		d = await desk();
		d.before = ({ args }) => {
			if (args.includes("/check-runs")) d.origins = ["git@github.com:fork/shop.git"];
		};
		d.forge.unknown = "fork/shop";
		const said: string[] = [];
		await d.read();
		for (const { args } of d.since(0, "gh")) if (args.includes("repos/fork/shop")) said.push(args);
		assert.ok(said.length > 0, "it is asked about the other one");
		assert.deepEqual([d.line().stations.pull.kind, d.waits(), d.map().unsure], ["notYet", [], 0]);
	});

	it("15: takes every pull request of the branch: nothing is to be sent that one of them merged", async () => {
		d = await desk();
		d.drafts[0] = "Ready to send";
		const [first] = d.forge.pulls;
		const merged = { ...first!, state: "closed", merged_at: "2026-12-27T10:00:00Z" };
		const closed = { ...first!, number: 2, state: "closed", base: { ...first!.base, ref: "release" } };
		d.forge.pulls = [merged, closed] as typeof d.forge.pulls;
		await d.read();
		assert.deepEqual([d.waits(), d.line().says, d.map().unsure], [[], "merged", 0]);
		assert.deepEqual(d.line().stations.merged, { kind: "merged", into: "main" });
	});

	it("16: closed or merged while its checks were asked for, a pull request is not said to be open", async () => {
		for (const [more, kind, merged] of [
			[{ state: "closed" }, "closed", "notYet"],
			[{ state: "closed", merged_at: "2026-12-27T10:00:00Z" }, "merged", "merged"],
		] as const) {
			d = await desk();
			const said = new Set<string>();
			let isOver = false;
			d.before = ({ args }) => {
				if (args.includes("/check-runs")) {
					d.forge.pulls[0] = { ...d.forge.pulls[0]!, ...more } as (typeof d.forge.pulls)[number];
					isOver = true;
				} else if (isOver && d.line().forgeAt !== null) said.add(d.line().stations.pull.kind);
			};
			await d.read();
			assert.deepEqual([d.line().stations.pull.kind, d.line().stations.merged.kind], [kind, merged]);
			assert.ok(!said.has("open"), "at no moment since");
			await d.close();
		}
		d = await desk();
	});

	it("19: calls checks passed only when two looks say so, one approved or not: one look asks for them in parts", async () => {
		for (const isApproved of [false, true]) {
			d = await desk();
			if (!isApproved) d.forge.reviews = () => [];
			d.forge.statuses = ["pending"];
			let once = true;
			d.before = async ({ args }) => {
				if (!once || !args.includes("/status?")) return;
				once = false;
				// The check-runs, asked for with it, are answered first.
				await wait(0);
				// Something is pending all the while: another run queues, then the status succeeds.
				d.forge.checks = ["success", "queued"];
				d.forge.statuses = ["success"];
			};
			const told = new Set<string>();
			d.told = () => {
				told.add(d.line().stations.checks.kind);
			};
			await d.read();
			const { checks } = d.line().stations;
			assert.deepEqual([once, told.has("passed"), d.waits()], [false, false, []]);
			assert.ok(checks.kind === "running" && checks.passed === 2 && checks.pending === 1, JSON.stringify(checks));
			d.forge.checks = ["success", "success"];
			await d.read("now", 20_000);
			assert.equal(d.line().stations.checks.kind, "passed");
			await d.close();
		}
		d = await desk();
	});

	it("19: takes two looks that differ for no answer, and asks twice again at once", async () => {
		for (const [first, then] of [
			[[], ["success"]],
			[["success"], ["success", "success"]],
		] as const) {
			d = await desk();
			d.forge.checks = [...first];
			let isAsked = false;
			d.before = ({ args }) => {
				if (args.includes("/reviews")) isAsked = true;
				else if (isAsked && args.includes("/check-runs")) d.forge.checks = [...then];
			};
			const looks: number[] = [];
			d.told = () => {
				if (d.line().stations.checks.kind === "passed")
					looks.push(d.ran.filter(({ args }) => args.includes("/check-runs")).length);
			};
			await d.read();
			assert.deepEqual([looks[0], d.waits(), d.map().unsure], [4, ["merge"], 0]);
			await d.close();
		}
		d = await desk();
	});

	it("20: gives no pull request the reviews of another one that took its place at the same commit", async () => {
		d = await desk();
		d.working = true;
		const [first] = d.forge.pulls;
		d.forge.reviews = (number) =>
			number === 1
				? [
						{ state: "APPROVED", commit_id: first!.head.sha, user: { login: "bo" } },
						{ state: "CHANGES_REQUESTED", commit_id: first!.head.sha, user: { login: "cy" } },
					]
				: [];
		let isAsked = false;
		d.before = ({ args }) => {
			if (args.includes("/reviews")) isAsked = true;
			else if (isAsked && args.includes("head=acme:"))
				d.forge.pulls = [
					{ ...first!, state: "closed" },
					{ ...first!, number: 2, base: { ...first!.base, ref: "release" } },
				];
		};
		const said: string[] = [];
		d.told = () => {
			const { pull, review } = d.line().stations;
			if (pull.kind === "open" && pull.number === 2) said.push(review.kind);
		};
		await d.read();
		assert.ok(isAsked);
		const { pull, checks, review, merged } = d.line().stations;
		// Neither is told of: which of the two is meant nobody can know.
		for (const each of [pull, checks, review, merged])
			assert.ok(each.kind === "unknown" && each.reason === "severalPulls", JSON.stringify(each));
		assert.deepEqual([said, d.waits(), d.map().unsure], [[], [], 1]);
	});

	it("20: nor when what is here is of another commit than both", async () => {
		d = await desk();
		await commit(d.rows[0]!.path, "later");
		const [first] = d.forge.pulls;
		const { sha } = first!.head;
		d.forge.reviews = (number) =>
			number === 1
				? [
						{ state: "APPROVED", commit_id: sha, user: { login: "bo" } },
						{ state: "CHANGES_REQUESTED", commit_id: sha, user: { login: "cy" } },
					]
				: [];
		let isAsked = false;
		d.before = ({ args }) => {
			if (args.includes("/reviews")) isAsked = true;
			else if (isAsked && args.includes("head=acme:"))
				d.forge.pulls = [
					{ ...first!, state: "closed" },
					{ ...first!, number: 2, base: { ...first!.base, ref: "release" } },
				];
		};
		const said: string[] = [];
		const note = () => {
			const { pull, review } = d.line().stations;
			if (pull.kind === "open" && pull.number === 2) said.push(review.kind);
		};
		d.told = note;
		await d.read();
		note();
		assert.ok(said.length > 0 && !said.includes("changes"), said.join());
		assert.equal(d.line().stations.review.kind, "notYet", "its own are asked for");
	});

	it("21: of two open pull requests says that there are several, not that nothing waits", async () => {
		d = await desk();
		d.drafts[0] = "Ready to send";
		const [first] = d.forge.pulls;
		d.forge.pulls = [first!, { ...first!, number: 2, base: { ...first!.base, ref: "release" } }];
		d.forge.reviews = (number) =>
			number === 1 ? [{ state: "APPROVED", commit_id: first!.head.sha, user: { login: "bo" } }] : [];
		await d.read();
		const { pull, commits } = d.line().stations;
		assert.ok(pull.kind === "unknown" && pull.reason === "severalPulls" && pull.detail.includes("#2, #1"));
		assert.deepEqual([commits, d.waits(), d.map().unsure], [{ kind: "some", count: 1 }, [], 1]);
		assert.equal(d.since(0, "gh").length, 1, "nothing more is asked of them");
		// One that is over, of another commit, is none of them.
		d.forge.pulls = [
			first!,
			{ ...first!, number: 2, state: "closed", head: { ...first!.head, sha: "0".repeat(40) } },
		];
		await d.read("now", 20_000);
		assert.deepEqual([d.waits(), d.map().unsure], [["merge"], 0]);
	});

	it("22: does not say that something was merged where it was not: its commits are in main by another way", async () => {
		d = await desk();
		const [first] = d.forge.pulls;
		const over = { state: "closed", merged_at: "2026-12-27T10:00:00Z" };
		d.forge.pulls = [
			{ ...first!, ...over, base: { ...first!.base, ref: "release" } },
		] as unknown as typeof d.forge.pulls;
		await commit(d.rows[0]!.path, "later");
		git(d.at.shop, "update-ref", "refs/remotes/origin/main", git(d.rows[0]!.path, "rev-parse", "HEAD"));
		await d.read();
		const { merged } = d.line().stations;
		assert.deepEqual(merged, { kind: "old", into: "release" });
		assert.deepEqual([d.line().marks.merged, d.waits()], ["old", []]);
	});

	it("23: keeps what the forge says of one pull request against a list that is behind", async () => {
		for (const [more, kind, merged] of [
			[{ state: "closed" }, "closed", "notYet"],
			[{ state: "closed", merged_at: "2026-12-27T10:00:00Z" }, "merged", "merged"],
		] as const) {
			d = await desk();
			const said = new Set<string>();
			d.before = ({ args }) => {
				if (args.includes("/check-runs") && d.forge.listed === undefined) {
					d.forge.listed = [...d.forge.pulls];
					d.forge.pulls[0] = { ...d.forge.pulls[0]!, ...more } as (typeof d.forge.pulls)[number];
				}
			};
			d.told = () => {
				if (d.forge.listed !== undefined) said.add(d.line().stations.pull.kind);
			};
			await d.read();
			await d.read("now", 20_000);
			const { stations } = d.line();
			assert.deepEqual([stations.pull.kind, stations.merged.kind, d.waits()], [kind, merged, []]);
			assert.ok(!said.has("open"), "at no moment since");
			await d.close();
		}
		d = await desk();
	});

	it("25: a check that was skipped, or ended without a verdict, is none that passed", async () => {
		for (const each of ["skipped", "neutral"]) {
			d = await desk();
			d.forge.checks = [each];
			await d.read();
			assert.equal(d.line().stations.checks.kind, "skipped", each);
			assert.deepEqual([d.waits(), d.line().says, d.map().unsure], [["unchecked"], "skipped", 0]);
			d.forge.checks = [each, "success"];
			await d.read("now", 20_000);
			const { checks } = d.line().stations;
			assert.ok(checks.kind === "passed" && checks.passed === 1 && checks.skipped === 1);
			await d.close();
		}
		d = await desk();
	});

	it("26: one merged into another branch than the default one says which, and what it is the default to", async () => {
		d = await desk();
		const [first] = d.forge.pulls;
		const release = { ...first!, base: { ...first!.base, ref: "release" } };
		d.forge.pulls = [release];
		await d.read();
		assert.deepEqual(
			d.line().waits.map((each) => [each.kind, "into" in each && each.into]),
			[["merge", "release"]],
		);
		d.forge.pulls = [
			{ ...release, state: "closed", merged_at: "2026-12-27T10:00:00Z" },
		] as unknown as typeof d.forge.pulls;
		await d.read("now", 20_000);
		const { stations, defaultBranch } = d.line();
		assert.deepEqual(stations.merged, { kind: "merged", into: "release" });
		assert.deepEqual([stations.commits, defaultBranch], [{ kind: "some", count: 1 }, "main"]);
	});

	it("27: keeps a pull request it was told of, whatever lists lack it, also when it is not there by its number", async () => {
		for (const [more, kind] of [
			[{}, "open"],
			[{ state: "closed", merged_at: "2026-12-27T10:00:00Z" }, "merged"],
		] as const) {
			d = await desk();
			d.drafts[0] = "Ready to send";
			d.before = ({ args }) => {
				if (!args.includes("/check-runs") || d.forge.listed !== undefined) return;
				d.forge.listed = [];
				d.forge.pulls[0] = { ...d.forge.pulls[0]!, ...more } as (typeof d.forge.pulls)[number];
			};
			const said = new Set<string>();
			d.told = () => {
				if (d.forge.listed !== undefined)
					for (const each of [d.line().stations.pull, ...d.line().waits]) said.add(each.kind);
			};
			await d.read();
			for (let i = 0; i < 3; i++) await d.read("now", 20_000);
			// Also when its origin was elsewhere for a while, where there is none.
			d.origins = ["git@github.com:fork/shop.git"];
			d.forge.unknown = "fork/shop";
			d.told = () => {};
			await d.read("now", 20_000);
			d.origins = [];
			await d.read("now", 20_000);
			assert.equal(d.line().stations.pull.kind, kind);
			assert.ok(!said.has("notYet") && !said.has("send") && !d.waits().includes("send"), [...said].join());
			await d.close();
		}
		d = await desk();
		d.drafts[0] = "Ready to send";
		await d.read();
		d.forge.pulls = [];
		await d.read("now", 20_000);
		assert.deepEqual([d.line().stations.pull.kind, d.waits(), d.map().unsure], ["unknown", [], 1]);
	});

	it("27: believes no list that has one closed which was open or merged, and offers to send once it is closed", async () => {
		const over = { state: "closed", merged_at: "2026-12-27T10:00:00Z" };
		for (const [more, kind] of [
			[{}, "open"],
			[over, "merged"],
		] as const) {
			d = await desk();
			d.drafts[0] = "Ready to send";
			const [first] = d.forge.pulls;
			d.before = ({ args }) => {
				if (!args.includes("/check-runs") || d.forge.listed !== undefined) return;
				d.forge.pulls = [{ ...first!, ...more }] as unknown as typeof d.forge.pulls;
				d.forge.listed = [{ ...first!, state: "closed" }];
			};
			const said = new Set<string>();
			d.told = () => {
				for (const each of d.waits()) said.add(each);
			};
			await d.read();
			for (let i = 0; i < 2; i++) await d.read("now", 20_000);
			assert.deepEqual([d.line().stations.pull.kind, said.has("send")], [kind, false]);
			// What was merged is never closed without: that is no answer.
			d.forge.pulls = [{ ...first!, state: "closed" }];
			await d.read("now", 20_000);
			const { waits } = d.line();
			assert.deepEqual([waits.map((each) => each.kind), d.map().unsure], kind === "open" ? [["send"], 0] : [[], 1]);
			await d.close();
		}
		d = await desk();
	});

	it("27: a list that is not as the forge says of one alone may lack others: nothing is ready then", async () => {
		// Never named before, and closed only on the list.
		d = await desk();
		d.drafts[0] = "Ready to send";
		const [first] = d.forge.pulls;
		d.forge.listed = [{ ...first!, state: "closed" }];
		await d.read();
		assert.deepEqual([d.line().stations.pull.kind, d.waits(), d.map().unsure], ["open", [], 1]);
		d.forge.listed = undefined;
		await d.read("now", 20_000);
		assert.deepEqual([d.waits(), d.map().unsure], [["merge"], 0], "as soon as it is right");
		// Two are open, and the list has one of them closed.
		const second = { ...first!, number: 2, head: { ...first!.head, sha: "0".repeat(40) } };
		d.forge.pulls = [first!, second];
		await d.read("now", 20_000);
		d.forge.listed = [first!, { ...second, state: "closed" }];
		await d.read("now", 20_000);
		const { pull } = d.line().stations;
		assert.ok(pull.kind === "unknown" && pull.reason === "severalPulls", JSON.stringify(pull));
		assert.deepEqual([d.waits(), d.map().unsure], [[], 1]);
	});

	it("29: one never named before, without its repository, is not known either", async () => {
		for (const none of [null, ""]) {
			d = await desk();
			d.drafts[0] = "Ready to send";
			const [first] = d.forge.pulls;
			const head = { ...first!.head, repo: { full_name: none } };
			d.forge.pulls = [{ ...first!, head }] as unknown as typeof d.forge.pulls;
			await d.read();
			assert.deepEqual([d.line().stations.pull.kind, d.waits(), d.map().unsure], ["unknown", [], 1]);
			await d.close();
		}
		d = await desk();
	});

	it("30: keeps one a list newly named when another one could not be confirmed, though later lists lack it", async () => {
		d = await desk();
		d.drafts[0] = "Ready to send";
		await d.read();
		const [first] = d.forge.pulls;
		const sha = await commit(d.rows[0]!.path, "later");
		const closed = { ...first!, state: "closed" };
		d.forge.pulls = [closed, { ...first!, number: 2, head: { ...first!.head, sha } }];
		let failed = 0;
		d.before = ({ args }) => {
			if (failed > 0 || !args.endsWith("/pulls/1")) return undefined;
			failed += 1;
			return { exitCode: 1, stdout: "{}", stderr: "gh: Server Error (HTTP 500)" };
		};
		await d.read("now", 20_000);
		assert.deepEqual([failed, d.line().stations.pull.kind, d.map().unsure], [1, "unknown", 1]);
		d.forge.listed = [closed];
		await d.read("now", 20_000);
		const { pull } = d.line().stations;
		assert.ok(pull.kind === "open" && pull.number === 2, JSON.stringify(pull));
		assert.deepEqual([d.waits(), d.map().unsure], [[], 1]);
	});

	it("29: takes a pull request without its repository, branch or commit for not known, not for none", async () => {
		const missing = [null, ""].flatMap((none) => [{ repo: { full_name: none } }, { ref: none }, { sha: none }]);
		for (const lacks of missing)
			for (const isListed of [true, false]) {
				d = await desk();
				d.drafts[0] = "Ready to send";
				await d.read();
				const [first] = d.forge.pulls;
				// The list lacks the same, or lacks it whole.
				d.forge.pulls = [{ ...first!, head: { ...first!.head, ...lacks } }] as unknown as typeof d.forge.pulls;
				d.forge.listed = isListed
					? d.forge.pulls.map((each) => ({ ...each, head: { ...each.head, ref: first!.head.ref } }))
					: [];
				await d.read("now", 20_000);
				await d.read("now", 20_000);
				assert.deepEqual([d.line().stations.pull.kind, d.waits(), d.map().unsure], ["unknown", [], 1]);
				await d.close();
			}
		d = await desk();
	});

	it("is made again soon while something waits to be pushed: that it was nothing here says", async () => {
		d = await desk();
		await commit(d.rows[0]!.path, "later");
		await d.read();
		assert.deepEqual(d.waits(), ["push"]);
		const { sha } = d.forge.pulls[0]!.head;
		const head = { ...d.forge.pulls[0]!.head, sha: git(d.rows[0]!.path, "rev-parse", "HEAD") };
		d.forge.pulls[0] = { ...d.forge.pulls[0]!, head };
		assert.notEqual(sha, head.sha);
		await d.read("tick", MIN);
		assert.deepEqual([d.waits(), d.line().stations.pull.kind], [["merge"], "open"]);
		const from = d.ran.length;
		await d.read("tick", MIN);
		assert.equal(d.since(from, "gh").length, 0, "and then as seldom as ever");
	});

	it("is of no list one of which can't be read: that may be another one that is open", async () => {
		d = await desk();
		d.forge.garbled = true;
		await d.read();
		const { pull } = d.line().stations;
		assert.ok(pull.kind === "unknown" && pull.reason === "unclear", JSON.stringify(pull));
		assert.deepEqual([d.waits(), d.map().unsure], [[], 1]);
	});

	it("does not say that there are no checks when only the last look had none", async () => {
		d = await desk();
		let isAsked = false;
		d.before = ({ args }) => {
			if (args.includes("/reviews")) isAsked = true;
			else if (isAsked && args.includes("/check-runs")) d.forge.checks = [];
		};
		const looks: number[] = [];
		d.told = () => {
			if (d.line().stations.checks.kind === "none")
				looks.push(d.ran.filter(({ args }) => args.includes("/check-runs")).length);
		};
		await d.read();
		assert.deepEqual([looks[0], d.waits()], [4, ["unchecked"]]);
	});

	it("does not put together what was never so together: checks that failed before it was approved", async () => {
		d = await desk();
		const { reviews } = d.forge;
		d.forge.reviews = () => [];
		let once = true;
		d.before = ({ args }) => {
			if (!once || !args.endsWith("/pulls/1")) return;
			once = false;
			d.forge.checks = ["failure"];
			d.forge.reviews = reviews;
		};
		const told = new Set<string>();
		d.told = () => {
			for (const kind of d.waits()) told.add(kind);
		};
		await d.read();
		assert.deepEqual([once, [...told], d.line().stations.checks.kind], [false, [], "failed"]);
	});

	it("is made when git can be read again, though the forge was not due by itself", async () => {
		d = await desk();
		await d.read();
		d.before = ({ args }) => (args.startsWith("status ") ? { exitCode: 128 } : undefined);
		await d.read("now", 7000);
		assert.equal(d.line().stations.copy.kind, "unknown");
		d.before = () => undefined;
		const from = d.ran.length;
		await d.read("now", 20_000);
		assert.ok(d.since(from, "gh").length > 0);
		assert.deepEqual(d.waits(), ["merge"]);
	});
});

describe("a reading of git", () => {
	it("18: is told with its own date: a file seen later is not said to have been there earlier", async () => {
		d = await desk();
		await d.read();
		const { gitAt } = d.line();
		await writeFile(join(d.rows[0]!.path, "new"), "x");
		// The forge is due, git by itself is not.
		await d.read("tick", 6 * MIN);
		const line = d.line();
		assert.equal(line.tree.kind === "read" && line.tree.uncommitted, 1);
		assert.ok(line.gitAt! > gitAt!, `${line.gitAt} is of before the file`);
	});

	it("counts from where origin's default branch is all the while", async () => {
		d = await desk();
		const { path } = d.rows[0]!;
		let once = true;
		d.before = ({ args }) => {
			if (!once || !args.startsWith("status ")) return;
			once = false;
			git(d.at.shop, "update-ref", "refs/remotes/origin/main", git(path, "rev-parse", "HEAD"));
		};
		const counts = new Set<string>();
		d.told = () => {
			const { commits } = d.line().stations;
			if (commits.kind === "some") counts.add(`${commits.count}`);
		};
		await d.read();
		assert.deepEqual([once, [...counts]], [false, ["null"]]);
	});

	it("does not call a worktree broken because a command failed", async () => {
		for (const [command, end] of [
			["rev-parse --path-format=absolute", "timeout"],
			["symbolic-ref --quiet HEAD", "timeout"],
			["symbolic-ref --quiet HEAD", { exitCode: 128 }],
		] as const) {
			d = await desk();
			d.before = ({ args }) => (args.startsWith(command) ? end : undefined);
			await d.read();
			assert.deepEqual([d.line().stations.copy.kind, d.waits(), d.map().unsure], ["unknown", [], 1], command);
			await d.close();
		}
		d = await desk();
		await rm(d.rows[0]!.path, { recursive: true });
		await d.read();
		assert.deepEqual([d.line().stations.copy.kind, d.waits()], ["broken", ["broken"]]);
	});
});

describe("how the commits here stand to the pull request's", () => {
	/** The pull request is at the commit before the one here. */
	const ahead = async () => {
		d = await desk();
		await commit(d.rows[0]!.path, "more");
	};

	it("is known: there is something to push", async () => {
		await ahead();
		await d.read();
		assert.deepEqual([d.waits(), d.map().unsure], [["push"], 0]);
	});

	it("is not known when git can't say: whether there is something to push is not, either", async () => {
		for (const end of [{ exitCode: 128 }, "timeout"] as const) {
			await ahead();
			d.before = ({ args }) => (args.startsWith("merge-base --is-ancestor") ? end : undefined);
			await d.read();
			assert.deepEqual([d.waits(), d.map().unsure, d.line().turn], [[], 1, "unknown"]);
			await d.close();
		}
		d = await desk();
	});

	it("is asked of what is here: nothing a partial clone lacks is fetched", async () => {
		d = await desk();
		const theirs = await pushElsewhere(d.at, "theirs", "theirs");
		git(d.at.origin, "config", "uploadpack.allowAnySHA1InWant", "true");
		git(d.at.origin, "config", "uploadpack.allowFilter", "true");
		git(d.at.shop, "remote", "add", "store", d.at.origin);
		git(d.at.shop, "config", "extensions.partialClone", "store");
		git(d.at.shop, "config", "remote.store.promisor", "true");
		const was = d.forge.pulls[0]!;
		d.forge.pulls[0] = { ...was, head: { ...was.head, sha: theirs } };
		const object = join(d.at.shop, ".git", "objects", theirs.slice(0, 2), theirs.slice(2));
		const packs = () => git(d.at.shop, "count-objects", "-v");
		const before = packs();
		await d.read();
		assert.deepEqual([existsSync(object), packs()], [false, before]);
		const { pull } = d.line().stations;
		assert.equal(pull.kind === "open" && pull.stands, "other");
		git(d.at.shop, "cat-file", "-e", theirs);
		assert.notEqual(packs(), before, "git by itself does fetch it");
	});
});

describe("while Pi changes a worktree", () => {
	it("no further command is started there, though a reading was under way", async () => {
		d = await desk();
		const { path } = d.rows[0]!;
		let [from, isBusy] = [-1, false];
		d.busy = () => isBusy;
		d.before = ({ args }) => {
			// The removal takes its turn right after the listing.
			if (from >= 0 || !args.startsWith("symbolic-ref --quiet refs/remotes/origin/HEAD")) return;
			isBusy = true;
			from = d.ran.length;
		};
		d.want("new");
		await until(() => from >= 0);
		await wait(600);
		assert.deepEqual(
			d.since(from).filter(({ cwd }) => cwd === path),
			[],
		);
		isBusy = false;
		await d.readings.done();
		assert.deepEqual([d.waits(), d.errors], [["merge"], []], "it goes on once Pi is done");
	});

	it("the command that runs there is stopped, and all of it is read again after", async () => {
		d = await desk();
		let [isBusy, from, looked] = [false, -1, 0];
		d.busy = () => isBusy;
		d.before = async ({ args }, stop) => {
			// However slow the machine is: what a stopped reading still began would show.
			if (isBusy) await wait(100);
			if (!args.startsWith("status ") || ++looked > 1) return;
			await new Promise((next) => stop?.addEventListener("abort", next));
			from = d.ran.length;
			return { exitCode: 130 };
		};
		d.want("new");
		await until(() => looked > 0);
		isBusy = true;
		d.readings.begun(`session\n${d.rows[0]!.session}`);
		await until(() => from >= 0);
		await wait(600);
		assert.deepEqual(d.since(from), [], "none is begun once it is stopped, in the main folder neither");
		isBusy = false;
		await d.readings.done();
		assert.deepEqual([d.waits(), d.errors], [["merge"], []]);
	});

	it("what Pi did between the forge's answer and the last look is read again as well", async () => {
		d = await desk();
		let [isBusy, reviewed, once] = [false, false, true];
		d.busy = () => isBusy;
		d.before = ({ args }) => {
			if (args.includes("/reviews")) reviewed = true;
			else if (reviewed && once && args.startsWith("rev-parse --path-format=absolute")) {
				once = false;
				isBusy = true;
				// Sent, say, or closed: nothing in the worktree tells.
				d.forge.pulls[0] = { ...d.forge.pulls[0]!, state: "closed" };
				setTimeout(() => {
					isBusy = false;
				}, 100);
			}
		};
		await d.read();
		assert.deepEqual([once, d.waits(), d.line().stations.pull.kind], [false, [], "closed"]);
	});
});

describe("a reading", () => {
	it("that has to begin again each time ends, not known, and is taken up at the next look", async () => {
		d = await desk();
		let made = 0;
		d.before = async ({ args }) => {
			// Another commit whenever the changed files are about to be read, for a long while.
			if (args === "rev-parse --verify --quiet HEAD^{commit}" && made < 20)
				await commit(d.rows[0]!.path, `again-${made++}`);
		};
		await d.read();
		assert.ok(made <= 5, `${made} times`);
		const { copy } = d.line().stations;
		assert.deepEqual([copy.kind, "reason" in copy && copy.reason], ["unknown", "moved"]);
		assert.deepEqual([d.waits(), d.map().unsure], [[], 1]);
		made = 20;
		await d.read("now", 20_000);
		assert.equal(d.line().stations.copy.kind, "stands");
	});

	it("stops while a worktree is looked at for its removal, on its own machine alone", async () => {
		d = await desk();
		const { machine, path } = d.rows[0]!;
		const stopped = async (key: string) => {
			let [looked, isStopped] = [false, false];
			let go = () => {};
			d.before = async ({ args }, stop) => {
				if (looked || !args.startsWith("status ")) return;
				looked = true;
				await new Promise<void>((next) => {
					go = next;
					stop?.addEventListener("abort", () => {
						isStopped = true;
						next();
					});
				});
			};
			d.now += 20_000;
			d.want("now");
			await until(() => looked);
			d.readings.begun(key);
			await wait(20);
			go();
			await d.readings.done();
			return isStopped;
		};
		assert.equal(await stopped(`inspect\nanother machine\n${path}`), false);
		assert.equal(await stopped(`inspect\n${machine}\n${path}`), true);
	});
});

describe("the forge", () => {
	it("is asked by two commands at once at most, whatever each reading asks for", async () => {
		d = await desk(3);
		let [there, most] = [0, 0];
		d.before = async ({ program }) => {
			if (program !== "gh") return;
			there += 1;
			most = Math.max(most, there);
			await wait(40);
			there -= 1;
		};
		await d.read();
		assert.equal(most, 2);
		assert.deepEqual([d.waits(0), d.waits(1), d.waits(2)], [["merge"], ["merge"], ["merge"]]);
	});

	it("is one, however git's addresses of it are written", async () => {
		const SSH = "git@github.com:acme/shop.git";
		const HTTPS = "https://github.com/acme/shop.git";
		const [HOME_SSH, HOME] = [
			"ssh://git@git.example.test:2222/acme/shop.git",
			"https://git.example.test/acme/shop.git",
		];
		const logins = JSON.stringify([
			{ name: "home", url: "https://git.example.test", ssh_host: "git.example.test:2222" },
		]);
		for (const [program, origins] of [
			["gh", [SSH, HTTPS, SSH, HTTPS]],
			["tea", [HOME_SSH, HOME, HOME_SSH, HOME]],
		] as const) {
			d = await desk(4);
			d.origins = [...origins];
			let [there, most, all] = [0, 0, 0];
			d.before = async (command) => {
				if (command.args.startsWith("logins ")) return { exitCode: 0, stdout: logins };
				if (command.program !== program) return;
				all += 1;
				there += 1;
				most = Math.max(most, there);
				await wait(60);
				there -= 1;
				return program === "tea" ? { exitCode: 1 } : undefined;
			};
			await d.read();
			assert.ok(all >= 4, `${program} was asked`);
			assert.equal(most, 2, program);
			await d.close();
		}
		d = await desk();
	});

	it("that says nothing over one address is not asked over the other", async () => {
		d = await desk(4);
		d.origins = [0, 1, 2, 3].map((i) =>
			i % 2 === 0 ? "git@github.com:acme/shop.git" : "https://github.com/acme/shop.git",
		);
		d.before = async ({ program }) => {
			if (program !== "gh") return;
			await wait(300);
			return "timeout";
		};
		await d.read();
		assert.equal(d.since(0, "gh").length, 2);
	});
});

describe("shared files", () => {
	it("are those of the same base: gone once one's commits are in it", async () => {
		d = await desk(2, true);
		await d.read();
		const sharing = (i: number) => {
			const { shared } = d.line(i);
			return shared.kind === "read" ? shared.with.map(({ files }) => files) : shared.kind;
		};
		assert.deepEqual([sharing(0), sharing(1)], [[["shared"]], [["shared"]]]);
		git(d.at.shop, "update-ref", "refs/remotes/origin/main", d.heads[1]!);
		await d.read("now", 20_000);
		assert.deepEqual(d.line(1).stations.commits, { kind: "some", count: null }, "none left");
		assert.deepEqual([sharing(0), sharing(1)], [[], []]);
	});
});

describe("what is kept", () => {
	it("goes with the worktree nobody asks for any more, and all that was kept for it", async () => {
		d = await desk(3, true);
		await d.read();
		const { readings, rows, ctx } = d;
		assert.deepEqual(readings.kept, { worktrees: 3, peers: 6, pairs: 6, repositories: 2, forges: 0, changed: 0 });
		readings.ended(`session\n${rows[1]!.session}`);
		const wish = (count: number) =>
			rows.slice(0, count).map((row) => ({ row, working: false, touchedAt: 1 as EpochMs }));
		d.now += 20 * MIN;
		readings.want(wish(1), "new", ctx);
		d.now += 20 * MIN;
		readings.want(wish(1), "new", ctx);
		await readings.done();
		assert.deepEqual(readings.kept, { worktrees: 1, peers: 0, pairs: 0, repositories: 2, forges: 0, changed: 0 });
		d.now += 31 * MIN;
		readings.want([], "tick", ctx);
		assert.deepEqual(Object.values(readings.kept), [0, 0, 0, 0, 0, 0]);
	});

	it("of worktrees git has no more is nothing, however many there are, and one question asks after them all", async () => {
		d = await desk(4, true);
		await d.read();
		for (const { path } of d.rows) git(d.at.shop, "worktree", "remove", "--force", "--force", path);
		await d.read("now", 20_000);
		const { readings, rows, ctx } = d;
		const ids = rows.map(({ worktree }) => worktree);
		assert.ok(readings.known(ids).every(({ gone }) => gone));
		assert.deepEqual([readings.kept.peers, readings.kept.pairs], [0, 0]);
		const from = d.ran.length;
		d.now += 11 * MIN;
		readings.want([], "tick", ctx, ids);
		await readings.done();
		assert.deepEqual(
			d.since(from).map(({ args }) => args.split(" ").slice(0, 2).join(" ")),
			["worktree list", "symbolic-ref --quiet", "rev-parse --verify"],
		);
		assert.ok(d.since(from).every(({ cwd }) => cwd === d.at.shop));
		assert.deepEqual([readings.kept.peers, readings.kept.pairs], [0, 0]);
		// Git has one of them again: it is read anew.
		const { path, branch, worktree } = rows[0]!;
		git(d.at.shop, "worktree", "add", "--quiet", "--lock", "--reason", claimOf(worktree), path, branch);
		d.now += 11 * MIN;
		readings.want([], "tick", ctx, ids);
		await readings.done();
		assert.deepEqual(
			readings.known(ids).map(({ gone }) => gone),
			[false, true, true, true],
		);
		readings.want([{ row: rows[0]!, working: false, touchedAt: 1 as EpochMs }], "new", ctx, ids.slice(1));
		await readings.done();
		assert.deepEqual([d.line().stations.copy.kind, d.waits()], ["stands", ["merge"]]);
	});
});
