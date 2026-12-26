// That a pull request is asked for once: on a real server, restarted, with real git and a forge (`forges.mjs`) whose list
// is behind or whose answer got lost. The stand-in takes every asking, a second one too, and each is counted.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	epochNow,
	type PiRoamPrincipal,
	type Reference,
} from "@earendil-works/pi-roam/v1";
import type { PagePerson, TestHarness, TestServer } from "@earendil-works/pi-roam/v1/testing";
import type { Worktree, WorktreeId } from "../contract.ts";
import { type BranchNow, type OpenAnswer, type Plan, SessionLifecycle } from "../lifecycle-contract.ts";
import { OpeningStore } from "../openings.ts";
import { type Openings, planOf, send as sendOf } from "../pull-request.ts";
import { amid, ending } from "./between.ts";
import { type ForgeState, type ForgeWorld, forgeWorld, pullOf } from "./forge-world.ts";
import { commit } from "./repositories.ts";
import { helper } from "./rights.ts";
import { call, create, madeAt, type World, world } from "./world.ts";

let w: World;
let forge: ForgeWorld;
/** The server as it runs now. */
let t: TestServer;
/** Each asking for a pull request, whatever came of it; not forgotten when the forge is set anew. */
let asked: number;
let open: TestHarness[];
beforeEach(async () => {
	w = await world();
	forge = await forgeWorld(w.at);
	[t, asked, open] = [w.t, 0, []];
});
afterEach(async () => {
	if (t !== w.t) await t.close(context);
	await w.close();
});

const count = async () => {
	asked += (await forge.calls()).filter((each) => each.includes("POST")).length;
	await forge.set(await forge.get());
	return asked;
};
/** The forge with `more` changed; what was asked of it stays counted. */
const change = async (more: ForgeState) => {
	await count();
	await forge.set({ ...(await forge.get()), ...more });
};
const restart = async () => {
	for (const h of open.splice(0)) await h.close(context);
	t = await t.restart(context);
};

type Lifecycle = Reference<typeof SessionLifecycle>;
type Working = { readonly session: TestHarness["session"]; readonly worktree: WorktreeId; readonly branch: string };
const act = async <T>(
	{ session }: Pick<Working, "session">,
	what: (held: Lifecycle, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	who: PagePerson = w.owner,
): Promise<T> =>
	(await t.client(who, context)).root(async (ctx) => what(await ctx.get(SessionLifecycle, { session }), ctx), context);

const WORDS = { title: "Add a cart", body: "Why", base: "" };
const look = async (of: Pick<Working, "session">): Promise<BranchNow> => {
	const now = await act(of, (held, ctx) => held.look({}, ctx));
	assert.ok(now.kind === "branch");
	return now;
};
const write = (of: Working) => act(of, (held, ctx) => held.draft({ ...WORDS, worktree: of.worktree }, ctx));
const preview = (of: Working, words = WORDS) =>
	act(of, (held, ctx) => held.preview({ ...words, worktree: of.worktree }, ctx));
const plan = async (of: Working): Promise<Plan> => {
	const answer = await preview(of);
	assert.ok(answer.kind === "plan", JSON.stringify(answer));
	return answer.plan;
};
const send = (of: Working, seal: string): Promise<OpenAnswer> =>
	act(of, (held, ctx) => held.open({ worktree: of.worktree, seal }, ctx));
const giveUp = (of: Working, opening: string, who?: PagePerson) =>
	act(of, (held, ctx) => held.giveUp({ worktree: of.worktree, opening }, ctx), who);

/** A session in a worktree with one commit and a person's draft. */
async function working(name: string): Promise<Working & { readonly h: TestHarness; readonly folder: string }> {
	const h = await w.session();
	open.push(h);
	const folder = madeAt(await create(w, h.session));
	await commit(folder, name);
	const { worktree, branch } = await look(h);
	const of = { h, folder, session: h.session, worktree, branch };
	await write(of);
	return of;
}

/** That nothing can be sent from `of` now, with a kept draft, by an earlier yes too; why, and the opening it waits for. */
async function held(of: Working, seal: string, expected: number): Promise<string> {
	await write(of);
	const { pull } = await look(of);
	assert.ok("expected" in pull, JSON.stringify(pull));
	assert.equal(pull.expected, expected);
	const why = expected === 0 ? "openingUnclear" : "openingUnseen";
	const before = await count();
	for (const answer of [await preview(of), await send(of, seal)])
		assert.deepEqual(answer.kind === "blocked" && answer.blockers.map(({ reason }) => reason), [why]);
	assert.equal(await count(), before);
	return pull.opening;
}

const PLACE = "github.com/acme/shop";
/** The openings as `SessionLifecycle` hands them to what sends for `of`. */
const through = (store: Reference<typeof OpeningStore>, of: Working, ctx: Ctx): Openings => {
	const { worktree, session, branch } = of;
	const key = { place: PLACE, branch };
	return {
		of: () => store.of(key, ctx),
		begin: (_, { base, commit: at }, after, seen) =>
			store.begin({ ...key, base, commit: at, worktree, session, at: epochNow(), after, seen }, ctx),
		settle: (_, __, id, number) => store.settle({ ...key, id, number }, ctx),
		forget: (_, __, id, last) => store.forget({ ...key, id, last }, ctx),
	};
};

/** That the yes `seal` opens nothing any more, with the same words and the same commits, though a new one would. */
async function usedUp(of: Working, seal: string): Promise<void> {
	const before = await count();
	assert.equal((await send(of, seal)).kind, "changed");
	assert.equal(await count(), before, "one yes, one asking");
	assert.notEqual((await plan(of)).seal, seal);
}

/** The opening of `of` as one that was asked for long ago. */
const age = (of: Working, id: string) =>
	t.host.root(async (ctx) => {
		const store = await ctx.get(OpeningStore, {});
		const key = { place: PLACE, branch: of.branch };
		const row = await store.of(key, ctx);
		assert.equal(row?.id, id);
		await store.settle({ ...key, id, number: 0 }, ctx);
		const { base, commit: at, worktree, session, last } = row!;
		const old = { base, commit: at, worktree, session, at: (epochNow() - 180_000) as typeof row.at };
		return (await store.begin({ ...key, ...old, after: id, seen: last }, ctx))!;
	}, context);

describe("a pull request is asked for once", () => {
	it("while the forge does not show the one it made: kept drafts, an agent's, an earlier yes, a restart", async () => {
		const of = await working("behind");
		const { seal } = await plan(of);
		await change({ unlisted: 1000, unseen: true });
		const answer = await send(of, seal);
		assert.ok(answer.kind === "open", JSON.stringify(answer));
		const id = await held(of, seal, 1);
		await act(of, (it, ctx) => it.draft({ title: "", body: "", base: "", worktree: of.worktree }, ctx));
		await call(of.h, "codemode", {
			code: 'return await tools.domko__worktrees__drafts__propose({ title: "Again", body: "" })',
		});
		const agents = await preview(of, { title: "Again", body: "", base: "" });
		assert.deepEqual(agents.kind === "blocked" && agents.blockers, [{ reason: "openingUnseen", detail: "#1" }]);
		await restart();
		assert.equal(await held(of, seal, 1), id, "the same after a restart");
		assert.equal(await giveUp(of, id), "tooSoon");
		await held(of, seal, 1);
		await change({ unlisted: 0, unseen: false });
		const { pull } = await look(of);
		assert.deepEqual("number" in pull && [pull.number, pull.state], [1, "open"]);
		assert.deepEqual((await preview(of)).kind === "blocked" && (await preview(of)), {
			kind: "blocked",
			blockers: [{ reason: "nothingNew", detail: "#1" }],
		});
		assert.equal(await count(), 1);
	});

	it("and asked for by its number it is shown at once, though the list is behind", async () => {
		const of = await working("numbered");
		const { seal } = await plan(of);
		await change({ unlisted: 1000 });
		assert.equal((await send(of, seal)).kind, "open");
		await restart();
		const { pull, checks } = await look(of);
		assert.deepEqual("number" in pull && [pull.number, pull.state], [1, "open"]);
		assert.deepEqual(checks, { passed: 0, failed: 0, pending: 0 });
		await change({ fail: { pull: 502 } });
		const silent = (await look(of)).pull;
		assert.equal("reason" in silent && silent.reason, "unclear", "no answer is not `not there`");
		assert.equal((await send(of, seal)).kind, "blocked");
		assert.equal(await count(), 1);
	});

	it("when its answer got lost, after a restart too, until the list shows it", async () => {
		const of = await working("lost");
		const { seal } = await plan(of);
		await change({ unlisted: 1000, unseen: true, fail: { create: "lostAnswer" } });
		const answer = await send(of, seal);
		assert.deepEqual([answer.kind, "what" in answer && answer.what], ["unclear", "pull"]);
		const id = await held(of, seal, 0);
		await restart();
		assert.equal(await held(of, seal, 0), id);
		await change({ fail: {}, unlisted: 0 });
		const { pull } = await look(of);
		assert.deepEqual("number" in pull && pull.number, 1);
		await change({ unlisted: 1000 });
		await held(of, seal, 1);
		assert.equal(await count(), 1);
	});

	it("also when the server ended right after it was written down, whatever became of it", async () => {
		const of = await working("cut");
		const { seal } = await plan(of);
		await t.host.root(async (ctx) => {
			const store = await ctx.get(OpeningStore, {});
			const { worktree, session, branch } = of;
			const now = { base: "main", commit: "", worktree, session, at: epochNow(), after: "", seen: 0 };
			await store.begin({ place: PLACE, branch, ...now }, ctx);
		}, context);
		await restart();
		await held(of, seal, 0);
		assert.equal(await count(), 0);
	});

	it("when the forge ran out of patience", async () => {
		const of = await working("patience");
		await change({ fail: { create: 408 } });
		const { seal } = await plan(of);
		assert.equal((await send(of, seal)).kind, "unclear");
		await held(of, seal, 0);
		assert.equal(await count(), 1);
	});

	it("while its list lacks it but has a newer one that is closed", async () => {
		const of = await working("out-of-order");
		const { seal } = await plan(of);
		assert.equal((await send(of, seal)).kind, "open");
		const [first] = (await forge.get()).pulls!;
		const elsewhere = { ref: "release", repo: { full_name: "acme/shop" } };
		const newer = { ...pullOf(2, of.branch, "0".repeat(40)), state: "closed", base: elsewhere };
		await change({ pulls: [newer, first!], unlisted: 1000, unseen: true });
		await held(of, seal, 1);
		await change({ unseen: false });
		const { pull } = await look(of);
		assert.deepEqual("number" in pull && [pull.number, pull.state], [1, "open"], "asked for by its number");
		assert.equal((await send(of, seal)).kind, "blocked");
		assert.equal(await count(), 1);
	});

	it("when what was found on looking again is on no list later", async () => {
		const own = await working("found-again");
		const { seal } = await plan(own);
		await change({ fail: { create: "lostAnswer" } });
		assert.equal((await send(own, seal)).kind, "open", "by its words");
		await change({ fail: {}, unlisted: 1000, unseen: true });
		await held(own, seal, 1);
		// Refused, for there is one: on the list only after both looks before the asking.
		const of = await working("found-theirs");
		const yes = (await plan(of)).seal;
		const theirs = pullOf(5, of.branch, (await look(of)).commit);
		await change({ fail: { create: 422 }, pulls: [theirs], unlisted: 2, unseen: false });
		const there = await send(of, yes);
		assert.deepEqual([there.kind, "pull" in there && there.pull.number], ["there", 5]);
		await change({ fail: {}, unlisted: 1000, unseen: true });
		await held(of, yes, 5);
		assert.equal(await count(), 2);
	});

	it("when the answer is about another one", async () => {
		const of = await working("about-another");
		await change({ pulls: [{ ...pullOf(1, of.branch, "0".repeat(40)), state: "closed" }] });
		const { seal } = await plan(of);
		await change({ unlisted: 1000, made: { number: 1, state: "closed" } });
		assert.equal((await send(of, seal)).kind, "unclear");
		await held(of, seal, 0);
		assert.equal(await count(), 1);
	});

	it("when the machine is lost: said is what is known by then", async () => {
		const isPost = (argv: readonly string[]) => argv.includes("POST");
		for (const [name, state, isLost, kind, pending] of [
			["lost-asking", {}, isPost, "unclear", true],
			["lost-before", {}, (_: readonly string[], pushed: boolean) => pushed, "notOpened", false],
			// The forge did answer, and the machine is lost while its list is read.
			["lost-after-another", { made: { state: "closed" } }, undefined, "unclear", true],
			["lost-after-refusal", { fail: { create: 422 } }, undefined, "notOpened", false],
		] as const) {
			const of = await working(name);
			await change({ made: {}, fail: {}, ...state });
			let pushed = false;
			let posted = false;
			const env = ending(
				of.folder,
				(argv) => {
					if (argv[0] === "gh" && (isLost === undefined ? posted : isLost(argv, pushed))) return true;
					pushed ||= argv.includes("push");
					posted ||= isPost(argv);
					return false;
				},
				async () => ({ ok: false, error: { code: "unknown", message: "gone" } }),
			);
			const { session, folder: path, branch, worktree } = of;
			const own = { worktree, session, repository: w.at.shop, path, branch } as unknown as Worktree;
			await t.host.root(async (ctx) => {
				const store = await ctx.get(OpeningStore, {});
				const openings = through(store, of, ctx);
				const planned = await planOf(env, own, WORDS, openings, context);
				assert.ok(planned.kind === "plan", JSON.stringify(planned));
				const { answer } = await sendOf(env, own, WORDS, planned.plan.seal, async () => {}, openings, context);
				assert.equal(pushed, true);
				assert.equal(answer.kind, kind, JSON.stringify(answer));
				assert.equal((await store.of({ place: PLACE, branch }, ctx))?.pending ?? false, pending, name);
			}, context);
		}
		assert.equal(await count(), 2);
	});

	it("when another session, in another clone, writes its own down right before", async () => {
		const of = await working("other-clone");
		const { session, folder: path, branch, worktree } = of;
		const own = { worktree, session, repository: w.at.shop, path, branch } as unknown as Worktree;
		const env = ending(
			path,
			() => false,
			async () => undefined,
		);
		await t.host.root(async (ctx) => {
			const openings = through(await ctx.get(OpeningStore, {}), of, ctx);
			// The other one is still to show, or was refused by then: this yes was given before it either way.
			for (const isSettled of [false, true]) {
				const late: Openings = {
					...openings,
					begin: async (reached, plan, after, seen) => {
						const id =
							(await openings.of(reached, branch))?.id ?? (await openings.begin(reached, plan, after, seen));
						if (isSettled) await openings.settle(reached, branch, id!, 0);
						return openings.begin(reached, plan, after, seen);
					},
					of: async () => null,
				};
				const planned = await planOf(env, own, WORDS, late, context);
				assert.ok(planned.kind === "plan", JSON.stringify(planned));
				const { answer } = await sendOf(env, own, WORDS, planned.plan.seal, async () => {}, late, context);
				assert.equal(answer.kind, "notOpened", JSON.stringify(answer));
			}
		}, context);
		assert.equal(await count(), 0);
	});

	it("when two ask at the same time", async () => {
		const of = await working("both");
		const { seal } = await plan(of);
		await change({ unlisted: 1000, unseen: true });
		const kinds = (await Promise.all([send(of, seal), send(of, seal)])).map(({ kind }) => kind);
		assert.deepEqual(kinds.sort(), ["blocked", "open"]);
		assert.equal(await count(), 1);
		const key = { place: "h/a/b", branch: "x" };
		const row = { ...key, base: "main", commit: "", worktree: of.worktree, session: of.session, at: epochNow() };
		await t.host.root(async (ctx) => {
			const store = await ctx.get(OpeningStore, {});
			const ids = await Promise.all([1, 2, 3].map(() => store.begin({ ...row, after: "", seen: 0 }, ctx)));
			const [id] = ids.filter((each) => each !== null);
			assert.equal(ids.filter((each) => each !== null).length, 1);
			assert.equal(await store.begin({ ...row, after: id!, seen: 9 }, ctx), null, "nor by a yes that knows of it");
			await store.settle({ ...key, id: "another", number: 9 }, ctx);
			assert.equal((await store.of(key, ctx))?.pending, true, "another one's end is not its own");
			await store.settle({ ...key, id: id!, number: 4 }, ctx);
			assert.equal(await store.begin({ ...row, after: id!, seen: 3 }, ctx), null, "by a list that is behind");
			assert.notEqual(
				await store.begin({ ...row, branch: "y", after: "", seen: 0 }, ctx),
				null,
				"of another branch",
			);
			assert.equal(await store.begin({ ...row, after: "", seen: 4 }, ctx), null, "by a yes from before it");
			const next = await store.begin({ ...row, after: id!, seen: 4 }, ctx);
			assert.notEqual(next, null);
			await store.forget({ ...key, id: next!, last: 4 }, ctx);
			const kept = await store.of(key, ctx);
			assert.deepEqual([kept?.last, kept?.pending], [4, true], "a pending one is not forgotten");
			await store.settle({ ...key, id: next!, number: 5 }, ctx);
			await store.settle({ ...key, id: next!, number: 0 }, ctx);
			await store.forget({ ...key, id: next!, last: 4 }, ctx);
			assert.equal((await store.of(key, ctx))?.last, 5, "nor is a number that came meanwhile");
			await store.forget({ ...key, id: next!, last: 5 }, ctx);
			const left = await store.of(key, ctx);
			assert.deepEqual([left?.id, left?.last, left?.pending], [next, 0, false], "its id stays");
		}, context);
	});
});

describe("another one is asked for", () => {
	it("once the forge refused, or shows the first one closed; and not when a list then forgets that", async () => {
		const of = await working("next");
		await change({ fail: { create: 422 } });
		const refused = (await plan(of)).seal;
		assert.equal((await send(of, refused)).kind, "notOpened");
		await usedUp(of, refused);
		assert.ok("kind" in (await look(of)).pull, "none, as it is known");
		await change({ fail: {} });
		await usedUp(of, refused);
		const yes = (await plan(of)).seal;
		assert.equal((await send(of, yes)).kind, "open");
		const [first] = (await forge.get()).pulls!;
		await write(of);
		await change({ pulls: [{ ...first!, state: "closed" }] });
		await usedUp(of, yes);
		const { seal } = await plan(of);
		const second = await send(of, seal);
		assert.deepEqual("pull" in second && second.pull.number, 2, JSON.stringify(second));
		await change({ unlisted: 1000, unseen: true });
		await held(of, seal, 2);
		assert.equal(await count(), 3);
	});

	it("once a person looked and says there is none: not at once, not of another opening, not without the rights", async () => {
		const of = await working("given-up");
		await change({ fail: { create: 502 } });
		const { seal } = await plan(of);
		assert.equal((await send(of, seal)).kind, "unclear");
		const first = await held(of, seal, 0);
		assert.equal(await giveUp(of, first), "tooSoon");
		const id = await age(of, first);
		assert.equal(await giveUp(of, first), "changed");
		await change({ fail: { pulls: 502 } });
		assert.equal(await giveUp(of, id), "unknown", "the forge can't be asked");
		await change({ fail: {} });
		const { who, lose } = await helper(w, of.h);
		await lose("configure");
		await assert.rejects(giveUp(of, id, who), /Configure/);
		const other = await helper(w, of.h);
		const meanwhile = amid(
			w.at.dir,
			"after",
			"remote get-url --push",
			() => other.lose("configure"),
			() => giveUp(of, id, other.who),
		);
		await assert.rejects(meanwhile, /Configure/, "taken back while the forge is asked");
		assert.equal(await held(of, seal, 0), id);
		assert.equal(await count(), 1);
		assert.equal(await giveUp(of, id), "givenUp");
		assert.equal(await count(), 1, "that asks for none");
		await write(of);
		await usedUp(of, seal);
		await restart();
		await usedUp(of, seal);
		assert.equal((await send(of, (await plan(of)).seal)).kind, "open");
		assert.equal(await count(), 2);
	});

	it("once a person says that the one the forge named is not there either", async () => {
		const of = await working("named");
		const { seal } = await plan(of);
		await change({ unlisted: 1000, unseen: true });
		assert.equal((await send(of, seal)).kind, "open");
		const id = await age(of, await held(of, seal, 1));
		await t.host.root(async (ctx) => {
			const store = await ctx.get(OpeningStore, {});
			await store.settle({ place: PLACE, branch: of.branch, id, number: 1 }, ctx);
		}, context);
		assert.equal(await giveUp(of, id), "givenUp");
		assert.equal((await preview(of)).kind, "plan");
		assert.equal(await count(), 1);
	});

	it("not because another one came and went while it is still to show", async () => {
		const of = await working("came-and-went");
		await change({ fail: { create: 502 } });
		const { seal } = await plan(of);
		await send(of, seal);
		const { commit: at } = await look(of);
		await change({ fail: {}, pulls: [{ ...pullOf(3, of.branch, "0".repeat(40)), state: "closed" }] });
		await held(of, seal, 0);
		await change({ pulls: [{ ...pullOf(4, of.branch, at), state: "closed" }] });
		const { pull } = await look(of);
		assert.deepEqual("number" in pull && [pull.number, pull.state], [4, "closed"], "its own, closed");
		assert.equal(await count(), 1);
	});

	it("and one that showed up meanwhile is found, not given up", async () => {
		const of = await working("came");
		await change({ fail: { create: 502 } });
		const { seal } = await plan(of);
		await send(of, seal);
		const id = await age(of, await held(of, seal, 0));
		await change({ fail: {}, pulls: [pullOf(7, of.branch, (await look(of)).commit)] });
		assert.equal(await giveUp(of, id), "settled");
		const { pull } = await look(of);
		assert.deepEqual("number" in pull && pull.number, 7);
		assert.equal(await count(), 1);
	});
});
