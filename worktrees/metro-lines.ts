// What Metro's readings come to: from what git, the forge and Pi said of each session (`LineFacts`), before any judgement,
// to its stations, marks, waits, sentence and turn (`lineOf`), and to the map of a project (`mapOf`). Pure: nothing is
// read, asked or timed here, and the page judges nothing.
//
// What is judged is two readings (`GitReading`, `ForgeReading`), each made once and never changed, each with what it is of
// and when it was begun. A newer one takes the place of the one before as a whole. So nothing here can be of two moments
// but by putting the two together, and that is done in one place (`bindingOf`): that checks passed, that it is approved
// and that anything is ready is said of a whole reading of the forge alone, while what git says is what that one was of.
// A fact that hangs on something unknown is unknown, with the same reason; it is never "not yet". Nothing waits for a
// person on the word of something unknown, but for the one thing they have to settle themselves (`look`).

import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type { WorktreeId } from "./contract.ts";
import type { Address, Checked } from "./forge.ts";
import type { PullRequest, Sent } from "./lifecycle-contract.ts";
import {
	type AgentNow,
	type ChecksFact,
	type CommitsFact,
	type CopyFact,
	type Line,
	type Mark,
	type Marks,
	type MergedFact,
	type MetroRead,
	type NotKnown,
	type PullFact,
	type ReviewerAsks,
	type ReviewFact,
	SAYS,
	type Says,
	type Shared,
	type SharedFact,
	STATIONS,
	type Stands,
	type StationName,
	type Stations,
	type TreeFact,
	type Turn,
	type Wait,
} from "./metro-contract.ts";
import type { Review } from "./readiness-contract.ts";
import { verdictOf } from "./verdict.ts";

/** Nothing was read so far. */
export const READING = { kind: "reading" } as const;
const NOT_YET = { kind: "notYet" } as const;

/** Something not known, its detail cut to what the contract takes. */
export const notKnown = (reason: NotKnown["reason"], detail = ""): NotKnown => ({
	kind: "unknown",
	reason,
	detail: detail.slice(0, 1000),
});

/** What was said of commit `of`, or why it is not known. It goes nowhere without the commit it is of. */
export type Of<T> = { readonly of: string; readonly said: T | NotKnown };

/** Whether `said` is known. */
export const isKnown = <T>(said: T | NotKnown): said is T =>
	!(typeof said === "object" && said !== null && "kind" in said && said.kind === "unknown");

/**
 * One reading of a worktree, begun at `at`: `commit` with `uncommitted` files, `count` commits on top of `base`, which was
 * origin's default branch all the while, by the name `main` (`""`: not known), and where origin is (`origin`). `from`: where
 * the two part, `""` while not known.
 */
export type GitRead = {
	readonly kind: "read";
	readonly at: EpochMs;
	readonly commit: string;
	readonly uncommitted: number;
	readonly base: string | undefined;
	readonly main: string;
	readonly from: string;
	readonly count: number | NotKnown;
	readonly origin: Address | NotKnown;
};
/** That, or why there is none (`at` `null`: git was not asked). `broken`: git does not have it as it was made. */
export type GitReading =
	| typeof READING
	| (NotKnown & { readonly at: EpochMs | null })
	| { readonly kind: "broken"; readonly detail: string; readonly at: EpochMs }
	| GitRead;

/**
 * One reading of the forge, its first question asked at `at`, of what git had read right before (`of`). `pulls`: every pull
 * request of the branch, the open one first, then the newest, each as the forge had it last. `stands`: how the commit here
 * stands to those of them that matter. `checks`: of the open one's commit; that all passed, or that there are none, is `whole`
 * only when two looks in a row said the same, as one asks for them in parts. `reviews`: of pull request `number` at the commit it had.
 * `whole`: all of it was so together, and `of` was still so after it; else why that can't be said.
 */
export type ForgeRead = {
	readonly kind: "read";
	readonly at: EpochMs;
	readonly of: GitRead;
	readonly host: string;
	readonly pulls: readonly PullRequest[] | Sent | NotKnown;
	readonly stands: readonly Of<Stands>[];
	readonly checks: Of<Checked> | null;
	readonly reviews: (Of<readonly Review[]> & { readonly number: number }) | null;
	readonly whole: true | NotKnown;
};
export type ForgeReading = typeof READING | ForgeRead;

/** Whether what git reads now is what `then` was. */
export const isStill = (now: GitRead, then: GitRead): boolean =>
	now.commit === then.commit &&
	now.uncommitted === then.uncommitted &&
	now.base === then.base &&
	isSameOrigin(now, then);

const isSameOrigin = ({ origin: one }: GitRead, { origin: other }: GitRead): boolean =>
	"url" in one && "url" in other && one.url === other.url;

/** The commit whose review by this plugin's Reviewer is `incomplete`, and where it left origin's default branch then. */
export type Left = { readonly commit: string; readonly base: string };

/** An open request that the person may answer: one of the session's agents, or the Reviewer's own about it. */
export type Ask =
	| { readonly request: string; readonly question: boolean; readonly text: string }
	| { readonly request: string; readonly reviewer: ReviewerAsks };

/**
 * All that is known of one session. `may`: whether the person has both rights there: without, nothing of git, the forge,
 * the draft or shared files counts. `parted`: something else was seen here since the forge was asked, or was asked of it.
 * `settled`: both readings were begun after the agent last stopped. `draft`: the title of its
 * pull request's draft, `""` for none. `left`: what this plugin's Reviewer could not judge whole. `createdAt`: when its worktree, or the worker, was made.
 */
export type LineFacts = {
	readonly session: SessionId;
	readonly name: string;
	readonly worktree: WorktreeId | null;
	readonly branch: string;
	readonly worker: boolean;
	readonly createdAt: number;
	readonly agent: AgentNow;
	readonly may: boolean;
	readonly git: GitReading;
	readonly forge: ForgeReading;
	readonly parted: boolean;
	readonly settled: boolean;
	readonly draft: string;
	readonly left?: Left | null;
	readonly asks: readonly Ask[];
	readonly shared: SharedFact;
	readonly busy: boolean;
};

/** Its last commit and files, once git said them; else what all that hangs on them is. */
type Tree = Extract<TreeFact, { readonly kind: "read" }>;

/** How many accounts are named. */
const NAMED = 4;
/** Those of `reviews` that were given on commit `commit`, by account, and how many were given on others. */
const givenOn = (reviews: readonly Review[], commit: string) => {
	const its = reviews.filter((each) => each.commit === commit);
	return { ...byOf(its), commit, others: reviews.length - its.length };
};
/** `reviews`' accounts, the first few by name. A deleted one has none, and is counted. */
function byOf(reviews: readonly Review[]): { by: string[]; more: number } {
	const by = [...new Set(reviews.map((each) => each.by).filter((name) => name !== ""))].slice(0, NAMED);
	return { by, more: reviews.length - by.length };
}

/** All stations as `fact` says, the first as `copy`. */
const allOf = (fact: typeof NOT_YET | typeof READING | NotKnown, copy: CopyFact = fact): Stations => ({
	copy,
	commits: fact,
	pull: fact,
	checks: fact,
	review: fact,
	merged: fact,
});

const isOpen = ({ state }: PullRequest) => state === "open" || state === "draft";

/**
 * The pull requests of a branch at commit `commit` when more than one matters: more than one is open, or one is and another
 * one is of this very commit. Which of them a person means nobody here can know.
 */
export function severalIn(pulls: readonly PullRequest[], commit: string): readonly PullRequest[] {
	const open = pulls.filter(isOpen);
	const matter = open.length === 0 ? [] : pulls.filter((pull) => isOpen(pull) || pull.commit === commit);
	return matter.length > 1 ? matter : [];
}

/** The pull request a line shows: the open one; else the one that merged what is here; else the newest. */
const shownOf = (pulls: readonly PullRequest[], { commit }: GitRead): PullRequest | undefined =>
	pulls.find(isOpen) ?? pulls.find((pull) => pull.state === "merged" && pull.commit === commit) ?? pulls[0];

/** How the commit here stands to that of `pull`. */
function standsOf({ of, stands }: ForgeRead, { commit }: GitRead, pull: PullRequest): Stands | NotKnown {
	if (pull.commit === commit) return "same";
	return (
		(of.commit === commit ? stands.find((each) => each.of === pull.commit)?.said : undefined) ?? notKnown("moved")
	);
}

/** Whether all that `forge` says was so together, and is of what is here; else why it can't be gone by. */
function bindingOf({ parted }: LineFacts, forge: ForgeRead, git: GitRead): true | NotKnown {
	if (forge.whole !== true) return forge.whole;
	return !parted && isStill(git, forge.of) ? true : notKnown("moved");
}

function stationsOf(facts: LineFacts): { stations: Stations; tree: TreeFact } {
	const { worktree, may, git, forge } = facts;
	const all = (fact: typeof NOT_YET | typeof READING | NotKnown, copy?: CopyFact) => ({
		stations: allOf(fact, copy),
		tree: fact,
	});
	if (!may) return all(notKnown("noRight"));
	if (worktree === null) return all(NOT_YET);
	if (git.kind === "reading") return all(READING);
	if (git.kind === "unknown") return all(notKnown(git.reason, git.detail));
	if (git.kind === "broken")
		return all(notKnown("gitSilent", git.detail), { kind: "broken", detail: git.detail.slice(0, 1000) });
	const tree: Tree = { kind: "read", commit: git.commit, uncommitted: git.uncommitted };
	const copy = { kind: "stands" } as const;
	const { count } = git;
	/** With `had`: a pull request says that there were some. */
	const commits = (had: boolean): CommitsFact => {
		if (typeof count !== "number") return count;
		if (count > 0) return { kind: "some", count };
		return had ? { kind: "some", count: null } : NOT_YET;
	};
	const hanging = (fact: typeof NOT_YET | typeof READING | NotKnown, had = false) => ({
		stations: { ...allOf(fact, copy), commits: commits(had) },
		tree,
	});
	if (forge.kind === "reading") return hanging(READING);
	if (!isKnown(git.origin)) return hanging(git.origin);
	// Of another repository none of it says anything.
	if (!isSameOrigin(git, forge.of)) return hanging(notKnown("moved"));
	const { pulls } = forge;
	if ("kind" in pulls) {
		if (pulls.kind === "unknown") return hanging(pulls);
		return hanging(
			pulls.expected === 0 ? notKnown("openingUnclear") : notKnown("openingUnseen", `#${pulls.expected}`),
		);
	}
	const several = severalIn(pulls, git.commit);
	if (several.length > 0)
		return hanging(notKnown("severalPulls", several.map(({ number }) => `#${number}`).join(", ")), true);
	const pull = shownOf(pulls, git);
	if (pull === undefined) return hanging(NOT_YET);
	const said = standsOf(forge, git, pull);
	const its = {
		number: pull.number,
		title: pull.title.slice(0, 500),
		url: pull.url,
		commit: pull.commit,
		stands: isKnown(said) ? said : "other",
		into: pull.base.slice(0, 500),
	} as const;
	const known = { copy, commits: commits(true) };
	if (!isOpen(pull)) {
		const fact: PullFact = { kind: pull.state === "merged" ? "merged" : "closed", ...its };
		const merged = mergedOf(forge, git, pulls);
		return { stations: { ...known, pull: fact, checks: NOT_YET, review: NOT_YET, merged }, tree };
	}
	const bound = bindingOf(facts, forge, git);
	return {
		stations: {
			...known,
			pull: { kind: "open", ...its, draft: pull.state === "draft" },
			checks: checksOf(forge, pull, tree, bound),
			review: reviewOf(forge, pull, tree, bound),
			merged: NOT_YET,
		},
		tree,
	};
}

/**
 * Whether the branch is merged, by whichever of its pull requests, none of which is open. Only one that was at this very
 * commit merged what is here: that origin's default branch has it all, too, says nothing of where that one went.
 */
function mergedOf(forge: ForgeRead, git: GitRead, pulls: readonly PullRequest[]): MergedFact {
	const all = pulls
		.filter(({ state }) => state === "merged")
		.map((pull) => ({ into: pull.base.slice(0, 500), stands: standsOf(forge, git, pull) }));
	if (all.length === 0) return NOT_YET;
	const same = all.find(({ stands }) => stands === "same");
	if (same !== undefined) return { kind: git.uncommitted === 0 ? "merged" : "old", into: same.into };
	const before = all.find(({ stands }) => stands === "ahead");
	if (before !== undefined) return { kind: "old", into: before.into };
	// Neither: whether what is here went with one of them can't be told.
	return all.map(({ stands }) => stands).find((stands) => typeof stands !== "string") ?? notKnown("gitSilent");
}

/** The checks of open pull request `pull`'s commit, for what is here. */
function checksOf(forge: ForgeRead, { commit }: PullRequest, tree: Tree, bound: true | NotKnown): ChecksFact {
	if (forge.checks?.of !== commit) return notKnown("moved");
	const checks = forge.checks.said;
	if (!isKnown(checks)) return checks;
	const { passed, skipped, failed, pending } = checks;
	const said = { commit, passed, skipped, failed, pending };
	if (failed > 0) return { kind: "failed", ...said };
	if (pending > 0) return { kind: "running", ...said };
	// That they passed, now or for another commit, or that there is none that did, is said of a whole reading alone.
	if (forge.whole !== true) return forge.whole;
	if (passed === 0) return skipped === 0 ? { kind: "none", commit } : { kind: "skipped", commit, skipped };
	if (tree.uncommitted > 0) return { kind: "old", ...said, why: "uncommitted" };
	if (commit !== tree.commit) return { kind: "old", ...said, why: "commit" };
	return bound === true ? { kind: "passed", ...said } : bound;
}

/** What the reviews of open pull request `pull` come to for what is here. */
function reviewOf(forge: ForgeRead, pull: PullRequest, tree: Tree, bound: true | NotKnown): ReviewFact {
	if (forge.reviews?.of !== pull.commit || forge.reviews.number !== pull.number) return notKnown("moved");
	const asked = forge.reviews.said;
	if (!isKnown(asked)) return asked;
	const reviews = [...asked];
	const { commit: at, uncommitted } = tree;
	const verdict = verdictOf({ reviews, commit: pull.commit, here: tree }, { pull, commit: at, uncommitted });
	if (verdict === undefined) return NOT_YET;
	if (verdict === "changes") {
		const wanted = reviews.filter(({ said }) => said === "changes");
		// Of what is here if there is one, else of the pull request, else the last.
		const of = [tree.commit, pull.commit].find((each) => wanted.some(({ commit }) => commit === each));
		return { kind: "changes", ...givenOn(wanted, of ?? wanted.at(-1)!.commit) };
	}
	const approvals = reviews.filter(({ said, whose }) => said === "approved" && whose === "other");
	const here = approvals.filter(({ commit }) => commit === tree.commit);
	const fresh = here.filter(({ stale }) => !stale);
	if (verdict === "approved") return bound === true ? { kind: "approved", ...byOf(fresh) } : bound;
	// Of the one that is nearest to what is here.
	const why =
		here.length === 0 ? "commit" : fresh.length === 0 ? "forge" : tree.uncommitted > 0 ? "uncommitted" : "commit";
	return { kind: "old", ...givenOn(approvals, (here[0] ?? approvals.at(-1)!).commit), why };
}

const REACHED_NOT = ["notYet", "reading", "unknown"];
/** The last station it has reached. */
const hereOf = (stations: Stations): StationName =>
	STATIONS.findLast((at) => !REACHED_NOT.includes(stations[at].kind)) ?? "copy";

/** What waits for the person, in the contract's order: each on known facts alone, but for `look`. */
function waitsOf(facts: LineFacts, stations: Stations, tree: TreeFact, here: StationName): Wait[] {
	const { asks, may, agent, settled, draft, git, forge, left = null } = facts;
	const { copy, commits, pull, checks, review, merged } = stations;
	const waits: Wait[] = asks.map((ask) => {
		const its = { at: here, request: ask.request.slice(0, 200) };
		if ("reviewer" in ask) return { kind: "reviewer", ...its, why: ask.reviewer };
		return { kind: "asked", ...its, question: ask.question, text: ask.text.slice(0, 4000) };
	});
	if (!may) return waits;
	// What was read while the agent worked says nothing of how it left it, nor what does not belong together.
	const atRest = agent !== "working" && settled && isWhole(facts);
	const clean = tree.kind === "read" && tree.uncommitted === 0;
	// It is of git alone: the forge need not be known, only not say that a person judged it since.
	const isJudged = review.kind === "approved" || merged.kind === "merged";
	const isLeft = left !== null && git.kind === "read" && git.commit === left.commit && git.from === left.base;
	if (agent !== "working" && settled && clean && isLeft && !isJudged) waits.push({ kind: "incomplete", at: here });
	if (atRest && clean && pull.kind === "open" && pull.stands === "same" && !pull.draft && review.kind === "approved") {
		const its = { at: "merged", number: pull.number, url: pull.url, into: pull.into } as const;
		if (checks.kind === "passed") waits.push({ kind: "merge", ...its });
		if (checks.kind === "none" || checks.kind === "skipped") waits.push({ kind: "unchecked", ...its });
	}
	const more = commits.kind === "some" && commits.count !== null;
	const pulls = git.kind === "read" && forge.kind === "read" && !("kind" in forge.pulls) ? forge.pulls : undefined;
	const isTaken = pulls?.some(
		(each) => isOpen(each) || (each.state === "merged" && tree.kind === "read" && each.commit === tree.commit),
	);
	const free = pulls !== undefined && isTaken === false;
	if (atRest && draft.trim() !== "" && more && free)
		waits.push({ kind: "send", at: "pull", title: draft.trim().slice(0, 500) });
	if (atRest && clean && pull.kind === "open" && pull.stands === "ahead")
		waits.push({ kind: "push", at: "pull", number: pull.number, url: pull.url });
	// Whatever else changed since, that one is not settled by it; only in another repository it says nothing.
	const sent = git.kind === "read" && forge.kind === "read" && isSameOrigin(git, forge.of) ? forge.pulls : [];
	if ("kind" in sent && sent.kind === "sent") waits.push({ kind: "look", at: "pull", expected: sent.expected });
	if (agent === "failed") waits.push({ kind: "stopped", at: here });
	if (copy.kind === "broken") waits.push({ kind: "broken", at: "copy" });
	return waits;
}

/** The marks of facts that say it by themselves. */
const MARK_OF: Readonly<Record<string, Mark>> = {
	reading: "reading",
	unknown: "unknown",
	old: "old",
	failed: "failed",
	broken: "failed",
	changes: "failed",
	closed: "failed",
	running: "going",
};

function marksOf(stations: Stations, waits: readonly Wait[], here: StationName, agent: AgentNow): Marks {
	const markOf = (at: StationName): Mark => {
		if (waits.some((wait) => wait.at === at)) return "you";
		const fact = stations[at];
		const own = MARK_OF[fact.kind];
		if (own !== undefined) return own;
		// Merged with nothing new here is done, wherever the worktree went since.
		if ("stands" in fact && fact.stands !== "same" && stations.merged.kind !== "merged") return "old";
		if (at === here && agent === "working") return "working";
		return ["notYet", "none", "skipped"].includes(fact.kind) ? "notYet" : "done";
	};
	return {
		copy: markOf("copy"),
		commits: markOf("commits"),
		pull: markOf("pull"),
		checks: markOf("checks"),
		review: markOf("review"),
		merged: markOf("merged"),
	};
}

const isOpenKind = (fact: { readonly kind: string }) => fact.kind === "unknown" || fact.kind === "reading";

/** The first of `SAYS` that holds. */
function saysOf(stations: Stations, waits: readonly Wait[], agent: AgentNow): Says {
	const all = STATIONS.map((at) => stations[at]);
	const unknown = (reason: NotKnown["reason"]) =>
		all.some((fact) => fact.kind === "unknown" && fact.reason === reason);
	const { pull, checks, review, merged } = stations;
	const holds: Partial<Record<Says, boolean>> = {
		reading: all.some(({ kind }) => kind === "reading"),
		noRight: unknown("noRight"),
		unreachable: unknown("unreachable"),
		forgeUnknown: [pull, checks, review, merged].some(({ kind }) => kind === "unknown"),
		unstarted: agent === "unstarted",
		changes: review.kind === "changes",
		checksFailed: checks.kind === "failed",
		reviewOld: review.kind === "old",
		checksOld: checks.kind === "old",
		checksRunning: checks.kind === "running",
		// One that is approved waits for no review: that of a draft may be there before it is ready.
		inReview: pull.kind === "open" && review.kind !== "approved",
		approvedDraft: pull.kind === "open" && pull.draft && review.kind === "approved",
		merged: merged.kind === "merged",
		closed: pull.kind === "closed",
		working: agent === "working",
		idle: true,
	};
	// What is not checked is told by why: there are none, or all were skipped.
	for (const { kind } of waits) holds[kind === "unchecked" && checks.kind === "skipped" ? "skipped" : kind] = true;
	return SAYS.find((each) => holds[each] === true)!;
}

function turnOf(facts: LineFacts, stations: Stations, waits: readonly Wait[]): Turn {
	const { copy, commits, pull, checks, review } = stations;
	if (waits.length > 0) return "you";
	if (facts.agent === "working") return "agent";
	if ([copy, commits, pull].some(isOpenKind) || isVague(facts)) return "unknown";
	if (checks.kind === "running") return "checks";
	if (pull.kind === "open" && (review.kind === "notYet" || review.kind === "old")) return "reviewer";
	// Nobody is said only when that is known.
	return isOpenKind(checks) || isOpenKind(review) ? "unknown" : "nobody";
}

/** Whether the forge's reading is of what is here, all of it together. */
const isWhole = (facts: LineFacts): boolean =>
	facts.git.kind === "read" && facts.forge.kind === "read" && bindingOf(facts, facts.forge, facts.git) === true;

/** Whether git could not say how what is here stands to the open pull request's commit: there may be something to push. */
function isVague({ may, git, forge }: LineFacts): boolean {
	if (!may || git.kind !== "read" || forge.kind !== "read" || "kind" in forge.pulls) return false;
	const open = forge.pulls.find(isOpen);
	return open !== undefined && !isKnown(standsOf(forge, git, open));
}

/** What the facts of one session come to (see the file's head). */
export function lineOf(facts: LineFacts): Line {
	const { session, name, worktree, branch, worker, agent, may, git, forge, busy } = facts;
	const { stations, tree } = stationsOf(facts);
	const here = hereOf(stations);
	const waits = waitsOf(facts, stations, tree, here);
	return {
		session,
		name: name.slice(0, 1000),
		worktree,
		branch: branch.slice(0, 500),
		worker,
		agent,
		tree,
		stations,
		marks: marksOf(stations, waits, here, agent),
		under: marksOf(stations, [], here, agent),
		here,
		waits,
		says: saysOf(stations, waits, agent),
		turn: turnOf(facts, stations, waits),
		shared: tree.kind === "read" ? facts.shared : tree,
		defaultBranch: tree.kind === "read" && git.kind === "read" ? git.main.slice(0, 500) : "",
		host: tree.kind === "read" && forge.kind === "read" ? forge.host.slice(0, 500) : "",
		gitAt: may && git.kind !== "reading" ? git.at : null,
		forgeAt: tree.kind === "read" && forge.kind === "read" ? forge.at : null,
		busy: may && busy,
	};
}

/** Whether it can't be told if a line waits for the person: it shows no wait, and one could stand on what is not known. */
function isUnsure(facts: LineFacts, { waits, stations }: Line): boolean {
	const { may, worktree, agent, settled } = facts;
	if (waits.length > 0) return false;
	const { copy, commits, pull, checks, review } = stations;
	if ([copy, commits, pull, checks, review].some(isOpenKind)) return true;
	if (!may || worktree === null) return false;
	if (isVague(facts)) return true;
	// The agent stopped, and what it left is not read yet; or what was read does not belong together.
	return agent !== "working" && !(settled && isWhole(facts));
}

/** Where a line stands in the map's order. */
function rankOf({ waits, marks, agent, stations }: Line): number {
	if (waits.length > 0) return 0;
	if (agent === "failed" || STATIONS.some((at) => marks[at] === "failed")) return 1;
	if (agent === "working") return 2;
	return stations.merged.kind === "merged" ? 4 : 3;
}

/** When the oldest of what a line shows was read; `null`: it was not. */
const readAtOf = ({ gitAt, forgeAt }: Line): EpochMs | null =>
	gitAt === null ? null : forgeAt === null || forgeAt > gitAt ? gitAt : forgeAt;

/**
 * The map of `facts`, the lines shown, with `more` others and `unplaced` requests no line shows. Within its rank each line stays where it was made, so none
 * jumps with every message. A session without a worktree has nothing to read, and counts nowhere in `readAt`.
 */
export function mapOf(facts: readonly LineFacts[], asks: MetroRead["asks"], more = 0, unplaced = 0): MetroRead {
	const all = facts.map((each) => ({ facts: each, line: lineOf(each) }));
	all.sort(
		(a, b) =>
			rankOf(a.line) - rankOf(b.line) ||
			a.facts.createdAt - b.facts.createdAt ||
			(a.facts.session < b.facts.session ? -1 : 1),
	);
	const lines = all.map(({ line }) => line);
	const read = lines.filter(({ worktree }) => worktree !== null).map(readAtOf);
	return {
		kind: "read",
		lines,
		more,
		asks,
		unplaced,
		unsure: more + all.filter((each) => isUnsure(each.facts, each.line)).length,
		readAt: read.length === 0 || read.includes(null) ? null : (Math.min(...(read as number[])) as EpochMs),
	};
}

/** What two worktrees' commits share: `null`: no file; `undefined`: they were not compared. */
export type Both = Pick<Shared, "files" | "more"> | null | undefined;

/**
 * One end of an overlap: a line's worktree, in the repository `place`, what is known of its changes now, and those it was
 * compared with. `isReadable`: it is where its session works, and the person may read it.
 */
export type End = {
	readonly session: SessionId;
	readonly worktree: WorktreeId | null;
	readonly place: string;
	readonly isReadable: boolean;
	readonly changes: { readonly kind: "read" } | typeof READING | NotKnown;
	readonly pairs: readonly { readonly worktree: WorktreeId; readonly both: Both }[];
};

/**
 * What `own` shares with the others of `ends`, the lines of the same map: told only when both ends can be read now. In
 * another repository there is nothing to share; of one the person may not read, not even that is known.
 */
export function sharedOf(own: End, ends: readonly End[]): SharedFact {
	if (!own.isReadable) return READING;
	if (own.changes.kind !== "read") return own.changes;
	const others = ends
		.filter((end) => end.session !== own.session && end.worktree !== null)
		.filter((end) => end.place === own.place || !end.isReadable)
		.map((end) => {
			const isRead = end.isReadable && end.changes.kind === "read";
			const both = isRead ? own.pairs.find(({ worktree }) => worktree === end.worktree)?.both : undefined;
			return { session: end.session, both };
		});
	return {
		kind: "read",
		with: others.flatMap(({ session, both }) =>
			both == null ? [] : [{ session, files: [...both.files], more: both.more }],
		),
		unread: others.filter(({ both }) => both === undefined).length,
	};
}
