// Whether a worker gets the instruction files its orchestrator's session does. Pi Roam reads them from the folders a
// session stands in, so a file that is only in the main checkout never reaches a worker, and it gives plugins no way to
// ask what a session gets, nor to hand a file on. Nothing is copied here: a worker that would get other files is not
// started, and the refusal names the file, never what is in it nor what git or its filters print. What reaches every
// session of a project is the project's Instructions in Pi, a file above the repository, and one committed and pushed.
//
// Stricter than Pi Roam, which takes the first of `FILES` in each folder: every one of them must be the same, so which
// it takes doesn't matter. `CLAUDE.local.md` it never reads, in no session, so one that is there is refused too.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { Refused } from "./contract.ts";
import { GIT_TIMEOUT_MS, MachineLost, onDisk, run, succeeded } from "./git-run.ts";
import { joinPath, parentOf } from "./names.ts";

/** The files Pi Roam reads in each folder from `/` down to the session's (its prompt plugin's `NAMES`). */
const FILES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"] as const;

const LOCAL = "CLAUDE.local.md";

/** Where the orchestrator's session stands: `folder` in the worktree `top` (the main checkout, or one of its own). */
export type Primary = { readonly repository: string; readonly top: string; readonly folder: string };

const unlike = (detail: string): Refused => ({
	kind: "refused",
	reason: "instructions",
	detail: detail.slice(0, 1000),
});

/** `folder` and every folder above it. */
function upFrom(folder: string): readonly string[] {
	const folders = [folder];
	for (;;) {
		const above = parentOf(folders.at(-1)!);
		if (above === folders.at(-1)) return folders;
		folders.push(above);
	}
}

/** The checkouts whose files a worker's are compared with: the main one, and the one the orchestrator is in. */
const checkouts = ({ repository, top }: Primary) => [...new Set([repository, top])];

/**
 * Which instruction file only one of `primary` and a worker in a worktree right below `workers` would get, whatever that
 * is made from, if there is one.
 */
export async function onlyHere(
	env: ExecutionEnv,
	primary: Primary,
	workers: string,
	context: Context,
): Promise<Refused | undefined> {
	const { repository, top, folder } = primary;
	const first = async (folders: readonly string[], names: readonly string[]): Promise<string | undefined> => {
		const paths = folders.flatMap((each) => names.map((name) => joinPath(each, name)));
		const found = await Promise.all(paths.map((path) => onDisk(env, path, context)));
		return paths.find((_, i) => found[i] !== false);
	};
	const theirs = upFrom(workers);
	const local = await first([...new Set([...upFrom(folder), ...upFrom(repository), ...theirs])], [LOCAL]);
	if (local !== undefined) return unlike(`${local} is read by no agent here`);
	const deeper = await first(upFrom(folder).slice(0, upFrom(folder).indexOf(top)), FILES);
	if (deeper !== undefined) return unlike(`${deeper} is below the repository's top folder, where workers start`);
	const extra = await first([workers], FILES);
	if (extra !== undefined) return unlike(`${extra} would reach workers only`);
	// The orchestrator's own worktree may be anywhere, and so may a worker's an earlier version made through a link.
	const ours = upFrom(parentOf(top));
	const apart = [...ours.filter((each) => !theirs.includes(each)), ...theirs.filter((each) => !ours.includes(each))];
	const above = await first(apart, FILES);
	if (above !== undefined) return unlike(`${above} does not reach both this session and its workers`);
	return inGit(env, primary, ["ls-files", "--others", "--", ...FILES], "is not in git", context);
}

/** Which instruction file of `primary` is not as commit `base` has it, which a worker is made from. */
export function unlikeBase(
	env: ExecutionEnv,
	primary: Primary,
	base: string,
	context: Context,
): Promise<Refused | undefined> {
	const args = ["--no-optional-locks", "diff", "--name-only", "--no-ext-diff", base, "--", ...FILES, LOCAL];
	return inGit(env, primary, args, `is not as in ${base.replace(/^refs\/(remotes|heads)\//, "")}`, context);
}

/** The first file git names in a checkout of `primary`, asked with `args`: `why` is what is wrong with it. */
async function inGit(
	env: ExecutionEnv,
	primary: Primary,
	args: readonly string[],
	why: string,
	context: Context,
): Promise<Refused | undefined> {
	for (const checkout of checkouts(primary)) {
		const asked = await run(env, ["git", ...args], checkout, GIT_TIMEOUT_MS, context);
		if (!succeeded(asked)) return unlike(`those in ${checkout} can't be compared by git`);
		const [file = ""] = asked.stdout.split("\n");
		if (file !== "") return unlike(`${joinPath(checkout, file)} ${why}`);
	}
	return undefined;
}

/**
 * Which instruction file of `primary` reads otherwise in the worker's own worktree `path`: the files themselves. One that
 * is there and can't be read, in either, is refused: nobody knows what is in it.
 */
export async function unlikeIn(
	env: ExecutionEnv,
	primary: Primary,
	path: string,
	context: Context,
): Promise<Refused | undefined> {
	/** The file's text; `null`: there is none. */
	const read = async (file: string): Promise<string | null | Refused> => {
		const text = await env.readTextFile(file, context);
		if (text.ok) return text.value;
		if (text.error.code === "unknown") throw new MachineLost(text.error.message);
		return text.error.code === "not_found" ? null : unlike(`${file} can't be read`);
	};
	const local = joinPath(path, LOCAL);
	if ((await onDisk(env, local, context)) !== false) return unlike(`${local} is read by no agent here`);
	for (const checkout of checkouts(primary))
		for (const name of FILES) {
			const [here, there] = [await read(joinPath(checkout, name)), await read(joinPath(path, name))];
			for (const each of [here, there]) if (each !== null && typeof each !== "string") return each;
			if (here !== there) return unlike(`${joinPath(checkout, name)} reads otherwise in ${path}`);
		}
	return undefined;
}
