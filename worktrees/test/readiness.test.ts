// What a person goes by before work is passed on, on a real server with real git, the forge a stand-in (`forges.mjs`):
// reviews with the commit each was given on, and the record of how a worktree stood, which is out of date as soon as that
// changed and is given back only while nobody is seen at work there.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { PagePerson, TestHarness } from "@earendil-works/pi-roam/v1/testing";
import type { WorktreeId } from "../contract.ts";
import { SessionLifecycle } from "../lifecycle-contract.ts";
import { type ResumeRecord, type Review, SessionReadiness } from "../readiness-contract.ts";
import { ResumeStore, resumeText } from "../resume.ts";
import { cleared } from "../session-lifecycle.ts";
import { amid, withGit } from "./between.ts";
import { type ForgeWorld, forgeWorld, LOGIN, pullOf } from "./forge-world.ts";
import { commit, git, mainState } from "./repositories.ts";
import { helper } from "./rights.ts";
import { create, madeAt, move, type World, world } from "./world.ts";

let w: World;
let forge: ForgeWorld;
before(async () => {
	w = await world();
	forge = await forgeWorld(w.at);
});
after(() => w?.close());
beforeEach(() => forge.set({}));

type Held = Reference<typeof SessionReadiness>;
const asked = <T>(h: TestHarness, act: (held: Held, ctx: Ctx<PiRoamPrincipal>) => Promise<T>, who?: PagePerson) =>
	w.as(async (ctx) => act(await ctx.get(SessionReadiness, { session: h.session }), ctx), who);

/** A session in a worktree of its own with one commit, adding `name`. */
async function working(name: string) {
	const h = await w.session();
	const created = await create(w, h.session);
	const folder = madeAt(created);
	if (created.kind !== "made") assert.fail(JSON.stringify(created));
	const made = await commit(folder, name);
	return { h, worktree: created.worktree.worktree, folder, made, branch: git(folder, "branch", "--show-current") };
}
type Working = Awaited<ReturnType<typeof working>>;
type Own = Pick<Working, "h" | "worktree">;
type At = Parameters<Held["reviews"]>[0]["forge"];
const GITHUB: At = {
	kind: "github",
	host: "github.com",
	repository: "acme/shop",
	page: "https://github.com/acme/shop",
};
const FORGEJO: At = {
	kind: "forgejo",
	host: "git.example.test",
	repository: "acme/shop",
	page: "https://git.example.test/acme/shop",
};
const reviewsOf = ({ h, worktree }: Own, pull = 1, who?: PagePerson, at: At = GITHUB) =>
	asked(h, (held, ctx) => held.reviews({ pull, worktree, forge: at }, ctx), who);
/** The record of a worktree as it is stored. */
const stored = (worktree: WorktreeId) =>
	w.t.host.root(
		async (ctx) => (await (await ctx.get(ResumeStore, {})).of({ worktree }, ctx))?.record ?? null,
		context,
	);
/** What a person who looks now sees: which record to write over, or to delete. */
const seenOf = async ({ worktree }: Pick<Working, "worktree">) => ({
	worktree,
	last: (await stored(worktree))?.id ?? "",
});
type Seen = Awaited<ReturnType<typeof seenOf>>;
const record = async (of: Own, note = "", who?: PagePerson, seen?: Seen) => {
	const last = seen ?? (await seenOf(of));
	return asked(of.h, (held, ctx) => held.record({ ...last, note }, ctx), who);
};
const forget = async (of: Own, seen: Seen, who?: PagePerson) => asked(of.h, (held, ctx) => held.forget(seen, ctx), who);
const resume = ({ h }: Pick<Working, "h">, who?: PagePerson) => asked(h, (held, ctx) => held.resume({}, ctx), who);
const look = ({ h }: Pick<Working, "h">, who?: PagePerson) => asked(h, (held, ctx) => held.look({}, ctx), who);
async function recorded(of: Working): Promise<ResumeRecord> {
	const now = await look(of);
	assert.ok(now.kind === "read" && now.record !== null, JSON.stringify(now));
	return now.record;
}
const by = (login: string | null) => (login === null ? { user: null } : { user: { login } });
const [OLD, NEW] = ["1".repeat(40), "2".repeat(40)];
/** What `reviews` answers for `rows`, for one who opened the pull request as `ann`. */
async function told(of: Working, rows: readonly Record<string, unknown>[], more = {}, at?: At) {
	await forge.set({ pulls: [pullOf(1, of.branch, of.made, by("ann"))], reviews: rows, ...more });
	return reviewsOf(of, 1, undefined, at);
}

describe("the reviews of a pull request", () => {
	it("are each account's last word, with the commit it was given on", async () => {
		const of = await working("reviewed");
		const answer = await told(of, [
			{ state: "CHANGES_REQUESTED", commit_id: OLD, ...by("bo") },
			{ state: "APPROVED", commit_id: of.made, ...by("bo") },
			{ state: "COMMENTED", commit_id: of.made, ...by("bo") },
			{ state: "APPROVED", commit_id: OLD, ...by("cy") },
			{ state: "DISMISSED", commit_id: OLD, ...by("cy") },
			{ state: "COMMENTED", commit_id: OLD, ...by("di") },
			{ state: "COMMENTED", commit_id: NEW, ...by("di") },
			{ state: "PENDING", commit_id: NEW, ...by("ed") },
			{ state: "APPROVED", commit_id: OLD, ...by("ann") },
			{ state: "APPROVED", commit_id: null, ...by(null) },
			{ state: "CHANGES_REQUESTED", commit_id: OLD, ...by(null) },
		]);
		const said = (name: string, what: Review["said"], at: string, whose: Review["whose"] = "other") => ({
			by: name,
			said: what,
			commit: at,
			whose,
			stale: false,
		});
		assert.deepEqual(answer, {
			kind: "read",
			commit: of.made,
			here: { commit: of.made, uncommitted: 0 },
			reviews: [
				said("bo", "approved", of.made),
				said("cy", "dismissed", OLD),
				said("di", "commented", NEW),
				said("ann", "approved", OLD, "author"),
				said("", "approved", "", "unknown"),
				said("", "changes", OLD, "unknown"),
			],
		});
	});

	it("are not known when one can't be read, or not all came", async () => {
		const of = await working("unread");
		const fine = { state: "APPROVED", commit_id: of.made, ...by("bo") };
		for (const [rows, more] of [
			[[fine, { state: "SOMETHING_NEW", commit_id: of.made, ...by("cy") }], {}],
			[Array.from({ length: 100 }, () => fine), {}],
			[[fine], { fail: { reviews: "garbage" } }],
			[[fine], { fail: { pull: "garbage" } }],
		] as const) {
			const answer = await told(of, rows, more);
			assert.deepEqual([answer.kind, "reason" in answer && answer.reason], ["unknown", "unclear"]);
		}
		const refused = await told(of, [fine], { fail: { reviews: 403 } });
		assert.ok(refused.kind === "unknown" && refused.reason === "forgeRefused", JSON.stringify(refused));
		assert.match(refused.detail, /403/);
		assert.equal((await told(of, [fine])).kind, "read");
	});

	it("stop being current when the same pull closes or merges at the same commit", async () => {
		const of = await working("closed");
		const rows = [{ state: "APPROVED", commit_id: of.made, ...by("bo") }];
		assert.equal((await told(of, rows)).kind, "read");
		for (const merged of [false, true]) {
			const pulls = [pullOf(1, of.branch, of.made, { ...by("ann"), state: "closed", merged })];
			const answer = await told(of, rows, { pulls });
			assert.ok(answer.kind === "unknown" && answer.reason === "unclear");
			assert.match(answer.detail, /no longer open/);
		}
	});

	it("are not given for a pull request of another branch", async () => {
		const of = await working("mine");
		const review = { state: "APPROVED", commit_id: of.made, ...by("bo") };
		await forge.set({ pulls: [pullOf(1, "other", of.made, by("ann"))], reviews: [review] });
		assert.equal((await reviewsOf(of)).kind, "unknown");
		assert.equal((await reviewsOf(of, 9)).kind, "unknown");
	});

	it("on Forgejo know a dismissed one, one asked for, and a page shorter than the list", async () => {
		const of = await working("forgejo");
		git(w.at.shop, "remote", "set-url", "origin", "ssh://git@git.example.test:2222/acme/shop.git");
		try {
			const rows = [
				{ state: "APPROVED", commit_id: of.made, dismissed: false, stale: false, ...by("bo") },
				{ state: "REQUEST_CHANGES", commit_id: OLD, dismissed: true, ...by("cy") },
				{ state: "REQUEST_REVIEW", commit_id: "", user: null, team: { name: "x" } },
				{ state: "COMMENT", commit_id: OLD, ...by("di") },
			];
			const answer = await told(of, rows, { logins: [LOGIN] }, FORGEJO);
			assert.deepEqual(answer.kind === "read" && answer.reviews.map((each) => [each.by, each.said]), [
				["bo", "approved"],
				["cy", "dismissed"],
				["di", "commented"],
			]);
			assert.doesNotMatch(JSON.stringify(answer), /not-to-be-shown/);
			const cut = await told(of, rows, { logins: [LOGIN], most: 2 }, FORGEJO);
			assert.deepEqual([cut.kind, "reason" in cut && cut.reason], ["unknown", "unclear"]);
		} finally {
			git(w.at.shop, "remote", "set-url", "origin", "git@github.com:acme/shop.git");
		}
	});

	it("say whose word each is only when the forge names both accounts", async () => {
		const of = await working("nameless");
		const pulls = (author: string | null) => ({ pulls: [pullOf(1, of.branch, of.made, by(author))] });
		for (const [author, reviewer, whose] of [
			["ann", null, "unknown"],
			[null, "bo", "unknown"],
			[null, null, "unknown"],
			["ann", "Ann", "author"],
			["ann", "bo", "other"],
		] as const) {
			const answer = await told(of, [{ state: "APPROVED", commit_id: of.made, ...by(reviewer) }], pulls(author));
			assert.ok(answer.kind === "read", JSON.stringify(answer));
			assert.deepEqual(
				answer.reviews.map((each) => [each.said, each.commit, each.whose]),
				[["approved", of.made, whose]],
				`${author} ${reviewer}`,
			);
		}
		const odd = await told(of, [{ state: "constructor", commit_id: of.made, ...by("bo") }]);
		assert.equal(odd.kind, "unknown");
	});

	it("on Forgejo are stale at the very commit when it says so, and when it does not say", async () => {
		const of = await working("stale");
		git(w.at.shop, "remote", "set-url", "origin", "ssh://git@git.example.test:2222/acme/shop.git");
		try {
			for (const [more, stale] of [
				[{ stale: true }, true],
				[{}, true],
				[{ stale: false }, false],
			] as const) {
				const rows = [{ state: "APPROVED", commit_id: of.made, ...more, ...by("bo") }];
				const answer = await told(of, rows, { logins: [LOGIN] }, FORGEJO);
				assert.ok(answer.kind === "read", JSON.stringify(answer));
				assert.deepEqual([answer.reviews[0]?.commit, answer.reviews[0]?.stale], [of.made, stale]);
			}
		} finally {
			git(w.at.shop, "remote", "set-url", "origin", "git@github.com:acme/shop.git");
		}
	});

	it("tell how the worktree stands once the forge answered, not before", async () => {
		const of = await working("drifts");
		const rows = [{ state: "APPROVED", commit_id: of.made, ...by("bo") }];
		await told(of, rows);
		const during = async (act: () => unknown) => {
			// Its first look at the commit is the one after the forge's answer.
			const { answer } = await amid(w.at.dir, "before", "rev-parse --verify HEAD^{commit}", act, () =>
				reviewsOf(of),
			);
			return answer;
		};
		const dirty = await during(() => writeFile(join(of.folder, "late"), "x"));
		assert.deepEqual(dirty.kind === "read" && dirty.here, { commit: of.made, uncommitted: 1 });
		let next = "";
		const moved = await during(async () => {
			next = await commit(of.folder, "late");
		});
		assert.notEqual(next, of.made);
		assert.deepEqual(moved.kind === "read" && moved.here, { commit: next, uncommitted: 0 });
		try {
			const elsewhere = await during(() =>
				git(w.at.shop, "remote", "set-url", "origin", "git@github.com:acme/other.git"),
			);
			assert.deepEqual(elsewhere, { kind: "none" });
		} finally {
			git(w.at.shop, "remote", "set-url", "origin", "git@github.com:acme/shop.git");
		}
	});

	it("are of the worktree and the repository asked about, or none", async () => {
		const [of, other] = [await working("asked"), await working("not-asked")];
		await told(of, [{ state: "APPROVED", commit_id: of.made, ...by("bo") }]);
		assert.equal((await reviewsOf(of)).kind, "read");
		assert.deepEqual(await reviewsOf({ h: of.h, worktree: other.worktree }), { kind: "none" });
		for (const wrong of [{ repository: "acme/other" }, { host: "github.example.test" }])
			assert.deepEqual(await reviewsOf(of, 1, undefined, { ...GITHUB, ...wrong }), { kind: "none" });
	});

	it("are of the very server looked at, not of another one of the same host name", async () => {
		const of = await working("two-servers");
		const set = (url: string) => git(w.at.shop, "remote", "set-url", "origin", url);
		const rows = [{ state: "APPROVED", commit_id: of.made, stale: false, ...by("bo") }];
		const server = (port: number) => ({ ...LOGIN, name: `on-${port}`, url: `https://git.example.test:${port}` });
		const at = (port: number): At => ({ ...FORGEJO, page: `https://git.example.test:${port}/acme/shop` });
		const both = { logins: [server(3000), server(4000)] };
		const branch = () =>
			w.as(async (ctx) => (await ctx.get(SessionLifecycle, { session: of.h.session })).look({}, ctx));
		try {
			set("https://git.example.test:3000/acme/shop.git");
			assert.equal((await told(of, rows, both, at(3000))).kind, "read");
			const seen = await branch();
			assert.ok(seen.kind === "branch" && !("reason" in seen.forge), JSON.stringify(seen));
			assert.equal(seen.forge.page, at(3000).page, "what the pane sends back");
			await forge.set(await forge.get());
			set("https://git.example.test:4000/acme/shop.git");
			assert.deepEqual(await reviewsOf(of, 1, undefined, at(3000)), { kind: "none" });
			assert.deepEqual(
				(await forge.calls()).filter((call) => call.includes("api")),
				[],
				"the other server is not asked",
			);
			assert.equal((await reviewsOf(of, 1, undefined, at(4000))).kind, "read");
			// Origin as it was, but its sign-in leads to another server by now.
			set("ssh://git@git.example.test:2222/acme/shop.git");
			assert.equal((await told(of, rows, { logins: [server(3000)] }, at(3000))).kind, "read");
			assert.deepEqual(await told(of, rows, { logins: [server(4000)] }, at(3000)), { kind: "none" });
		} finally {
			set("git@github.com:acme/shop.git");
		}
	});

	it("are one account's however its name is written, so the later word counts", async () => {
		const of = await working("written-otherwise");
		const row = (state: string, name: string) => ({ state, commit_id: of.made, stale: false, ...by(name) });
		const now = async (...rows: readonly Record<string, unknown>[]) => {
			const answer = await told(of, rows);
			assert.ok(answer.kind === "read", JSON.stringify(answer));
			return answer.reviews.map((each) => [each.by, each.said]);
		};
		const [yes, no] = [row("APPROVED", "bo"), row("CHANGES_REQUESTED", "Bo")];
		assert.deepEqual(await now(yes, row("DISMISSED", "Bo")), [["Bo", "dismissed"]]);
		assert.deepEqual(await now(yes, no), [["Bo", "changes"]]);
		assert.deepEqual(await now(no, yes), [["bo", "approved"]]);
		assert.deepEqual(await now(yes, row("COMMENTED", "BO")), [["bo", "approved"]], "a remark takes nothing back");
		assert.deepEqual(await now(yes, row("DISMISSED", "cy")), [
			["bo", "approved"],
			["cy", "dismissed"],
		]);
	});

	it("are not asked for where origin has a password in it, or sends elsewhere", async () => {
		const of = await working("addresses");
		const set = (...url: string[]) => git(w.at.shop, "remote", "set-url", ...url);
		await told(of, []);
		await forge.set(await forge.get());
		try {
			set("origin", "https://me:hidden@github.com/acme/shop.git");
			const secret = await reviewsOf(of);
			assert.ok(secret.kind === "unknown" && secret.reason === "noAddress", JSON.stringify(secret));
			assert.doesNotMatch(JSON.stringify(secret), /hidden/);
			set("origin", "git@github.com:acme/shop.git");
			set("--push", "origin", "git@github.com:acme/other.git");
			assert.equal((await reviewsOf(of)).kind, "unknown");
			assert.deepEqual(await forge.calls(), []);
		} finally {
			set("origin", "git@github.com:acme/shop.git");
			git(w.at.shop, "config", "--unset-all", "remote.origin.pushurl");
		}
	});

	it("are only read: nothing is posted, pushed or fetched", async () => {
		const of = await working("only-read");
		const main = mainState(w.at.shop);
		await told(of, [{ state: "APPROVED", commit_id: of.made, ...by("bo") }]);
		const calls = await forge.calls();
		assert.equal(calls.length, 2);
		for (const call of calls)
			assert.ok(call[0] === "gh" && call[1] === "api" && !call.includes("POST"), JSON.stringify(call));
		assert.deepEqual(mainState(w.at.shop), main);
	});
});

describe("the record of how a worktree stands", () => {
	it("holds the commit, what the forge had for it then, and the note; no name of a file", async () => {
		const of = await working("kept");
		await writeFile(join(of.folder, "customer-list"), "secret");
		await forge.set({
			pulls: [pullOf(4, of.branch, OLD)],
			frozen: true,
			checks: ["success", "failure"],
		});
		const [main, status] = [mainState(w.at.shop), git(of.folder, "status", "--porcelain")];
		assert.deepEqual(await record(of, "Next: the cart"), { kind: "recorded" });
		const { at, id, ...rest } = await recorded(of);
		assert.notEqual(id, "");
		assert.ok(Math.abs(Date.now() - at) < 60_000);
		assert.deepEqual(rest, {
			commit: of.made,
			uncommitted: 1,
			pull: 4,
			pullKnown: true,
			pullCommit: OLD,
			checks: { passed: 1, failed: 1, pending: 0 },
			note: "Next: the cart",
		});
		const answer = await resume(of);
		assert.ok(answer.kind === "ready", JSON.stringify(answer));
		for (const words of [
			`- Branch: ${of.branch}\n- Commit: ${of.made}\n- Uncommitted files: 1, the same ones with the same contents as then.`,
			`- Pull request: #4, at commit ${OLD}, which is not the commit above\n- Checks of that commit: 1 passed, 1 failed, 0 not done`,
			"Tests run in the worktree: not recorded. Run them again.",
			"Note a person wrote then, not checked by anything:\nNext: the cart",
		])
			assert.ok(answer.text.includes(words), answer.text);
		assert.doesNotMatch(answer.text, /customer-list|secret|acme|github|\/shop/);
		assert.doesNotMatch(JSON.stringify(await look(of)), /contents/, "what stands for them stays on the server");
		assert.deepEqual([mainState(w.at.shop), git(of.folder, "status", "--porcelain")], [main, status]);
	});

	it("counts skipped checks as nothing, in the very shape 0.4.0 stores and reads", async () => {
		const of = await working("skipped");
		await forge.set({ pulls: [pullOf(4, of.branch, of.made)], frozen: true, checks: ["skipped", "neutral"] });
		assert.deepEqual(await record(of), { kind: "recorded" });
		const kept = await recorded(of);
		assert.deepEqual(kept.checks, { passed: 0, failed: 0, pending: 0 });
		const answer = await resume(of);
		assert.ok(answer.kind === "ready", JSON.stringify(answer));
		assert.match(answer.text, /0 passed, 0 failed, 0 not done\. Skipped ones are not recorded/);
		// One of 0.4.0 may have counted them, and says so.
		const old = resumeText("b", { ...kept, checks: { passed: 2, failed: 0, pending: 0 } });
		assert.match(old, /2 passed, 0 failed, 0 not done\..* version 0\.4\.0 counted them as passed/);
	});

	it("is out of date after a commit, and with more or fewer files not committed", async () => {
		const of = await working("moves");
		await record(of);
		assert.equal((await resume(of)).kind, "ready");
		const now = async () => {
			const seen = await look(of);
			return [seen.kind === "read" && seen.same, (await resume(of)).kind];
		};
		await writeFile(join(of.folder, "more"), "x");
		assert.deepEqual(await now(), [false, "changed"]);
		await rm(join(of.folder, "more"));
		assert.deepEqual(await now(), [true, "ready"]);
		await commit(of.folder, "next");
		assert.deepEqual(await now(), [false, "changed"]);
		await record(of, "again");
		assert.deepEqual([...(await now()), (await recorded(of)).note], [true, "ready", "again"]);
	});

	it("says what it does not know, never that there is none", async () => {
		const of = await working("silent");
		await forge.set({ fail: { signIn: true } });
		await record(of);
		const { pull, pullKnown, checks } = await recorded(of);
		assert.deepEqual([pull, pullKnown, checks], [0, false, null]);
		await forge.set({ pulls: [pullOf(1, of.branch, of.made)], fail: { checks: 500 } });
		await record(of);
		assert.equal((await recorded(of)).checks, null);
		const text = resumeText("b", { ...(await recorded(of)), pull: 0, pullKnown: false });
		assert.match(text, /- Pull request: not known\./);
		assert.match(resumeText("b", await recorded(of)), /- Checks of that commit: not known/);
	});

	it("does not say there is no pull request while the forge does not show the one that was sent", async () => {
		const of = await working("sent");
		const act = <T>(what: (held: Reference<typeof SessionLifecycle>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
			w.as(async (ctx) => what(await ctx.get(SessionLifecycle, { session: of.h.session }), ctx));
		const seen = await act((held, ctx) => held.look({}, ctx));
		assert.ok(seen.kind === "branch");
		const words = { title: "Add a cart", body: "", base: "", worktree: seen.worktree };
		await act((held, ctx) => held.draft(words, ctx));
		const plan = await act((held, ctx) => held.preview(words, ctx));
		assert.ok(plan.kind === "plan", JSON.stringify(plan));
		await forge.set({ ...(await forge.get()), unlisted: 1000, unseen: true });
		const sent = await act((held, ctx) => held.open({ worktree: seen.worktree, seal: plan.plan.seal }, ctx));
		assert.ok(sent.kind === "open", JSON.stringify(sent));
		assert.deepEqual(await record(of), { kind: "recorded" });
		const { pull, pullKnown } = await recorded(of);
		assert.deepEqual([pull, pullKnown], [0, false]);
		const answer = await resume(of);
		assert.ok(answer.kind === "ready" && /- Pull request: not known\./.test(answer.text), JSON.stringify(answer));
	});

	it("is neither made nor given while Pi is at work in the repository", async () => {
		const of = await working("beside");
		await record(of, "before");
		const other = await w.session();
		const { answer } = await amid(
			w.at.dir,
			"before",
			"worktree add",
			async () => {
				for (const act of [() => record(of, "during"), () => resume(of)]) {
					const said = await act();
					assert.deepEqual(said.kind === "blocked" && said.blockers.map(({ reason }) => reason), ["underWay"]);
				}
			},
			() => create(w, other.session),
		);
		assert.equal(answer.kind, "made");
		assert.equal((await recorded(of)).note, "before");
		assert.equal((await resume(of)).kind, "ready");
	});

	it("is neither made nor given while a program runs there or git has something under way", async () => {
		const of = await working("busy");
		await record(of, "before");
		// One after the other: each would see the other's own git.
		const reasons = async () => {
			const said: unknown[] = [];
			for (const act of [() => record(of, "during"), () => resume(of)]) {
				const answer = await act();
				said.push(answer.kind === "blocked" ? answer.blockers.map(({ reason }) => reason) : answer.kind);
			}
			return said;
		};
		const program = spawn("sleep", ["30"], { cwd: of.folder });
		await once(program, "spawn");
		try {
			assert.deepEqual(await reasons(), [["process"], ["process"]]);
		} finally {
			program.kill();
			await once(program, "exit");
		}
		const merging = git(of.folder, "rev-parse", "--path-format=absolute", "--git-path", "MERGE_HEAD");
		await writeFile(merging, `${of.made}\n`);
		assert.deepEqual(await reasons(), [["underWay"], ["underWay"]]);
		await rm(merging);
		assert.equal((await recorded(of)).note, "before");
		assert.equal((await resume(of)).kind, "ready");
		const guest = await w.session();
		await move(w, guest, of.folder);
		assert.deepEqual(await reasons(), [["otherSession"], ["otherSession"]]);
		assert.equal((await recorded(of)).note, "before");
		await move(w, guest, w.at.shop);
		assert.equal((await resume(of)).kind, "ready");
	});

	it("sees one who begins while it is read", async () => {
		const of = await working("meanwhile");
		let program: ReturnType<typeof spawn> | undefined;
		try {
			const { answer } = await amid(
				w.at.dir,
				"after",
				"--no-optional-locks status",
				async () => {
					program = spawn("sleep", ["30"], { cwd: of.folder });
					await once(program, "spawn");
				},
				() => record(of),
			);
			assert.equal(answer.kind, "blocked");
		} finally {
			program?.kill();
		}
		const now = await look(of);
		assert.ok(now.kind === "read" && now.record === null);
	});

	it("blocks resume when a writer begins while the worktree state is read", async () => {
		const of = await working("meanwhile-resume");
		assert.deepEqual(await record(of, "stay safe"), { kind: "recorded" });
		let program: ReturnType<typeof spawn> | undefined;
		try {
			const { answer } = await amid(
				w.at.dir,
				"after",
				"--no-optional-locks status",
				async () => {
					program = spawn("sleep", ["30"], { cwd: of.folder });
					await once(program, "spawn");
				},
				() => resume(of),
			);
			assert.equal(answer.kind, "blocked");
		} finally {
			program?.kill();
		}
	});

	it("keeps a saved record visible when the worktree is amiss, while failing resume and record closed", async () => {
		const of = await working("amiss-record");
		assert.deepEqual(await record(of, "recovery note"), { kind: "recorded" });
		git(of.folder, "checkout", "--quiet", "--detach");
		try {
			const broken = await look(of);
			assert.ok(
				broken.kind === "read" && !broken.same && broken.record?.note === "recovery note",
				JSON.stringify(broken),
			);
			assert.deepEqual(await resume(of), { kind: "changed" });
			assert.deepEqual(await record(of, "overwrite"), { kind: "none" });
		} finally {
			git(of.folder, "checkout", "--quiet", of.branch);
		}
		const back = await look(of);
		assert.ok(back.kind === "read" && back.same && back.record?.note === "recovery note", JSON.stringify(back));
		assert.equal((await resume(of)).kind, "ready");
	});

	it("is written over or deleted only by one who saw it: two panes, one after the other", async () => {
		const of = await working("two-panes");
		const none = await seenOf(of);
		assert.deepEqual(await record(of, "first", undefined, none), { kind: "recorded" });
		const first = await seenOf(of);
		assert.deepEqual(await record(of, "second", undefined, first), { kind: "recorded" });
		for (const seen of [none, first]) {
			assert.deepEqual(await record(of, "stale", undefined, seen), { kind: "changed" });
			assert.deepEqual(await forget(of, seen), { kind: "changed" });
			assert.equal((await recorded(of)).note, "second");
		}
		const second = await seenOf(of);
		assert.deepEqual(await forget(of, second), { kind: "forgotten" });
		assert.deepEqual(await record(of, "after", undefined, second), { kind: "changed" });
		assert.equal(await stored(of.worktree), null);
	});

	it("is not deleted by one that waited while another was recorded", async () => {
		const of = await working("queued");
		await record(of, "first");
		const first = await seenOf(of);
		let waiting: ReturnType<typeof forget> | undefined;
		const { answer } = await amid(
			w.at.dir,
			"after",
			"--no-optional-locks status",
			() => {
				waiting = forget(of, first);
			},
			() => record(of, "second", undefined, first),
		);
		assert.deepEqual([answer, await waiting], [{ kind: "recorded" }, { kind: "changed" }]);
		assert.equal((await recorded(of)).note, "second");
	});

	it("is not touched for another worktree than the session's, and deleting asks the machine nothing", async () => {
		const [of, other] = [await working("this-one"), await working("that-one")];
		await record(other, "theirs");
		const theirs = await seenOf(other);
		assert.deepEqual(await record(of, "mine", undefined, theirs), { kind: "changed" });
		assert.deepEqual(await forget(of, theirs), { kind: "changed" });
		assert.equal((await recorded(other)).note, "theirs");
		const { answer, commands } = await withGit(w.at.dir, "", () => forget(other, theirs));
		assert.deepEqual([answer, commands], [{ kind: "forgotten" }, [""]]);
	});

	it("is out of date when as many files hold something else, or are staged otherwise", async () => {
		const of = await working("contents");
		const file = join(of.folder, "draft");
		await writeFile(file, "one");
		await writeFile(join(of.folder, "contents"), "changed");
		const objects = () => git(of.folder, "count-objects", "-v");
		const before = objects();
		assert.deepEqual(await record(of), { kind: "recorded" });
		const now = async () => {
			const seen = await look(of);
			return [seen.kind === "read" && seen.same, (await resume(of)).kind];
		};
		assert.deepEqual(await now(), [true, "ready"]);
		assert.equal(objects(), before, "git kept nothing of them");
		await writeFile(file, "two");
		assert.deepEqual(await now(), [false, "changed"]);
		await writeFile(file, "one");
		assert.deepEqual(await now(), [true, "ready"]);
		await writeFile(join(of.folder, "contents"), "changed otherwise");
		assert.deepEqual(await now(), [false, "changed"]);
		await writeFile(join(of.folder, "contents"), "changed");
		git(of.folder, "add", "draft");
		assert.deepEqual(await now(), [false, "changed"]);
	});

	it("is not made while it can't be told what the files not committed hold", async () => {
		const of = await working("links");
		await symlink("/etc/hosts", join(of.folder, "link"));
		const answer = await record(of);
		assert.deepEqual(answer.kind === "blocked" && answer.blockers.map(({ reason }) => reason), ["unknown"]);
		await rm(join(of.folder, "link"));
		assert.deepEqual(await record(of), { kind: "recorded" });
		await writeFile(join(of.folder, "file"), "x");
		await record(of);
		await rm(join(of.folder, "file"));
		await symlink("/etc/hosts", join(of.folder, "file"));
		const seen = await look(of);
		assert.deepEqual([seen.kind === "read" && seen.same, (await resume(of)).kind], [false, "changed"]);
	});

	it("does not miss a pull request sent beside it: that waits", async () => {
		const of = await working("sent-beside");
		const act = <T>(what: (held: Reference<typeof SessionLifecycle>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
			w.as(async (ctx) => what(await ctx.get(SessionLifecycle, { session: of.h.session }), ctx));
		const { worktree } = of;
		const words = { title: "Add a cart", body: "", base: "", worktree };
		await act((held, ctx) => held.draft(words, ctx));
		const plan = await act((held, ctx) => held.preview(words, ctx));
		assert.ok(plan.kind === "plan", JSON.stringify(plan));
		await forge.set(await forge.get());
		const posted = async () => (await forge.calls()).filter((each) => each.includes("POST")).length;
		let sending: Promise<{ readonly kind: string }> | undefined;
		const { answer } = await amid(
			w.at.dir,
			"after",
			"--no-optional-locks status",
			async () => {
				sending = act((held, ctx) => held.open({ worktree, seal: plan.plan.seal }, ctx));
				await new Promise((settle) => setTimeout(settle, 500));
				assert.equal(await posted(), 0);
			},
			async () => {
				const said = await record(of, "before it was sent");
				// The test's git stays until this is over, too.
				await sending;
				return said;
			},
		);
		const sent = await sending;
		assert.equal(sent?.kind, "open", JSON.stringify(sent));
		assert.equal(await posted(), 1);
		assert.deepEqual(answer, { kind: "recorded" });
		assert.deepEqual([(await recorded(of)).pull, await record(of)], [0, { kind: "recorded" }]);
		assert.equal((await recorded(of)).pull, 1);
	});

	it("left over by a removed worktree hides nothing, and is of no other worktree", async () => {
		const removed = { kind: "removed", branch: "b" } as const;
		let dropped = 0;
		const failing = async () => {
			dropped += 1;
			throw new Error("the disk is full");
		};
		assert.equal(await cleared(removed, failing), removed);
		const kept = { kind: "changed" } as const;
		assert.equal(await cleared(kept, failing), kept);
		assert.equal(dropped, 1, "dropped only once the worktree is gone");
		const h = await w.session();
		const created = await create(w, h.session);
		if (created.kind !== "made") assert.fail(JSON.stringify(created));
		const of = { h, worktree: created.worktree.worktree };
		await record(of, "left over");
		const left = (await stored(of.worktree))!;
		await w.as(async (ctx) => {
			const lifecycle = await ctx.get(SessionLifecycle, { session: of.h.session });
			await move(w, of.h, w.at.shop);
			const check = await lifecycle.inspect({ worktree: of.worktree }, ctx);
			if (check.kind !== "removable") assert.fail(JSON.stringify(check));
			const answer = await lifecycle.remove({ worktree: of.worktree, seal: check.seal, ignoredToo: false }, ctx);
			assert.equal(answer.kind, "removed", JSON.stringify(answer));
		});
		assert.equal(await stored(of.worktree), null);
		// As one is that could not be dropped.
		const { id: _, ...rest } = left;
		await w.t.host.root(async (ctx) => {
			const store = await ctx.get(ResumeStore, {});
			const again = { worktree: of.worktree, session: of.h.session, last: "", record: { ...rest, contents: "" } };
			assert.equal(await store.write(again, ctx), true);
		}, context);
		const next = await create(w, of.h.session);
		assert.equal(next.kind, "made", JSON.stringify(next));
		const now = await look(of);
		assert.ok(now.kind === "read" && now.record === null && now.worktree !== of.worktree, JSON.stringify(now));
		assert.deepEqual(await forget(of, await seenOf(of)), { kind: "changed" });
	});

	it("is its session's: none in a session without a worktree, and gone once it is deleted", async () => {
		const of = await working("own");
		await record(of);
		const other = { h: await w.session(), worktree: of.worktree };
		assert.deepEqual(
			[await look(other), await record(other), await resume(other)],
			[{ kind: "none" }, { kind: "none" }, { kind: "changed" }],
		);
		assert.deepEqual(await forget(of, await seenOf(of)), { kind: "forgotten" });
		const now = await look(of);
		assert.ok(now.kind === "read" && now.record === null);
		assert.equal((await resume(of)).kind, "changed");
	});

	it("stays across archive and unarchive, and is dropped when the session is removed for good", async () => {
		const h = await w.session();
		const created = await create(w, h.session);
		const folder = madeAt(created);
		if (created.kind !== "made") assert.fail(JSON.stringify(created));
		const worktree = created.worktree.worktree;
		const made = await commit(folder, "archived");
		const of = { h, worktree, folder, made, branch: git(folder, "branch", "--show-current") };
		assert.deepEqual(await record(of, "keep across archive"), { kind: "recorded" });
		// Asked before: an archived session gives nothing, not where it is either.
		const parent = await w.as(
			async (ctx) => (await ctx.get(Workspace, { workspace: h.workspace })).info.value.parent,
		);
		const archive = (archived: boolean) =>
			w.as(async (ctx) => {
				const above = await ctx.get(Workspace, { workspace: parent as WorkspaceId });
				await withTicks(above, "move")!.archiveWorkspace({ workspace: h.workspace, archived }, ctx);
			});
		await archive(true);
		await assert.rejects(look(of), /not present in this session/);
		await assert.rejects(record(of, "while archived"), /not present in this session/);
		await assert.rejects(resume(of), /not present in this session/);
		assert.equal((await stored(worktree))?.note, "keep across archive");
		await archive(false);
		assert.equal((await recorded(of)).note, "keep across archive");
		const back = await resume(of);
		assert.ok(back.kind === "ready" && back.text.includes("keep across archive"), JSON.stringify(back));
		await archive(true);
		await w.as(async (ctx) => {
			const above = await ctx.get(Workspace, { workspace: parent as WorkspaceId });
			await withTicks(above, "move")!.removeWorkspace({ workspace: h.workspace }, ctx);
		});
		for (let tries = 0; (await stored(worktree)) !== null && tries < 200; tries++)
			await new Promise((settle) => setTimeout(settle, 25));
		assert.equal(await stored(worktree), null);
	});

	it("drops an archived session's record when its worktree is removed", async () => {
		const [h, other] = [await w.session(), await w.session()];
		const created = await create(w, h.session);
		const folder = madeAt(created);
		if (created.kind !== "made") assert.fail(JSON.stringify(created));
		const worktree = created.worktree.worktree;
		assert.deepEqual(await record({ h, worktree }, "clean up on remove"), { kind: "recorded" });
		await w.as(async (ctx) => {
			const at = await ctx.get(Workspace, { workspace: h.workspace });
			const above = await ctx.get(Workspace, { workspace: at.info.value.parent as WorkspaceId });
			await withTicks(above, "move")!.archiveWorkspace({ workspace: h.workspace, archived: true }, ctx);
		});
		const removed = await w.as(async (ctx) => {
			const lifecycle = await ctx.get(SessionLifecycle, { session: other.session });
			const check = await lifecycle.inspect({ worktree }, ctx);
			if (check.kind !== "removable") assert.fail(JSON.stringify(check));
			return lifecycle.remove({ worktree, seal: check.seal, ignoredToo: false }, ctx);
		});
		assert.equal(removed.kind, "removed", JSON.stringify(removed));
		assert.equal(await stored(worktree), null);
		assert.equal(folder.length > 0, true);
	});
});

describe("the rights", () => {
	for (const right of ["configure", "use"] as const)
		it(`to ${right}, taken back while it is read, leave nothing said or written`, async () => {
			for (const act of ["reviews", "look", "record", "resume"] as const) {
				const of = await working(`${right}-${act}`);
				await record(of, "before");
				await forge.set({
					pulls: [pullOf(1, of.branch, of.made, by("ann"))],
					reviews: [{ state: "APPROVED", commit_id: of.made, ...by("bo") }],
				});
				const { who, lose } = await helper(w, of.h);
				const acts: Record<typeof act, () => Promise<{ readonly kind: string }>> = {
					reviews: () => reviewsOf(of, 1, who),
					look: () => look(of, who),
					record: () => record(of, "theirs", who),
					resume: () => resume(of, who),
				};
				assert.notEqual((await acts[act]()).kind, "none", "with both rights it is answered");
				await record(of, "before");
				const last = {
					reviews: "remote get-url",
					look: "rev-parse --verify",
					record: "rev-parse",
					resume: "rev-parse",
				};
				await assert.rejects(
					amid(w.at.dir, "before", last[act], () => lose(right), acts[act]),
					/Configure|Use|not available|not allowed/i,
					act,
				);
				assert.equal((await recorded(of)).note, "before");
			}
		});

	it("taken back leave a reason unsaid, too, and a delete that waited undone", async () => {
		const of = await working("reasons");
		await record(of, "before");
		git(w.at.shop, "remote", "set-url", "origin", "ssh://git@other.example.test/acme/shop.git");
		try {
			await forge.set({ logins: [LOGIN] });
			const { who, lose } = await helper(w, of.h);
			const said = await reviewsOf(of, 1, who, FORGEJO);
			assert.ok(said.kind === "unknown" && said.reason === "otherHost", JSON.stringify(said));
			await assert.rejects(
				amid(
					w.at.dir,
					"before",
					"remote get-url",
					() => lose("configure"),
					() => reviewsOf(of, 1, who, FORGEJO),
				),
				/Configure/i,
			);
		} finally {
			git(w.at.shop, "remote", "set-url", "origin", "git@github.com:acme/shop.git");
		}
		for (const right of ["configure", "use"] as const) {
			const { who, lose } = await helper(w, of.h);
			let waiting: Promise<unknown> | undefined;
			const seen = await seenOf(of);
			await amid(
				w.at.dir,
				"after",
				"--no-optional-locks status",
				async () => {
					waiting = forget(of, seen, who);
					waiting.catch(() => {});
					await new Promise((settle) => setTimeout(settle, 300));
					await lose(right);
				},
				() => resume(of),
			);
			await assert.rejects(waiting!, /Configure|Use|not available|not allowed/i, right);
			assert.equal((await recorded(of)).note, "before");
		}
	});

	it("are a person's: the session's own agent, asking itself, gets none of it", async () => {
		const of = await working("agent-itself");
		await record(of, "a person's");
		const seen = await seenOf(of);
		const agent = <T>(act: (held: Held, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
			w.t.host.root(
				async (ctx) => act(await ctx.get(SessionReadiness, { session: of.h.session }), ctx as Ctx<PiRoamPrincipal>),
				context,
				{ principal: { kind: "worker", session: of.h.session } },
			);
		for (const act of [
			() => agent((held, ctx) => held.reviews({ pull: 1, worktree: of.worktree, forge: GITHUB }, ctx)),
			() => agent((held, ctx) => held.look({}, ctx)),
			() => agent((held, ctx) => held.record({ ...seen, note: "an agent's" }, ctx)),
			() => agent((held, ctx) => held.resume({}, ctx)),
			() => agent((held, ctx) => held.forget(seen, ctx)),
		])
			await assert.rejects(act(), /no Configure/);
		assert.equal((await recorded(of)).note, "a person's");
	});

	it("are a person's: a viewer of the session gets none of it", async () => {
		const of = await working("agent");
		await record(of);
		const viewer = await helper(w, of.h);
		await viewer.lose("configure");
		await assert.rejects(look(of, viewer.who), /Configure/i);
		await assert.rejects(record(of, "", viewer.who), /Configure/i);
	});
});

describe("across a server restart", () => {
	it("keeps a standing record usable and marks one whose worktree changed while down as out of date", async () => {
		const steady = await working("restart-steady");
		const drifted = await working("restart-drifted");
		assert.deepEqual(await record(steady, "before restart"), { kind: "recorded" });
		assert.deepEqual(await record(drifted, "changed while down"), { kind: "recorded" });
		await steady.h.close(context);
		await drifted.h.close(context);
		await writeFile(join(drifted.folder, "after-stop"), "x");
		const next = await w.t.restart(context);
		try {
			const asOwner = async <T>(
				session: TestHarness["session"],
				act: (held: Held, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
			) =>
				(await next.client(w.owner, context)).root(
					async (ctx) => act(await ctx.get(SessionReadiness, { session }), ctx),
					context,
				);
			const steadyLook = await asOwner(steady.h.session, (held, ctx) => held.look({}, ctx));
			assert.ok(
				steadyLook.kind === "read" && steadyLook.same && steadyLook.record?.note === "before restart",
				JSON.stringify(steadyLook),
			);
			const steadyResume = await asOwner(steady.h.session, (held, ctx) => held.resume({}, ctx));
			assert.ok(
				steadyResume.kind === "ready" &&
					steadyResume.text.includes(steady.made) &&
					steadyResume.text.includes("before restart"),
				JSON.stringify(steadyResume),
			);
			const driftedLook = await asOwner(drifted.h.session, (held, ctx) => held.look({}, ctx));
			assert.ok(
				driftedLook.kind === "read" && !driftedLook.same && driftedLook.record?.note === "changed while down",
				JSON.stringify(driftedLook),
			);
			assert.deepEqual(await asOwner(drifted.h.session, (held, ctx) => held.resume({}, ctx)), { kind: "changed" });
		} finally {
			await next.close(context);
		}
	});
});
