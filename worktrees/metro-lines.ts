// What Metro's facts come to: from what git, the forge and Pi said of each session (`LineFacts`), before any judgement,
// to its stations, marks, waits, sentence and turn (`lineOf`), and to the map of a project (`mapOf`). Pure: nothing is
// read, asked or timed here, and the page judges nothing. A fact that hangs on something unknown is unknown, with the
// same reason; it is never "not yet". Nothing waits for a person on the word of something unknown, but for the one thing
// they have to settle themselves (`look`). That checks passed, that it is approved and that anything is ready is said of
// one complete reading alone, whose commit, files, pull request, checks and reviews belong together, and only while what
// is here is what that reading was of (`bindingOf`).

import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type { WorktreeId } from "./contract.ts";
import type { Checks, PullRequest, Sent } from "./lifecycle-contract.ts";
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

/**
 * What was said of commit `of`, or why it is not known. What is said of one commit goes nowhere without it: held against
 * another one it is not known (`saidOf`), whether it is good or bad.
 */
export type Of<T> = { readonly of: string; readonly said: T | NotKnown };

/** What `fact` says of commit `commit`; one of another commit says nothing of it. */
const saidOf = <T>(fact: Of<T>, commit: string): T | NotKnown => (fact.of === commit ? fact.said : notKnown("moved"));

/** Whether `said` is known. */
const isKnown = <T>(said: T | NotKnown): said is T =>
	!(typeof said === "object" && said !== null && "kind" in said && said.kind === "unknown");

/**
 * What git said of a worktree, begun at `at` (`null`: it was not asked). `count`: the commits origin's default branch lacks,
 * up to the one it is of.
 */
export type GitFacts =
	| typeof READING
	| (NotKnown & { readonly at: EpochMs | null })
	| { readonly kind: "broken"; readonly detail: string; readonly at: EpochMs }
	| {
			readonly kind: "read";
			readonly commit: string;
			readonly uncommitted: number;
			readonly count: Of<number> | typeof READING;
			readonly at: EpochMs;
	  };

/**
 * What the forge said of its branch, begun at `at`, while the worktree was at commit `about` with `uncommitted` files.
 * `pull`: `null`: none. `stands`: how the commit it is of, one here, stands to commit `to`; `null`: not asked. `checks` and
 * `reviews`: of the pull request's commit as each was asked for; `null` unless it is open. `bound`: all of it belongs together, and what is here is what it was asked about; else why that is not so, until it is asked again.
 */
export type ForgeFacts =
	| typeof READING
	| {
			readonly kind: "read";
			readonly at: EpochMs;
			readonly host: string;
			readonly about: string;
			readonly uncommitted: number;
			readonly pull: PullRequest | Sent | NotKnown | null;
			readonly stands: (Of<Stands> & { readonly to: string }) | null;
			readonly checks: Of<Checks> | null;
			readonly reviews: Of<readonly Review[]> | null;
			readonly bound: true | NotKnown;
	  };

/** An open request of the session's agents that the person may answer. */
export type Ask = { readonly request: string; readonly question: boolean; readonly text: string };

/**
 * All that is known of one session. `may`: whether the person has both rights there: without, nothing of git, the forge,
 * the draft or shared files counts. `settled`: everything was read after the agent last stopped. `draft`: the title of its
 * pull request's draft, `""` for none. `createdAt`: when its worktree, or the worker, was made.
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
	readonly git: GitFacts;
	readonly forge: ForgeFacts;
	readonly settled: boolean;
	readonly draft: string;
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

function stationsOf({ worktree, may, git, forge }: LineFacts): { stations: Stations; tree: TreeFact } {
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
	const count = countOf(git);
	/** With `had`: a pull request says that there were some. */
	const commits = (had: boolean): CommitsFact => {
		if (typeof count !== "number") return count;
		if (count > 0) return { kind: "some", count };
		return had ? { kind: "some", count: null } : NOT_YET;
	};
	const hanging = (fact: typeof NOT_YET | typeof READING | NotKnown) => ({
		stations: { ...allOf(fact, copy), commits: commits(false) },
		tree,
	});
	if (forge.kind === "reading") return hanging(READING);
	const { pull } = forge;
	if (pull === null) return hanging(NOT_YET);
	if ("kind" in pull) {
		if (pull.kind === "unknown") return hanging(pull);
		return hanging(pull.expected === 0 ? notKnown("openingUnclear") : notKnown("openingUnseen", `#${pull.expected}`));
	}
	const said = standsOf(forge, pull, tree.commit);
	const stands: Stands = isKnown(said) ? said : "other";
	const its = {
		number: pull.number,
		title: pull.title.slice(0, 500),
		url: pull.url,
		commit: pull.commit,
		stands,
	} as const;
	const known = { copy, commits: commits(true) };
	const into = pull.base.slice(0, 500);
	if (pull.state === "merged") {
		const merged = (): MergedFact => {
			if (stands === "same" || count === 0) return { kind: "merged", into };
			if (typeof count !== "number" && count.kind === "reading") return READING;
			if (stands === "ahead") return { kind: "old", into };
			// Neither: whether what is here went with it can't be told.
			return isKnown(said) ? notKnown("gitSilent") : said;
		};
		const fact: PullFact = { kind: "merged", ...its, into };
		return { stations: { ...known, pull: fact, checks: NOT_YET, review: NOT_YET, merged: merged() }, tree };
	}
	if (pull.state === "closed")
		return {
			stations: { ...known, pull: { kind: "closed", ...its }, checks: NOT_YET, review: NOT_YET, merged: NOT_YET },
			tree,
		};
	return {
		stations: {
			...known,
			pull: { kind: "open", ...its, draft: pull.state === "draft" },
			checks: checksOf(forge, pull, tree),
			review: reviewOf(forge, pull, tree),
			merged: NOT_YET,
		},
		tree,
	};
}

type ForgeRead = Extract<ForgeFacts, { readonly kind: "read" }>;

/** Whether what `forge` says holds together and is of what is here; else why it can't be gone by. */
function bindingOf({ bound, about, uncommitted }: ForgeRead, tree: Tree): true | NotKnown {
	if (bound !== true) return bound;
	return about === tree.commit && uncommitted === tree.uncommitted ? true : notKnown("moved");
}

/** How many commits there are up to the one here. */
function countOf({ commit, count }: Extract<GitFacts, { readonly kind: "read" }>) {
	// Of another commit it is about to be counted anew.
	return "of" in count && count.of === commit ? count.said : READING;
}

/** Whether what is counted is of the commit here. */
export const isCounted = (git: GitFacts): boolean => git.kind !== "read" || countOf(git) !== READING;

/** How commit `commit`, the one here, stands to the pull request's. */
function standsOf({ stands }: ForgeRead, pull: PullRequest, commit: string): Stands | NotKnown {
	if (pull.commit === commit) return "same";
	return stands === null || stands.to !== pull.commit ? notKnown("moved") : saidOf(stands, commit);
}

/** The checks of open pull request `pull`'s commit, for what is here. */
function checksOf(forge: ForgeRead, { commit }: PullRequest, tree: Tree): ChecksFact {
	const checks = forge.checks === null ? notKnown("unclear") : saidOf(forge.checks, commit);
	if (!isKnown(checks)) return checks;
	const { passed, failed, pending } = checks;
	if (passed + failed + pending === 0) return { kind: "none", commit };
	const said = { commit, passed, failed, pending };
	if (failed > 0) return { kind: "failed", ...said };
	if (pending > 0) return { kind: "running", ...said };
	if (tree.uncommitted > 0) return { kind: "old", ...said, why: "uncommitted" };
	if (commit !== tree.commit) return { kind: "old", ...said, why: "commit" };
	const bound = bindingOf(forge, tree);
	return bound === true ? { kind: "passed", ...said } : bound;
}

/** What the reviews of open pull request `pull` come to for what is here. */
function reviewOf(forge: ForgeRead, pull: PullRequest, tree: Tree): ReviewFact {
	const asked = forge.reviews === null ? notKnown("unclear") : saidOf(forge.reviews, pull.commit);
	if (!isKnown(asked)) return asked;
	const reviews = [...asked];
	const { commit: at, uncommitted } = tree;
	const verdict = verdictOf({ reviews, commit: pull.commit, here: tree }, { pull, commit: at, uncommitted });
	if (verdict === undefined) return NOT_YET;
	if (verdict === "changes") {
		const wanted = reviews.filter(({ said }) => said === "changes");
		// Of what is here if there is one, else of the pull request, else the last.
		const at = [tree.commit, pull.commit].find((each) => wanted.some(({ commit }) => commit === each));
		return { kind: "changes", ...givenOn(wanted, at ?? wanted.at(-1)!.commit) };
	}
	const approvals = reviews.filter(({ said, whose }) => said === "approved" && whose === "other");
	const here = approvals.filter(({ commit }) => commit === tree.commit);
	const fresh = here.filter(({ stale }) => !stale);
	if (verdict === "approved") {
		const bound = bindingOf(forge, tree);
		return bound === true ? { kind: "approved", ...byOf(fresh) } : bound;
	}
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
	const { asks, may, agent, settled, draft, forge } = facts;
	const { copy, commits, pull, checks, review } = stations;
	const waits: Wait[] = asks.map(({ request, question, text }) => ({
		kind: "asked",
		at: here,
		request: request.slice(0, 200),
		question,
		text: text.slice(0, 4000),
	}));
	if (!may) return waits;
	// What was read while the agent worked says nothing of how it left it, nor what does not belong together.
	const isWhole = tree.kind === "read" && forge.kind === "read" && bindingOf(forge, tree) === true;
	const atRest = agent !== "working" && settled && isWhole;
	const clean = tree.kind === "read" && tree.uncommitted === 0;
	if (atRest && clean && pull.kind === "open" && pull.stands === "same" && !pull.draft && review.kind === "approved") {
		const its = { at: "merged", number: pull.number, url: pull.url } as const;
		if (checks.kind === "passed") waits.push({ kind: "merge", ...its });
		if (checks.kind === "none") waits.push({ kind: "unchecked", ...its });
	}
	const more = commits.kind === "some" && commits.count !== null;
	const free = pull.kind === "notYet" || pull.kind === "closed" || (pull.kind === "merged" && pull.stands === "ahead");
	if (atRest && draft.trim() !== "" && more && free)
		waits.push({ kind: "send", at: "pull", title: draft.trim().slice(0, 500) });
	if (atRest && clean && pull.kind === "open" && pull.stands === "ahead")
		waits.push({ kind: "push", at: "pull", number: pull.number, url: pull.url });
	const sent = tree.kind === "read" && forge.kind === "read" ? forge.pull : null;
	if (sent !== null && "kind" in sent && sent.kind === "sent")
		waits.push({ kind: "look", at: "pull", expected: sent.expected });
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
		return fact.kind === "notYet" || fact.kind === "none" ? "notYet" : "done";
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
		inReview: pull.kind === "open",
		merged: merged.kind === "merged",
		closed: pull.kind === "closed",
		working: agent === "working",
		idle: true,
	};
	for (const { kind } of waits) holds[kind] = true;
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

/** Whether git could not say how what is here stands to the pull request's commit: there may be something to push. */
function isVague({ may, git, forge }: LineFacts): boolean {
	if (!may || git.kind !== "read" || forge.kind !== "read") return false;
	const { pull } = forge;
	return pull !== null && "number" in pull && !isKnown(standsOf(forge, pull, git.commit));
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
		host: tree.kind === "read" && forge.kind === "read" ? forge.host.slice(0, 500) : "",
		gitAt: may && git.kind !== "reading" ? git.at : null,
		forgeAt: tree.kind === "read" && forge.kind === "read" ? forge.at : null,
		busy: may && busy,
	};
}

/** Whether it can't be told if a line waits for the person: it shows no wait, and one could stand on what is not known. */
function isUnsure(facts: LineFacts, { waits, stations, tree }: Line): boolean {
	const { may, worktree, agent, settled, forge } = facts;
	if (waits.length > 0) return false;
	const { copy, commits, pull, checks, review } = stations;
	if ([copy, commits, pull, checks, review].some(isOpenKind)) return true;
	if (!may || worktree === null) return false;
	if (isVague(facts)) return true;
	// The agent stopped, and what it left is not read yet; or what was read does not belong together.
	const isWhole = tree.kind === "read" && forge.kind === "read" && bindingOf(forge, tree) === true;
	return agent !== "working" && !(settled && isWhole);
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
 * The map of `facts`, the lines shown, with `more` others. Within its rank each line stays where it was made, so none
 * jumps with every message. A session without a worktree has nothing to read, and counts nowhere in `readAt`.
 */
export function mapOf(facts: readonly LineFacts[], asks: MetroRead["asks"], more = 0): MetroRead {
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
