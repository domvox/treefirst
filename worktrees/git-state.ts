// What both a pull request and a removal ask git about a worktree this plugin made: its git folder, an operation under
// way in it, what is not committed. Only reads.

import { createHash } from "node:crypto";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { GIT_TIMEOUT_MS, onDisk, run, succeeded } from "./git-run.ts";
import { joinPath } from "./names.ts";
import { git } from "./worktree-git.ts";

/** Git's own folder of the worktree at `path`; `undefined` when git can't say. */
export async function gitFolderOf(env: ExecutionEnv, path: string, context: Context): Promise<string | undefined> {
	const asked = await git(env, path, ["rev-parse", "--path-format=absolute", "--git-dir"], context);
	return succeeded(asked) ? asked.stdout.replace(/\r?\n$/, "") || undefined : undefined;
}

/** What git keeps in a worktree's folder while something is not finished there. */
const UNDER_WAY = {
	"rebase-merge": "a rebase",
	"rebase-apply": "a rebase",
	MERGE_HEAD: "a merge",
	CHERRY_PICK_HEAD: "a cherry-pick",
	REVERT_HEAD: "a revert",
	sequencer: "a cherry-pick or revert",
	BISECT_LOG: "a bisect",
	"index.lock": "a git command",
} as const;

/** What is under way in the worktree with git folder `folder` (`""`: nothing). */
export async function underWay(env: ExecutionEnv, folder: string, context: Context): Promise<string> {
	for (const [name, what] of Object.entries(UNDER_WAY))
		if ((await onDisk(env, joinPath(folder, name), context)) !== false) return what;
	return "";
}

/** The files not committed at `path`, and those git ignores; `undefined` when git can't say. */
export async function filesOf(
	env: ExecutionEnv,
	path: string,
	context: Context,
): Promise<{ readonly changed: readonly string[]; readonly ignored: readonly string[] } | undefined> {
	const args = ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--no-renames"];
	const more = ["--untracked-files=all", "--ignored=matching", "--ignore-submodules=none"];
	const asked = await git(env, path, [...args, ...more], context);
	if (!succeeded(asked)) return undefined;
	const entries = asked.stdout.split("\0").filter((entry) => entry !== "");
	const named = (ignored: boolean) =>
		entries.filter((entry) => entry.startsWith("!! ") === ignored).map((entry) => entry.slice(3));
	return { changed: named(false), ignored: named(true) };
}

/** How many files not committed are read to tell their contents, and how many in one command. */
const READ_MAX = 2000;
const READ_AT_ONCE = 200;

/**
 * What stands for the files not committed at `path`: which, how each is staged, and what each holds; two of it are the
 * same only when all of that is. `undefined`: it can't be told, as of links, of a repository inside and of too many. git
 * writes nothing for it and runs no filter; files it ignores are not in it.
 */
export async function contentsOf(env: ExecutionEnv, path: string, context: Context): Promise<string | undefined> {
	const args = ["--no-optional-locks", "status", "--porcelain=v2", "-z", "--no-renames"];
	const asked = await git(env, path, [...args, "--untracked-files=all", "--ignore-submodules=none"], context);
	if (!succeeded(asked)) return undefined;
	const files: string[] = [];
	for (const entry of asked.stdout.split("\0").filter((each) => each !== "")) {
		// `1 XY sub mH mI mW hH hI path`: `sub` is `N...` unless it is a repository inside, `mW` the kind on the disk.
		const changed = /^1 .. (.)... \d+ \d+ (\d+) \S+ \S+ (.+)$/s.exec(entry);
		const file = changed === null ? /^\? (.+)$/s.exec(entry)?.[1] : changed[3];
		if (file === undefined || file.endsWith("/") || (changed !== null && changed[1] !== "N")) return undefined;
		if (changed?.[2] !== "000000") files.push(`./${file}`);
	}
	if (files.length > READ_MAX) return undefined;
	const held: string[] = [];
	for (let at = 0; at < files.length; at += READ_AT_ONCE) {
		const some = files.slice(at, at + READ_AT_ONCE);
		// What a link leads to is not what is here.
		const links = await run(
			env,
			["find", ...some, "-prune", "!", "-type", "f", "-print"],
			path,
			GIT_TIMEOUT_MS,
			context,
		);
		if (!succeeded(links) || links.stdout !== "") return undefined;
		const read = await git(env, path, ["hash-object", "--no-filters", "--", ...some], context);
		const hashes = succeeded(read) ? read.stdout.trim().split("\n") : [];
		if (hashes.length !== some.length) return undefined;
		held.push(...hashes);
	}
	return createHash("sha256")
		.update(JSON.stringify([asked.stdout, held]))
		.digest("hex");
}

/** The number git prints for `args` in `cwd`; `undefined` when it prints none. */
export async function countOf(
	env: ExecutionEnv,
	cwd: string,
	args: readonly string[],
	context: Context,
): Promise<number | undefined> {
	const asked = await git(env, cwd, args, context);
	return succeeded(asked) && /^\d+$/.test(asked.stdout.trim()) ? Number(asked.stdout.trim()) : undefined;
}
