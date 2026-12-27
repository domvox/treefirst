// What git and the forge say of one worktree, for Metro (`metro-reads.ts` says when). Only reads: nothing is fetched,
// pushed, written or asked of origin itself, and an opening that is not settled stays so (`pullsNow` could settle it, the
// Worktree pane does). What needs no file of the worktree runs in the repository's main folder: as long as a program
// stands in a worktree, "Go on later" and "Clean up" hold back. Rejects with `MachineLost`.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { type Address, forgeAt, isOpen } from "./forge.ts";
import { countOf, filesOf } from "./git-state.ts";
import type { Unknown } from "./lifecycle-contract.ts";
import type { NotKnown, Stands } from "./metro-contract.ts";
import { type Both, type ForgeFacts, type GitFacts, notKnown } from "./metro-lines.ts";
import { type Opening, placeKey } from "./openings.ts";
import { between, type Changes, changesOf, originDefault } from "./overlap.ts";
import { against, commitOf, type Openings, originOf, pullsNow } from "./pull-request.ts";
import { publicOf, type WorktreeRecord } from "./store.ts";
import { claimOf, recorded, standing } from "./worktree-git.ts";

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

/** Where worktree `row` is, and how many commits it has on top of `base`. */
export async function gitOf(
	env: ExecutionEnv,
	row: WorktreeRecord,
	base: string | undefined,
	context: Context,
): Promise<Without<GitFacts, "at">> {
	const { path, repository } = row;
	const wrong = await standing(env, path, row, context, true);
	if (wrong !== undefined) return { kind: "broken", detail: wrong };
	const here = await hereOf(env, path, context);
	if (here === undefined) return notKnown("gitSilent");
	if (base === undefined) return { kind: "read", ...here, count: notKnown("noBase") };
	const count = await countOf(env, repository, ["rev-list", "--count", here.commit, `^${base}`], context);
	return { kind: "read", ...here, count: count ?? notKnown("gitSilent") };
}

/** The commit the worktree at `path` is at, and how many files are not committed. */
async function hereOf(env: ExecutionEnv, path: string, context: Context) {
	const commit = await commitOf(env, path, context);
	const files = await filesOf(env, path, context);
	return commit === "" || files === undefined ? undefined : { commit, uncommitted: files.changed.length };
}

/** That, while the worktree still stands as it was made. */
export const stillOf = async (env: ExecutionEnv, row: WorktreeRecord, context: Context) =>
	(await standing(env, row.path, row, context)) === undefined ? hereOf(env, row.path, context) : undefined;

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
export type Start = { readonly address: Address; readonly commit: string; readonly uncommitted: number };

/** `known`: how it stood a moment ago; read anew without. */
export async function startOf(
	env: ExecutionEnv,
	row: WorktreeRecord,
	known: Pick<Start, "commit" | "uncommitted"> | undefined,
	context: Context,
): Promise<Start | NotKnown> {
	const here = known ?? (await stillOf(env, row, context));
	if (here === undefined) return notKnown("moved");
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

const STANDS: Readonly<Record<string, Stands>> = { same: "same", behind: "ahead" };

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
	{ commit, uncommitted }: Pick<Start, "commit" | "uncommitted"> = { commit: "", uncommitted: 0 },
): Said => ({
	facts: {
		kind: "read",
		host,
		about: commit,
		uncommitted,
		pull: notKnown(why.reason, why.detail),
		stands: "other",
		checks: null,
		reviews: null,
	},
	place: "",
	opening: "",
});

export async function forgeOf(
	env: ExecutionEnv,
	{ repository, branch }: WorktreeRecord,
	start: Start,
	openings: Pick<Openings, "of">,
	context: Context,
): Promise<Said> {
	const { address, commit, uncommitted } = start;
	const reached = await forgeAt(env, repository, address, context);
	if ("reason" in reached) return saysNothing(reached, address.host, start);
	let opening = "";
	const looking = onlyRead(openings, (row) => {
		opening = stampOf(row);
	});
	const pulls = await pullsNow(reached, branch, looking, context);
	const { forge } = reached;
	const place = placeKey(forge);
	if (pulls.kind === "unknown") return { ...saysNothing(pulls, forge.host, start), place, opening };
	const pull = pulls.kind === "sent" ? pulls : (pulls.value[0] ?? null);
	const facts = { kind: "read", host: forge.host, about: commit, uncommitted, pull } as const;
	if (pull === null || "kind" in pull)
		return { facts: { ...facts, stands: "other", checks: null, reviews: null }, place, opening };
	const stands = STANDS[await against(env, repository, commit, pull.commit, context)] ?? "other";
	if (!isOpen(pull)) return { facts: { ...facts, stands, checks: null, reviews: null }, place, opening };
	// One after the other: a silent forge holds few commands.
	const checks = await reached.checks(pull.commit, context);
	const reviews = await reached.reviews(pull.number, branch, context);
	return {
		facts: {
			...facts,
			stands,
			checks: checks.kind === "known" ? checks.value : checks,
			reviews: reviews.kind === "known" ? reviews.value : reviews,
		},
		place,
		opening,
	};
}
