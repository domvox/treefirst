// Taking a worktree away, for a person who saw what goes and what stays. `inspect` says every reason against it at once,
// and what can't be told is one of them: it is not surely this plugin's, something works in it, anything there is not
// committed or not merged, or a commit is known to nothing but this worktree. `takeAway` inspects again, and goes on only
// when the seal is the one confirmed. The branch always stays, so the worktree can be made again from it.
//
// Git removes it, asked plainly: never forced, so its own checks hold as well. Its lock, which is this plugin's claim,
// has to go first, and no agent works there from then on: the gate asks for that very claim. Only the removal that took
// it off puts it back (`relock`), and only knowing that git deletes nothing there: it never started, or it refused by
// itself. Any other end, a lost connection or Pi stopped, may have left a git that goes on, past its own look for a lock:
// that every file is there says nothing then. So such a worktree stays shut for good, however often one looks and whatever
// restarts; a witness in git's folder of it says whose it was (`cutOff`), and a person finishes it by hand (README).
//
// Origin, which may take long, is asked before the unlocking. The last look (`stands`) is at this machine alone and right
// before git starts, the files last: what changes after it, in the moment git takes to start, nobody here can stop.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { beside } from "./beside.ts";
import type { Worktree } from "./contract.ts";
import { ADD_TIMEOUT_MS, GIT_TIMEOUT_MS, MachineLost, onDisk, run, succeeded, whyNot } from "./git-run.ts";
import { countOf, filesOf, gitFolderOf, underWay } from "./git-state.ts";
import type { RemovalAnswer, RemovalBlocker, RemoveAnswer } from "./lifecycle-contract.ts";
import { below, joinPath } from "./names.ts";
import { sealOf } from "./pull-request.ts";
import { claimOf, fetchBranch, git, recorded, remoteDefaultNow, standing } from "./worktree-git.ts";

/** A worktree as its row has it. */
type Own = Pick<Worktree, "worktree" | "repository" | "path" | "branch">;

/** What the server knows that git does not. */
export type Around = {
	/** Rejects once who asked may not remove it any more. */
	allowed(ctx: Context): Promise<void>;
	/** Who works in it now, as reasons against. */
	blockers(ctx: Context): Promise<readonly RemovalBlocker[]>;
	/** Whether a pull request of the branch was merged at this very commit, and into what. */
	mergedAs(commit: string, ctx: Context): Promise<string | undefined>;
};

/** The file in git's folder of a worktree that says whose it is while its lock is gone. */
const WITNESS = "domko-worktrees-removing";

/** The most names of ignored files a person is shown, beside every file of instructions. */
const SHOWN = 50;

/** How the worktree stands on its machine: the commit, git's folder of it, its place, and what git ignores there. */
type Stands = {
	readonly commit: string;
	readonly folder: string;
	readonly seen: string;
	readonly ignored: readonly string[];
	readonly instructions: readonly string[];
	/** What git was told to overlook, none of it there. */
	readonly overlooked: readonly string[];
};
type Look = { readonly blockers: readonly RemovalBlocker[]; readonly stands: Stands | undefined };

/** How the branch's commits are kept. */
type Merged = { readonly merged: "inDefault" | "pullRequest"; readonly into: string };

/** What a person confirms: how it stood, and how its commits are kept. */
const sealFor = ({ worktree, repository, path, branch }: Own, stands: Stands, merged: Merged): string =>
	sealOf([worktree, repository, path, branch, stands, merged]);

const blocker = (reason: RemovalBlocker["reason"], detail = ""): RemovalBlocker => ({
	reason,
	detail: detail.slice(0, 1000),
});

/** What removing worktree `own` would do now, or every reason against it (see the file's head). */
export async function inspect(env: ExecutionEnv, own: Own, around: Around, context: Context): Promise<RemovalAnswer> {
	return (await look(env, own, around, context)).answer;
}

async function look(
	env: ExecutionEnv,
	own: Own,
	around: Around,
	context: Context,
): Promise<{ readonly answer: RemovalAnswer; readonly folder: string; readonly merged: Merged }> {
	const now = await stands(env, own, around, "locked", context);
	const blockers = [...now.blockers];
	let merged: Merged = { merged: "inDefault", into: "" };
	if (now.stands !== undefined) {
		const kept = await mergedNow(env, own, now.stands.commit, around, context);
		if ("reason" in kept) blockers.push(kept);
		else merged = kept;
		blockers.push(...(await lone(env, own, context)));
	}
	if (now.stands === undefined || blockers.length > 0)
		return { answer: { kind: "blocked", blockers }, folder: "", merged };
	const { ignored, instructions, folder } = now.stands;
	const others = ignored.filter((name) => !instructions.includes(name));
	const answer: RemovalAnswer = {
		kind: "removable",
		seal: sealFor(own, now.stands, merged),
		branch: own.branch,
		path: own.path,
		...merged,
		ignoredCount: ignored.length,
		instructions: instructions.map((name) => name.slice(0, 4096)),
		ignored: others.slice(0, SHOWN).map((name) => name.slice(0, 4096)),
		more: Math.max(others.length - SHOWN, 0),
	};
	return { answer, folder, merged };
}

/**
 * How worktree `own` stands on its machine now, and every reason against removing it that is known there. What takes
 * longest comes first; the right to do it, the place, the claim (in `claimIn`), HEAD and the files last, in this order.
 */
async function stands(env: ExecutionEnv, own: Own, around: Around, claimIn: string, context: Context): Promise<Look> {
	const { path, repository, branch } = own;
	const only = (reason: RemovalBlocker["reason"], detail: string): Look => ({
		blockers: [blocker(reason, detail)],
		stands: undefined,
	});
	// Gone for good, or only its disk: git's entry, its lock and the branch stay for when it is back.
	if ((await onDisk(env, path, context)) !== true) return only("notThere", path);
	// Nothing else about it is asked while it may be another's.
	const its = () => standing(env, path, own, context, true, claimIn);
	const wrong = await its();
	if (wrong !== undefined) return only("notOurs", wrong);

	const blockers: RemovalBlocker[] = [...(await around.blockers(context))];
	const no = (reason: RemovalBlocker["reason"], detail = "") => {
		blockers.push(blocker(reason, detail));
	};
	const overlooked = await overlookedIn(env, path, context);
	const hidden = overlooked === undefined ? undefined : await thereOf(env, path, overlooked, context);
	if (hidden === undefined) no("unknown", "whether git was told to overlook changed files");
	else if (hidden.length > 0) no("hidden", namesOf(hidden));
	const inside = await processesIn(env, path, context);
	if (inside === undefined) no("unknown", "which processes run there");
	else if (inside.length > 0) no("process", inside.join(", "));

	await around.allowed(context);
	const place = await beside(env, repository, path, { before: "", made: true }, context);
	if (place.kind === "refused") return only("placeUnsafe", place.detail);
	const folder = await gitFolderOf(env, path, context);
	const busy = folder === undefined ? "" : await underWay(env, folder, context);
	if (busy !== "") no("underWay", busy);
	if (folder !== undefined && (await onDisk(env, joinPath(folder, "modules"), context)) !== false) no("submodules");
	const moved = await its();
	if (moved !== undefined) return only("notOurs", moved);
	const head = await git(env, path, ["rev-parse", "--verify", `refs/heads/${branch}^{commit}`], context);
	// One more file of instructions in a folder ignored as a whole changes nothing in what `filesOf` lists.
	const instructions = await instructionsIn(env, path, context);
	const files = await filesOf(env, path, context);
	if (folder === undefined || files === undefined || instructions === undefined || !succeeded(head)) {
		no("unknown", "what git has there");
		return { blockers, stands: undefined };
	}
	if (overlooked === undefined) return { blockers, stands: undefined };
	if (files.changed.length > 0) no("changes", namesOf(files.changed));
	const ignored = [...files.ignored].sort();
	const commit = head.stdout.trim();
	return { blockers, stands: { commit, folder, seen: place.seen, ignored, instructions, overlooked } };
}

/** How `commit` is merged by what origin and its forge say now, or why it can't go. */
async function mergedNow(
	env: ExecutionEnv,
	{ repository }: Own,
	commit: string,
	around: Around,
	context: Context,
): Promise<Merged | RemovalBlocker> {
	// Not as the repository remembers it: origin may have another default branch since.
	const main = await remoteDefaultNow(env, repository, context);
	const stale = main.branch === undefined ? main.why : await fetchBranch(env, repository, main.branch, context);
	const into = main.branch ?? "";
	const count = ["rev-list", "--count", commit, `^refs/remotes/origin/${into}`];
	const left = stale === undefined ? await countOf(env, repository, count, context) : undefined;
	if (left === undefined) return blocker("unknown", `whether its commits are merged: ${stale ?? "git can't say"}`);
	if (left === 0) return { merged: "inDefault", into };
	const as = await around.mergedAs(commit, context);
	return as === undefined ? blocker("unmerged", `${left}`) : { merged: "pullRequest", into: as };
}

/** Removes worktree `own` if it stands as `seal` was given for (see the file's head); under its repository's and path's lock. */
export async function takeAway(
	env: ExecutionEnv,
	own: Own,
	around: Around,
	{ seal, ignoredToo }: { readonly seal: string; readonly ignoredToo: boolean },
	context: Context,
): Promise<RemoveAnswer> {
	const { answer: first, folder, merged } = await look(env, own, around, context);
	if (first.kind === "blocked") return first;
	if (first.seal !== seal || (first.ignoredCount > 0 && !ignoredToo)) return { kind: "changed" };
	await around.allowed(context);
	let last: Stands | RemoveAnswer;
	try {
		const witness = await env.writeFile(joinPath(folder, WITNESS), claimOf(own.worktree), context);
		if (!witness.ok && witness.error.code === "unknown") throw new MachineLost(witness.error.message);
		if (!witness.ok) return { kind: "kept", detail: witness.error.message.slice(0, 1000) };
		last = await unlocked(env, own, around, { seal, merged, folder }, context);
	} catch (error) {
		if (error instanceof MachineLost) return unclear(LOST);
		// The right was taken back, say: git was not started, so it stays, with its lock.
		await relock(env, own, folder, context);
		throw error;
	}
	if ("kind" in last) return last;
	try {
		return await removedBy(env, own, last, context);
	} catch (error) {
		// Whatever else ends it here leaves the lock off, as git may go on.
		if (error instanceof MachineLost) return unclear(LOST);
		throw error;
	}
}

const LOST = "the machine stopped answering";

/**
 * Takes the lock off and looks for the last time: how it stands when it may go. Else the answer, `kept`, `changed` or
 * `blocked` only once the lock is back.
 */
async function unlocked(
	env: ExecutionEnv,
	own: Own,
	around: Around,
	{ seal, merged, folder }: { readonly seal: string; readonly merged: Merged; readonly folder: string },
	context: Context,
): Promise<Stands | RemoveAnswer> {
	const stays = async (answer: RemoveAnswer, why: string): Promise<RemoveAnswer> =>
		(await relock(env, own, folder, context)) ? answer : unclear(why);
	const unlock = await git(env, own.repository, ["worktree", "unlock", own.path], context);
	if (!succeeded(unlock)) {
		const why = whyNot(unlock, "git worktree unlock");
		return stays({ kind: "kept", detail: why }, why);
	}
	// An agent's call the gate let through before still counts as work; one after finds no claim.
	const alone = await lone(env, own, context);
	const last = await stands(env, own, around, WITNESS, context);
	const blockers = [...last.blockers, ...alone];
	if (last.stands === undefined || blockers.length > 0)
		return stays({ kind: "blocked", blockers }, `${blockers[0]?.reason}: ${blockers[0]?.detail}`);
	return sealFor(own, last.stands, merged) === seal
		? last.stands
		: stays({ kind: "changed" }, "it changed on the way");
}

/** Git's exit code when it refuses: before it deleted anything. One killed, or lost on the way, never has it. */
const REFUSED = 128;

/** Has git remove worktree `own`, unlocked and last seen as `last`, and says how that ended. */
async function removedBy(env: ExecutionEnv, own: Own, last: Stands, context: Context): Promise<RemoveAnswer> {
	const { path, repository, branch } = own;
	const removed = await run(env, ["git", "worktree", "remove", path], repository, ADD_TIMEOUT_MS, context);
	const why = whyNot(removed, "git worktree remove");
	const [records, there] = [await recorded(env, repository, context), await onDisk(env, path, context)];
	if ("kind" in records || typeof there === "string") return unclear(why);
	if (!records.some((record) => record.path === path))
		return there ? { kind: "partly", detail: `${path}: ${why}`.slice(0, 1000) } : { kind: "removed", branch };
	if (removed.kind !== "ran" || removed.exitCode !== REFUSED) return unclear(why);
	// It is over. No agent gets one with a file gone, also where git was told to overlook that.
	const overlooked = await overlookedIn(env, path, context);
	if ((await missingFrom(env, path, context)) !== 0 || overlooked?.join("\n") !== last.overlooked.join("\n"))
		return unclear(why);
	const files = await filesOf(env, path, context);
	const whole = files?.changed.length === 0 && allThere(last.ignored, files.ignored);
	return (await relock(env, own, last.folder, context)) && whole ? { kind: "kept", detail: why } : unclear(why);
}

/** Whether every ignored file of `before` is surely in `now`: of a folder git names as a whole, what is in it isn't known. */
const allThere = (before: readonly string[], now: readonly string[]): boolean =>
	before.every((name) => !name.endsWith("/") && now.includes(name));

const unclear = (detail: string): RemoveAnswer => ({ kind: "unclear", detail: detail.slice(0, 1000) });

/** What git has at the path of worktree `own`; `undefined` when nothing, or it can't say. */
async function recordOf(env: ExecutionEnv, own: Own, context: Context) {
	const records = await recorded(env, own.repository, context);
	return "kind" in records ? undefined : records.find(({ path }) => path === own.path);
}

/**
 * Locks worktree `own` again for the same reason, and says whether git shows it: only for the removal that took the lock
 * off, once git surely deletes nothing there. `folder`: git's folder of it, where the witness has to name this very row.
 */
async function relock(env: ExecutionEnv, own: Own, folder: string, context: Context): Promise<boolean> {
	const claim = claimOf(own.worktree);
	const record = await recordOf(env, own, context);
	if (record === undefined || (await gitFolderOf(env, own.path, context)) !== folder) return false;
	const file = joinPath(folder, WITNESS);
	if (record.locked === undefined) {
		const witness = await env.readTextFile(file, context);
		if (!witness.ok && witness.error.code === "unknown") throw new MachineLost(witness.error.message);
		if (!witness.ok || witness.value !== claim) return false;
		await git(env, own.repository, ["worktree", "lock", "--reason", claim, own.path], context);
	}
	if ((await recordOf(env, own, context))?.locked !== claim) return false;
	// One that can't be taken away does no harm: nothing is ever locked because of it.
	await env.remove(file, undefined, context);
	return true;
}

/**
 * Whether a removal of worktree `own` was cut off (see the file's head), and how many committed files are `missing` there
 * now; `undefined`: that can't be told. Only looks.
 */
export async function cutOff(
	env: ExecutionEnv,
	own: Own,
	context: Context,
): Promise<{ readonly missing: number | undefined } | undefined> {
	const record = await recordOf(env, own, context);
	if (record === undefined || record.locked !== undefined) return undefined;
	// By the claim, not from the worktree's folder: git deletes that, its `.git` too, in any order.
	const folders = joinPath(own.repository, ".git/worktrees");
	if ((await onDisk(env, folders, context)) !== true) return undefined;
	const found = await run(env, ["sh", "-c", WITNESSED, "sh", claimOf(own.worktree)], folders, GIT_TIMEOUT_MS, context);
	const name = succeeded(found) ? found.stdout.replace(/\n$/, "") : "";
	if (name === "") return undefined;
	// With its `.git` gone git may find another repository, one the folder is in.
	const its = (await gitFolderOf(env, own.path, context)) === joinPath(folders, name);
	return { missing: its ? await missingFrom(env, own.path, context) : undefined };
}

/** Prints which of git's folders of worktrees has the witness of claim `$1`. */
const WITNESSED = `for each in */${WITNESS}; do
	[ -f "$each" ] && [ "$(cat "$each")" = "$1" ] && printf '%s\\n' "\${each%/*}"
done; exit 0`;

/** Prints how many files of the commit are not on disk, or not in git's index; each is one line, whatever its name. */
const MISSING = `all=$(git -c core.quotePath=true diff-index --name-only --diff-filter=D HEAD) || exit 3
[ -z "$all" ] && echo 0 || printf '%s\\n' "$all" | wc -l`;

/** How many committed files are missing at `path`; `undefined` when git can't say. */
async function missingFrom(env: ExecutionEnv, path: string, context: Context): Promise<number | undefined> {
	const ran = await run(env, ["sh", "-c", MISSING], path, GIT_TIMEOUT_MS, context);
	return succeeded(ran) && /^\d+$/.test(ran.stdout.trim()) ? Number(ran.stdout.trim()) : undefined;
}

/** The first few of `names`, and how many more. */
function namesOf(names: readonly string[]): string {
	const more = names.length > 5 ? ` +${names.length - 5}` : "";
	return `${names.slice(0, 5).join(", ")}${more}`;
}

/** Prints the process number, program and folder of every process that stands somewhere, by Linux's own list. */
const LINUX_PROCESSES = `for p in /proc/[0-9]*; do
	f=$(readlink "$p/cwd" 2>/dev/null) && printf 'p%s\\nc%s\\nn%s\\n' "\${p#/proc/}" "$(cat "$p/comm" 2>/dev/null)" "$f"
done; exit 0`;

/**
 * The programs that stand in folder `path`, of those this machine's user may see; `undefined` when it can't be told. A
 * program that has only a file of it open is not found.
 */
export async function processesIn(
	env: ExecutionEnv,
	path: string,
	context: Context,
): Promise<readonly string[] | undefined> {
	const list = async (argv: readonly string[]) => {
		const ran = await run(env, argv, "/", GIT_TIMEOUT_MS, context);
		// `lsof` exits 1 when it could not look at everything it was asked for.
		return ran.kind === "ran" && ran.exitCode <= 1 ? ran.stdout : "";
	};
	const linux = (await onDisk(env, "/proc/self/cwd", context)) === true;
	const printed = await list(
		linux ? ["sh", "-c", LINUX_PROCESSES] : ["/usr/sbin/lsof", "-w", "-d", "cwd", "-F", "pcn"],
	);
	const found: string[] = [];
	let program = "";
	let seen = 0;
	for (const line of printed.split("\n")) {
		if (line.startsWith("c")) program = line.slice(1);
		if (!line.startsWith("n")) continue;
		seen += 1;
		if (below(path, line.slice(1)) !== undefined) found.push(program);
	}
	// The one that lists them stands somewhere, too.
	return seen === 0 ? undefined : [...new Set(found)];
}

/** Git's list of files it was told to overlook the changes of; bounded, as a sparse checkout has every other one there. */
const OVERLOOKED = `all=$(git ls-files -v) || exit 3; printf '%s\\n' "$all" | grep '^[a-zS] ' | head -n 201; exit 0`;

/** The files at `path` git was told to overlook the changes of; `undefined` when it can't be told, or they are many. */
async function overlookedIn(env: ExecutionEnv, path: string, context: Context): Promise<readonly string[] | undefined> {
	const ran = await run(env, ["sh", "-c", OVERLOOKED], path, GIT_TIMEOUT_MS, context);
	if (!succeeded(ran)) return undefined;
	const names = ran.stdout.split("\n").flatMap((line) => (line === "" ? [] : [line.slice(2)]));
	return names.length > 200 ? undefined : names;
}

/** Those of `names` that are at `path`; a quoted name is not looked for: it counts as there. */
async function thereOf(env: ExecutionEnv, path: string, names: readonly string[], context: Context) {
	const there: string[] = [];
	for (const name of names)
		if (name.startsWith('"') || (await onDisk(env, joinPath(path, name), context)) !== false) there.push(name);
	return there;
}

/** The files agents take instructions from, whichever program they run in, in any spelling. */
const INSTRUCTIONS = ["AGENTS.md", "AGENTS.override.md", "CLAUDE.md", "CLAUDE.local.md"];

/**
 * Every file of instructions git ignores at `path`, also inside a folder it ignores as a whole, but not those that came
 * with packages in `node_modules`; `undefined` when git can't say.
 */
async function instructionsIn(
	env: ExecutionEnv,
	path: string,
	context: Context,
): Promise<readonly string[] | undefined> {
	const names = INSTRUCTIONS.map((name) => `:(top,glob,icase)**/${name}`);
	const args = ["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--"];
	const asked = await git(env, path, [...args, ...names, ":(top,exclude,glob)**/node_modules/**"], context);
	return succeeded(asked)
		? asked.stdout
				.split("\0")
				.filter((name) => name !== "")
				.sort()
		: undefined;
}

/** The most entries of a worktree's own log looked through. */
const ENTRIES = 2000;

/** The refs that are a worktree's own, and go with it. */
const PRIVATE = ["refs/worktree", "refs/bisect", "refs/rewritten"];

/** The reason against removing worktree `own` that commits are known to nothing but it, or that this can't be told. */
async function lone(env: ExecutionEnv, { path, branch }: Own, context: Context): Promise<readonly RemovalBlocker[]> {
	const count = await onlyHere(env, path, branch, context);
	if (count === undefined) return [blocker("unknown", "whether only this worktree has some commits")];
	return count > 0 ? [blocker("onlyHere", `${count}`)] : [];
}

/**
 * How many commits only this worktree leads to: by its own log of HEAD (made there on no branch, or left by a rebase),
 * its own refs, or ORIG_HEAD. The branch, its log and every other ref stay. `undefined` when git can't say, or there is
 * more than is looked through: how many entries there are counts, not how many commits they name.
 */
async function onlyHere(
	env: ExecutionEnv,
	path: string,
	branch: string,
	context: Context,
): Promise<number | undefined> {
	const lines = async (...args: readonly string[]) => {
		const asked = await git(env, path, args, context);
		const found = succeeded(asked) ? asked.stdout.split("\n").filter((line) => line !== "") : undefined;
		return found === undefined || found.length > ENTRIES ? undefined : found;
	};
	const log = (ref: string) => lines("log", "--walk-reflogs", "--format=%H", `--max-count=${ENTRIES + 1}`, ref, "--");
	const [here, kept] = [await log("HEAD"), await log(`refs/heads/${branch}`)];
	const format = "--format=%(objecttype) %(objectname)";
	const own = await lines("for-each-ref", `--count=${ENTRIES + 1}`, format, ...PRIVATE);
	// Without a log of HEAD nothing says what was left behind.
	if (here === undefined || kept === undefined || own === undefined || here.length === 0) return undefined;
	const folder = await gitFolderOf(env, path, context);
	// A log of its own refs, which git keeps only when told to, is not looked through; nor is what is no commit.
	if (folder === undefined || (await onDisk(env, joinPath(folder, "logs/refs"), context)) !== false) return undefined;
	if (own.some((line) => !line.startsWith("commit "))) return undefined;
	const left = await leftBy(env, path, folder, context);
	if (left === undefined) return undefined;
	const all = new Set([...here, ...own.map((line) => line.slice("commit ".length)), ...left]);
	const alone = [...all].filter((commit) => !kept.includes(commit));
	if (alone.length === 0) return 0;
	const theirs = PRIVATE.map((refs) => `--exclude=${refs}/*`);
	const others = ["--not", ...theirs, "--all", ...new Set(kept)];
	return countOf(env, path, ["rev-list", "--count", ...alone, ...others], context);
}

/**
 * The commit `ORIG_HEAD` names in the worktree at `path` with git folder `folder`, none when there surely is no
 * `ORIG_HEAD`; `undefined` when that can't be told. Git exits 1 for one it can't read as well: there is none only when it
 * finds nothing by that name and no such file is there.
 */
async function leftBy(
	env: ExecutionEnv,
	path: string,
	folder: string,
	context: Context,
): Promise<readonly string[] | undefined> {
	const ask = (name: string) => git(env, path, ["rev-parse", "--verify", "--quiet", name], context);
	const commit = await ask("ORIG_HEAD^{commit}");
	if (succeeded(commit)) return [commit.stdout.trim()];
	for (const asked of [commit, await ask("ORIG_HEAD")])
		if (asked.kind !== "ran" || asked.exitCode !== 1) return undefined;
	return (await onDisk(env, joinPath(folder, "ORIG_HEAD"), context)) === false ? [] : undefined;
}
