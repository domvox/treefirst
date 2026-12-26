// The gate's parts by themselves: the check a pinned `bash` makes in its own shell (run by a real one), where a `write`
// or `edit` may go, and how the switch is read. The gate whole, on a real server: `server.test.ts`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { FREE, guarded, nearestOf, neededBy, placedIn } from "../gate.ts";
import { git, type Repositories, repositories } from "./repositories.ts";

let at: Repositories;
let env: ExecutionEnv;
/** A linked worktree whose name needs quoting. */
let tree: string;
beforeEach(async () => {
	at = await repositories();
	env = new NodeExecutionEnv({ cwd: at.shop }) as unknown as ExecutionEnv;
	tree = join(at.dir, "it's $HOME `x`");
	git(at.shop, "worktree", "add", "--quiet", "-b", "own", tree);
});
afterEach(() => at.remove());

describe("a pinned command", () => {
	/** Runs `command`, guarded for `folder` of `tree`, in a shell started in `cwd`. */
	const shell = (command: string, cwd: string, folder = tree, vars = {}) =>
		spawnSync("bash", ["-c", guarded(command, folder, tree)], {
			cwd,
			encoding: "utf8",
			env: { ...process.env, ...vars },
		});

	it("runs in the verified folder, with its exit code, a here-document and an open comment as written", () => {
		assert.equal(shell("pwd -P", tree).stdout.trim(), tree);
		assert.equal(shell("pwd -P", join(tree, "app"), join(tree, "app")).stdout.trim(), join(tree, "app"));
		assert.equal(shell("cat <<'X'\na $b\nX\nexit 3 # done", tree).stdout, "a $b\n");
		assert.equal(shell("exit 3", tree).status, 3);
	});

	it("runs nothing when its shell is elsewhere, or the worktree is no linked one any more", async () => {
		const moved = shell("touch marker", at.shop);
		assert.equal(moved.status, 97);
		assert.match(moved.stderr, /nothing was run: this shell is in .*shop/);
		assert.equal(existsSync(join(at.shop, "marker")), false);
		await rename(join(tree, ".git"), join(tree, "git-was"));
		assert.equal(shell("touch marker", tree).status, 97);
		await mkdir(join(tree, ".git"));
		assert.equal(shell("touch marker", tree).status, 97);
		assert.equal(existsSync(join(tree, "marker")), false);
	});

	it("runs git on the worktree whatever GIT_DIR says, and none of the shared hooks", async () => {
		const ran = join(at.dir, "hook-ran");
		const hook = join(at.shop, ".git", "hooks", "pre-commit");
		await mkdir(join(at.shop, ".git", "hooks"), { recursive: true });
		await writeFile(hook, `#!/bin/sh\ntouch '${ran}'\n`);
		await chmod(hook, 0o755);
		const done = shell("echo x > x && git add x && git commit -qm x && git branch --show-current", tree, tree, {
			GIT_DIR: join(at.shop, ".git"),
			GIT_WORK_TREE: at.shop,
		});
		assert.equal(done.stdout.trim(), "own", done.stderr);
		assert.equal(existsSync(ran), false);
		assert.equal(git(at.shop, "log", "-1", "--format=%s", "main"), "Add app/index", "main has no new commit");
	});
});

describe("where a file may be written", () => {
	const placed = (path: string, folder = tree) => placedIn(env, path, folder, tree, context);
	const why = async (path: string, folder?: string) => {
		const got = await placed(path, folder);
		return typeof got === "string" ? `allowed: ${got}` : got.why;
	};

	it("is the worktree, by the file's full real path, from the verified folder", async () => {
		assert.equal(await placed("new"), join(tree, "new"));
		assert.equal(await placed("a/b/c", join(tree, "app")), join(tree, "app", "a/b/c"));
		assert.equal(await placed("../readme", join(tree, "app")), join(tree, "readme"));
		assert.equal(await placed(join(tree, "readme")), join(tree, "readme"));
	});

	it("is not the main checkout, a home, a parent, or git's own", async () => {
		for (const path of [join(at.shop, "readme"), "../shop/readme", "../shop/new/file", "~/x", "/etc/hosts"])
			assert.match(await why(path), /is outside/, path);
		assert.match(await why(`file://${at.shop}/readme`), /is outside/);
		assert.match(await why(".git"), /git's own/);
		assert.match(await why("."), /git's own/);
		assert.match(await why(`${tree}-beside/x`), /is outside/);
	});

	it("is not behind a link that leads out, there or not", async () => {
		await symlink(at.shop, join(tree, "out"));
		await symlink(join(at.shop, "later"), join(tree, "dangling"));
		assert.match(await why("out/readme"), /is outside/);
		assert.match(await why("out/new/file"), /is outside/);
		assert.match(await why("dangling"), /link to nothing/);
		await symlink(join(tree, "app"), join(tree, "in"));
		assert.equal(await placed("in/index2"), join(tree, "app", "index2"));
	});
});

describe("the switch", () => {
	const still = (value: unknown) => constant(value as never) as never;
	const held = (on: boolean | undefined, kind = "live") => still({ state: still({ kind }), on: () => on });

	it("is what the nearest one says now; unreadable or missing is neither on nor off", async () => {
		assert.equal(await neededBy(held(true), 50)(context), true);
		assert.equal(await neededBy(held(false), 50)(context), false);
		assert.equal(await neededBy(held(undefined), 50)(context), undefined);
		assert.equal(await neededBy(held(false, "loading"), 50)(context), undefined, "never settled");
		assert.equal(await neededBy(still(undefined), 50)(context), undefined, "none held");
	});
});

it("takes the switch nearest the session, whatever order they come in", () => {
	// As Pi Roam counts: 0 in the session itself, one more for each place above it (`topology.test.ts` has it whole).
	const [pi, outer, inner] = [{ depth: 3 }, { depth: 2 }, { depth: 1 }];
	for (const things of [
		[pi, outer, inner],
		[inner, outer, pi],
		[outer, inner, pi],
	])
		assert.equal(nearestOf(things), inner);
	assert.equal(nearestOf([]), undefined);
});

it("frees no tool that runs or changes something where the agents work", () => {
	const names = [...FREE].filter((name) => /bash|write|edit|open|exec|install|switch|mcp|apply/.test(name));
	assert.deepEqual(names, []);
});
