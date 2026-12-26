// Whether a worktree made now lands where it should: in `<repository>.worktrees`, a plain folder beside the repository
// and on its disk. Asked before anything is fetched, right before git makes one and again after (`make` in
// `worktree-git.ts`): git follows whatever
// is there, so a link, another disk mounted there, or a repository that is itself where a disk is mounted (what is beside
// it is on the disk below) would put the files elsewhere without a word. What can't be told is refused too. A machine
// lost on the way ends it with `MachineLost`.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { Refused } from "./contract.ts";
import { GIT_TIMEOUT_MS, MachineLost, run } from "./git-run.ts";
import { parentOf, worktreesFolderOf } from "./names.ts";

/** How the folders stood at one look: `seen`, each with its disk and its own number there, as text a store can keep. */
export type Beside = { readonly kind: "beside"; readonly seen: string };

const unsafe = (detail: string): Refused => ({ kind: "refused", reason: "unsafePlace", detail: detail.slice(0, 1000) });

/**
 * How the place of worktree `path` of `repository` stands now. `before`: what an earlier look saw (`""`: none); none of
 * it may be another folder now. `made`: git made the worktree, so it has to be there.
 */
export async function beside(
	env: ExecutionEnv,
	repository: string,
	path: string,
	{ before, made }: { readonly before: string; readonly made: boolean },
	context: Context,
): Promise<Beside | Refused> {
	const root = worktreesFolderOf(repository);
	if (parentOf(path) !== root) return unsafe(`${path} is not in ${root}`);
	const folders = [repository, parentOf(repository)];
	for (const folder of [root, path]) {
		// Not through a link.
		const found = await env.fileInfo(folder, context);
		if (!found.ok && found.error.code === "unknown") throw new MachineLost(found.error.message);
		if (!found.ok && (found.error.code !== "not_found" || made)) return unsafe(`${folder} can't be read`);
		if (!found.ok) continue;
		if (found.value.kind !== "directory") return unsafe(`${folder} is a ${KINDS[found.value.kind]}, not a folder`);
		folders.push(folder);
	}
	const mounted = await mounts(env, context);
	if (mounted === undefined) return unsafe("what is mounted there can't be told");
	const mount = [repository, root, path].find((folder) => mounted.has(folder));
	if (mount !== undefined) return unsafe(`something is mounted at ${mount}`);
	const ids = await identities(env, folders, context);
	if (ids === undefined) return unsafe(`which disk ${folders.join(", ")} are on can't be told`);
	const disk = (folder: string) => ids.get(folder)?.split(":")[0];
	const other = folders.find((folder) => disk(folder) !== disk(repository));
	if (other !== undefined) return unsafe(`${other} is not on the disk of ${repository}`);
	const earlier: readonly (readonly [string, string])[] = before === "" ? [] : JSON.parse(before);
	for (const [folder, id] of earlier)
		if (ids.get(folder) !== id) return unsafe(`${folder} became another folder while the worktree was made`);
	return { kind: "beside", seen: JSON.stringify([...ids]) };
}

const KINDS = { file: "file", symlink: "link" } as const;

/**
 * Where something is mounted, by Linux's own list: a folder of the same disk mounted elsewhere has that disk's number.
 * Empty on macOS, which has no such mounts and no list; `undefined` when it can't be told.
 */
async function mounts(env: ExecutionEnv, context: Context): Promise<ReadonlySet<string> | undefined> {
	const read = await env.readTextFile("/proc/self/mountinfo", context);
	if (read.ok) {
		const points = read.value.split("\n").map((line) => line.split(" ")[4] ?? "");
		// A space, tab, line end or backslash is written as `\` and three octal digits.
		const mounted = new Set(
			points.map((at) => at.replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8)))),
		);
		// Something is always mounted at `/`: a list without it is not whole.
		return mounted.has("/") ? mounted : undefined;
	}
	if (read.error.code === "unknown") throw new MachineLost(read.error.message);
	const system = await run(env, ["uname", "-s"], "/", GIT_TIMEOUT_MS, context);
	return system.kind === "ran" && system.stdout.trim() === "Darwin" ? new Set() : undefined;
}

/** The disk and the number there of each of `folders`; `undefined` when `stat` does not say. */
async function identities(
	env: ExecutionEnv,
	folders: readonly string[],
	context: Context,
): Promise<ReadonlyMap<string, string> | undefined> {
	// GNU's and BusyBox's `stat`, then BSD's and macOS's: each fails at the other's option.
	for (const option of ["-c", "-f"]) {
		const ran = await run(env, ["stat", option, "%d:%i", ...folders], folders[0]!, GIT_TIMEOUT_MS, context);
		if (ran.kind !== "ran" || ran.exitCode !== 0) continue;
		const lines = ran.stdout.trim().split("\n");
		if (lines.length === folders.length && lines.every((line) => /^-?\d+:\d+$/.test(line)))
			return new Map(folders.map((folder, i) => [folder, lines[i]!]));
	}
	return undefined;
}
