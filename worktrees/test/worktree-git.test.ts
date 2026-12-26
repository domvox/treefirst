// The git sequences on real repositories in a temporary folder (`repositories.ts`), through the environment a machine
// runs commands with: a session's new worktree and its fallbacks, one on an existing branch, every refusal, what a
// failed or cut-off make leaves (kept, never doubled, never removed), that no hook runs and nothing ignored is copied,
// and what git must say before a folder counts as the session's own (`standing`).

import assert from "node:assert/strict";
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { chmod, cp, mkdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { Worktree, WorktreeId } from "../contract.ts";
import { diskGone, MachineLost, run } from "../git-run.ts";
import { Jobs } from "../jobs.ts";
import { type Begun, type Ledger, type Making, makeNew, makeOnBranch, standing, whereIs } from "../worktree-git.ts";
import { commit, git, mainState, pushElsewhere, type Repositories, repositories } from "./repositories.ts";

/** One session's ledger in memory: the rows a store would hold, by id. */
class Rows implements Ledger {
	readonly rows = new Map<WorktreeId, Making & { ready: boolean; place: string }>();
	readonly #jobs: Jobs;
	constructor(jobs = new Jobs()) {
		this.#jobs = jobs;
	}
	lock<T>(what: "repository" | "path", at: string, work: () => Promise<T>): Promise<T> {
		return this.#jobs.lock(`${what}\n${at}`, work);
	}
	async begun(path: string): Promise<Begun | undefined> {
		const found = [...this.rows].find(([, row]) => row.path === path);
		return found && { ...found[1], worktree: found[0] };
	}
	async elsewhere(): Promise<undefined> {
		return undefined;
	}
	async begin(making: Making, place: string): Promise<WorktreeId> {
		const id = `w${next++}` as WorktreeId;
		for (const [other, row] of this.rows) if (row.path === making.path) this.rows.delete(other);
		this.rows.set(id, { ...making, ready: false, place });
		return id;
	}
	async distrust(id: WorktreeId): Promise<void> {
		this.rows.get(id)!.place = "";
	}
	async finish(id: WorktreeId): Promise<Worktree> {
		const row = this.rows.get(id)!;
		row.ready = true;
		return { ...row, worktree: id, session: "s1", machine: "m1", createdAt: 1 } as unknown as Worktree;
	}
	async drop(id: WorktreeId): Promise<void> {
		this.rows.delete(id);
	}
}

/** Row ids over all the ledgers here, as a store's are: no two alike. */
let next = 1;

let at: Repositories;
let env: ExecutionEnv;
let ledger: Rows;
const path = process.env.PATH;
const SLUG = "7a8b9c0d";

beforeEach(async () => {
	at = await repositories();
	env = new NodeExecutionEnv({ cwd: at.dir }) as unknown as ExecutionEnv;
	ledger = new Rows();
	next = 1;
});
afterEach(async () => {
	process.env.PATH = path;
	await at.remove();
});

const create = (folder = at.shop, slug = SLUG, rows: Ledger = ledger, on = env) =>
	makeNew(on, { folder, repository: "" }, slug, rows, context);
const attach = (branch: string | undefined, folder = at.shop) =>
	makeOnBranch(env, { folder, repository: "" }, branch, ledger, context);

/** What `answer` made. */
async function made(answer: ReturnType<typeof create>) {
	const got = await answer;
	assert.equal(got.kind, "made", JSON.stringify(got));
	return got as Extract<typeof got, { kind: "made" }>;
}

/** The reason and detail `answer` was refused with. */
async function refusal(answer: ReturnType<typeof create>): Promise<[string, string]> {
	const got = await answer;
	assert.equal(got.kind, "refused", JSON.stringify(got));
	return got.kind === "refused" ? [got.reason, got.detail] : ["", ""];
}

/** The environment with `parts` in the place of its own. */
function over(parts: {
	exec?: (command: readonly string[], ...rest: Tail<Parameters<ExecutionEnv["exec"]>>) => Promise<unknown>;
	readTextFile?: (...args: Parameters<ExecutionEnv["readTextFile"]>) => Promise<unknown>;
	canonicalPath?: ExecutionEnv["canonicalPath"];
	exists?: ExecutionEnv["exists"];
}): ExecutionEnv {
	return new Proxy(env, {
		get: (own, name) => {
			const given = (parts as Record<string | symbol, unknown>)[name] ?? Reflect.get(own, name);
			return typeof given === "function" ? given.bind(own) : given;
		},
	});
}
type Tail<T extends readonly unknown[]> = T extends readonly [unknown, ...infer Rest] ? Rest : never;

/** The environment, its connection broken once `git <command>` or `git worktree <command>` ran, or, `before`, was to. */
function lostAfter(command: string, before = false): ExecutionEnv {
	const lost = { ok: false, error: { code: "unknown", message: "connection lost" } };
	let gone = false;
	return {
		exec: async (...args: Parameters<ExecutionEnv["exec"]>) => {
			const here = args[0].slice(1, 3).includes(command);
			if (gone || (here && before)) {
				gone = true;
				return lost;
			}
			const ran = await env.exec(...args);
			gone = here;
			return gone ? lost : ran;
		},
		exists: async (...args: Parameters<ExecutionEnv["exists"]>) => (gone ? lost : env.exists(...args)),
		canonicalPath: async (...args: Parameters<ExecutionEnv["canonicalPath"]>) =>
			gone ? lost : env.canonicalPath(...args),
		fileInfo: async (...args: Parameters<ExecutionEnv["fileInfo"]>) => (gone ? lost : env.fileInfo(...args)),
		readTextFile: async (...args: Parameters<ExecutionEnv["readTextFile"]>) =>
			gone ? lost : env.readTextFile(...args),
	} as unknown as ExecutionEnv;
}

/** The folders git has worktrees at, the repository's own first. */
const worktrees = () =>
	git(at.shop, "worktree", "list", "--porcelain")
		.split("\n")
		.filter((line) => line.startsWith("worktree "))
		.map((line) => line.slice("worktree ".length));

/** Puts a stand-in git first on PATH: `script` runs with the real one as `$git`. */
async function standInGit(script: string): Promise<void> {
	const bin = join(at.dir, "bin");
	await mkdir(bin, { recursive: true });
	await writeFile(join(bin, "git"), `#!/bin/sh\ngit() { PATH='${path}' command git "$@"; }\n${script}\ngit "$@"\n`);
	await chmod(join(bin, "git"), 0o755);
	process.env.PATH = `${bin}:${path}`;
}

const mainNow = () => mainState(at.shop);

describe("a session's new worktree", () => {
	it("starts a branch of its own at origin's default branch as it is now; the main checkout stays as it was", async () => {
		const newest = await pushElsewhere(at, "main", "later");
		const before = mainNow();
		const { worktree, folder } = await made(create());
		assert.equal(worktree.path, join(at.dir, "shop.worktrees", SLUG));
		assert.equal(folder, worktree.path);
		assert.deepEqual([worktree.branch, worktree.base, worktree.note], [`pi/${SLUG}`, "origin/main", ""]);
		assert.equal(git(folder, "rev-parse", "HEAD"), newest, "what was pushed since the clone");
		assert.equal(git(folder, "branch", "--show-current"), `pi/${SLUG}`);
		assert.deepEqual(mainNow(), before);
	});

	it("works at the same sub-folder, and beside the repository for a folder in a linked worktree", async () => {
		const first = await made(create(join(at.shop, "app")));
		assert.equal(first.folder, join(at.dir, "shop.worktrees", SLUG, "app"));
		assert.equal((await made(create(first.folder, "b"))).worktree.path, join(at.dir, "shop.worktrees", "b"));
	});

	it("falls back to the local default branch when the fetch fails, and says why", async () => {
		git(at.shop, "remote", "set-url", "origin", join(at.dir, "away.git"));
		const { worktree } = await made(create());
		assert.equal(worktree.base, "main");
		assert.match(worktree.note, /away\.git/);
	});

	it("runs none of the repository's hooks and copies nothing ignored", async () => {
		const ran = join(at.dir, "hook-ran");
		const hook = join(at.shop, ".git", "hooks", "post-checkout");
		await mkdir(join(at.shop, ".git", "hooks"), { recursive: true });
		await writeFile(hook, `#!/bin/sh\ntouch '${ran}'\n`);
		await chmod(hook, 0o755);
		await writeFile(join(at.shop, ".git", "info", "exclude"), ".env\n");
		await writeFile(join(at.shop, ".env"), "TOKEN=not-a-real-one");
		const { folder } = await made(create());
		assert.equal(existsSync(ran), false, "no hook");
		assert.equal(existsSync(join(folder, ".env")), false, "no ignored file");
		// The hook is a real one: git runs it without the plugin's settings.
		git(at.shop, "worktree", "add", "--quiet", "--detach", join(at.dir, "by-hand"));
		assert.equal(existsSync(ran), true);
	});

	it("gives sessions asking at once a worktree each", async () => {
		const jobs = new Jobs();
		const slugs = ["aaaa", "bbbb", "cccc"];
		const all = await Promise.all(slugs.map((slug) => made(create(at.shop, slug, new Rows(jobs)))));
		assert.equal(new Set(all.map(({ folder }) => folder)).size, 3);
		assert.equal(worktrees().length, 4);
	});
});

describe("asked again", () => {
	it("answers the one it made, with what was changed there", async () => {
		const first = await made(create());
		await writeFile(join(first.folder, "work"), "unsaved");
		const again = await Promise.all([made(create()), made(create())]);
		for (const each of again) assert.deepEqual(each, first);
		assert.equal(worktrees().length, 2);
		assert.equal(existsSync(join(first.folder, "work")), true);
	});

	it("goes on after an add that failed: one worktree, on the branch that was left", async () => {
		await standInGit(`if [ "$1 $2" = "worktree add" ] && [ ! -f '${at.dir}/failed' ]; then
	touch '${at.dir}/failed'; git branch 'pi/${SLUG}' origin/main; echo 'fatal: disk full' >&2; exit 128; fi`);
		const before = mainNow();
		assert.deepEqual(await refusal(create()), ["failed", "fatal: disk full"]);
		assert.deepEqual([worktrees().length, ledger.rows.size, mainNow()], [1, 1, before]);
		const { worktree } = await made(create());
		assert.equal(worktree.branch, `pi/${SLUG}`);
		assert.deepEqual([worktrees().length, ledger.rows.size], [2, 1]);
	});

	it("forgets an add that left nothing", async () => {
		await standInGit(`if [ "$1 $2" = "worktree add" ]; then echo 'fatal: no' >&2; exit 128; fi`);
		assert.deepEqual(await refusal(create()), ["failed", "fatal: no"]);
		assert.equal(ledger.rows.size, 0);
	});

	it("takes the worktree git finished while the machine was lost", async () => {
		await assert.rejects(create(at.shop, SLUG, ledger, lostAfter("add")), MachineLost);
		assert.deepEqual(
			[...ledger.rows.values()].map((row) => row.ready),
			[false],
		);
		const { worktree } = await made(create());
		assert.equal(worktree.worktree, "w1");
		assert.equal(worktrees().length, 2);
	});

	it("knows its branch again when it was made under another spelling of the folder's path and then removed", async () => {
		const { folder } = await made(create());
		git(at.shop, "worktree", "unlock", folder);
		git(at.shop, "worktree", "remove", folder);
		// As on a disk that takes `Shop.worktrees` for `shop.worktrees`: the row has the folder's real spelling.
		const real = join(at.dir, "SHOP.worktrees");
		const [row] = ledger.rows.values();
		Object.assign(row!, { path: join(real, SLUG) });
		const spelled = over({
			canonicalPath: async (path, ctx) =>
				path === join(at.dir, "shop.worktrees") ? { ok: true, value: real } : env.canonicalPath(path, ctx),
			exists: async (path, ctx) => (path.startsWith(real) ? { ok: true, value: false } : env.exists(path, ctx)),
		});
		const again = await made(create(at.shop, SLUG, ledger, spelled));
		assert.equal(again.folder, join(real, SLUG), "as git says it on such a disk");
		assert.equal(again.worktree.path, again.folder);
		assert.deepEqual(
			[...ledger.rows].map(([id, row]) => [id, row.path]),
			[[again.worktree.worktree, again.folder]],
		);
	});

	it("goes on with a make cut off in a folder the disk spells otherwise", async (t) => {
		await mkdir(join(at.dir, "SHOP.worktrees"));
		if (!existsSync(join(at.dir, "shop.worktrees"))) return t.skip("this disk tells them apart");
		await assert.rejects(create(at.shop, SLUG, ledger, lostAfter("add")), MachineLost);
		const { worktree, folder } = await made(create());
		assert.equal(folder, join(at.dir, "SHOP.worktrees", SLUG));
		assert.equal(await standing(env, folder, worktree, context), undefined);
		assert.deepEqual([ledger.rows.size, worktrees().length], [1, 2]);
	});

	it("refuses one gone from disk: makes no other, prunes nothing", async () => {
		const { folder } = await made(create());
		await rename(folder, `${folder}.moved`);
		assert.deepEqual(await refusal(create()), ["gone", folder]);
		assert.equal(worktrees().length, 2, "git's record stays");
		assert.equal(git(at.shop, "branch", "--list", `pi/${SLUG}`).includes(SLUG), true);
	});
});

describe("a worktree on an existing branch", () => {
	it("checks out a branch only on origin, tracking it, and answers it when asked again", async () => {
		const tip = await pushElsewhere(at, "feature/cart", "cart");
		const { worktree, folder } = await made(attach("feature/cart"));
		assert.equal(worktree.path, join(at.dir, "shop.worktrees", "feature-cart"));
		assert.equal(git(folder, "rev-parse", "HEAD"), tip);
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "@{upstream}"), "origin/feature/cart");
		assert.deepEqual((await made(attach("feature/cart"))).worktree, worktree);
	});

	it("refuses the default branch, a branch checked out elsewhere, none, and what is no name", async () => {
		assert.deepEqual(await refusal(attach("main")), ["defaultBranch", "main"]);
		git(at.shop, "checkout", "--quiet", "-b", "mine");
		assert.deepEqual(await refusal(attach("main")), ["defaultBranch", "main"]);
		assert.deepEqual(await refusal(attach("mine")), ["checkedOut", at.shop]);
		assert.equal((await refusal(attach("nowhere")))[0], "noBranch");
		assert.equal((await refusal(attach("a..b")))[0], "badRef");
		assert.equal((await refusal(attach(undefined)))[0], "badRef");
		assert.equal(worktrees().length, 1);
	});
});

describe("a repository inside another", () => {
	/** This machine, on which `act` runs right before the first command that starts with `first`. */
	const amidst = (first: string, act: () => Promise<unknown>): ExecutionEnv => {
		let met = false;
		return new Proxy(env, {
			get: (target, name) => {
				if (name !== "exec") return Reflect.get(target, name).bind?.(target) ?? Reflect.get(target, name);
				return async (...args: Parameters<ExecutionEnv["exec"]>) => {
					if (!met && (args[0] as readonly string[]).join(" ").startsWith(first)) {
						met = true;
						await act();
					}
					return target.exec(...args);
				};
			},
		});
	};
	for (const [what, first] of [
		["Create", "git fetch"],
		["Create", "git worktree add"],
		["Attach", "git fetch"],
		["Attach", "git worktree add"],
	] as const)
		it(`whose .git goes right before ${what}'s ${first} gets nothing fetched or made in that one`, async () => {
			const up = join(at.dir, "up");
			const shop = join(up, "shop");
			git(at.dir, "clone", "--quiet", at.origin, up);
			git(at.dir, "clone", "--quiet", at.origin, shop);
			// What the outer one would take for its own, were it asked.
			git(up, "update-ref", "refs/remotes/origin/main", "HEAD");
			for (const each of [up, shop]) git(each, "branch", "feature/here", "HEAD");
			git(at.origin, "branch", "feature/there", "main");
			const state = () => [
				git(up, "for-each-ref"),
				git(up, "worktree", "list", "--porcelain"),
				existsSync(join(up, ".git", "FETCH_HEAD")),
			];
			const was = state();
			let gone = false;
			const on = amidst(first, async () => {
				await rename(join(shop, ".git"), join(at.dir, "taken"));
				gone = true;
			});
			const from = { folder: shop, repository: "" };
			const branch = first === "git fetch" ? "feature/there" : "feature/here";
			const answer =
				what === "Create"
					? await makeNew(on, from, SLUG, ledger, context)
					: await makeOnBranch(on, from, branch, ledger, context);
			assert.equal(gone, true);
			assert.deepEqual(state(), was, JSON.stringify(answer));
			assert.equal(answer.kind, "refused", JSON.stringify(answer));
		});
});

describe("a folder git's bound can't be written for", () => {
	it("a `:` above or in the repository's name: nothing is fetched or made, in it or in the one around it", async () => {
		for (const [up, name] of [
			["a:b", "shop"],
			["plain", "sh:op"],
		] as const) {
			const around = join(at.dir, up);
			const shop = join(around, name);
			git(at.dir, "clone", "--quiet", at.origin, around);
			git(at.dir, "clone", "--quiet", at.origin, shop);
			git(shop, "branch", "feature/here", "HEAD");
			const state = () =>
				[around, shop].flatMap((each) => [git(each, "for-each-ref"), git(each, "worktree", "list")]);
			const was = state();
			const from = { folder: shop, repository: "" };
			for (const answer of [
				makeNew(env, from, SLUG, ledger, context),
				makeOnBranch(env, from, "feature/here", ledger, context),
			]) {
				const [reason, detail] = await refusal(answer);
				assert.equal(reason, "unsafePlace");
				assert.match(detail, /has a `:` in its path/);
			}
			assert.deepEqual(state(), was);
			assert.deepEqual([ledger.rows.size, existsSync(`${shop}.worktrees`)], [0, false]);
		}
	});

	it("no command but the one that asks where a folder is runs below a `:`", async () => {
		const shop = join(at.dir, "a:b", "shop");
		git(at.dir, "clone", "--quiet", at.origin, shop);
		const ran = await run(env, ["git", "status"], shop, 5000, context);
		assert.equal(ran.kind, "failed");
		assert.match(ran.kind === "failed" ? ran.detail : "", /has a `:` in its path/);
		assert.equal((await run(env, ["git", "status"], shop, 5000, context, true)).kind, "ran");
	});

	it("a worktree made before in such a place is not worked in, and says why", async () => {
		const { worktree: own, folder } = await made(create());
		const shop = join(at.dir, "a:b", "shop");
		await mkdir(dirname(shop));
		await rename(at.shop, shop);
		const moved = join(at.dir, "a:b", "shop.worktrees", SLUG);
		await rename(join(at.dir, "shop.worktrees"), dirname(moved));
		git(shop, "worktree", "repair", moved);
		const why = await standing(env, moved, { ...own, repository: shop, path: moved }, context);
		assert.match(why!, /has a `:` in its path/);
		assert.equal(existsSync(folder), false);
	});
});

describe("a disk under /Volumes that is not connected", () => {
	/** This Mac's or Linux's answers, with the test's folder at `/Volumes/disk` and its disk's number `disk`. */
	const DISK = "/Volumes/disk";
	const on = (system: "Darwin" | "Linux", disk: number | undefined): ExecutionEnv =>
		over({
			exec: async (command, options, ctx) => {
				const say = (text: string, exitCode = 0) => {
					options?.onOutput?.(text, ctx, { stream: "stdout" });
					return { ok: true, value: { exitCode } };
				};
				if (command[0] === "uname") return say(`${system}\n`);
				if (command[0] === "stat" && command.includes("/Volumes"))
					return system === "Darwin" && disk !== undefined ? say(`1\n${disk}\n`) : say("", 1);
				const there = (text: string) => text.replaceAll(DISK, at.dir);
				return env.exec(
					command.map(there),
					{
						...options,
						cwd: there(options?.cwd ?? at.dir),
						env: Object.fromEntries(Object.entries(options?.env ?? {}).map(([k, v]) => [k, there(v)])),
						onOutput: (text, c, info) => options?.onOutput?.(text.replaceAll(at.dir, DISK), c, info),
					} as typeof options,
					ctx,
				);
			},
			exists: async (path, ctx) => env.exists(path.replaceAll(DISK, at.dir), ctx),
			readTextFile: async (path, ctx) => env.readTextFile(path.replaceAll(DISK, at.dir), ctx),
		});
	const from = { folder: `${DISK}/shop`, repository: "" };

	it("has no repository, whatever has its name on the startup disk", async () => {
		for (const disk of [1, undefined]) {
			const [reason, detail] = await refusal(makeNew(on("Darwin", disk), from, SLUG, ledger, context));
			assert.deepEqual([reason, detail], ["unsafePlace", `the disk of ${DISK} is not connected`]);
			assert.equal(
				(await refusal(makeOnBranch(on("Darwin", disk), from, "feature/x", ledger, context)))[0],
				"unsafePlace",
			);
		}
		assert.deepEqual([worktrees().length, ledger.rows.size, git(at.shop, "branch", "--list", "pi/*")], [1, 0, ""]);
		assert.equal((await whereIs(on("Darwin", 2), from.folder, "", context)).kind, "repository");
		assert.equal((await whereIs(on("Linux", undefined), from.folder, "", context)).kind, "repository");
	});

	it("has no worktree an agent may work in, though a copy of it, git's claim too, is there", async () => {
		const { worktree: own } = await made(create());
		const there = {
			...own,
			repository: `${DISK}/shop`,
			path: own.path.replace(at.dir, DISK),
		};
		for (const disk of [1, undefined])
			assert.equal(
				await standing(on("Darwin", disk), there.path, there, context),
				`the disk of ${DISK} is not connected`,
			);
		assert.equal(await standing(on("Darwin", 2), there.path, there, context), undefined);
		assert.equal(await standing(on("Linux", undefined), there.path, there, context), undefined);
	});

	it("is told from one that is there by this Mac's own numbers", { skip: process.platform !== "darwin" }, async () => {
		const [name = ""] = readdirSync("/Volumes").filter((each) => {
			const info = lstatSync(join("/Volumes", each));
			return info.isDirectory() && info.dev !== lstatSync("/Volumes").dev;
		});
		if (name !== "") assert.equal(await diskGone(env, join("/Volumes", name, "x"), context), undefined);
		assert.equal(
			await diskGone(env, "/Volumes/not-there/x", context),
			"the disk of /Volumes/not-there is not connected",
		);
		assert.equal(await diskGone(env, at.dir, context), undefined);
	});
});

describe("two sessions after one branch", () => {
	const other = new Rows();
	const PATH = () => join(at.dir, "shop.worktrees", "feature-cart");
	const by = (rows: Ledger, on = env, branch = "feature/cart") =>
		makeOnBranch(on, { folder: at.shop, repository: "" }, branch, rows, context);
	beforeEach(() => {
		other.rows.clear();
		git(at.shop, "branch", "feature/cart", "main");
	});

	it("whose machine was lost before git ran: the second has it, the first's next try gets nothing", async () => {
		await assert.rejects(by(ledger, lostAfter("add", true)), MachineLost);
		assert.equal(ledger.rows.size, 1, "written down before git runs");
		const { worktree } = await made(by(other));
		assert.deepEqual(await refusal(by(ledger)), ["checkedOut", PATH()]);
		assert.equal(await standing(env, PATH(), worktree, context), undefined);
	});

	it("whose machine was lost after git ran: the first has it, by itself again", async () => {
		await assert.rejects(by(ledger, lostAfter("add")), MachineLost);
		assert.deepEqual(await refusal(by(other)), ["checkedOut", PATH()]);
		assert.equal((await made(by(ledger))).folder, PATH());
		assert.deepEqual(await refusal(by(other)), ["checkedOut", PATH()]);
	});

	it("asking at once with nothing between them, as from two Pis: never both", async () => {
		const answers = [...(await Promise.all([by(ledger), by(other)])), await by(ledger), await by(other)];
		const own = [ledger, other].flatMap(({ rows }) => [...rows].map(([worktree, row]) => ({ ...row, worktree })));
		const stand = await Promise.all(own.map((each) => standing(env, each.path, each, context)));
		assert.ok(stand.filter((why) => why === undefined).length <= 1, JSON.stringify([answers, stand]));
		assert.notDeepEqual([answers[2]!.kind, answers[3]!.kind], ["made", "made"]);
	});

	it("does not keep another branch from the folder name of one that was never made", async () => {
		await assert.rejects(by(ledger, lostAfter("add", true)), MachineLost);
		await standInGit(`if [ "$1 $2" = "worktree add" ] && [ ! -f '${at.dir}/failed' ]; then
	touch '${at.dir}/failed'; echo 'fatal: disk full' >&2; exit 128; fi`);
		assert.equal((await refusal(by(ledger)))[0], "failed");
		git(at.shop, "branch", "feature-cart", "main");
		assert.equal((await made(by(ledger, env, "feature-cart"))).worktree.branch, "feature-cart");
	});
});

describe("a branch as it is when its turn comes", () => {
	it("is not a session's because an Attach that never ran kept the folder's name", async () => {
		await pushElsewhere(at, SLUG, "theirs");
		await assert.rejects(
			makeOnBranch(lostAfter("add", true), { folder: at.shop, repository: "" }, SLUG, ledger, context),
			MachineLost,
		);
		assert.equal(ledger.rows.size, 1, "written down before git runs");
		git(at.shop, "branch", `pi/${SLUG}`, "main");
		assert.deepEqual(await refusal(create()), ["branchExists", `pi/${SLUG}`]);
		assert.equal(worktrees().length, 1);
	});

	it("is there for the second of two asking at once, when the first one's failed make left it", async () => {
		await pushElsewhere(at, "feature/cart", "cart");
		await standInGit(`if [ "$1 $2" = "worktree add" ] && [ ! -f '${at.dir}/failed' ]; then
	touch '${at.dir}/failed'; git branch --quiet feature/cart refs/remotes/origin/feature/cart
	echo 'fatal: disk full' >&2; exit 128; fi`);
		const jobs = new Jobs();
		const answers = await Promise.all(
			[new Rows(jobs), new Rows(jobs)].map((rows) =>
				makeOnBranch(env, { folder: at.shop, repository: "" }, "feature/cart", rows, context),
			),
		);
		assert.deepEqual(answers.map(({ kind }) => kind).sort(), ["made", "refused"], JSON.stringify(answers));
	});

	it("is the session's own again without asking origin, which may be away", async () => {
		git(at.shop, "branch", "feature/cart", "main");
		const { folder } = await made(attach("feature/cart"));
		git(at.shop, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
		git(at.shop, "remote", "set-url", "origin", join(at.dir, "away.git"));
		assert.equal((await made(attach("feature/cart"))).folder, folder);
	});
});

describe("asked again for a worktree that is not as it was made", () => {
	it("says the machine was lost, not that the worktree changed, when it goes as git's record is read", async () => {
		await made(create());
		const lost = new Proxy(env, {
			get: (on, name) => {
				if (name === "readTextFile")
					return async () => ({ ok: false, error: { code: "unknown", message: "connection lost" } });
				const member = Reflect.get(on, name, on);
				return typeof member === "function" ? member.bind(on) : member;
			},
		});
		await assert.rejects(create(at.shop, SLUG, ledger, lost), MachineLost);
	});

	it("refuses it on another branch, and answers it once it is back", async () => {
		const { folder } = await made(create());
		git(folder, "checkout", "--quiet", "-b", "elsewhere");
		const [reason, detail] = await refusal(create());
		assert.equal(reason, "changed");
		assert.match(detail, /on elsewhere, not on pi\//);
		git(folder, "checkout", "--quiet", `pi/${SLUG}`);
		assert.equal((await made(create())).folder, folder);
	});

	it("refuses one whose checkout was killed half-way, and keeps it", async () => {
		const killer = join(at.dir, "killer");
		// Ends every git above it, as a machine that goes down does: git can't take anything back.
		await writeFile(
			killer,
			`#!/bin/sh\np=$PPID; all=""\nwhile :; do case "$(ps -o comm= -p "$p")" in *git*|*sh) ;; *) break ;; esac\n` +
				`all="$all $p"; p=$(ps -o ppid= -p "$p" | tr -d ' '); done\nkill -9 $all\n`,
		);
		await chmod(killer, 0o755);
		await writeFile(join(at.shop, ".git", "info", "attributes"), "readme filter=killer\n");
		git(at.shop, "config", "filter.killer.smudge", killer);
		git(at.shop, "config", "filter.killer.required", "true");
		assert.equal((await refusal(create()))[0], "failed");
		await rm(join(at.shop, ".git", "info", "attributes"));
		const half = join(at.dir, "shop.worktrees", SLUG);
		assert.equal(existsSync(join(half, ".git")), true, "git left it half-made");
		await writeFile(join(half, "work"), "someone's");
		assert.deepEqual(await refusal(create()), ["leftover", half]);
		assert.equal(existsSync(join(half, "work")), true);
		assert.equal(worktrees().length, 2);
	});
});

describe("the names git and the disk give", () => {
	it("a worktrees' folder that became a link: the worktree made before is found again by its real path", async () => {
		const { worktree, folder } = await made(create());
		const elsewhere = join(at.dir, "elsewhere");
		await rename(join(at.dir, "shop.worktrees"), elsewhere);
		await symlink(elsewhere, join(at.dir, "shop.worktrees"));
		git(at.shop, "worktree", "repair", join(elsewhere, SLUG));
		ledger.rows.set(worktree.worktree, { ...ledger.rows.get(worktree.worktree)!, path: join(elsewhere, SLUG) });
		const again = await made(create());
		assert.notEqual(again.folder, folder);
		assert.equal(again.folder, join(elsewhere, SLUG));
		assert.equal(await standing(env, again.folder, again.worktree, context), undefined);
	});

	it("the default branch, whatever it is called and however it is written", async () => {
		git(at.origin, "symbolic-ref", "HEAD", "refs/heads/develop");
		await pushElsewhere(at, "develop", "dev");
		git(at.shop, "fetch", "--quiet");
		git(at.shop, "branch", "develop", "origin/develop");
		git(at.shop, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
		assert.deepEqual(await refusal(attach("develop")), ["defaultBranch", "develop"]);
		// On a disk that ignores case this names the file of `main`.
		assert.equal((await create()).kind, "made");
		for (const name of ["Main", "MAIN"]) assert.notEqual((await attach(name)).kind, "made", name);
	});

	it("a branch that may be the default one, when origin does not say", async () => {
		git(at.shop, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
		git(at.shop, "remote", "set-url", "origin", join(at.dir, "away.git"));
		git(at.shop, "branch", "develop", "main");
		const [reason, detail] = await refusal(attach("develop"));
		assert.equal(reason, "failed");
		assert.match(detail, /may be the default branch/);
	});
});

describe("only in a plain folder beside the repository, on its disk", () => {
	const root = () => join(at.dir, "shop.worktrees");
	/** That no worktree nor branch was made, and nothing written down. */
	const nothing = () => {
		assert.deepEqual([worktrees().length, ledger.rows.size, git(at.shop, "branch", "--list", "pi/*")], [1, 0, ""]);
	};
	/** The environment, `stat` and Linux's list of mounts answering as `disk` and `mounts` say. */
	const seen = (disk: (folder: string) => number | undefined, mounts?: string): ExecutionEnv =>
		over({
			exec: async (command, options, ctx) => {
				if (command[0] !== "stat") return env.exec(command, options, ctx);
				if (command[1] !== "-c") return { ok: true, value: { exitCode: 1 } };
				const lines = command.slice(3).map((folder, i) => `${disk(folder)}:${i}\n`);
				options?.onOutput?.(lines.join(""), ctx, { stream: "stdout" });
				return { ok: true, value: { exitCode: 0 } };
			},
			readTextFile: async (file, ctx) =>
				file === "/proc/self/mountinfo" && mounts !== undefined
					? { ok: true, value: mounts }
					: env.readTextFile(file, ctx),
		});

	it("not through a link, to a folder that is there or to a disk that is not; an attach neither", async () => {
		const elsewhere = join(at.dir, "elsewhere");
		await mkdir(elsewhere);
		git(at.shop, "branch", "feature/cart");
		for (const target of [elsewhere, "/Volumes/not-mounted/shop.worktrees"]) {
			await symlink(target, root());
			for (const answer of [create(), attach("feature/cart")]) {
				const [reason, detail] = await refusal(answer);
				assert.deepEqual([reason, detail], ["unsafePlace", `${root()} is a link, not a folder`]);
			}
			nothing();
			await rm(root());
		}
		assert.deepEqual(readdirSync(elsewhere), []);
		await writeFile(root(), "");
		assert.deepEqual(await refusal(create()), ["unsafePlace", `${root()} is a file, not a folder`]);
		nothing();
		await rm(root());
		assert.equal((await made(create())).folder, join(root(), SLUG));
	});

	it("not on another disk: the worktrees' folder's, or the one below where the repository is mounted", async () => {
		await mkdir(root());
		const other = await refusal(
			create(
				at.shop,
				SLUG,
				ledger,
				seen((folder) => (folder === root() ? 2 : 1)),
			),
		);
		assert.deepEqual(other, ["unsafePlace", `${root()} is not on the disk of ${at.shop}`]);
		const mounted = await refusal(
			create(
				at.shop,
				SLUG,
				ledger,
				seen((folder) => (folder === at.shop ? 2 : 1)),
			),
		);
		assert.deepEqual(mounted, ["unsafePlace", `${at.dir} is not on the disk of ${at.shop}`]);
		const untold = await refusal(
			create(
				at.shop,
				SLUG,
				ledger,
				seen(() => undefined),
			),
		);
		assert.match(untold[1], /can't be told/);
		nothing();
	});

	it("not where a folder of the same disk is mounted, by Linux's list", async () => {
		await mkdir(root());
		const line = (path: string) => `36 25 8:1 /a ${path.replaceAll(" ", "\\040")} rw - ext4 /dev/sda1 rw`;
		const there = await refusal(
			create(
				at.shop,
				SLUG,
				ledger,
				seen(() => 1, `${line("/")}\n${line(root())}\n`),
			),
		);
		assert.deepEqual(there, ["unsafePlace", `something is mounted at ${root()}`]);
		nothing();
		assert.equal(
			(
				await create(
					at.shop,
					SLUG,
					ledger,
					seen(() => 1, `${line("/")}\n${line(at.dir)}\n`),
				)
			).kind,
			"made",
		);
	});

	it("what took its place while git ran is refused, now and asked again, and no session gets it", async () => {
		const elsewhere = join(at.dir, "elsewhere");
		/** The environment in which `swap` is done right before git makes the worktree. */
		const racing = (swap: () => Promise<void>): ExecutionEnv =>
			over({
				exec: async (command, options, ctx) => {
					if (command.includes("add")) await swap();
					return env.exec(command, options, ctx);
				},
			});
		await mkdir(root());
		await mkdir(elsewhere);
		const link = racing(async () => {
			await rename(root(), `${root()}.away`);
			await symlink(elsewhere, root());
		});
		assert.equal((await refusal(create(at.shop, SLUG, ledger, link)))[1], `${root()} is a link, not a folder`);
		assert.deepEqual(
			[...ledger.rows.values()].map(({ ready }) => ready),
			[false],
		);
		assert.notEqual((await create()).kind, "made");
		await rm(root());
		await rename(`${root()}.away`, root());
		const folder = racing(async () => {
			await rename(root(), `${root()}.away`);
			await mkdir(root());
		});
		const rows = new Rows();
		const [reason, detail] = await refusal(create(at.shop, "other", rows, folder));
		assert.deepEqual(
			[reason, detail],
			["unsafePlace", `${root()} became another folder while the worktree was made`],
		);
		assert.deepEqual(
			[...rows.rows.values()].map(({ ready }) => ready),
			[false],
		);
	});

	it("a link that becomes a plain folder while it is asked for: git is never sent where it led", async () => {
		const elsewhere = join(at.dir, "elsewhere");
		await mkdir(elsewhere);
		git(at.shop, "branch", "feature/cart");
		/** The environment in which the link is replaced once `when` was asked, and what git was told to add where. */
		const replaced = (when: string) => {
			const added: string[] = [];
			const swap = async () => {
				if (!lstatSync(root()).isSymbolicLink()) return;
				await rm(root());
				await mkdir(root());
			};
			const parts = over({
				canonicalPath: async (folder, ctx) => {
					const real = await env.canonicalPath(folder, ctx);
					if (when === "canonicalPath") await swap();
					return real;
				},
				exec: async (command, options, ctx) => {
					if (command.includes("add")) added.push(command.find((each) => each.startsWith(at.dir))!);
					const ran = await env.exec(command, options, ctx);
					if (command.includes(when)) await swap();
					return ran;
				},
			});
			return { parts, added };
		};
		for (const [when, branch] of [
			["fetch", undefined],
			["canonicalPath", undefined],
			["for-each-ref", "feature/cart"],
			["canonicalPath", "feature/cart"],
		] as const) {
			await rm(root(), { recursive: true, force: true });
			git(at.shop, "worktree", "prune");
			await symlink(elsewhere, root());
			const { parts, added } = replaced(when);
			const rows = new Rows();
			const got =
				branch === undefined
					? await create(at.shop, `slug-${when}`, rows, parts)
					: await makeOnBranch(parts, { folder: at.shop, repository: "" }, branch, rows, context);
			assert.deepEqual(readdirSync(elsewhere), [], `${when}: nothing where the link led`);
			for (const path of added) assert.equal(dirname(path), root(), `${when}: git was sent to ${path}`);
			if (got.kind === "made") assert.equal(dirname(got.folder), root());
			for (const { path } of rows.rows.values()) git(at.shop, "worktree", "unlock", path);
			for (const { path } of rows.rows.values()) git(at.shop, "worktree", "remove", "--force", path);
		}
	});

	it("one that failed the look after git is never taken as made, also when it would pass now", async () => {
		await mkdir(root());
		const racing = over({
			exec: async (command, options, ctx) => {
				if (command.includes("add")) {
					await rename(root(), `${root()}.away`);
					await mkdir(root());
				}
				return env.exec(command, options, ctx);
			},
		});
		assert.equal((await refusal(create(at.shop, SLUG, ledger, racing)))[0], "unsafePlace");
		for (const _again of [1, 2]) assert.deepEqual(await refusal(create()), ["leftover", join(root(), SLUG)]);
		assert.deepEqual(
			[...ledger.rows.values()].map(({ ready }) => ready),
			[false],
		);
		// Taken away by hand, as the README says, it is made anew.
		git(at.shop, "worktree", "unlock", join(root(), SLUG));
		git(at.shop, "worktree", "remove", join(root(), SLUG));
		assert.equal((await made(create())).folder, join(root(), SLUG));
	});

	it("one cut off before that look is looked at when asked again: another folder, or another disk, by then", async () => {
		await mkdir(root());
		const path = join(root(), SLUG);
		await assert.rejects(create(at.shop, SLUG, ledger, lostAfter("add")), MachineLost);
		const other = seen((folder) => (folder === path ? 2 : 1), "1 0 8:1 / / rw - ext4 /dev/sda1 rw\n");
		assert.deepEqual(await refusal(create(at.shop, SLUG, ledger, other)), [
			"unsafePlace",
			`${path} is not on the disk of ${at.shop}`,
		]);
		await rename(root(), `${root()}.away`);
		await cp(`${root()}.away`, root(), { recursive: true });
		assert.match((await refusal(create()))[1], /shop\.worktrees became another folder/);
		await rm(root(), { recursive: true });
		await rename(`${root()}.away`, root());
		assert.equal((await made(create())).folder, path);
	});

	it("not where the repository itself is mounted from the same disk, nor on Linux without its list", async () => {
		const line = (path: string) => `36 25 8:1 /a ${path} rw - ext4 /dev/sda1 rw`;
		const bound = seen(() => 1, `${line("/")}\n${line(at.shop)}\n`);
		assert.deepEqual(await refusal(create(at.shop, SLUG, ledger, bound)), [
			"unsafePlace",
			`something is mounted at ${at.shop}`,
		]);
		/** A machine whose system calls itself `name` and has no list, or `list`. */
		const system = (name: string, list?: string) =>
			over({
				exec: async (command, options, ctx) => {
					if (command[0] !== "uname") return env.exec(command, options, ctx);
					options?.onOutput?.(`${name}\n`, ctx, { stream: "stdout" });
					return { ok: true, value: { exitCode: 0 } };
				},
				readTextFile: async (file, ctx) => {
					if (file !== "/proc/self/mountinfo") return env.readTextFile(file, ctx);
					if (list !== undefined) return { ok: true, value: list };
					return { ok: false, error: { code: "not_found", message: "none" } };
				},
			});
		for (const none of [system("Linux"), system("Linux", ""), system("FreeBSD")]) {
			const [reason, detail] = await refusal(create(at.shop, SLUG, ledger, none));
			assert.deepEqual([reason, detail], ["unsafePlace", "what is mounted there can't be told"]);
		}
		nothing();
		assert.equal((await create(at.shop, SLUG, ledger, system("Darwin"))).kind, "made");
	});

	it("a repository whose disk is gone is said to be gone, not git, and nothing takes its place", async () => {
		await rename(at.shop, `${at.shop}.away`);
		const [reason, detail] = await refusal(create());
		assert.equal(reason, "failed");
		assert.match(detail, /shop is not on disk/);
		assert.deepEqual([existsSync(at.shop), existsSync(root())], [false, false]);
		await rename(`${at.shop}.away`, at.shop);
	});
});

describe("refused, with nothing made", () => {
	it("outside a repository, in a bare one, and where another's folder or branch is", async () => {
		const plain = join(at.dir, "plain");
		await mkdir(plain);
		assert.equal((await refusal(create(plain)))[0], "notRepository");
		assert.notEqual((await create(at.origin)).kind, "made");
		git(at.shop, "branch", `pi/${SLUG}`);
		assert.deepEqual(await refusal(create()), ["branchExists", `pi/${SLUG}`]);
		const taken = join(at.dir, "shop.worktrees", "taken");
		await mkdir(taken, { recursive: true });
		assert.deepEqual(await refusal(create(at.shop, "taken")), ["pathExists", taken]);
		assert.deepEqual([worktrees().length, ledger.rows.size], [1, 0]);
	});

	it("without git", async () => {
		process.env.PATH = join(at.dir, "nothing");
		const got = await create();
		process.env.PATH = path;
		assert.equal(got.kind === "refused" && got.reason, "gitMissing");
	});
});

describe("a folder stands as the session's own", () => {
	let own: Worktree;
	let folder: string;
	const why = (cwd = folder) => standing(env, cwd, own, context);
	beforeEach(async () => {
		({ worktree: own, folder } = await made(create()));
	});

	it("in its worktree, below it too, on its branch", async () => {
		assert.equal(await why(), undefined);
		assert.equal(await why(join(folder, "app")), undefined);
	});

	it("never in the main checkout, another worktree, or outside git", async () => {
		assert.match((await why(at.shop))!, /main checkout/);
		const other = await made(create(at.shop, "other", new Rows()));
		assert.match((await why(other.folder))!, /is not in/);
		assert.match((await why(at.dir))!, /in no git worktree/);
	});

	it("not when it is gone, a plain folder in its place, or another repository there", async () => {
		await rename(folder, `${folder}.moved`);
		assert.match((await why())!, /not on disk/);
		await mkdir(folder);
		assert.match((await why())!, /in no git worktree/);
		await rm(folder, { recursive: true });
		git(at.dir, "clone", "--quiet", at.origin, folder);
		assert.match((await why())!, /main checkout/);
	});

	it("not on another branch or a detached commit, but during a rebase of its own", async () => {
		git(folder, "checkout", "--quiet", "--detach");
		assert.match((await why())!, /on no branch/);
		git(folder, "checkout", "--quiet", "-b", "elsewhere");
		assert.match((await why())!, /on elsewhere, not on pi\//);
		git(folder, "checkout", "--quiet", own.branch);
		await commit(folder, "readme", "ours");
		git(at.shop, "checkout", "--quiet", "-b", "theirs");
		await commit(at.shop, "readme", "theirs");
		assert.throws(() => git(folder, "rebase", "theirs"));
		assert.equal(git(folder, "branch", "--show-current"), "");
		assert.equal(await why(), undefined);
	});
});

it("throws when the machine stops answering: nobody knows what ran there", async () => {
	await assert.rejects(run(lostAfter("status"), ["git", "status"], at.shop, 1000, context), MachineLost);
});
