// What the plugin does with git on a machine, each a sequence of commands (`git-run.ts`) answering what it made or why
// it refused: where a folder is (`whereIs`), a session's new worktree on a new branch from the default branch
// (`makeNew`), a worktree on an existing branch (`makeOnBranch`), and whether a folder stands in the worktree and on the
// branch a session was given (`standing`, the gate's check); and what was done in one (`workIn`).
//
// Whose a worktree is, git says: it is made locked (`git worktree add --lock --reason`), the reason naming its row in
// the `Ledger` (`claimOf`), written by git with the worktree itself. So nothing is ever taken for a session's because its
// path and branch fit: one another session made, or a person by hand, also in the place of one removed, has another
// claim or none. The lock also keeps `git worktree remove` and `prune` off it until a person unlocks it.
//
// Nothing here removes, prunes, resets or forces anything, not a failed make's leftovers either. A make writes its
// worktree in the ledger before git touches the disk and marks it ready after. Asked again, it goes on from what is
// there: the session's own worktree git finished is taken as made (never a second one), one git knows nothing of any more
// is made again, and anything half-made is refused (`leftover`) and kept for a person to look at. A machine lost on the
// way ends every sequence here with `MachineLost`.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { beside } from "./beside.ts";
import type { Refusal, Refused, Worktree, WorktreeId } from "./contract.ts";
import {
	ADD_TIMEOUT_MS,
	diskGone,
	GIT_TIMEOUT_MS,
	MachineLost,
	onDisk,
	type Ran,
	REMOTE_TIMEOUT_MS,
	run,
	succeeded,
	unbounded,
	whyNot,
} from "./git-run.ts";
import { baseName, below, branchOf, folderOfBranch, joinPath, parentOf, worktreesFolderOf } from "./names.ts";

/** A worktree about to be made: what its row holds beside its session and machine. */
export type Making = Pick<Worktree, "repository" | "path" | "branch" | "base" | "note" | "made"> & {
	/** Whether the make makes the branch too (a new one, or a local one for a branch only on the remote). */
	readonly newBranch: boolean;
};

/**
 * A make written down before: its row, whether git is known to have finished it, and until then how its place stood
 * right before git ran (`beside`'s `seen`; `""`: not known, or it was found unsafe after).
 */
export type Begun = Making & { readonly worktree: WorktreeId; readonly ready: boolean; readonly place: string };

/** Where the makes on one machine for one session are written down, and what serializes them. */
export type Ledger = {
	/**
	 * Runs `work` alone among the changes of the repository, or at the path, `at` (two sessions starting at once). A path
	 * is locked within its repository's lock, never the other way round.
	 */
	lock<T>(what: "repository" | "path", at: string, work: () => Promise<T>): Promise<T>;
	/** The session's own make at `path`, if there is one; read under the lock, so none is under way. */
	begun(path: string): Promise<Begun | undefined>;
	/** A make at `path`, whichever session's, for another repository than `repository` (their worktrees' folders are one). */
	elsewhere(path: string, repository: string): Promise<Begun | undefined>;
	/** Writes a make down, before git runs, in the place of any other at its path: git has none of them there. */
	begin(making: Making, place: string): Promise<WorktreeId>;
	/** Git made it in a place found unsafe after: it is never taken as made, and kept for a person to look at. */
	distrust(worktree: WorktreeId): Promise<void>;
	/** The make ended well: the worktree is the session's from here on. */
	finish(worktree: WorktreeId): Promise<Worktree>;
	/** Git made nothing: the row goes. */
	drop(worktree: WorktreeId): Promise<void>;
};

/** A refusal (see `Refused`). */
function refused(reason: Refusal, detail = ""): Refused {
	return { kind: "refused", reason, detail: detail.slice(0, 1000) };
}

/** Where a folder is in git: the repository's main folder, the worktree's top folder and the folder's path below it. */
export type InRepository = {
	readonly kind: "repository";
	/** The main worktree's folder: where the repository's `.git` is. */
	readonly repository: string;
	/** The top folder of the worktree the folder is in (the repository's own, or a linked worktree's). */
	readonly top: string;
	/** The folder's path below `top` (`""`: `top` itself). */
	readonly prefix: string;
	/** The branch checked out there (`""`: detached). */
	readonly branch: string;
};

/** Where a make starts: `folder`, and the `repository` that has to be its (`""`: not known; see `whereIs`). */
export type From = { readonly folder: string; readonly repository: string };

/**
 * Where `folder` is in git on `env` (see `InRepository`), or why it is in none git reads. Refused (`changed`) in another
 * repository than `known`, the one it was recorded in (`""`: in none): a worktree may lose its `.git` at any moment, and
 * then git answers with a repository further up. So what git answers is held to it, not whether that file is there.
 * Refused (`unsafePlace`), too, where git can't be held to one repository (`unbounded`), and while the disk is not
 * connected (`diskGone`): what has its name then is another.
 */
export async function whereIs(
	env: ExecutionEnv,
	folder: string,
	known: string,
	context: Context,
): Promise<InRepository | Refused> {
	const asked = await run(
		env,
		["git", "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--show-prefix"],
		folder,
		GIT_TIMEOUT_MS,
		context,
		true,
	);
	if (asked.kind === "missing") return refused("gitMissing");
	if (!succeeded(asked)) {
		const words = whyNot(asked, "git rev-parse");
		return /not a git repository|must be run in a work tree/i.test(words)
			? refused("notRepository")
			: refused("failed", words);
	}
	// Lines as they are: a folder's name may end in a space (only Windows' line ends go).
	const [top = "", common = "", prefix = ""] = asked.stdout.split("\n").map((line) => line.replace(/\r$/, ""));
	if (top === "" || common === "") return refused("failed", "git rev-parse answered no folder");
	// A git older than 2.31 echoes the option it does not know.
	if (top.startsWith("--")) return refused("failed", "git 2.33 or newer is needed");
	// The main worktree's `.git` folder: a bare repository's or a submodule's common folder is another, which this
	// plugin does not place worktrees beside.
	if (known !== "" && (baseName(common) !== ".git" || parentOf(common) !== known))
		return refused("changed", `it works in ${parentOf(common)} now`);
	if (baseName(common) !== ".git") return refused("layout", common);
	const repository = parentOf(common);
	// Its worktrees are in a folder with its name in it.
	const unsafe =
		unbounded(top) ??
		unbounded(joinPath(worktreesFolderOf(repository), "any"), repository) ??
		(await diskGone(env, top, context));
	if (unsafe !== undefined) return refused("unsafePlace", unsafe);
	const head = await run(env, ["git", "symbolic-ref", "--quiet", "--short", "HEAD"], top, GIT_TIMEOUT_MS, context);
	return {
		kind: "repository",
		repository,
		top,
		prefix: prefix.replace(/\/+$/, ""),
		branch: succeeded(head) ? head.stdout.trim() : "",
	};
}

/** A worktree made, and `folder`: the asked folder's counterpart in it. */
export type MadeWorktree = { readonly kind: "made"; readonly worktree: Worktree; readonly folder: string };

/** Runs git in `cwd`, the top of a repository or worktree (the quick bound). */
export function git(env: ExecutionEnv, cwd: string, args: readonly string[], context: Context): Promise<Ran> {
	return run(env, ["git", ...args], cwd, GIT_TIMEOUT_MS, context);
}

/** Whether `ref` names a commit in the repository at `cwd`. */
export async function hasRef(env: ExecutionEnv, cwd: string, ref: string, context: Context): Promise<boolean> {
	return succeeded(await git(env, cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], context));
}

/** What git says of a worktree made for row `worktree`: the reason it is locked for. */
export const claimOf = (worktree: WorktreeId): string => `domko.worktrees ${worktree}`;

/** Whether `path` is there on `env` (a failure to tell counts as there: nothing is made over it). */
async function there(env: ExecutionEnv, path: string, context: Context): Promise<boolean> {
	return (await onDisk(env, path, context)) !== false;
}

/**
 * The remote's default branch: `origin/HEAD` as the repository knows it, else as `git ls-remote` reads it now;
 * `undefined` with why when neither tells (no remote `origin`, or it can't be reached).
 */
export async function remoteDefault(
	env: ExecutionEnv,
	repository: string,
	context: Context,
): Promise<{ readonly branch: string } | { readonly branch: undefined; readonly why: string }> {
	const known = await git(
		env,
		repository,
		["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"],
		context,
	);
	if (succeeded(known) && known.stdout.trim().startsWith("origin/"))
		return { branch: known.stdout.trim().slice("origin/".length) };
	return remoteDefaultNow(env, repository, context);
}

/** The remote's default branch as `git ls-remote` reads it now, whatever the repository remembers; else why not. */
export async function remoteDefaultNow(
	env: ExecutionEnv,
	repository: string,
	context: Context,
): Promise<{ readonly branch: string } | { readonly branch: undefined; readonly why: string }> {
	const asked = await run(
		env,
		["git", "ls-remote", "--symref", "origin", "HEAD"],
		repository,
		REMOTE_TIMEOUT_MS,
		context,
	);
	const line = succeeded(asked) ? /^ref:\s+refs\/heads\/(\S+)\s+HEAD$/m.exec(asked.stdout) : null;
	if (line?.[1] !== undefined) return { branch: line[1] };
	return { branch: undefined, why: whyNot(asked, "git ls-remote origin") };
}

/** Fetches branch `branch` of `origin` into `origin/<branch>` (its own bound); answers why it failed, if it did. */
export async function fetchBranch(
	env: ExecutionEnv,
	repository: string,
	branch: string,
	context: Context,
): Promise<string | undefined> {
	const fetched = await run(
		env,
		[
			"git",
			"fetch",
			"--quiet",
			"--no-tags",
			"--no-recurse-submodules",
			"origin",
			`+refs/heads/${branch}:refs/remotes/origin/${branch}`,
		],
		repository,
		REMOTE_TIMEOUT_MS,
		context,
	);
	return succeeded(fetched) ? undefined : whyNot(fetched, "git fetch");
}

/** The asked folder's counterpart in worktree `path`: the same sub-folder when it is there, else the worktree's top. */
async function counterpart(env: ExecutionEnv, path: string, prefix: string, context: Context): Promise<string> {
	if (prefix === "") return path;
	const folder = joinPath(path, prefix);
	return (await onDisk(env, folder, context)) === true ? folder : path;
}

/** A worktree as `git worktree list --porcelain` records it: its folder, its branch's ref, its lock's reason. */
export type Recorded = { readonly path: string; readonly ref: string | undefined; readonly locked: string | undefined };

/** The worktrees git has recorded for the repository at `cwd`, the main one first. */
export async function recorded(
	env: ExecutionEnv,
	cwd: string,
	context: Context,
): Promise<readonly Recorded[] | Refused> {
	const listed = await git(env, cwd, ["worktree", "list", "--porcelain"], context);
	if (!succeeded(listed)) return refused("failed", whyNot(listed, "git worktree list"));
	const found: Recorded[] = [];
	for (const block of listed.stdout.split("\n\n")) {
		const lines = block.split("\n");
		const after = (name: string) => lines.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1);
		const path = after("worktree");
		if (path === undefined) continue;
		const locked = after("locked") ?? (lines.includes("locked") ? "" : undefined);
		found.push({ path, ref: after("branch"), locked });
	}
	return found;
}

/**
 * The session's own make `begun`, which git has a worktree with its claim for, under the lock: `undefined` when it is
 * whole and as it was made; else why it is not answered: `gone` (not on disk), `leftover` (its checkout never ended),
 * `changed` (on another branch, say). Kept as it is each time.
 */
async function amiss(env: ExecutionEnv, begun: Begun, context: Context): Promise<Refused | undefined> {
	const { path, ready } = begun;
	if (!(await there(env, path, context))) return refused("gone", path);
	if (!ready) {
		// Git writes a new worktree's index when all its files are there.
		const index = await git(env, path, ["rev-parse", "--path-format=absolute", "--git-path", "index"], context);
		if (!succeeded(index) || (await onDisk(env, index.stdout.trim(), context)) !== true)
			return refused("leftover", path);
	}
	const why = await standing(env, path, begun, context);
	return why === undefined ? undefined : refused("changed", why);
}

/**
 * Whether `path` is kept for a worktree of another repository (`held`): its git still has that make's claim, also with
 * the folder gone from disk, or can't say.
 */
async function keptElsewhere(env: ExecutionEnv, held: Begun, context: Context): Promise<boolean> {
	const records = await recorded(env, held.repository, context);
	return "kind" in records || records.some(({ locked }) => locked === claimOf(held.worktree));
}

/** The make every worktree goes through, under its repository's and its path's lock (see the file's head). */
async function make(
	env: ExecutionEnv,
	{ repository, prefix }: InRepository,
	target: { readonly path: string; readonly branch: string },
	ledger: Ledger,
	/** What to make, given the session's own earlier make of this very branch, if there is one. */
	plan: (own: Begun | undefined) => Promise<{ making: Making; args: readonly string[] } | Refused>,
	context: Context,
): Promise<MadeWorktree | Refused> {
	// Where a new one goes, whatever is there now.
	const { path, branch } = target;
	return ledger.lock("repository", repository, () => ledger.lock("path", path, work));

	async function work(): Promise<MadeWorktree | Refused> {
		const records = await recorded(env, repository, context);
		if ("kind" in records) return records;
		// One made while the worktrees' folder was a link is known by its real path. Nothing new is made there.
		const real = await realPlaceOf(env, path, context);
		const paths = [...new Set([real, path])];
		let own: Begun | undefined;
		for (const each of paths) {
			const begun = await ledger.begun(each);
			// The path may be another branch's (`a/b` and `a-b`), or another repository's.
			if (begun?.branch === branch && begun.repository === repository) own = begun;
			if (own !== undefined && records.some(({ locked }) => locked === claimOf(own!.worktree)))
				return again(own, real);
		}
		// From here on whatever is there is someone else's.
		const at = records.find((each) => each.ref === `refs/heads/${branch}`);
		if (at !== undefined) return refused("checkedOut", at.path);
		for (const each of paths) {
			if (records.some((record) => record.path === each) || (await there(env, each, context)))
				return refused("pathExists", each);
			const held = await ledger.elsewhere(each, repository);
			if (held !== undefined && (await keptElsewhere(env, held, context)))
				return refused("pathExists", `${each} (${held.repository})`);
		}
		const first = await beside(env, repository, path, { before: "", made: false }, context);
		if (first.kind === "refused") return first;
		const planned = await plan(own);
		if ("kind" in planned) return planned;
		const place = await beside(env, repository, path, { before: first.seen, made: false }, context);
		if (place.kind === "refused") return place;
		// A plain folder, but maybe under another spelling on a disk that takes `Shop` for `shop`: git answers with the
		// disk's own, so the row has it.
		const spelled = await realPlaceOf(env, path, context);
		const id = await ledger.begin({ ...planned.making, path: spelled }, place.seen);
		const claim = claimOf(id);
		const args = ["git", "worktree", "add", "--quiet", "--lock", "--reason", claim, ...planned.args];
		const added = await run(env, args, repository, ADD_TIMEOUT_MS, context);
		if (succeeded(added)) {
			const still = await beside(env, repository, path, { before: place.seen, made: true }, context);
			if (still.kind !== "refused") {
				// The earlier make this one takes the place of, begun under another spelling.
				if (own !== undefined) await ledger.drop(own.worktree);
				return made(id, spelled);
			}
			// Kept where it is: no session goes there, now or asked again.
			await ledger.distrust(id);
			return still;
		}
		// Git takes back the worktree of an add that fails, not the branch it made. The row stays while either is there,
		// so the next make knows them as this session's; with neither, nothing was made.
		const after = await recorded(env, repository, context);
		const left =
			"kind" in after ||
			after.some(({ locked }) => locked === claim) ||
			(planned.making.newBranch && (await hasRef(env, repository, `refs/heads/${branch}`, context)));
		if (!left) await ledger.drop(id);
		return refused("failed", whyNot(added, "git worktree add"));
	}

	/** The session's own make `own`, which git has: one never finished only where it was begun, as it was then. */
	async function again(own: Begun, real: string): Promise<MadeWorktree | Refused> {
		const wrong = await amiss(env, own, context);
		if (wrong !== undefined) return wrong;
		if (own.ready) return made(own.worktree, own.path);
		if (own.place === "") return refused("leftover", own.path);
		const at = own.path === real ? path : own.path;
		const still = await beside(env, repository, at, { before: own.place, made: true }, context);
		return still.kind === "refused" ? still : made(own.worktree, own.path);
	}

	async function made(id: WorktreeId, at: string): Promise<MadeWorktree> {
		const folder = await counterpart(env, at, prefix, context);
		return { kind: "made", worktree: await ledger.finish(id), folder };
	}
}

/** `path` with the real path of the folder it is in. */
export async function realPlaceOf(env: ExecutionEnv, path: string, context: Context): Promise<string> {
	const real = await env.canonicalPath(parentOf(path), context);
	if (!real.ok && real.error.code === "unknown") throw new MachineLost(real.error.message);
	return real.ok ? joinPath(real.value, baseName(path)) : path;
}

/**
 * Session `slug`'s worktree for the repository `from` is in: `<parent>/<name>.worktrees/<slug>` on new branch
 * `pi/<slug>`, from the remote's default branch fetched now (`origin/<default>`), or the local default branch when the
 * fetch fails (`note` says why). The one made before when there is one. Refused when the folder is in no repository, git
 * is missing, the folder or the branch is there already and not this session's, neither base can be had, or `fits`, asked
 * with the commit it is to be made from before anything is made, refuses.
 */
export async function makeNew(
	env: ExecutionEnv,
	from: From,
	slug: string,
	ledger: Ledger,
	context: Context,
	fits: (base: string) => Promise<Refused | undefined> = async () => undefined,
): Promise<MadeWorktree | Refused> {
	const where = await whereIs(env, from.folder, from.repository, context);
	if (where.kind !== "repository") return where;
	const { repository } = where;
	const path = joinPath(worktreesFolderOf(repository), slug);
	const branch = branchOf(slug);
	const plan = async (own: Begun | undefined) => {
		if (await hasRef(env, repository, `refs/heads/${branch}`, context)) {
			if (own?.newBranch !== true) return refused("branchExists", branch);
			const unfit = await fits(`refs/heads/${branch}`);
			if (unfit !== undefined) return unfit;
			// The branch of this session's own make, without a worktree now: that is all that is missing.
			const { base, note } = own;
			const making = { repository, path, branch, base, note, made: true, newBranch: true };
			return { making, args: [path, branch] };
		}
		const remote = await remoteDefault(env, repository, context);
		let base: { readonly ref: string; readonly label: string } | undefined;
		let note = "";
		if (remote.branch !== undefined) {
			const failed = await fetchBranch(env, repository, remote.branch, context);
			if (failed === undefined)
				base = { ref: `refs/remotes/origin/${remote.branch}`, label: `origin/${remote.branch}` };
			else note = failed;
		} else note = remote.why;
		if (base === undefined) {
			// The local default branch: the remote's default's name when known, else main or master.
			const names = remote.branch === undefined ? DEFAULT_BRANCHES : [remote.branch];
			for (const name of names)
				if (await hasRef(env, repository, `refs/heads/${name}`, context)) {
					base = { ref: `refs/heads/${name}`, label: name };
					break;
				}
			if (base === undefined) return refused("noBase", note);
		}
		const unfit = await fits(base.ref);
		if (unfit !== undefined) return unfit;
		const making = { repository, path, branch, base: base.label, note, made: true, newBranch: true };
		return { making, args: ["--no-track", "-b", branch, path, base.ref] };
	};
	return make(env, where, { path, branch }, ledger, plan, context);
}

/** The names a default branch has when the remote does not tell. */
const DEFAULT_BRANCHES = ["main", "master"] as const;

/**
 * A worktree for existing branch `branch` of the repository `from` is in: `<parent>/<name>.worktrees/<branch, / as
 * ->`. A local branch is checked out as it is; one only on `origin` is fetched and made a local branch that tracks it.
 * The one made before when there is one. Refused for the default branch, and when the branch is checked out in another
 * worktree (`detail`: where; never forced), is nowhere or is no branch name; also as `makeNew` refuses.
 */
export async function makeOnBranch(
	env: ExecutionEnv,
	from: From,
	branch: string | undefined,
	ledger: Ledger,
	context: Context,
): Promise<MadeWorktree | Refused> {
	if (branch === undefined) return refused("badRef");
	const where = await whereIs(env, from.folder, from.repository, context);
	if (where.kind !== "repository") return where;
	const { repository } = where;
	const valid = await git(env, repository, ["check-ref-format", "--branch", branch], context);
	if (!succeeded(valid)) return refused("badRef", branch);
	if ((DEFAULT_BRANCHES as readonly string[]).includes(branch)) return refused("defaultBranch", branch);
	const path = joinPath(worktreesFolderOf(repository), folderOfBranch(branch));
	// Asked under the lock: another session's make may have made the branch just before.
	const plan = async () => {
		// On a disk that ignores case `Main` opens the file of `main`: only the name as git lists it is that branch.
		const ref = `refs/heads/${branch}`;
		const listed = await git(env, repository, ["for-each-ref", "--format=%(refname)", ref], context);
		if (!succeeded(listed)) return refused("failed", whyNot(listed, "git for-each-ref"));
		const newBranch = !listed.stdout.split("\n").includes(ref);
		if (newBranch && (await hasRef(env, repository, ref, context))) return refused("noBranch", branch);
		const main = await remoteDefault(env, repository, context);
		if (main.branch === branch) return refused("defaultBranch", branch);
		if (main.branch === undefined && succeeded(await git(env, repository, ["remote", "get-url", "origin"], context)))
			return refused("failed", `${branch} may be the default branch, and origin does not say: ${main.why}`);
		if (newBranch) {
			const missing = await fetchBranch(env, repository, branch, context);
			if (missing !== undefined) return refused("noBranch", `${branch}: ${missing}`);
		}
		const making = { repository, path, branch, base: "", note: "", made: false, newBranch };
		const tracked = ["--track", "-b", branch, path, `refs/remotes/origin/${branch}`];
		return { making, args: newBranch ? tracked : [path, branch] };
	};
	return make(env, where, { path, branch }, ledger, plan, context);
}

/** The most commits `workIn` names. */
const COMMITS = 20;

/**
 * What was done in worktree `own` since its base: how many files are changed or new and not committed, and its newest
 * commits on top of the base, a line each. Only reads. `failed` when git can't say.
 */
export async function workIn(
	env: ExecutionEnv,
	own: Pick<Worktree, "path" | "base">,
	context: Context,
): Promise<{ readonly kind: "work"; readonly uncommitted: number; readonly commits: string } | Refused> {
	const changed = await git(env, own.path, ["--no-optional-locks", "status", "--porcelain"], context);
	if (!succeeded(changed)) return refused("failed", whyNot(changed, "git status"));
	const base = own.base.startsWith("origin/") ? `refs/remotes/${own.base}` : `refs/heads/${own.base}`;
	const args = ["log", "--oneline", "--no-decorate", `--max-count=${COMMITS}`, "HEAD", `^${base}`, "--"];
	const logged = await git(env, own.path, args, context);
	if (!succeeded(logged)) return refused("failed", whyNot(logged, "git log"));
	const uncommitted = changed.stdout.split("\n").filter((line) => line !== "").length;
	return { kind: "work", uncommitted, commits: logged.stdout.trim() };
}

/** The files git names a rebase's branch in, while HEAD is detached for it. */
const REBASING = ["rebase-merge/head-name", "rebase-apply/head-name"] as const;

/**
 * Whether folder `cwd` stands, on `env`'s machine now, in worktree `own` and on its branch: a linked worktree of
 * `own.repository` whose top is `own.path`, never the repository's main one, made for this very row (`claimOf`), with
 * HEAD on `own.branch` (or detached by a rebase of it). Answers why not, in words; `undefined`: it stands. Git alone says
 * so, never the store. The words are fit for agents; `printed`: with what git printed, for people only. `claimIn`: the file
 * in git's folder of the worktree that has to hold the claim, its lock's unless it is being removed.
 */
export async function standing(
	env: ExecutionEnv,
	cwd: string,
	own: Pick<Worktree, "worktree" | "repository" | "path" | "branch">,
	context: Context,
	printed = false,
	claimIn = "locked",
): Promise<string | undefined> {
	const found = await onDisk(env, cwd, context);
	if (found !== true) return `${cwd} is not on disk`;
	const unsafe = unbounded(own.path) ?? (await diskGone(env, own.path, context));
	if (unsafe !== undefined) return unsafe;
	const args = ["git", "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"];
	const asked = await run(env, args, cwd, GIT_TIMEOUT_MS, context, true);
	if (!succeeded(asked))
		return `${cwd} is in no git worktree git can read${printed ? ` (${whyNot(asked, "git rev-parse")})` : ""}`;
	const [top = "", dir = "", common = ""] = asked.stdout.split("\n").map((line) => line.replace(/\r$/, ""));
	if (top === "" || dir === "" || dir === common) return `${top || cwd} is the repository's main checkout`;
	if (top !== own.path || below(own.path, cwd) === undefined) return `${cwd} is not in ${own.path}`;
	if (baseName(common) !== ".git" || parentOf(common) !== own.repository)
		return `${own.path} is not a worktree of ${own.repository}`;
	const claim = await env.readTextFile(joinPath(dir, claimIn), context);
	if (!claim.ok && claim.error.code === "unknown") throw new MachineLost(claim.error.message);
	if (!claim.ok || claim.value.trim() !== claimOf(own.worktree))
		return `git does not have ${own.path} as the worktree made for this session`;
	const head = await git(env, own.path, ["symbolic-ref", "--quiet", "HEAD"], context);
	const ref = succeeded(head) ? head.stdout.trim() : "";
	if (ref === `refs/heads/${own.branch}`) return undefined;
	if (ref === "")
		for (const name of REBASING) {
			const rebased = await env.readTextFile(joinPath(dir, name), context);
			if (rebased.ok && rebased.value.trim() === `refs/heads/${own.branch}`) return undefined;
		}
	return `${own.path} is on ${ref === "" ? "no branch" : ref.replace(/^refs\/heads\//, "")}, not on ${own.branch}`;
}
