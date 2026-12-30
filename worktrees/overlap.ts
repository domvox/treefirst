// Which files two worktrees of one repository both change in their commits: the paths only, never what is in them. A
// worktree's changes are those of its branch's commits since it left origin's default branch, as this repository knows it.
// What is not committed is not looked at: to compare a working file git may run a filter the repository names, and none can
// be kept from that for certain. Each ref is read once; from there on git compares the trees of fixed commits, for which
// it opens neither the index nor a file of the worktree. That both change a file is a possible overlap; whether git
// could merge them is not asked. Nothing is written, and nothing fetched: git may use no way to a remote, also not for
// objects a partial clone lacks. What can't be told is said to be so.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { Worktree } from "./contract.ts";
import { GIT_TIMEOUT_MS, type Ran, run, succeeded } from "./git-run.ts";
import type { Overlap } from "./overlap-contract.ts";
import { standing } from "./worktree-git.ts";

/** The most names said of one worktree. */
const NAMED = 20;

/** What a worktree's commits change: the commit it was at, and every path. */
export type Changes = { readonly commit: string; readonly paths: ReadonlySet<string> };

/** No remote may be asked, by any way there is; and git (from 2.44 on) does not even start to for an object it lacks. */
const ALONE = ["env", "GIT_ALLOW_PROTOCOL=", "GIT_NO_LAZY_FETCH=1", "git", "--no-pager", "--no-optional-locks"];

const reading = (env: ExecutionEnv, cwd: string, args: readonly string[], context: Context): Promise<Ran> =>
	run(env, [...ALONE, ...args], cwd, GIT_TIMEOUT_MS, context);

/** Neither `git replace` nor the older `info/grafts` gives a commit other parents than its id stands for. */
const AS_MADE = { GIT_NO_REPLACE_OBJECTS: "1", GIT_GRAFT_FILE: "/dev/null" };

/** `env`, on which git takes every commit as it was made: for who tells what one contains. */
export const asMade = (env: ExecutionEnv): ExecutionEnv =>
	new Proxy(env, {
		get: (target, name) => {
			if (name === "exec") {
				const exec: ExecutionEnv["exec"] = (argv, options, context) =>
					target.exec(argv, { ...options, env: { ...options?.env, ...AS_MADE } }, context);
				return exec;
			}
			const value = Reflect.get(target, name);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});

/** `paths` and every folder they are in. */
const withFolders = (paths: ReadonlySet<string>): ReadonlySet<string> => {
	const all = new Set(paths);
	for (const path of paths)
		for (let at = path.lastIndexOf("/"); at > 0; at = path.lastIndexOf("/", at - 1)) all.add(path.slice(0, at));
	return all;
};

/** The full id of the commit `ref` is at now; `undefined` when git has none. */
async function commitAt(env: ExecutionEnv, cwd: string, ref: string, context: Context): Promise<string | undefined> {
	const asked = await reading(env, cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], context);
	return succeeded(asked) ? idIn(asked.stdout) : undefined;
}

const idIn = (text: string) => /^([0-9a-f]{40}|[0-9a-f]{64})\n$/.exec(text)?.[1];

/** The paths in which the trees of commits `from` and `to` differ; `undefined` when that can't be told. */
async function pathsApart(
	env: ExecutionEnv,
	cwd: string,
	from: string,
	to: string,
	context: Context,
): Promise<ReadonlySet<string> | undefined> {
	const names = ["-r", "-z", "--name-only", "--no-renames", "--no-ext-diff", "--no-textconv"];
	// A submodule is its commit in the tree, which is a path as any other; nothing in it is looked at.
	const args = ["diff-tree", ...names, "--ignore-submodules=none", from, to, "--"];
	const asked = await reading(env, cwd, args, context);
	return succeeded(asked) ? new Set(asked.stdout.split("\0").filter((each) => each !== "")) : undefined;
}

/** Origin's default branch and the commit it is at, as the repository at `cwd` remembers both; `undefined`: it doesn't. */
export async function originBranch(
	env: ExecutionEnv,
	cwd: string,
	context: Context,
): Promise<{ readonly name: string; readonly commit: string } | undefined> {
	const asked = await reading(env, cwd, ["symbolic-ref", "--quiet", ORIGIN_HEAD], context);
	const ref = succeeded(asked) ? asked.stdout.trim() : "";
	if (!ref.startsWith("refs/remotes/origin/")) return undefined;
	const commit = await commitAt(env, cwd, ref, context);
	return commit === undefined ? undefined : { name: ref.slice("refs/remotes/origin/".length), commit };
}
const ORIGIN_HEAD = "refs/remotes/origin/HEAD";

/** The commit that branch is at. */
export const originDefault = async (env: ExecutionEnv, cwd: string, context: Context): Promise<string | undefined> =>
	(await originBranch(env, cwd, context))?.commit;

/** What the commits of worktree `own` change against commit `base`; `undefined` when that can't be told. */
export async function changesOf(
	env: ExecutionEnv,
	own: Worktree,
	base: string,
	context: Context,
): Promise<Changes | undefined> {
	const { path } = own;
	if ((await standing(env, path, own, context)) !== undefined) return undefined;
	const commit = await commitAt(env, path, "HEAD", context);
	if (commit === undefined) return undefined;
	const left = await reading(env, path, ["merge-base", base, commit], context);
	const from = succeeded(left) ? idIn(left.stdout) : undefined;
	const paths = from === undefined ? undefined : await pathsApart(env, path, from, commit, context);
	return paths === undefined ? undefined : { commit, paths };
}

/** Whether worktree `own` still stands as it was made, at the commit `changes` were read of. */
export async function isStill(
	env: ExecutionEnv,
	own: Worktree,
	{ commit }: Pick<Changes, "commit">,
	context: Context,
): Promise<boolean> {
	return (
		(await standing(env, own.path, own, context)) === undefined &&
		(await commitAt(env, own.path, "HEAD", context)) === commit
	);
}

/** Whether commit `within` contains commit `commit`; `undefined` when git can't say. */
export async function contains(
	env: ExecutionEnv,
	cwd: string,
	commit: string,
	within: string,
	context: Context,
): Promise<boolean | undefined> {
	const asked = await reading(env, cwd, ["merge-base", "--is-ancestor", commit, within], context);
	if (asked.kind !== "ran") return undefined;
	if (asked.exitCode === 0) return true;
	// Git's word for no; any other code is a failure.
	return asked.exitCode === 1 ? false : undefined;
}

/** The files `own` with `ours` and another worktree with `theirs` both change; `null`: none, `undefined`: not known. */
export async function between(
	env: ExecutionEnv,
	own: Worktree,
	ours: Changes,
	theirs: Changes,
	context: Context,
): Promise<Pick<Overlap, "files" | "more"> | null | undefined> {
	const [here, there] = [withFolders(ours.paths), withFolders(theirs.paths)];
	// A file in one may be a folder in the other.
	const shared = [...new Set([...ours.paths, ...theirs.paths])].filter((path) => here.has(path) && there.has(path));
	if (shared.length === 0) return null;
	const apart = await pathsApart(env, own.path, ours.commit, theirs.commit, context);
	if (apart === undefined) return undefined;
	// What both committed alike (one was made from the other's branch, say) is no overlap.
	const differ = withFolders(apart);
	const both = shared.filter((path) => differ.has(path)).sort();
	if (both.length === 0) return null;
	return { files: both.slice(0, NAMED).map((path) => path.slice(0, 4096)), more: Math.max(0, both.length - NAMED) };
}
