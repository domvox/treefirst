// A review's own checkout, by git: what the worker's commit is (`subjectOf`), a worktree of exactly that commit on no
// branch (`makeCheckout`), whether it is still that (`quickLook`, `fullLook`), whether a finding's file and line are there
// (`placed`), and its removal (`removeCheckout`). Its claim, as every worktree's here, is the reason git has it locked for.
//
// The full look trusts nothing git remembers of the files: it fills an index of its own from the commit and holds the
// files to that. So one git was told to overlook shows, and one changed behind the times git caches. A look says `unread`
// where it can't tell: that is neither intact nor changed. What it finds are accidents, not someone who means harm: a
// change made and undone between two looks leaves nothing to see.

import { randomUUID } from "node:crypto";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { beside } from "./beside.ts";
import type { Worktree } from "./contract.ts";
import {
	ADD_TIMEOUT_MS,
	GIT_TIMEOUT_MS,
	MachineLost,
	onDisk,
	type Ran,
	run,
	succeeded,
	TOO_LONG,
	whyNot,
} from "./git-run.ts";
import { filesOf, gitFolderOf, underWay } from "./git-state.ts";
import { baseName, joinPath, parentOf, worktreesFolderOf } from "./names.ts";
import { originDefault } from "./overlap.ts";
import { processesIn } from "./removal.ts";
import { RULES_MAX } from "./review-task.ts";
import type { DiscardAnswer, ReviewId } from "./reviewer-contract.ts";
import { git, realPlaceOf, recorded, standing } from "./worktree-git.ts";

/** What git says of a checkout made for review `review`: the reason it is locked for. */
export const claimOfReview = (review: ReviewId): string => `domko.worktrees review ${review}`;

/** A review's checkout: where it is, and the commit it is of. */
export type Checkout = {
	readonly review: ReviewId;
	readonly repository: string;
	readonly path: string;
	readonly commit: string;
};

/** `unsure`: git has the worktree for other work, or can't read what it is at, so nothing read of it may be told. */
export type NoAnswer = { readonly kind: "no"; readonly why: string; readonly unsure?: true };
const no = (why: string): NoAnswer => ({ kind: "no", why });

const id = (ran: Ran): string | undefined =>
	succeeded(ran) ? /^([0-9a-f]{40}|[0-9a-f]{64})\n$/.exec(ran.stdout)?.[1] : undefined;

/** The files Pi reads in a folder, in its order, and those other programs' agents do. */
const RULES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"] as const;
const FILES = new Set([...RULES, "CLAUDE.local.md", "GEMINI.md"].map((name) => name.toLowerCase()));
const FOLDERS = new Set([".pi", ".agents", ".claude"]);

/** Whether agents take instructions from the file at `path`, at any depth and in any spelling. */
export function instructs(path: string): boolean {
	const parts = path.toLowerCase().split("/");
	return (
		FILES.has(parts.at(-1)!) || parts.slice(0, -1).some((part) => FOLDERS.has(part)) || FOLDERS.has(parts.at(-1)!)
	);
}

/** The folder of `repository`'s worktrees, as its disk spells it: git answers with that, whatever it was asked with. */
export const folderFor = async (env: ExecutionEnv, repository: string, context: Context): Promise<string> =>
	parentOf(await realPlaceOf(env, joinPath(worktreesFolderOf(repository), "any"), context));

/** What stands in the folder of `repository`'s worktrees that would instruct a session there; `undefined`: nothing. */
export async function instructionsAbove(
	env: ExecutionEnv,
	repository: string,
	context: Context,
): Promise<string | undefined> {
	const names = [...RULES, "CLAUDE.local.md", ".pi", ".agents"];
	const paths = names.map((name) => joinPath(worktreesFolderOf(repository), name));
	// What can't be read may be there.
	for (const path of paths) if ((await onDisk(env, path, context)) !== false) return path;
	return undefined;
}

/** The worker's work as git has it: its commit, that commit's files, and where it left origin's default branch. */
export type Work = {
	readonly kind: "work";
	readonly commit: string;
	readonly tree: string;
	readonly base: string;
	/** How many files are not committed. */
	readonly uncommitted: number;
	/** What is not finished there (`""`: nothing). */
	readonly underWay: string;
};

/**
 * What `own` stands at now; or, in words without what git printed, why that can't be said. `tip`: the commit to take for
 * origin's default branch, for who holds several worktrees to the same one; without it, where that branch is now.
 */
export async function workOf(
	env: ExecutionEnv,
	own: Worktree,
	context: Context,
	tip?: string,
): Promise<Work | NoAnswer> {
	const { path } = own;
	const amiss = await standing(env, path, own, context);
	if (amiss !== undefined) return { ...no(amiss), unsure: true };
	const folder = await gitFolderOf(env, path, context);
	const files = await filesOf(env, path, context);
	const commit = id(await git(env, path, ["rev-parse", "--verify", "HEAD^{commit}"], context));
	if (folder === undefined || files === undefined || commit === undefined)
		return { ...no("git can't read its worktree now"), unsure: true };
	const main = tip ?? (await originDefault(env, path, context));
	if (main === undefined) return no("the repository does not know origin's default branch");
	const base = id(await git(env, path, ["merge-base", main, commit], context));
	const tree = id(await git(env, path, ["rev-parse", "--verify", `${commit}^{tree}`], context));
	if (base === undefined || tree === undefined) return no("where it left origin's default branch can't be read");
	const busy = await underWay(env, folder, context);
	return { kind: "work", commit, tree, base, uncommitted: files.changed.length, underWay: busy };
}

/** The paths in which commits `from` and `to` differ; `undefined` when git can't say. */
export async function changedBetween(
	env: ExecutionEnv,
	cwd: string,
	from: string,
	to: string,
	context: Context,
): Promise<readonly string[] | undefined> {
	const names = [
		"-r",
		"-z",
		"--name-only",
		"--no-renames",
		"--no-ext-diff",
		"--no-textconv",
		"--ignore-submodules=none",
	];
	const asked = await git(env, cwd, ["diff-tree", ...names, from, to, "--"], context);
	return succeeded(asked) ? asked.stdout.split("\0").filter((each) => each !== "") : undefined;
}

/** How many links one name may lead through: more than anybody needs, and an end to a circle. */
const LINKS_MAX = 16;

/** More than this of a file git is not asked for: it is no text anybody hands on. */
const RULES_BYTES = 1_000_000;

/**
 * The project's rules a reviewer is given. `at`: the file they stand in, which a link may lead to (`""`: none). `unread`:
 * there are some that a worker gets, or may get, and these lack.
 */
export type ProjectRules = {
	readonly rules: { readonly file: string; readonly text: string; readonly cut: boolean } | null;
	readonly at: string;
	readonly unread: boolean;
};

/**
 * The project's rules as commit `base` has them at its top, by what Pi does in a worker's folder: the first of `RULES`
 * that reads as a file, through links, too, and in the spelling the disk takes for the same. Read from that commit alone.
 * What Pi may read there and this can't, a link out of the repository, to nothing or in a circle, a submodule, a file a
 * filter makes, is never told as no rules: `unread`.
 */
export async function rulesAt(
	env: ExecutionEnv,
	cwd: string,
	base: string,
	context: Context,
): Promise<ProjectRules | NoAnswer> {
	const unreadable = no("the project's rules can't be read");
	const asked = (args: readonly string[]) => git(env, cwd, args, context);
	const folds = await asked(["config", "--type=bool", "--get", "core.ignoreCase"]);
	if (folds.kind !== "ran") return unreadable;
	const plainly = (name: string) => (folds.stdout.trim() === "true" ? name.toLowerCase() : name);
	const trees = new Map<string, readonly Entry[] | undefined>();
	const entriesOf = async (tree: string): Promise<readonly Entry[] | undefined> => {
		if (!trees.has(tree)) trees.set(tree, entriesIn(await asked(["ls-tree", "-z", tree])));
		return trees.get(tree);
	};
	const listed = await asked(["ls-tree", "-z", base]);
	// More names than are taken from git: it is no less so the next time.
	if (listed.kind === "failed" && listed.detail.endsWith(TOO_LONG)) return { rules: null, at: "", unread: true };
	const top = entriesIn(listed);
	if (top === undefined) return unreadable;
	trees.set(base, top);
	const named = (entries: readonly Entry[], name: string) =>
		entries.filter((each) => plainly(each.name) === plainly(name));
	/** The file `name` leads to in the commit; `undefined`: none of it, or this can't say. */
	const led = async (name: string): Promise<Led | undefined> => {
		const folders: { readonly tree: string; readonly name: string }[] = [{ tree: base, name: "" }];
		let steps = [name];
		for (let links = 0; steps.length > 0; ) {
			const [step = "", ...rest] = steps;
			steps = rest;
			if (step === "" || step === ".") continue;
			if (step === "..") {
				if (folders.length === 1) return undefined;
				folders.pop();
				continue;
			}
			const [entry, ...others] = named((await entriesOf(folders.at(-1)!.tree)) ?? [], step);
			if (entry === undefined || others.length > 0) return undefined;
			if (entry.type === "tree") folders.push({ tree: entry.id, name: entry.name });
			else if (entry.type !== "blob") return undefined;
			else if (entry.mode !== "120000") {
				const path = [...folders.slice(1).map((each) => each.name), entry.name].join("/");
				return rest.length === 0 ? { blob: entry.id, path } : undefined;
			} else {
				const target = await asked(["cat-file", "blob", entry.id]);
				if (!succeeded(target) || target.stdout.startsWith("/") || ++links > LINKS_MAX) return undefined;
				steps = [...target.stdout.split("/"), ...rest];
			}
		}
		return undefined;
	};
	let unread = false;
	for (const file of RULES) {
		if (named(top, file).length === 0) continue;
		const found = await led(file);
		const text = found && (await textOf(env, cwd, base, found, context));
		if (text === undefined) {
			// Pi goes on to the next name where this is no file, and so does this; but nobody here knows that it is none.
			unread = true;
			continue;
		}
		// An empty file is the one Pi takes, and gives nothing of.
		const rules = text === "" ? null : { file, text: text.slice(0, RULES_MAX), cut: text.length > RULES_MAX };
		return { rules, at: found!.path, unread };
	}
	return { rules: null, at: "", unread };
}

/** A file of a commit: its content, and where it stands. */
type Led = { readonly blob: string; readonly path: string };

type Entry = { readonly mode: string; readonly type: string; readonly id: string; readonly name: string };

/** What `git ls-tree -z` listed; `undefined`: it did not. */
const entriesIn = (listed: Ran): readonly Entry[] | undefined =>
	succeeded(listed)
		? listed.stdout.split("\0").flatMap((entry) => {
				const [, mode, type, id, name] = /^(\d+) (\S+) (\S+)\t(.+)$/s.exec(entry) ?? [];
				return mode === undefined || type === undefined || id === undefined || name === undefined
					? []
					: [{ mode, type, id, name }];
			})
		: undefined;

/** The text of file `of` as commit `base` lays it out, where that is what git keeps of it; `undefined`: it may not be. */
async function textOf(
	env: ExecutionEnv,
	cwd: string,
	base: string,
	{ blob, path }: Led,
	context: Context,
): Promise<string | undefined> {
	const asked = (args: readonly string[]) => git(env, cwd, args, context);
	// Git LFS keeps a pointer, git-crypt a cipher: what a filter makes of it is not asked for, as that runs a program.
	const folder = await gitFolderOf(env, cwd, context);
	if (folder === undefined) return undefined;
	// By the commit alone, in an index of its own: git before 2.40 can't be asked of a commit, and never by the files that
	// are there now, which the worker may have changed.
	const index = joinPath(folder, `domko-rules-${randomUUID()}`);
	const of = (...args: readonly string[]) =>
		run(env, ["env", `GIT_INDEX_FILE=${index}`, "git", ...args], cwd, GIT_TIMEOUT_MS, context);
	let set: Ran;
	try {
		if (!succeeded(await of("read-tree", base))) return undefined;
		set = await of("check-attr", "--cached", "-z", "filter", "working-tree-encoding", "--", path);
	} finally {
		await env.remove(index, { force: true }, context).catch(() => undefined);
	}
	if (!succeeded(set)) return undefined;
	const values = set.stdout.split("\0").filter((_, at) => at % 3 === 2);
	if (values.some((value) => value !== "unspecified" && value !== "unset")) return undefined;
	const size = await asked(["cat-file", "-s", blob]);
	if (!succeeded(size) || Number(size.stdout) > RULES_BYTES) return undefined;
	const read = await asked(["cat-file", "blob", blob]);
	return succeeded(read) ? read.stdout.replace(/^\ufeff/, "") : undefined;
}

/**
 * Whether `repository`'s main checkout is a sparse one: a worktree made from it would be, too, and lack what it leaves
 * out, which no look can tell from files taken away. `undefined`: git can't say. A whole one is not made in its place: what
 * is left out is so because it is large, or not even here, and the setting may be every worktree's.
 */
export async function isSparse(env: ExecutionEnv, repository: string, context: Context): Promise<boolean | undefined> {
	const asked = await git(env, repository, ["config", "--type=bool", "--get", "core.sparseCheckout"], context);
	if (asked.kind !== "ran") return undefined;
	if (asked.exitCode === 0) return asked.stdout.trim() === "true";
	// Git's word for a setting nobody made.
	return asked.exitCode === 1 ? false : undefined;
}

/**
 * Makes the checkout of `of.commit` at `of.path`, right below the folder of the repository's worktrees; under the
 * repository's and the path's lock. `left`: whether something of it may be there although it was not made.
 */
export async function makeCheckout(
	env: ExecutionEnv,
	of: Checkout,
	context: Context,
): Promise<{ readonly kind: "made" } | (NoAnswer & { readonly left: boolean })> {
	const { review, repository, path, commit } = of;
	const nothing = (why: string) => ({ ...no(why), left: false });
	if ((await onDisk(env, path, context)) !== false) return nothing(`${path} is there already`);
	// By the name it has to have beside the repository: a link there leads elsewhere, and is refused.
	const named = joinPath(worktreesFolderOf(repository), baseName(path));
	const place = await beside(env, repository, named, { before: "", made: false }, context);
	if (place.kind === "refused") return nothing(place.detail);
	const claim = ["--lock", "--reason", claimOfReview(review)];
	const args = ["git", "worktree", "add", "--quiet", "--detach", ...claim, path, commit];
	const added = await run(env, args, repository, ADD_TIMEOUT_MS, context);
	if (!succeeded(added)) {
		const after = await recorded(env, repository, context);
		const left = "kind" in after || after.some(({ locked }) => locked === claimOfReview(review));
		return { ...no("git could not make its checkout"), left };
	}
	const still = await beside(env, repository, named, { before: place.seen, made: true }, context);
	return still.kind === "refused" ? { ...no(still.detail), left: true } : { kind: "made" };
}

/** How a checkout stands: as the commit has it, or not any more, or that can't be told; `detail` in words. */
export type Look =
	| { readonly kind: "intact" }
	| { readonly kind: "changed"; readonly detail: string }
	| { readonly kind: "unread"; readonly detail: string };
const changed = (detail: string): Look => ({ kind: "changed", detail: detail.slice(0, 500) });
const unread = (detail: string): Look => ({ kind: "unread", detail });
const INTACT: Look = { kind: "intact" };

/** The first few of `names`, each as one line. */
const some = (names: readonly string[]) =>
	`${names
		.slice(0, 3)
		.map((name) => JSON.stringify(name).slice(1, -1))
		.join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;

/** Whether git has the checkout as made: its claim, and HEAD on no branch at the very commit; git's folder of it. */
async function claimed(
	env: ExecutionEnv,
	{ review, repository, path, commit }: Checkout,
	context: Context,
): Promise<{ readonly folder: string } | Look> {
	for (const each of [path, joinPath(path, ".git")]) {
		const there = await onDisk(env, each, context);
		if (there === false) return changed(`${each} is not on disk`);
		if (there !== true) return unread(`${each} can't be read`);
	}
	const args = ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"];
	const asked = await git(env, path, args, context);
	if (!succeeded(asked)) return unread("git can't read the checkout");
	const [top = "", folder = "", common = ""] = asked.stdout.split("\n").map((line) => line.replace(/\r$/, ""));
	if (top !== path || folder === common || baseName(common) !== ".git" || parentOf(common) !== repository)
		return changed("it is not the checkout made for this review");
	const claim = await env.readTextFile(joinPath(folder, "locked"), context);
	if (!claim.ok && claim.error.code === "unknown") throw new MachineLost(claim.error.message);
	if (!claim.ok && claim.error.code !== "not_found") return unread("git's claim can't be read");
	if (!claim.ok || claim.value.trim() !== claimOfReview(review))
		return changed("it is not the checkout made for this review");
	const branch = await git(env, path, ["symbolic-ref", "--quiet", "HEAD"], context);
	const said = branch.kind === "ran" ? branch.exitCode : undefined;
	if (said === 0) return changed("it is on a branch");
	if (said !== 1) return unread("git can't read its HEAD");
	const head = id(await git(env, path, ["rev-parse", "--verify", "HEAD^{commit}"], context));
	if (head === undefined) return unread("git can't read its HEAD");
	return head === commit ? { folder } : changed(`it is at commit ${head.slice(0, 8)}, not at ${commit.slice(0, 8)}`);
}

const STATUS = ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--no-renames", "--ignore-submodules=none"];

/** What `status`, of tracked files only, says. */
function tracked(status: Ran): Look {
	if (!succeeded(status)) return unread("git can't compare its files with the commit");
	const files = status.stdout.split("\0").filter((entry) => entry !== "");
	return files.length === 0
		? INTACT
		: changed(`changed since the commit: ${some(files.map((each) => each.slice(3)))}`);
}

/** Whether the checkout is still the commit, as git tells it from what it remembers: before each command. */
export async function quickLook(env: ExecutionEnv, of: Checkout, context: Context): Promise<Look> {
	const its = await claimed(env, of, context);
	if ("kind" in its) return its;
	return tracked(await git(env, of.path, [...STATUS, "--untracked-files=no"], context));
}

/** The same, against an index filled from the commit now (see the file's head); `left`: how many new files it has. */
export async function fullLook(
	env: ExecutionEnv,
	of: Checkout,
	context: Context,
): Promise<{ readonly look: Look; readonly left: number | null }> {
	const only = (look: Look) => ({ look, left: null });
	const its = await claimed(env, of, context);
	if ("kind" in its) return only(its);
	const { path, commit } = of;
	const quick = tracked(await git(env, path, [...STATUS, "--untracked-files=no"], context));
	if (quick.kind !== "intact") return only(quick);
	const index = joinPath(its.folder, `domko-review-${randomUUID()}`);
	const fresh = (...args: readonly string[]) =>
		run(env, ["env", `GIT_INDEX_FILE=${index}`, "git", ...args], path, ADD_TIMEOUT_MS, context);
	try {
		if (!succeeded(await fresh("read-tree", commit))) return only(unread("git can't read the commit's files"));
		const look = tracked(await fresh(...STATUS, "--untracked-files=no"));
		if (look.kind !== "intact") return only(look);
		const others = await fresh("ls-files", "--others", "--exclude-standard", "-z");
		const left = succeeded(others) ? others.stdout.split("\0").filter((each) => each !== "").length : null;
		// Moved while its files were read: they may have been another commit's.
		const again = await claimed(env, of, context);
		return "kind" in again ? only(again) : { look: INTACT, left };
	} finally {
		await env.remove(index, { force: true }, context).catch(() => undefined);
	}
}

/**
 * Prints how many lines object `$1` has, a last one without its end too; exits as git did, whose failure the pipe would
 * hide: an object that isn't there is no empty file.
 */
const LINES = `exec 3>&1
code=$({ { git cat-file blob "$1"; echo $? >&4; } | awk 'END { print NR }' >&3; } 4>&1)
exit "$code"`;

/**
 * Whether `file` has line `line` in commit `commit` or in `base`: `undefined` when it has, else why not in words. A name
 * that leads out of the repository is no file of it.
 */
export async function placed(
	env: ExecutionEnv,
	{ path, commit }: Checkout,
	base: string,
	{ file, line }: { readonly file: string; readonly line: number },
	context: Context,
): Promise<string | undefined> {
	const nowhere = `${JSON.stringify(file.slice(0, 300))} is a file neither in the commit nor in its base`;
	if (file.split("/").some((part) => part === "" || part === "." || part === "..") || file.includes("\0"))
		return nowhere;
	let most = -1;
	for (const at of [commit, base]) {
		const listed = await git(env, path, ["--literal-pathspecs", "ls-tree", "-z", at, "--", file], context);
		if (!succeeded(listed)) return `whether ${JSON.stringify(file.slice(0, 300))} is there can't be read: call again`;
		const [, type, object] = /^\d+ (blob|commit) (\S+)\t/.exec(listed.stdout) ?? [];
		if (type === undefined || object === undefined) continue;
		if (type === "commit") most = Math.max(most, 1);
		else {
			const counted = await run(env, ["sh", "-c", LINES, "sh", object], path, ADD_TIMEOUT_MS, context);
			if (!succeeded(counted) || !/^\d+$/.test(counted.stdout.trim())) return "the file can't be read: call again";
			// An empty file, or a link, has a first line to name.
			most = Math.max(most, Number(counted.stdout.trim()), 1);
		}
		if (line <= most) return undefined;
	}
	return most < 0 ? nowhere : `${JSON.stringify(file.slice(0, 300))} has ${most} lines at most, not ${line}`;
}

/**
 * What git has at a checkout's path now: it, with its claim; nothing, and nothing on the disk; or neither for sure, as
 * after a removal that was cut off, which left it without its lock.
 */
export async function foundAt(
	env: ExecutionEnv,
	{ repository, path, review }: Checkout,
	context: Context,
): Promise<"there" | "gone" | "unclear"> {
	const records = await recorded(env, repository, context);
	if ("kind" in records) return "unclear";
	const record = records.find((each) => each.path === path);
	if (record !== undefined) return record.locked === claimOfReview(review) ? "there" : "unclear";
	return (await onDisk(env, path, context)) === false ? "gone" : "unclear";
}

/** Git's exit code when it refuses: before it deleted anything. */
const REFUSED = 128;

/**
 * Removes the checkout of a review that is over, asked plainly and never forced: git refuses it with changed or new files
 * in it. `begun` is asked right before its lock goes, for the last time whether it may: why not, or `undefined`, from where
 * on only a clear end says how it stands. Under the repository's and the path's lock.
 */
export async function removeCheckout(
	env: ExecutionEnv,
	of: Checkout,
	begun: () => Promise<string | undefined>,
	context: Context,
): Promise<DiscardAnswer> {
	const { repository, path, review } = of;
	const kept = (detail: string): DiscardAnswer => ({ kind: "kept", detail: detail.slice(0, 2000) });
	const unclear = (detail: string): DiscardAnswer => ({ kind: "unclear", detail: detail.slice(0, 2000) });
	const its = await claimed(env, of, context);
	if ("kind" in its) return kept(its.kind === "intact" ? "" : its.detail);
	const inside = await processesIn(env, path, context);
	if (inside === undefined) return kept("which programs run in it can't be told");
	if (inside.length > 0) return kept(`${inside.join(", ")} runs in it`);
	const against = await begun();
	if (against !== undefined) return kept(against);
	const lock = ["worktree", "lock", "--reason", claimOfReview(review), path];
	/** Its lock put back, and seen there. */
	const relocked = async () => {
		await git(env, repository, lock, context);
		const after = await recorded(env, repository, context);
		return !("kind" in after) && after.some((each) => each.path === path && each.locked === claimOfReview(review));
	};
	const unlocked = await git(env, repository, ["worktree", "unlock", path], context);
	if (!succeeded(unlocked))
		return (await relocked()) ? kept("git could not unlock it") : unclear("git could not unlock it");
	const removed = await run(env, ["git", "worktree", "remove", path], repository, ADD_TIMEOUT_MS, context);
	const why = whyNot(removed, "git worktree remove");
	const after = await recorded(env, repository, context);
	const there = await onDisk(env, path, context);
	if (!("kind" in after) && there === false && !after.some((each) => each.path === path)) return { kind: "removed" };
	if (removed.kind !== "ran" || removed.exitCode !== REFUSED) return unclear(why);
	return (await relocked()) ? kept(why) : unclear(why);
}
