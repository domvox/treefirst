// The pull request of a session's branch, on a real server with real git, the forge a stand-in (`forges.mjs`): what is
// looked at, drafted, planned and sent, and that nothing leaves without a person's yes to that very plan.

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
} from "@earendil-works/pi-roam/v1";
import type { TestHarness } from "@earendil-works/pi-roam/v1/testing";
import type { Worktree } from "../contract.ts";
import { addressOf, samePlace } from "../forge.ts";
import { type BranchNow, type Plan, type PlanBlocker, SessionLifecycle } from "../lifecycle-contract.ts";
import { OpeningStore, placeKey } from "../openings.ts";
import { type Openings, planOf, send } from "../pull-request.ts";
import { amid, timingOut } from "./between.ts";
import { type ForgeWorld, forgeWorld, LOGIN, pullOf } from "./forge-world.ts";
import { commit, git, mainState, pushElsewhere } from "./repositories.ts";
import { helper } from "./rights.ts";
import { call, create, madeAt, type World, world } from "./world.ts";

let w: World;
let forge: ForgeWorld;
let main: readonly string[];
before(async () => {
	w = await world();
	forge = await forgeWorld(w.at);
	main = mainState(w.at.shop);
});
after(() => w?.close());
beforeEach(() => forge.set({}));

type Lifecycle = Reference<typeof SessionLifecycle>;
const asPerson = <T>(h: TestHarness, act: (held: Lifecycle, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
	w.as(async (ctx) => act(await ctx.get(SessionLifecycle, { session: h.session }), ctx));

/** A session in a worktree of its own with one commit, adding `name`. */
async function working(name: string) {
	const h = await w.session();
	const folder = madeAt(await create(w, h.session));
	const made = await commit(folder, name);
	const { worktree, branch } = await look(h);
	return { h, folder, made, worktree, branch };
}

async function look(h: TestHarness): Promise<BranchNow> {
	const now = await asPerson(h, (held, ctx) => held.look({}, ctx));
	assert.equal(now.kind, "branch");
	return now as BranchNow;
}

type Working = Awaited<ReturnType<typeof working>>;
const DRAFT = { title: "Add a cart, with commas", body: "Why, and\nhow: `x=1`, @file", base: "" };
const written = ({ h, worktree }: Working, draft = DRAFT) =>
	asPerson(h, (held, ctx) => held.draft({ ...draft, worktree }, ctx));
const previewed = ({ h, worktree }: Working, seen?: typeof DRAFT) =>
	asPerson(h, async (held, ctx) => {
		const { title, body, base } = seen ?? (await draftsOf({ h })).find((e) => e.worktree === worktree) ?? NONE;
		return held.preview({ title, body, base, worktree }, ctx);
	});
const opened = ({ h, worktree }: Working, seal: string) =>
	asPerson(h, (held, ctx) => held.open({ worktree, seal }, ctx));

const NONE = { title: "", body: "", base: "" };
const draftsOf = ({ h }: Pick<Working, "h">) =>
	asPerson(h, async (held, ctx) => {
		const watching = await held.drafts.watch(ctx);
		const { rows } = watching.value;
		await watching.stop();
		return rows;
	});

async function planned(of: Working): Promise<Plan> {
	const answer = await previewed(of);
	assert.equal(answer.kind, "plan", JSON.stringify(answer));
	return (answer as { plan: Plan }).plan;
}
async function blocked(of: Working): Promise<readonly PlanBlocker["reason"][]> {
	const answer = await previewed(of);
	assert.equal(answer.kind, "blocked", JSON.stringify(answer));
	return (answer as { blockers: PlanBlocker[] }).blockers.map(({ reason }) => reason);
}
/** Clears what is known of openings from `of`'s branch, for the next case of a test: a person has `giveUp` for that. */
const forgotten = async ({ h, branch }: Working) => {
	const { forge: at } = await look(h);
	const key = { place: "page" in at ? placeKey(at) : "", branch };
	await w.t.host.root(async (ctx) => {
		const store = await ctx.get(OpeningStore, {});
		const row = await store.of(key, ctx);
		if (row === null) return;
		await store.settle({ ...key, id: row.id, number: 0 }, ctx);
		if (row.last > 0) await store.forget({ ...key, id: row.id, last: row.last }, ctx);
	}, context);
};
/** What checks were asked of since the forge was set. */
const checked = async () =>
	(await forge.calls()).map((each) => each.at(-1)!).filter((path) => path.includes("/commits/"));
const onOrigin = (branch: string) => git(w.at.origin, "for-each-ref", "--format=%(objectname)", `refs/heads/${branch}`);
/** That nothing was pushed or created since the forge was set. */
async function nothingSent(branch: string) {
	assert.equal(onOrigin(branch), "");
	const sent = (await forge.calls()).filter((each) => each.includes("POST") || each.at(-1)?.includes("receive-pack"));
	assert.deepEqual(sent, []);
	// `gh pr create` pushes, with `--dry-run` too: only `gh api` and `tea api` are ever run.
	const words = (await forge.calls()).filter(([command]) => command !== "ssh").map(([, word]) => word);
	assert.deepEqual(
		[...new Set(words)].filter((word) => word !== "api" && word !== "logins"),
		[],
	);
}

describe("a pull request on GitHub", () => {
	it("is looked at, planned and opened, the branch pushed as it is, main untouched", async () => {
		const of = await working("cart");
		const { h, made, branch } = of;
		const before = await look(h);
		assert.deepEqual([before.commit, before.onOrigin, before.pull], [made, "absent", { kind: "noPull" }]);
		await written(of);
		const plan = await planned(of);
		assert.deepEqual(
			[plan.push, plan.commit, plan.base, plan.commits, plan.files, plan.visibility, plan.forge.repository],
			["new", made, "main", 1, 1, "private", "acme/shop"],
		);
		await nothingSent(branch);
		const answer = await opened(of, plan.seal);
		assert.equal(answer.kind, "open", JSON.stringify(answer));
		assert.deepEqual(await draftsOf(of), [], "the pull request has it now");
		assert.equal(onOrigin(branch), made);
		const [pull] = (await forge.get()).pulls!;
		assert.deepEqual([pull!.title, pull!.body], [DRAFT.title, DRAFT.body], "as written, commas, line ends and @ too");
		await forge.set({ ...(await forge.get()), checks: ["success", "failure"] });
		const now = await look(h);
		assert.equal(now.onOrigin, "same");
		assert.equal("number" in now.pull && now.pull.state, "open");
		assert.deepEqual(now.checks, { passed: 1, failed: 1, pending: 0 });
		for (const path of await checked()) assert.match(path, new RegExp(`/commits/${of.made}/(check-runs|status)`));
		await forge.set({ ...(await forge.get()), checks: ["skipped", "neutral", "success"] });
		assert.deepEqual((await look(h)).checks, { passed: 1, failed: 0, pending: 0, skipped: 2 });
		await forge.set({ ...(await forge.get()), checks: ["skipped"] });
		assert.deepEqual((await look(h)).checks, { passed: 0, failed: 0, pending: 0, skipped: 1 });
		await forge.set({ ...(await forge.get()), checks: ["success", "failure"] });
		await look(h);
		assert.equal((await checked()).length, 2);
		assert.deepEqual(mainState(w.at.shop), main);
		assert.deepEqual(await blocked(of), ["nothingNew"]);
	});

	it("gets later commits, and never a second pull request", async () => {
		const of = await working("later");
		await written(of);
		await opened(of, (await planned(of)).seal);
		const next = await commit(of.folder, "later-2");
		assert.equal((await look(of.h)).onOrigin, "behind");
		const plan = await planned(of);
		assert.deepEqual([plan.push, plan.pull?.number], ["update", 1]);
		assert.equal((await opened(of, plan.seal)).kind, "open");
		assert.equal(onOrigin(of.branch), next);
		assert.equal((await forge.get()).pulls!.length, 1);
	});

	it("gets later commits, and a draft it was not opened with stays", async () => {
		const of = await working("kept-draft");
		const mine = { title: "Mine", body: "Written, looked through, not sent", base: "" };
		await written(of, mine);
		await planned(of);
		// Someone opens one on the forge, in other words.
		git(w.at.origin, "fetch", "--quiet", of.folder, `${of.branch}:refs/heads/${of.branch}`);
		await forge.set({ pulls: [pullOf(1, of.branch, of.made)] });
		const next = await commit(of.folder, "kept-draft-2");
		const plan = await planned(of);
		assert.deepEqual([plan.push, plan.pull?.number], ["update", 1]);
		assert.equal((await opened(of, plan.seal)).kind, "open");
		assert.equal(onOrigin(of.branch), next);
		assert.deepEqual(
			(await draftsOf(of)).map(({ title, body, by }) => [title, body, by]),
			[[mine.title, mine.body, "person"]],
		);
	});

	it("sends nothing once anything of the plan changed", async () => {
		const of = await working("changed");
		await written(of);
		const change = [
			() => commit(of.folder, "changed-2"),
			() => written(of, { ...DRAFT, body: "Another text" }),
			() => forge.set({ private: false }),
			() => writeFile(join(of.folder, "left-out"), "x"),
		];
		for (const make of change) {
			const { seal } = await planned(of);
			await make();
			assert.equal((await opened(of, seal)).kind, "changed");
		}
		assert.equal((await opened(of, "0".repeat(64))).kind, "changed");
		await nothingSent(of.branch);
	});

	it("is not forced over commits someone else pushed", async () => {
		const of = await working("diverged");
		const theirs = await pushElsewhere(w.at, of.branch, "theirs");
		await written(of);
		assert.deepEqual(await blocked(of), ["diverged"]);
		assert.equal((await look(of.h)).onOrigin, "diverged");
		assert.equal(onOrigin(of.branch), theirs);
	});

	it("is not forced over commits that arrive right before its own", async () => {
		const of = await working("race");
		await written(of);
		const plan = await planned(of);
		const theirs = git(w.at.origin, "commit-tree", "-m", "Theirs", "-p", "main", "main^{tree}");
		await forge.set({ race: { branch: of.branch, commit: theirs } });
		assert.equal((await opened(of, plan.seal)).kind, "notPushed");
		assert.equal(onOrigin(of.branch), theirs);
		assert.equal((await forge.get()).pulls, undefined);
	});

	it("says every reason why nothing can be sent", async () => {
		const h = await w.session();
		const folder = madeAt(await create(w, h.session));
		const { worktree, branch } = await look(h);
		const of = { h, folder, worktree, branch, made: "" };
		assert.deepEqual(await blocked(of), ["noTitle", "noCommits"]);
		await commit(folder, "reasons");
		for (const [draft, reasons] of [
			[{ ...DRAFT, base: "nowhere" }, ["badBase"]],
			[{ ...DRAFT, base: "--upload-pack=x" }, ["badBase"]],
			[{ ...DRAFT, base: branch }, ["sameBranch"]],
			[{ ...DRAFT, title: "two\nlines" }, ["noTitle"]],
		] as const) {
			await written(of, draft);
			assert.deepEqual(await blocked(of), reasons);
		}
		await written(of);
		await writeFile(join(folder, ".gitattributes"), "*.bin filter=lfs\n");
		git(folder, "add", ".gitattributes");
		git(folder, "commit", "--quiet", "-m", "LFS");
		assert.deepEqual(await blocked(of), ["lfs"]);
		await nothingSent(branch);
	});

	it("goes only to the one repository origin is read from, and to no address with a password", async () => {
		const of = await working("address");
		await written(of);
		const { shop } = w.at;
		try {
			for (const [url, reason] of [
				["git@github.com:other/shop.git", "pushElsewhere"],
				["ssh://git@github.com:2222/acme/shop.git", "pushElsewhere"],
				["https://ann:hunter2@github.com/acme/shop.git", "passwordInAddress"],
				["/somewhere/else.git", "noAddress"],
			] as const) {
				git(shop, "remote", "set-url", "--push", "origin", url);
				const answer = await previewed(of);
				assert.deepEqual(answer.kind === "blocked" && answer.blockers.map((each) => each.reason), [reason]);
				assert.doesNotMatch(JSON.stringify([answer, await look(of.h)]), /hunter2/);
			}
		} finally {
			git(shop, "config", "--unset-all", "remote.origin.pushurl");
		}
		await nothingSent(of.branch);
	});
});

describe("what did not surely work", () => {
	it("is not known, never `no pull request`", async () => {
		const of = await working("unknown");
		await written(of);
		for (const [fail, reason] of [
			[{ signIn: true }, "noSignIn"],
			[{ pulls: 404 }, "forgeRefused"],
			[{ pulls: 502 }, "unclear"],
			[{ pulls: "garbage" }, "unclear"],
		] as const) {
			await forge.set({ fail });
			const { pull } = await look(of.h);
			assert.deepEqual("reason" in pull && pull.reason, reason);
			assert.deepEqual(await blocked(of), [reason]);
		}
		await forge.set({});
		await forge.installed("gh", false);
		try {
			const { pull } = await look(of.h);
			assert.equal("reason" in pull, true, JSON.stringify(pull));
		} finally {
			await forge.installed("gh", true);
		}
		await forge.set({ fail: { ssh: true } });
		assert.equal((await look(of.h)).onOrigin, "unknown");
		assert.deepEqual(await blocked(of), ["originSilent"]);
		await nothingSent(of.branch);
	});

	it("says what a push or a create that failed left, and goes on from there once", async () => {
		const of = await working("halfway");
		await written(of);
		const { seal } = await planned(of);
		await forge.set({ fail: { push: true } });
		// The connection ended without a word from origin about the branch.
		const cut = await opened(of, seal);
		assert.deepEqual([cut.kind, "what" in cut && cut.what], ["unclear", "push"]);
		assert.equal(onOrigin(of.branch), "");
		await forge.set({ fail: { create: 422 } });
		const half = await opened(of, seal);
		assert.equal(half.kind, "notOpened", JSON.stringify(half));
		assert.equal(onOrigin(of.branch), of.made);
		await forge.set({ fail: { create: 502 } });
		const plan = await planned(of);
		assert.equal(plan.push, "none");
		const lost = await opened(of, plan.seal);
		assert.deepEqual([lost.kind, "what" in lost && lost.what], ["unclear", "pull"]);
		assert.deepEqual(await blocked(of), ["openingUnclear"]);
		await forgotten(of);
		// Its answer was lost, but it is there: found, not made again.
		await forge.set({ fail: { create: "lostAnswer" } });
		assert.equal((await opened(of, (await planned(of)).seal)).kind, "open");
		assert.equal((await forge.get()).pulls!.length, 1);
	});
});

describe("what is approved is what a person saw", () => {
	it("shows the whole description, and has no plan for a draft that was replaced since", async () => {
		const of = await working("seen");
		const propose = (body: string) =>
			call(of.h, "codemode", {
				code: `return await tools.domko__worktrees__drafts__propose(${JSON.stringify({ title: "Same", body })})`,
			});
		await propose("What the person sees");
		const seen = { title: "Same", body: "What the person sees", base: "" };
		await propose("What came since");
		assert.deepEqual(await previewed(of, seen), { kind: "changed" });
		const plan = await planned(of);
		assert.equal(plan.body, "What came since");
		await propose("And once more");
		assert.equal((await opened(of, plan.seal)).kind, "changed");
		await nothingSent(of.branch);
	});
});

describe("a pull request is open only when the forge has the very one", () => {
	const posts = async () => (await forge.calls()).filter((each) => each.includes("POST")).length;
	const keptDraft = async (of: Working) => assert.equal((await draftsOf(of))[0]?.title, DRAFT.title);

	it("not on another repository, branch, commit or base, nor a closed one, whatever it answers", async () => {
		const of = await working("mismatch");
		await written(of);
		const head = { sha: of.made, ref: of.branch, label: of.branch, repo: { full_name: "acme/shop" } };
		for (const [what, made] of Object.entries({
			"base repository": { base: { ref: "main", repo: { full_name: "acme/other" } } },
			"head repository": { head: { ...head, repo: { full_name: "mallory/shop" } } },
			"base branch": { base: { ref: "release", repo: { full_name: "acme/shop" } } },
			branch: { head: { ...head, ref: "x", label: "x" } },
			commit: { head: { ...head, sha: "1".repeat(40) } },
			state: { state: "closed" },
			number: { number: 0 },
		}))
			for (const fail of [{}, { create: "lostAnswer" }]) {
				await forge.set({ frozen: true, made, fail });
				const plan = await planned(of);
				const answer = await opened(of, plan.seal);
				assert.deepEqual([answer.kind, "what" in answer && answer.what], ["unclear", "pull"], what);
				assert.equal(await posts(), 1);
				await keptDraft(of);
				await opened(of, plan.seal);
				assert.equal(await posts(), 1, "never a second one");
				await forge.set({});
				await forgotten(of);
			}
	});

	it("looks again after the push, and opens none beside one that came meanwhile", async () => {
		const of = await working("meanwhile");
		await written(of);
		const { seal } = await planned(of);
		const { answer } = await amid(
			w.at.dir,
			"after",
			"push ",
			() => forge.set({ pulls: [pullOf(5, of.branch, of.made)] }),
			() => opened(of, seal),
		);
		assert.deepEqual([answer.kind, "pull" in answer && answer.pull.number], ["there", 5]);
		assert.equal(await posts(), 0);
		await keptDraft(of);
	});

	it("does not take someone else's for its own when its answer is lost", async () => {
		const of = await working("lost");
		await written(of);
		for (const made of [{ title: "Theirs" }, { body: "Theirs" }, { body: `${DRAFT.body}\n` }, { body: null }]) {
			await forge.set({ fail: { create: "lostAnswer" }, made });
			assert.equal((await opened(of, (await planned(of)).seal)).kind, "unclear", JSON.stringify(made));
			await keptDraft(of);
			await forge.set({});
			await forgotten(of);
		}
	});

	it("knows its own by every word when its answer is lost, also without a description", async () => {
		for (const [body, has] of [
			[DRAFT.body, DRAFT.body],
			["", null],
		] as const) {
			const of = await working(`found-${body === "" ? "bare" : "whole"}`);
			await written(of, { ...DRAFT, body });
			const { seal } = await planned(of);
			await forge.set({ fail: { create: "lostAnswer" }, made: { body: has } });
			assert.equal((await opened(of, seal)).kind, "open");
			assert.equal(await posts(), 1);
			assert.deepEqual(await draftsOf(of), []);
		}
	});

	it("opens none when it can't look after the push", async () => {
		const of = await working("silent");
		await written(of);
		const { seal } = await planned(of);
		const { answer } = await amid(
			w.at.dir,
			"after",
			"push ",
			() => forge.set({ fail: { pulls: 502 } }),
			() => opened(of, seal),
		);
		assert.equal(answer.kind, "notOpened");
		assert.equal(await posts(), 0);
		await keptDraft(of);
	});

	it("says new commits are in one only once it shows them", async () => {
		const of = await working("lag");
		await written(of);
		await opened(of, (await planned(of)).seal);
		const next = await commit(of.folder, "lag-2");
		const plan = await planned(of);
		await forge.set({ ...(await forge.get()), lag: 2 });
		const late = await opened(of, plan.seal);
		assert.equal(late.kind === "open" && late.pull.commit, next, JSON.stringify(late));
		await commit(of.folder, "lag-3");
		await forge.set({ ...(await forge.get()), frozen: true });
		const never = await opened(of, (await planned(of)).seal);
		assert.deepEqual([never.kind, "what" in never && never.what], ["unclear", "commits"]);
	});

	it("is asked of no repository that has another name now", async () => {
		const of = await working("moved");
		await written(of);
		await forge.set({ movedTo: "acme/new" });
		assert.deepEqual(await blocked(of), ["unclear"]);
		await nothingSent(of.branch);
	});
});

/** For a push that never gets to asking for one. */
const NO_OPENINGS: Openings = {
	of: async () => null,
	begin: async () => null,
	settle: async () => null,
	forget: async () => null,
};

describe("a push that ended without a word from origin", () => {
	it("is not known, never `not pushed`, though origin does not have it yet", async () => {
		const of = await working("timeout");
		let pushes = 0;
		const env = timingOut(of.folder, ([, command]) => {
			if (command === "push") pushes += 1;
			return command === "push";
		});
		const { h, folder: path, branch, worktree } = of;
		const own = { worktree, session: h.session, repository: w.at.shop, path, branch } as unknown as Worktree;
		const planned = await planOf(env, own, DRAFT, NO_OPENINGS, context);
		assert.equal(planned.kind, "plan");
		const { seal } = (planned as { plan: Plan }).plan;
		const { answer } = await send(env, own, DRAFT, seal, async () => {}, NO_OPENINGS, context);
		assert.deepEqual([answer.kind, "what" in answer && answer.what, pushes], ["unclear", "push", 1]);
		await nothingSent(branch);
	});
});

describe("the rights are asked for again right before", () => {
	it("the push, and the pull request", async () => {
		for (const [command, sent] of [
			["ls-remote git@", ""],
			["push ", "pushed"],
		] as const)
			for (const right of ["use", "configure"] as const) {
				const of = await working(`rights-${right}-${sent}`);
				await written(of);
				const bo = await helper(w, of.h);
				const { seal } = await planned(of);
				const open = (ctx: Ctx<PiRoamPrincipal>) => ctx.get(SessionLifecycle, { session: of.h.session });
				const asked = amid(
					w.at.dir,
					"after",
					command,
					() => bo.lose(right),
					() => w.as(async (ctx) => (await open(ctx)).open({ worktree: of.worktree, seal }, ctx), bo.who),
				);
				if (sent === "") {
					await assert.rejects(asked, right === "use" ? /not available|needs Use/ : /no Configure/);
					await nothingSent(of.branch);
				} else {
					assert.equal((await asked).answer.kind, "notOpened");
					assert.equal(onOrigin(of.branch), of.made);
					assert.equal((await forge.calls()).filter((each) => each.includes("POST")).length, 0);
				}
				assert.equal((await draftsOf(of))[0]?.title, DRAFT.title);
			}
	});
});

it("two addresses are one place only by host, port and repository", () => {
	const same = (a: string, b: string) => samePlace(addressOf(a)!, addressOf(b)!);
	const [short, web] = ["git@h.test:a/b.git", "https://h.test/A/b"];
	for (const other of ["ssh://git@h.test/a/b", "ssh://git@h.test:22/a/b.git", web, "https://h.test:443/a/b"])
		assert.equal(same(short, other), true, other);
	for (const other of ["ssh://git@h.test:2222/a/b", "https://h.test:8443/a/b", "git@x.test:a/b", "git@h.test:a/c"])
		assert.equal(same(short, other), false, other);
	assert.equal(same("ssh://git@h.test:2222/a/b", web), false, "whose server that is isn't known");
	assert.equal(same("ssh://git@h.test:2222/a/b", "ssh://git@h.test:2222/a/b"), true);
});

describe("a pull request on Forgejo", () => {
	const at = (url: string) => git(w.at.shop, "remote", "set-url", "origin", url);
	before(() => at("ssh://git@git.example.test:2222/acme/shop.git"));
	after(() => at("git@github.com:acme/shop.git"));

	it("is opened through tea's sign-in to that very host, also on a server that lists every one", async () => {
		const of = await working("forgejo");
		const other = {
			number: 7,
			state: "open",
			title: "Other",
			html_url: "",
			head: { sha: "1", ref: "x", label: "x", repo: { full_name: "acme/shop" } },
			base: { ref: "main", repo: { full_name: "acme/shop" } },
		};
		await forge.set({
			logins: [LOGIN, { ...LOGIN, name: "else", url: "https://else.test", ssh_host: "else.test" }],
			pulls: [other],
			ignoresHead: true,
		});
		await written(of);
		const plan = await planned(of);
		assert.deepEqual([plan.forge.kind, plan.forge.host], ["forgejo", "git.example.test"]);
		assert.equal(plan.to, "git.example.test:2222/acme/shop", "the port git sends to is shown");
		const answer = await opened(of, plan.seal);
		assert.equal(answer.kind === "open" && answer.pull.url, "https://git.example.test/acme/shop/pull/2");
		assert.equal((await forge.get()).pulls![1]!.body, DRAFT.body);
		assert.doesNotMatch(JSON.stringify([answer, await look(of.h)]), /not-to-be-shown/);
		const logins = (await forge.calls())
			.filter(([name, what]) => name === "tea" && what === "api")
			.map((each) => each[3]);
		assert.deepEqual([...new Set(logins)], ["home"]);
		assert.equal(
			(await forge.calls()).some(([name]) => name === "gh"),
			false,
		);
	});

	it("is not open, nor none, while the forge names its branch in two ways", async () => {
		const of = await working("two-names");
		await written(of);
		const head = { sha: of.made, ref: of.branch, label: of.branch, repo: { full_name: "acme/shop" } };
		const { label: _, ...unnamed } = head;
		// The last is one Forgejo has for a push to its `refs/for/`, from no branch at all.
		const others = [
			{ ...head, ref: "release" },
			{ ...head, label: "release" },
			unnamed,
			{ ...head, ref: "refs/pull/1/head" },
		];
		for (const other of others)
			for (const fail of [{}, { create: "lostAnswer" }]) {
				await forge.set({ logins: [LOGIN], frozen: true, made: { head: other }, fail });
				const answer = await opened(of, (await planned(of)).seal);
				assert.deepEqual(
					[answer.kind, "what" in answer && answer.what],
					["unclear", "pull"],
					JSON.stringify(other),
				);
				assert.equal((await draftsOf(of))[0]?.title, DRAFT.title);
				// And no second one beside it.
				assert.deepEqual(await blocked(of), ["unclear"]);
				await forge.set({ logins: [LOGIN] });
				await forgotten(of);
			}
		await forge.set({
			logins: [LOGIN],
			pulls: [pullOf(1, "x", of.made, { head: { ...head, ref: "y", label: "x" } })],
		});
		assert.equal((await previewed(of)).kind, "plan", "one that names it in neither is another's");
	});

	it("that was closed is known by its label once its branch is gone", async () => {
		const of = await working("gone-branch");
		const gone = (ref: string) => ({ sha: of.made, ref, label: of.branch, repo: { full_name: "acme/shop" } });
		const closed = (ref: string) =>
			forge.set({ logins: [LOGIN], pulls: [pullOf(3, of.branch, of.made, { state: "closed", head: gone(ref) })] });
		await closed("refs/pull/3/head");
		const { pull } = await look(of.h);
		assert.deepEqual("number" in pull && [pull.number, pull.state], [3, "closed"]);
		await closed("refs/pull/4/head");
		const other = (await look(of.h)).pull;
		assert.equal("kind" in other && other.kind, "unknown", "another one's");
	});

	it("has its checks asked of its own commit", async () => {
		const of = await working("their-checks");
		const theirs = "c".repeat(40);
		const set = (sha: unknown) => {
			const pull = pullOf(1, of.branch, of.made);
			return forge.set({
				logins: [LOGIN],
				pulls: [{ ...pull, head: { ...pull.head, sha } }],
				frozen: true,
				checks: ["success"],
			});
		};
		await set(theirs);
		const now = await look(of.h);
		assert.deepEqual("number" in now.pull && now.pull.commit, theirs);
		assert.deepEqual(await checked(), [`repos/acme/shop/commits/${theirs}/status?limit=100`]);
		for (const none of ["", null, undefined, "c".repeat(39), `${theirs}/../main`]) {
			await set(none);
			const { pull, checks } = await look(of.h);
			assert.deepEqual(["reason" in pull && pull.reason, checks], ["unclear", null], `${none}`);
			assert.deepEqual(await checked(), []);
		}
	});

	it("over ssh's own port needs a sign-in that names that one, or none", async () => {
		const of = await working("usual-port");
		await written(of);
		git(w.at.shop, "remote", "set-url", "origin", "git@git.example.test:acme/shop.git");
		try {
			for (const [ssh_host, answer] of [
				["git.example.test", "plan"],
				["git.example.test:22", "plan"],
				["", "plan"],
				["git.example.test:2222", "blocked"],
				["ssh.example.test", "blocked"],
				["git.example.test:x", "blocked"],
			] as const) {
				await forge.set({ logins: [{ ...LOGIN, ssh_host }] });
				assert.equal((await previewed(of)).kind, answer, ssh_host);
			}
		} finally {
			git(w.at.shop, "remote", "set-url", "origin", "ssh://git@git.example.test:2222/acme/shop.git");
		}
	});

	it("is not known without a sign-in to that host, or with two", async () => {
		const of = await working("no-login");
		await written(of);
		for (const [logins, reason] of [
			[[], "otherHost"],
			[[{ ...LOGIN, url: "https://else.test", ssh_host: "else.test" }], "otherHost"],
			[[{ ...LOGIN, ssh_host: "git.example.test:22" }], "otherHost"],
			// As `tea logins add` writes it: the web page's port says nothing of whose ssh git asks.
			[[{ ...LOGIN, url: "http://git.example.test:3000", ssh_host: "git.example.test:3000" }], "otherHost"],
			[[{ ...LOGIN, url: "https://git.example.test:3000", ssh_host: "ssh.example.test:3000" }], "otherHost"],
			[[{ ...LOGIN, url: "https://git.example.test:3000", ssh_host: "git.example.test:22" }], "otherHost"],
			// No port is ssh's own, the page's host is not another one's, and what can't be read is none.
			[[{ ...LOGIN, ssh_host: "git.example.test" }], "otherHost"],
			[[{ ...LOGIN, ssh_host: "" }], "otherHost"],
			[[{ ...LOGIN, ssh_host: undefined }], "otherHost"],
			[[{ ...LOGIN, ssh_host: "ssh.example.test:2222" }], "otherHost"],
			[[{ ...LOGIN, ssh_host: "git.example.test:2222:2222" }], "otherHost"],
			[[LOGIN, { ...LOGIN, name: "second" }], "manySignIns"],
		] as const) {
			await forge.set({ logins });
			assert.deepEqual(await blocked(of), [reason]);
		}
		assert.equal(
			(await forge.calls()).some(([name, what]) => name === "tea" && what === "api"),
			false,
		);
	});
});

describe("two writes of one draft", () => {
	/** Runs `first` and, while it waits for where its session works, `second`; then lets `first` go on, or fail there with `lost`. */
	async function overtaken(first: () => Promise<unknown>, second: () => Promise<unknown>, lost?: string) {
		const { host } = w.t;
		const root = host.root;
		const [met, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
		let calls = 0;
		// The server's first look is for the person's rights, its second for the place.
		host.root = (async (...args: Parameters<typeof root>) => {
			calls += 1;
			if (calls === 2) {
				met.resolve();
				await go.promise;
				if (lost !== undefined) throw new Error(lost);
			}
			return root.apply(host, args);
		}) as typeof root;
		try {
			const one = first();
			await met.promise;
			let over = false;
			const two = second().finally(() => {
				over = true;
			});
			// Long enough for one that does not wait to be done.
			await Promise.race([two, new Promise((next) => setTimeout(next, 500))]);
			assert.equal(over, false, "the second one waits");
			go.resolve();
			await Promise.all([lost === undefined ? one : assert.rejects(one, new RegExp(lost)), two]);
		} finally {
			go.resolve();
			host.root = root;
		}
	}
	const LATER = { title: "Later", body: "Typed since", base: "" };

	it("a discard that takes long does not take away what was saved after it", async () => {
		const of = await working("discard-late");
		await written(of);
		await overtaken(
			() => written(of, NONE),
			() => written(of, LATER),
		);
		assert.deepEqual(
			(await draftsOf(of)).map(({ title, body }) => [title, body]),
			[[LATER.title, LATER.body]],
		);
	});

	it("a save that takes long does not bring back what was discarded after it", async () => {
		const of = await working("save-late");
		await overtaken(
			() => written(of),
			() => written(of, NONE),
		);
		assert.deepEqual(await draftsOf(of), []);
	});

	it("one that fails holds up none of the same draft, neither one that waited for it nor a later one", async () => {
		const of = await working("failed-first");
		await overtaken(
			() => written(of),
			() => written(of, LATER),
			"the machine went away",
		);
		assert.equal((await draftsOf(of))[0]?.title, LATER.title);
		await written(of);
		assert.equal((await draftsOf(of))[0]?.title, DRAFT.title);
	});
});

describe("an agent", () => {
	const propose = (h: TestHarness, draft: Record<string, unknown>) =>
		call(h, "codemode", {
			code: `return await tools.domko__worktrees__drafts__propose(${JSON.stringify(draft)})`,
		});

	it("drafts, in place of its own draft but never of a person's, and sends nothing", async () => {
		const of = await working("agent");
		const drafts = () => draftsOf(of);
		assert.match((await propose(of.h, { title: "One", body: "Text" })).text, /true/);
		assert.match((await propose(of.h, { title: "Two", body: "Text" })).text, /true/);
		assert.deepEqual(
			(await drafts()).map(({ title, by }) => [title, by]),
			[["Two", "agent"]],
		);
		await written(of);
		assert.match((await propose(of.h, { title: "Three", body: "Text" })).text, /theirs stays/);
		assert.deepEqual(
			(await drafts()).map(({ title, by }) => [title, by]),
			[[DRAFT.title, "person"]],
		);
		await written(of, { title: "", body: "", base: "" });
		assert.deepEqual(await drafts(), []);
		await nothingSent(of.branch);
	});

	it("has no draft outside a worktree of its session", async () => {
		assert.match((await propose(await w.session(), { title: "One", body: "" })).text, /no worktree/);
		const of = await working("no-longer");
		git(w.at.shop, "worktree", "unlock", of.folder);
		git(w.at.shop, "worktree", "remove", of.folder);
		assert.match((await propose(of.h, { title: "One", body: "" })).text, /no worktree/, "its row stays, it is gone");
	});
});
