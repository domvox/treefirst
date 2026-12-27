// What git and the forge say of one worktree, for Metro (`metro-reads.ts` says when). Only reads: nothing is fetched,
// pushed, written or asked of origin itself, and an opening that is not settled stays so (`pullsNow` could settle it, the
// Worktree pane does). A worktree's commit and its files are one look (`lookOf`), and what a forge says is held against
// the looks before and after it: what does not belong together is said to be so (`bound`). What needs no file of the worktree runs in the repository's main folder: as long as a program
// stands in a worktree, "Go on later" and "Clean up" hold back. Rejects with `MachineLost`.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { type Address, isOpen, type Reached } from "./forge.ts";
import { type Ran, succeeded } from "./git-run.ts";
import { countOf } from "./git-state.ts";
import type { PullRequest, Unknown } from "./lifecycle-contract.ts";
import type { NotKnown, Stands } from "./metro-contract.ts";
import { type Both, type ForgeFacts, type GitFacts, notKnown } from "./metro-lines.ts";
import { type Opening, placeKey } from "./openings.ts";
import { between, type Changes, changesOf, originDefault } from "./overlap.ts";
import { commitOf, type Openings, originOf, pullsNow } from "./pull-request.ts";
import { publicOf, type WorktreeRecord } from "./store.ts";
import { claimOf, git, recorded, standing } from "./worktree-git.ts";

type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** What git says of a repository: whose claims its worktrees have, and origin's default branch as it is known here. */
export type RepositoryNow = {
	/** `undefined`: git can't say. */
	readonly claims: ReadonlySet<string> | undefined;
	/** Its commit; `undefined`: not known. */
	readonly base: string | undefined;
};

/** Reads that of repository `repository`. */
export async function repositoryOf(env: ExecutionEnv, repository: string, context: Context): Promise<RepositoryNow> {
	const records = await recorded(env, repository, context);
	const base = await originDefault(env, repository, context);
	if ("kind" in records) return { claims: undefined, base };
	// The path as well: a claim that was moved is not the one on record.
	return { claims: new Set(records.map(({ path, locked }) => `${path}\n${locked ?? ""}`)), base };
}

/** Whether git has worktree `row` as the one made for its session. */
export const isHeld = (row: WorktreeRecord, claims: ReadonlySet<string>): boolean =>
	claims.has(`${row.path}\n${claimOf(row.worktree)}`);

/** Where a worktree is: its commit, and how many files are not committed, both of one moment. */
export type Look = { readonly commit: string; readonly uncommitted: number };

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

/** Where worktree `row` is, and how many commits it has on top of `base`; `looks` is called right before the look. */
export async function gitOf(
	env: ExecutionEnv,
	row: WorktreeRecord,
	base: string | undefined,
	looks: () => void,
	context: Context,
): Promise<Without<GitFacts, "at">> {
	const wrong = await standing(env, row.path, row, context, true);
	if (wrong !== undefined) return { kind: "broken", detail: wrong };
	looks();
	const look = await lookOf(env, row, context);
	if ("reason" in look) return look;
	const of = look.commit;
	if (base === undefined) return { kind: "read", ...look, count: { of, said: notKnown("noBase") } };
	const count = await countOf(env, row.repository, ["rev-list", "--count", of, `^${base}`], context);
	return { kind: "read", ...look, count: { of, said: count ?? notKnown("gitSilent") } };
}

/** A look at it, while it still stands as it was made. */
export const stillOf = async (env: ExecutionEnv, row: WorktreeRecord, context: Context): Promise<Look | NotKnown> =>
	(await standing(env, row.path, row, context)) === undefined ? lookOf(env, row, context) : notKnown("moved");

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

/** What a look at the forge starts from: where origin is, and how the worktree stood. */
export type Start = Look & { readonly address: Address };

/** `known`: a look of a moment ago; without, it is looked at now. */
export async function startOf(
	env: ExecutionEnv,
	row: WorktreeRecord,
	known: Look | undefined,
	context: Context,
): Promise<Start | NotKnown> {
	const here = known ?? (await stillOf(env, row, context));
	if ("reason" in here) return here;
	const origin = await originOf(env, row.path, context);
	return "reason" in origin
		? notKnown("noAddress", origin.detail)
		: { address: origin.address, commit: here.commit, uncommitted: here.uncommitted };
}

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

/** What the forge has of the branch of `row`. `place` and `opening`: the opening it was held against. */
export type Said = {
	readonly facts: Without<Extract<ForgeFacts, { readonly kind: "read" }>, "at">;
	readonly place: string;
	readonly opening: string;
};

/** Facts of the forge that are all not known, for the same reason. */
export const saysNothing = (
	why: NotKnown | Unknown,
	host = "",
	{ commit, uncommitted }: Look = { commit: "", uncommitted: 0 },
): Said => ({
	facts: {
		kind: "read",
		host,
		about: commit,
		uncommitted,
		pull: notKnown(why.reason, why.detail),
		stands: null,
		checks: null,
		reviews: null,
		bound: notKnown(why.reason, why.detail),
	},
	place: "",
	opening: "",
});

/** What `reached`, a forge, has of the branch of a worktree that stood as `start` says. */
export async function forgeOf(
	env: ExecutionEnv,
	{ repository, branch }: WorktreeRecord,
	reached: Reached,
	start: Look,
	openings: Pick<Openings, "of">,
	context: Context,
): Promise<Said> {
	const { commit, uncommitted } = start;
	let opening = "";
	const looking = onlyRead(openings, (row) => {
		opening = stampOf(row);
	});
	const pulls = await pullsNow(reached, branch, looking, context);
	const { forge } = reached;
	const place = placeKey(forge);
	if (pulls.kind === "unknown") return { ...saysNothing(pulls, forge.host, start), place, opening };
	const pull = pulls.kind === "sent" ? pulls : (pulls.value[0] ?? null);
	const nothing = { stands: null, checks: null, reviews: null } as const;
	const facts = { kind: "read", host: forge.host, about: commit, uncommitted, pull, ...nothing, bound: true } as const;
	if (pull === null || "kind" in pull) return { facts, place, opening };
	const { commit: of } = pull;
	const stands = { of: commit, to: of, said: await standsTo(env, repository, commit, of, context) };
	if (!isOpen(pull)) return { facts: { ...facts, stands }, place, opening };
	// One after the other, and no more of a forge that keeps one waiting.
	const asked = await reached.checks(of, context);
	const checks = { of, said: asked.kind === "known" ? asked.value : asked };
	const reviews =
		asked.kind === "unknown" && isSilence(asked) ? asked : await reached.reviews(pull.number, branch, context);
	// The pull request comes with its reviews once more: only then is it known to have been one and the same all along.
	if (reviews.kind === "unknown") {
		const bound = notKnown(reviews.reason, reviews.detail);
		return { facts: { ...facts, stands, checks, reviews: { of, said: reviews }, bound }, place, opening };
	}
	const { pull: later, commit: at, reviews: said } = reviews.value;
	const bound = isSame(pull, later) ? true : notKnown("moved");
	// What was said of the commit it had stays that one's.
	return { facts: { ...facts, pull: later, stands, checks, reviews: { of: at, said }, bound }, place, opening };
}

/** Whether a forge said nothing at all, rather than something: the next one would wait as long. */
export const isSilence = ({ reason, detail }: NotKnown | Unknown): boolean =>
	reason === "unclear" && detail.endsWith("took too long");
