// How one reading of git, and one of the forge, is made of one worktree for Metro (`metro-lines.ts` says what a reading is,
// `metro-reads.ts` when one is made). Each is made in one go and never added to later. What it says was so together is
// asked for before and after: a worktree's commit and files are one look (`lookOf`), origin's default branch is asked for
// around it, and around all of a forge's answers there is such a look (`stillAs`), and for what is good the forge is
// asked once more (`forgeOf`). What did not stay the same is said to have changed. A list may be behind: of one pull request
// the forge's word on that very one holds against it.
//
// Only reads: nothing is fetched, pushed, written or asked of origin itself, and an opening that is not settled stays so
// (`pullsNow` could settle it, the Worktree pane does). What needs no file of the worktree runs in the repository's main
// folder: as long as a program stands in a worktree, "Go on later" and "Clean up" hold back. Rejects with `MachineLost`.

import type { Context, EpochMs } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { type Asked, isOpen, openFirst, type Reached } from "./forge.ts";
import { type Ran, succeeded } from "./git-run.ts";
import { countOf } from "./git-state.ts";
import type { PullRequest, Sent, Unknown } from "./lifecycle-contract.ts";
import type { NotKnown, Stands } from "./metro-contract.ts";
import { onlyReads } from "./metro-env.ts";
import { type Both, type ForgeRead, type GitRead, isKnown, notKnown, type Of, severalIn } from "./metro-lines.ts";
import { type Opening, placeKey } from "./openings.ts";
import { between, type Changes, changesOf, originBranch } from "./overlap.ts";
import { commitOf, type Openings, originOf, pullsNow } from "./pull-request.ts";
import { publicOf, type WorktreeRecord } from "./store.ts";
import { claimOf, git, recorded, standing } from "./worktree-git.ts";

/** What git says of a repository: whose claims its worktrees have, and origin's default branch as it is known here. */
export type RepositoryNow = {
	/** `undefined`: git can't say. */
	readonly claims: ReadonlySet<string> | undefined;
	/** Its commit; `undefined`: not known. */
	readonly base: string | undefined;
	/** Its name, `""` with `base` not known. */
	readonly main: string;
};

/** Reads that of repository `repository`. */
export async function repositoryOf(env: ExecutionEnv, repository: string, context: Context): Promise<RepositoryNow> {
	const records = await recorded(env, repository, context);
	const at = await originBranch(env, repository, context);
	const [base, main] = [at?.commit, at?.name ?? ""];
	if ("kind" in records) return { claims: undefined, base, main };
	// The path as well: a claim that was moved is not the one on record.
	return { claims: new Set(records.map(({ path, locked }) => `${path}\n${locked ?? ""}`)), base, main };
}

/** Whether git has worktree `row` as the one made for its session. */
export const isHeld = (row: WorktreeRecord, claims: ReadonlySet<string>): boolean =>
	claims.has(`${row.path}\n${claimOf(row.worktree)}`);

type Look = Pick<GitRead, "commit" | "uncommitted">;

const STATUS = ["--no-optional-locks", "status", "--porcelain=v2", "--branch", "-z", "--no-renames"];
/** How often a worktree is looked at that got a commit under the look. */
const LOOKS = 3;

/**
 * One look at worktree `row`. git says commit and files in one answer; it reads the one before the other all the same, so
 * the look counts only when the commit is still that one after it.
 */
async function lookOf(env: ExecutionEnv, { path, branch }: WorktreeRecord, context: Context): Promise<Look | NotKnown> {
	for (let tries = 0; tries < LOOKS; tries++) {
		const asked = await git(env, path, [...STATUS, "--untracked-files=all", "--ignore-submodules=none"], context);
		if (!succeeded(asked)) return notKnown("gitSilent");
		const entries = asked.stdout.split("\0").filter((entry) => entry !== "");
		const said = (name: string) =>
			entries.find((entry) => entry.startsWith(`# branch.${name} `))?.slice(`# branch.${name} `.length);
		const commit = said("oid") ?? "";
		if (!/^[0-9a-f]{40,64}$/.test(commit)) return notKnown("gitSilent");
		// Detached is a rebase of it: `standing` says of what.
		if (![branch, "(detached)"].includes(said("head") ?? "")) return notKnown("moved");
		if ((await commitOf(env, path, context)) === commit)
			return { commit, uncommitted: entries.filter((entry) => !entry.startsWith("# ")).length };
	}
	return notKnown("moved");
}

/** Where origin of the worktree at `path` is, or why that is not known. */
async function whereOf(env: ExecutionEnv, path: string, context: Context): Promise<GitRead["origin"]> {
	const origin = await originOf(env, path, context);
	return "reason" in origin ? notKnown("noAddress", origin.detail) : origin.address;
}

/**
 * How worktree `row` does not stand as it was made, in words. A command that failed says the same as a worktree that is
 * broken: so it has to be so twice, and every command to have answered.
 */
async function brokenIn(
	env: ExecutionEnv,
	row: WorktreeRecord,
	context: Context,
): Promise<{ readonly how: string } | NotKnown | "changed" | undefined> {
	let isAnswered = true;
	const noted = onlyReads(env, async (argv, _context, run) => {
		const ended = await run();
		const { ok, value } = ended as { readonly ok: boolean; readonly value?: { readonly exitCode: number } };
		// That HEAD names no branch git says with 1; with any other it says nothing.
		isAnswered &&= ok && !(argv.includes("symbolic-ref") && value!.exitCode > 1);
		return ended;
	});
	const how = await standing(noted, row.path, row, context, true);
	if (how === undefined) return undefined;
	const again = await standing(noted, row.path, row, context, true);
	if (!isAnswered) return notKnown("gitSilent", how);
	return again === how ? { how } : "changed";
}

/**
 * One reading of worktree `row`, whose repository's default branch at origin is at `base` as git has it; `changed`: it was
 * not so all the while.
 */
export async function gitOf(
	env: ExecutionEnv,
	row: WorktreeRecord,
	{ base, main }: Pick<RepositoryNow, "base" | "main">,
	at: EpochMs,
	context: Context,
): Promise<
	GitRead | NotKnown | { readonly kind: "broken"; readonly detail: string; readonly at: EpochMs } | "changed"
> {
	const { path, repository } = row;
	const wrong = await brokenIn(env, row, context);
	if (wrong !== undefined)
		return typeof wrong === "object" && "how" in wrong ? { kind: "broken", detail: wrong.how, at } : wrong;
	const look = await lookOf(env, row, context);
	if ("reason" in look) return look;
	const origin = await whereOf(env, path, context);
	const count =
		base === undefined
			? notKnown("noBase")
			: ((await countOf(env, repository, ["rev-list", "--count", look.commit, `^${base}`], context)) ??
				notKnown("gitSilent"));
	const parted =
		base === undefined ? undefined : await git(env, repository, ["merge-base", base, look.commit], context);
	const from = parted !== undefined && succeeded(parted) ? parted.stdout.trim() : "";
	const now = await originBranch(env, repository, context);
	if (now?.commit !== base || (now?.name ?? "") !== main) return "changed";
	return { kind: "read", at, ...look, base, main, from, count, origin };
}

/**
 * Whether all that `of` says of worktree `row` is so now as well, but for its count, which follows from it. `nothing`:
 * origin is elsewhere, or can't be told, so that what its forge was asked says nothing of this branch.
 */
export async function stillAs(
	env: ExecutionEnv,
	row: WorktreeRecord,
	of: GitRead,
	context: Context,
): Promise<true | NotKnown | { readonly nothing: NotKnown }> {
	const origin = await whereOf(env, row.path, context);
	if (!isKnown(origin)) return { nothing: origin };
	if (!isKnown(of.origin) || origin.url !== of.origin.url) return { nothing: MOVED };
	if ((await standing(env, row.path, row, context)) !== undefined) return MOVED;
	const base = (await originBranch(env, row.repository, context))?.commit;
	// The files last: they are what changes most.
	const look = await lookOf(env, row, context);
	if ("reason" in look) return look;
	return look.commit === of.commit && look.uncommitted === of.uncommitted && base === of.base ? true : MOVED;
}
const MOVED = notKnown("moved");

/** What the commits of `row` change since `base`. */
export const changesIn = (
	env: ExecutionEnv,
	row: WorktreeRecord,
	base: string,
	context: Context,
): Promise<Changes | undefined> => changesOf(env, publicOf(row), base, context);

/** The files both changed; for two worktrees of the repository of `row`. */
export const bothOf = (
	env: ExecutionEnv,
	{ repository, ...row }: WorktreeRecord,
	ours: Changes,
	theirs: Changes,
	context: Context,
): Promise<Both> => between(env, { ...publicOf({ repository, ...row }), path: repository }, ours, theirs, context);

/** `openings`, of which none is ever begun, settled or forgotten; `seen` is told of the one there is. */
export const onlyRead = (openings: Pick<Openings, "of">, seen: (row: Opening | null) => void): Openings => ({
	of: async (reached, branch) => {
		const row = await openings.of(reached, branch);
		seen(row);
		return row;
	},
	begin: async () => null,
	settle: async () => undefined,
	forget: async () => undefined,
});

/** One asked for since, or whose end became known since, is another. */
export const stampOf = (row: Opening | null): string => (row === null ? "" : `${row.id} ${row.last} ${row.pending}`);

const isNo = (ran: Ran) => ran.kind === "ran" && ran.exitCode === 1;

/** How commit `commit` stands to `there`; not known only when git can't say. */
async function standsTo(
	env: ExecutionEnv,
	repository: string,
	commit: string,
	there: string,
	context: Context,
): Promise<Stands | NotKnown> {
	if (there === commit) return "same";
	const known = await git(env, repository, ["rev-parse", "--verify", "--quiet", `${there}^{commit}`], context);
	// One that is not here is someone else's.
	if (isNo(known)) return "other";
	if (!succeeded(known)) return notKnown("gitSilent");
	const asked = await git(env, repository, ["merge-base", "--is-ancestor", there, commit], context);
	return succeeded(asked) ? "ahead" : isNo(asked) ? "other" : notKnown("gitSilent");
}

const isSame = (a: PullRequest, b: PullRequest) =>
	a.number === b.number && a.commit === b.commit && a.state === b.state && a.base === b.base;
/** Both open, both merged, or both closed without. */
const isAlike = (a: PullRequest, b: PullRequest) => a.state === b.state || (isOpen(a) && isOpen(b));
const areSame = (a: readonly PullRequest[], b: readonly PullRequest[]) =>
	a.length === b.length && a.every((each, i) => isSame(each, b[i]!));

/** What the forge has of the branch of `row`. `place` and `opening`: the opening it was held against. */
export type Said = { readonly reading: ForgeRead; readonly place: string; readonly opening: string };

/** A reading of the forge that says nothing of `of` but why. */
export const saysNothing = (why: NotKnown | Unknown, of: GitRead, at: EpochMs, host = ""): Said => {
	const unknown = notKnown(why.reason, why.detail);
	const nothing = { stands: [], checks: null, reviews: null } as const;
	return {
		reading: { kind: "read", at, of, host, pulls: unknown, ...nothing, whole: unknown },
		place: "",
		opening: "",
	};
};

/** The pull requests each forge named of a branch, by number, each as it was confirmed last. None is ever forgotten. */
export type Had = Map<string, Map<number, PullRequest>>;
/** The most of them that are asked for one by one. */
const ASKED = 5;

/** The most merged pull requests of one branch that are held against what is here. */
const MERGED = 4;

/**
 * What `reached`, a forge, has of the branch of worktree `row`, which stood as `of` right before. Whether it still does is
 * the caller's to ask (`stillAs`). `had` is kept from one reading to the next, and grows with what this one is told.
 */
export async function forgeOf(
	env: ExecutionEnv,
	{ repository, branch }: WorktreeRecord,
	reached: Reached,
	of: GitRead,
	at: EpochMs,
	openings: Pick<Openings, "of">,
	had: Had,
	context: Context,
): Promise<Said> {
	const { forge } = reached;
	const place = placeKey(forge);
	let opening = "";
	const looking = onlyRead(openings, (row) => {
		opening = stampOf(row);
	});
	const known = had.get(place) ?? new Map<number, PullRequest>();
	had.set(place, known);
	// One of a list that can't be read may be another one that is open.
	const strict: Reached = {
		...reached,
		pulls: (of, ctx, words) => reached.pulls(of, ctx, words, true),
		pull: (number, of, ctx) => reached.pull(number, of, ctx, true),
	};
	/** Pull request `number`, which the forge named before, as it says of it alone. That it has none is no answer. */
	const askedFor = async (number: number): Promise<PullRequest | NotKnown> => {
		const one = plain(await strict.pull(number, branch, context));
		if (one !== null && !isKnown(one)) return one;
		const isUnmerged = known.get(number)?.state === "merged" && one?.state !== "merged";
		if (one?.number !== number || isUnmerged) return notKnown("unclear", `#${number} is not what it was`);
		known.set(number, one);
		return one;
	};
	let isBehind = false;
	/**
	 * Every pull request of the branch now. A list may be behind: one it lacks, or has otherwise than it was confirmed, is
	 * asked for by its number, and with none open each that is closed as well, as another one may then be sent. One that
	 * is not as the list has it says that the list may lack others, too: nothing is whole then.
	 */
	const listed = async (): Promise<readonly PullRequest[] | Sent | NotKnown> => {
		const said = await pullsNow(strict, branch, looking, context);
		if (said.kind !== "known") return said.kind === "sent" ? said : notKnown(said.reason, said.detail);
		const all = new Map(said.value.map((each) => [each.number, each]));
		// Named is named, whatever becomes of asking for the others; what was confirmed before stays.
		for (const each of said.value) if (!known.has(each.number)) known.set(each.number, each);
		const confirmed = new Set<number>();
		const confirm = async (numbers: readonly number[]): Promise<NotKnown | undefined> => {
			if (numbers.length > ASKED) return notKnown("unclear", "too many pull requests to ask for each");
			for (const number of numbers) {
				const one = await askedFor(number);
				if (!isKnown(one)) return one;
				const shown = all.get(number);
				isBehind ||= shown === undefined || !isAlike(shown, one);
				all.set(number, one);
				confirmed.add(number);
			}
			return undefined;
		};
		const isOther = (was: PullRequest) => {
			const now = all.get(was.number);
			return now === undefined || !isAlike(now, was);
		};
		const others = await confirm([...known.values()].filter(isOther).map(({ number }) => number));
		if (others !== undefined) return others;
		if (![...all.values()].some(isOpen)) {
			const closed = [...all.values()].filter(({ number, state }) => state === "closed" && !confirmed.has(number));
			const why = await confirm(closed.map(({ number }) => number));
			if (why !== undefined) return why;
		}
		for (const each of all.values()) known.set(each.number, each);
		return openFirst([...all.values()]);
	};
	const begun = { kind: "read", at, of, host: forge.host } as const;
	const told = (reading: Omit<ForgeRead, keyof typeof begun>): Said => ({
		reading: { ...begun, ...reading, whole: reading.whole === true && isBehind ? MOVED : reading.whole },
		place,
		opening,
	});
	const nothing = { stands: [], checks: null, reviews: null } as const;
	const unknown = (why: NotKnown) => told({ pulls: why, ...nothing, whole: why });
	const pulls = await listed();
	if ("kind" in pulls) return pulls.kind === "unknown" ? unknown(pulls) : told({ pulls, ...nothing, whole: true });
	const open = pulls.find(isOpen);
	const stands: Of<Stands>[] = [];
	const matter = open === undefined ? pulls.filter(({ state }, i) => i === 0 || state === "merged") : [open];
	for (const commit of new Set(matter.slice(0, MERGED + 1).map((each) => each.commit)))
		stands.push({ of: commit, said: await standsTo(env, repository, of.commit, commit, context) });
	// Of several nothing more is said, so nothing more is asked.
	if (open === undefined || severalIn(pulls, of.commit).length > 0)
		return told({ ...nothing, pulls, stands, whole: true });
	// One after the other. A forge that keeps one waiting is not asked on, and nothing it said before is gone by.
	const { commit, number } = open;
	const checksNow = async () => plain(await reached.checks(commit, context));
	const said = await checksNow();
	const once = { of: commit, said };
	if (!isKnown(said) && isSilence(said)) return unknown(said);
	const asked = await reached.reviews(number, branch, context);
	const withNow = (now: PullRequest) => pulls.map((each) => (each.number === number ? now : each));
	if (asked.kind === "unknown") {
		const why = notKnown(asked.reason, asked.detail);
		if (isSilence(why)) return unknown(why);
		// It may be that it is not open any more: the forge is asked for that very one, as a list may be behind.
		const now = await askedFor(number);
		if (!isKnown(now)) return unknown(now);
		const reviews = { of: commit, number, said: why };
		return told({ pulls: withNow(now), stands, checks: once, reviews, whole: isSame(open, now) ? why : MOVED });
	}
	// It comes with its reviews once more: only then is it known to have been one and the same since.
	const { pull: later, commit: reviewed, reviews: given } = asked.value;
	const reviews = { of: reviewed, number, said: given };
	known.set(number, later);
	if (!isSame(open, later)) return told({ pulls: withNow(later), stands, checks: once, reviews, whole: MOVED });
	// That all passed, or that there are none, is said of two looks alone that say the same.
	const isAsked = isKnown(said) && said.failed + said.pending === 0;
	const again = isAsked ? await checksNow() : said;
	if (!isKnown(again) && isSilence(again)) return unknown(again);
	// The list comes last: whether another one is there by now, or this one was over before all of that was asked.
	const now = await listed();
	if ("kind" in now) return now.kind === "unknown" ? unknown(now) : told({ pulls: now, ...nothing, whole: MOVED });
	const areStill = areSame(pulls, now);
	const checks = { of: commit, said: again };
	// Two that differ, the last of which has nothing against it, are no answer: it is asked again at once.
	const isOdd =
		isAsked &&
		isKnown(again) &&
		again.failed + again.pending === 0 &&
		(again.passed !== said.passed || again.skipped !== said.skipped);
	return told({ pulls: now, stands, checks, reviews, whole: areStill && !isOdd ? true : MOVED });
}
const plain = <T>(asked: Asked<T>): T | NotKnown =>
	asked.kind === "known" ? asked.value : notKnown(asked.reason, asked.detail);

/** Whether a forge said nothing at all, rather than something: the next one would wait as long. */
export const isSilence = ({ reason, detail }: NotKnown | Unknown): boolean =>
	reason === "unclear" && detail.endsWith("took too long");
