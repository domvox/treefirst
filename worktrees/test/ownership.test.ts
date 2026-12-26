// One worktree, one session: on a real server, two sessions after the same branch, where the first one's Attach failed,
// its worktree was removed and made again by another session or by hand, or both ask at once. Whoever git made it for
// has it; the other is refused and its agents stay blocked.

import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { MakeAnswer } from "../contract.ts";
import { WorktreeStore } from "../store.ts";
import { claimOf } from "../worktree-git.ts";
import { git, mainState } from "./repositories.ts";
import { assertBlocked, attach, call, create, madeAt, move, type World, world } from "./world.ts";

let w: World;
let main: readonly string[];
before(async () => {
	w = await world();
	main = mainState(w.at.shop);
});
after(() => w?.close());
afterEach(() => assert.deepEqual(mainState(w.at.shop), main, "the main checkout is untouched"));

type Session = Awaited<ReturnType<World["session"]>>;
const reasonOf = (answer: MakeAnswer) => (answer.kind === "refused" ? answer.reason : `made ${answer.worktree.path}`);

/** That `h` writes in `folder`, and `other` nowhere, also when it is moved into `folder`. */
async function only(h: Session, other: Session, folder: string): Promise<void> {
	const wrote = await call(h, "bash", { command: "echo mine > marker; pwd -P" });
	assert.equal(wrote.text.trim().split("\n").at(-1), folder, wrote.text);
	await move(w, other, folder);
	assertBlocked(await call(other, "bash", { command: "echo other > marker" }), /./);
	assertBlocked(await call(other, "write", { path: "marker", content: "other" }), /./);
	assert.equal((await readFile(join(folder, "marker"), "utf8")).trim(), "mine");
}

/** Takes the worktree at `folder` away by hand, as the README says, its branch kept. */
function removeByHand(repository: string, folder: string): void {
	git(repository, "worktree", "remove", "--force", "--force", folder);
}

describe("a branch two sessions want", () => {
	it("is the second's when the first one's Attach failed; the first one's retry gets nothing", async () => {
		const shop = join(w.at.dir, "failing");
		git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
		git(shop, "branch", "feature/cart", "main");
		const [a, b] = [await w.session(shop), await w.session(shop)];
		// A filter that fails, as Git LFS without its server: git starts the worktree and takes it back.
		await writeFile(join(shop, ".git", "info", "attributes"), "readme filter=broken\n");
		git(shop, "config", "filter.broken.smudge", "false");
		git(shop, "config", "filter.broken.required", "true");
		assert.equal(reasonOf(await attach(w, a.session, "feature/cart")), "failed");
		await rm(join(shop, ".git", "info", "attributes"));
		const folder = madeAt(await attach(w, b.session, "feature/cart"));
		assert.equal(reasonOf(await attach(w, a.session, "feature/cart")), "checkedOut");
		await only(b, a, folder);
		assert.equal(reasonOf(await attach(w, a.session, "feature/cart")), "checkedOut", "asked from inside it, too");
	});

	it("is the second's once the first one's worktree was removed and it attached the branch", async () => {
		git(w.at.shop, "branch", "feature/moved-on", "main");
		const [a, b] = [await w.session(), await w.session()];
		const folder = madeAt(await attach(w, a.session, "feature/moved-on"));
		removeByHand(w.at.shop, folder);
		assert.equal(madeAt(await attach(w, b.session, "feature/moved-on")), folder);
		assertBlocked(await call(a, "bash", { command: "echo other > marker" }), /./);
		assert.equal(reasonOf(await attach(w, a.session, "feature/moved-on")), "checkedOut");
		await only(b, a, folder);
	});

	it("is one session's when both ask at once", async () => {
		git(w.at.shop, "branch", "feature/race", "main");
		const [a, b] = [await w.session(), await w.session()];
		const answers = await Promise.all([a, b].map((h) => attach(w, h.session, "feature/race")));
		assert.deepEqual(answers.map(({ kind }) => kind).sort(), ["made", "refused"]);
		const [winner, loser] = answers[0]!.kind === "made" ? [a, b] : [b, a];
		await only(winner, loser, madeAt(answers.find(({ kind }) => kind === "made")!));
	});
});

describe("two repositories whose worktrees' folders are links to one", () => {
	/** Repositories `<name>-1` and `<name>-2`, each with branch `feature/cart`, their worktrees all in `<name>-both`. */
	async function pair(name: string): Promise<readonly [string, string]> {
		const both = join(w.at.dir, `${name}-both`);
		await mkdir(both);
		const [one, two] = [1, 2].map((each) => join(w.at.dir, `${name}-${each}`)) as [string, string];
		for (const shop of [one, two]) {
			git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
			git(shop, "branch", "feature/cart", "main");
			await symlink(both, `${shop}.worktrees`);
		}
		return [one, two];
	}

	/** Session `h`'s worktree as an earlier version made it there, through the link. */
	async function earlier(h: Session, repository: string, folder: string): Promise<void> {
		const { session } = h;
		const making = {
			repository,
			path: folder,
			branch: "feature/cart",
			base: "",
			note: "",
			made: false,
			newBranch: false,
			place: "",
		};
		await w.t.host.root(async (ctx) => {
			const store = await ctx.get(WorktreeStore, {});
			const worktree = await store.add({ session, machine: w.machine, ...making }, ctx);
			const claim = ["--lock", "--reason", claimOf(worktree)];
			git(repository, "worktree", "add", "--quiet", ...claim, folder, "feature/cart");
			await store.finish({ worktree }, ctx);
		}, context);
	}

	it("get nothing new there: both are refused", async () => {
		const shops = await pair("race");
		const sessions = [await w.session(shops[0]), await w.session(shops[1])];
		const answers = await Promise.all(sessions.map((h) => attach(w, h.session, "feature/cart")));
		assert.deepEqual(answers.map(reasonOf), ["unsafePlace", "unsafePlace"]);
		assert.deepEqual(readdirSync(join(w.at.dir, "race-both")), []);
	});

	it("keep the one made there before the rule, for its session alone; once it is removed nobody has the folder", async () => {
		const [one, two] = await pair("kept");
		const [a, b] = [await w.session(one), await w.session(two)];
		const folder = join(w.at.dir, "kept-both", "feature-cart");
		await earlier(a, one, folder);
		assert.equal(madeAt(await attach(w, a.session, "feature/cart")), folder);
		await rename(folder, `${folder}.away`);
		assert.equal(reasonOf(await attach(w, b.session, "feature/cart")), "pathExists");
		await rename(`${folder}.away`, folder);
		await only(a, b, folder);
		await move(w, b, two);
		removeByHand(one, folder);
		assert.equal(reasonOf(await attach(w, b.session, "feature/cart")), "unsafePlace");
		assert.equal(existsSync(folder), false);
	});
});

it("the store keeps how a place stood until its make ends, or it was found unsafe", async () => {
	const { session } = await w.session();
	const making = { repository: w.at.shop, branch: "b", base: "", note: "", made: false, newBranch: false };
	await w.t.host.root(async (ctx) => {
		const store = await ctx.get(WorktreeStore, {});
		const add = (path: string) =>
			store.add({ session, machine: w.machine, path, place: `was ${path}`, ...making }, ctx);
		const [ended, unsafe, open] = [await add("/1"), await add("/2"), await add("/3")];
		await store.finish({ worktree: ended }, ctx);
		await store.distrust({ worktree: unsafe }, ctx);
		const rows = (await store.rows({ session }, ctx)).map(({ ready, place }) => [ready, place]);
		assert.deepEqual(rows, [
			[true, ""],
			[false, ""],
			[false, "was /3"],
		]);
		for (const worktree of [ended, unsafe, open]) await store.forget({ worktree }, ctx);
		assert.deepEqual(await store.rows({ session }, ctx), []);
	}, context);
});

describe("a worktree removed by hand", () => {
	it("is not the session's again when a person made another in its place", async () => {
		git(w.at.shop, "branch", "feature/by-hand", "main");
		const a = await w.session();
		const folder = madeAt(await attach(w, a.session, "feature/by-hand"));
		removeByHand(w.at.shop, folder);
		git(w.at.shop, "worktree", "add", "--quiet", folder, "feature/by-hand");
		assertBlocked(await call(a, "bash", { command: "echo x > marker" }), /./);
		assert.equal(reasonOf(await attach(w, a.session, "feature/by-hand")), "checkedOut");
		assert.equal(existsSync(join(folder, "marker")), false);
	});

	it("is made again on its branch, with what was committed, when the session's person asks", async () => {
		const a = await w.session();
		const folder = madeAt(await create(w, a.session));
		const kept = await call(a, "bash", { command: "echo kept > kept && git add kept && git commit -qm kept" });
		assert.equal(kept.isError, false, kept.text);
		removeByHand(w.at.shop, folder);
		assertBlocked(await call(a, "bash", { command: "true" }), /./);
		assert.equal(madeAt(await create(w, a.session)), folder);
		assert.match((await call(a, "bash", { command: "cat kept; pwd -P" })).text, new RegExp(`kept\\n${folder}`));
	});
});
