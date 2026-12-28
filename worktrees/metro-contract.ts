// The contract of Metro: the sessions of one project that have a worktree of their own, each a line with six stations,
// as one person may see them. Data only, as `contract.ts`. It only shows: nothing here sends, merges, stops or writes
// anything. A remote of its own, so that what earlier versions of the plugin have stored and serve stays as it is.
//
// `stations` says what is known, each fact its own kind: "not yet", "not known" with why, "out of date" and "failed" are
// never one another. `marks` says how each station is drawn. Both, and all else that is worked out, come from one pure
// function on the server (`metro-lines.ts`): the page only draws.

import {
	arr,
	bool,
	EpochMs,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	Server,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { WorktreeId } from "./contract.ts";
import { FORGE_REASONS } from "./lifecycle-contract.ts";
import { worktreesPlugin } from "./plugin.ts";

const Name = str({ max: 500 });
const Commit = str({ max: 100 });
const Words = str({ max: 1000 });
const Count = int({ min: 0 });

/** The most lines read and shown at once: those whose agents ask, then the last active. The rest is counted (`more`). */
export const MOST_LINES = 16;

/** The stations of every line, in their order. */
export const STATIONS = ["copy", "commits", "pull", "checks", "review", "merged"] as const;
export const StationName = oneOf(...STATIONS);
export type StationName = Static<typeof StationName>;

/**
 * Why something is not known: the person lacks Configure on the session's agents or Use on its machine (`noRight`), the
 * machine did not answer, git can't say, origin's default branch is not known here, a pull request was asked for and the
 * forge does not show it, several pull requests of the branch matter (more than one is open, or one is and another one is
 * of this very commit), of which nothing more is said, the worktree changed while it was read, or what the forge or its
 * command said.
 */
export const NOT_KNOWN = [
	"noRight",
	"unreachable",
	"gitSilent",
	"noBase",
	"openingUnclear",
	"openingUnseen",
	"severalPulls",
	"moved",
	...FORGE_REASONS,
] as const;
export const NotKnown = obj({ kind: lit("unknown"), reason: oneOf(...NOT_KNOWN), detail: Words });
export type NotKnown = Static<typeof NotKnown>;

/** It is known that it is not there yet. */
export const NotYet = obj({ kind: lit("notYet") });

/** Nothing was read of it so far, and it is being read. */
export const Reading = obj({ kind: lit("reading") });

/** The worktree: as it was made, or not (`detail`: how; agents can't work there). `notYet`: a worker without one. */
export const CopyFact = union([
	NotYet,
	Reading,
	NotKnown,
	obj({ kind: lit("stands") }),
	obj({ kind: lit("broken"), detail: Words }),
]);
export type CopyFact = Static<typeof CopyFact>;

/** The commits of the branch that origin's default branch lacks. `count` `null`: there were some, it has them by now. */
export const CommitsFact = union([
	NotYet,
	Reading,
	NotKnown,
	obj({ kind: lit("some"), count: union([int({ min: 1 }), nul()]) }),
]);
export type CommitsFact = Static<typeof CommitsFact>;

/**
 * How the last commit here stands to the pull request's: the same, with more commits here (`ahead`), or neither, or that
 * can't be told (`other`).
 */
export const Stands = oneOf("same", "ahead", "other");
export type Stands = Static<typeof Stands>;

const PULL = {
	number: int({ min: 1 }),
	title: Name,
	url: str({ max: 2000 }),
	commit: Commit,
	stands: Stands,
	into: Name,
};

/**
 * The branch's pull request. `url`: `""` unless it is on the forge's own address. `into`: the branch it goes into, or went,
 * `""` where the forge does not say; it may be another one than origin's default branch (`defaultBranch` of the line).
 * `closed`: without a merge.
 */
export const PullFact = union([
	NotYet,
	Reading,
	NotKnown,
	obj({ kind: lit("open"), ...PULL, draft: bool() }),
	obj({ kind: lit("merged"), ...PULL }),
	obj({ kind: lit("closed"), ...PULL }),
]);
export type PullFact = Static<typeof PullFact>;

/** `skipped`: did not run, or ended without a verdict; none of `passed`. */
const CHECKS = { commit: Commit, passed: Count, skipped: Count, failed: Count, pending: Count };

/**
 * Why something said earlier no longer counts: it is of another commit than the one here, older or newer, which is not
 * known; or files here are not committed; or the forge itself holds it for out of date.
 */
export const OldWhy = oneOf("commit", "uncommitted", "forge");
export type OldWhy = Static<typeof OldWhy>;

/**
 * The forge's checks of the open pull request's commit. `none`: the forge has none of it, which is not passed.
 * `skipped`: every one of them was, so nothing was tested, which is not passed either. `passed`: at least one, and none
 * failed or still runs, of the very last commit here with nothing uncommitted. `old`: that, but not for what is here now.
 */
export const ChecksFact = union([
	NotYet,
	Reading,
	NotKnown,
	obj({ kind: lit("none"), commit: Commit }),
	obj({ kind: lit("skipped"), commit: Commit, skipped: int({ min: 1 }) }),
	obj({ kind: lit("running"), ...CHECKS }),
	obj({ kind: lit("passed"), ...CHECKS }),
	obj({ kind: lit("failed"), ...CHECKS }),
	obj({ kind: lit("old"), ...CHECKS, why: OldWhy }),
]);
export type ChecksFact = Static<typeof ChecksFact>;

/** The accounts that said it, the first few, and how many more. A forge names no person and no agent. */
const BY = { by: arr(Name), more: Count };

/**
 * The reviews of the open pull request. `notYet`: no decision. `approved`: by another account than its author's, of the
 * very last commit here, nothing uncommitted, no request for changes left. `old`: approved once, not now. `changes`: asked
 * for, and not taken back. In both, `by` and `more` are those who said it of `commit`, and `others` how many more accounts
 * said it of other commits.
 */
export const ReviewFact = union([
	NotYet,
	Reading,
	NotKnown,
	obj({ kind: lit("approved"), ...BY }),
	obj({ kind: lit("changes"), ...BY, commit: Commit, others: Count }),
	obj({ kind: lit("old"), ...BY, commit: Commit, others: Count, why: OldWhy }),
]);
export type ReviewFact = Static<typeof ReviewFact>;

/**
 * Whether the branch is merged: this very commit, with nothing uncommitted. `old`: it was, and more is here than that.
 * `into`: where it went, which may be another branch than origin's default one; `""` where the forge does not say.
 */
export const MergedFact = union([
	NotYet,
	Reading,
	NotKnown,
	obj({ kind: lit("merged"), into: Name }),
	obj({ kind: lit("old"), into: Name }),
]);
export type MergedFact = Static<typeof MergedFact>;

/** What is known of each station. */
export const Stations = obj({
	copy: CopyFact,
	commits: CommitsFact,
	pull: PullFact,
	checks: ChecksFact,
	review: ReviewFact,
	merged: MergedFact,
});
export type Stations = Static<typeof Stations>;

/**
 * How a station is drawn. `you`: something there waits for this person. `working`: the line stands here and its agent
 * works now. `going`: the forge's checks run. No mark says how much is done or left.
 */
export const MARKS = ["notYet", "reading", "unknown", "old", "failed", "going", "working", "you", "done"] as const;
export const Mark = oneOf(...MARKS);
export type Mark = Static<typeof Mark>;

export const Marks = obj({ copy: Mark, commits: Mark, pull: Mark, checks: Mark, review: Mark, merged: Mark });
export type Marks = Static<typeof Marks>;

/** What the agents of a session do now, as Pi lists it, live. `unstarted`: a worker that did not get its task. */
export const AgentNow = oneOf("working", "idle", "failed", "unstarted");
export type AgentNow = Static<typeof AgentNow>;

/** The last commit in the worktree, and how many files are not committed. */
export const TreeFact = union([
	NotYet,
	Reading,
	NotKnown,
	obj({ kind: lit("read"), commit: Commit, uncommitted: Count }),
]);
export type TreeFact = Static<typeof TreeFact>;

/** Another line of this very map whose commits change the same files: a possible overlap, by name alone. */
export const Shared = obj({ session: SessionId, files: arr(str({ max: 4096 })), more: Count });
export type Shared = Static<typeof Shared>;

/** The lines that share files with this one. `unread`: how many lines of this map it could not be compared with. */
export const SharedFact = union([
	NotYet,
	Reading,
	NotKnown,
	obj({ kind: lit("read"), with: arr(Shared), unread: Count }),
]);
export type SharedFact = Static<typeof SharedFact>;

const AT = { at: StationName };
const NUMBERED = { ...AT, number: int({ min: 1 }), url: str({ max: 2000 }) };

/**
 * Why this plugin's Reviewer asks whether it goes on (`reviewer-contract.ts` has all its reasons): two rounds left no fewer
 * problems, there were as many rounds as it goes, the worker ended without a new commit, or two reviews without a verdict.
 */
export const REVIEWER_ASKS = ["stalled", "rounds", "sameCommit", "noVerdict"] as const;
export type ReviewerAsks = (typeof REVIEWER_ASKS)[number];

/**
 * One thing that waits for this person, at station `at`. `asked`: an open request of the session's agents that this very
 * person may answer, in its own words (`question`: Pi's question; otherwise it asks for a right, say). `reviewer`: the
 * Reviewer's own question whether it goes on with this worker; only that and why, none of its words. `incomplete`: its
 * review of the last commit here found nothing that blocks, but it did not get everything, so that a person has to judge
 * the rest; said until that commit is approved on the forge, or merged. `merge`: approved,
 * its checks passed, not merged, all of the last commit here; `unchecked`: the same, but the forge has no checks of it, or
 * all were skipped (the station says which). `into`: the branch that would go into, as the pull request says it.
 * `send`: a draft of a pull request is written, and only a person sends it. `push`: the open pull request lacks commits
 * that are here. `look`: whether a pull request was opened is not known, a person has to look. `stopped`: the agent
 * stopped with an error. `broken`: agents can't work in the worktree.
 */
export const Wait = union([
	obj({ kind: lit("asked"), ...AT, request: str({ max: 200 }), question: bool(), text: str({ max: 4000 }) }),
	obj({ kind: lit("reviewer"), ...AT, request: str({ max: 200 }), why: oneOf(...REVIEWER_ASKS) }),
	obj({ kind: lit("incomplete"), ...AT }),
	obj({ kind: lit("merge"), ...NUMBERED, into: Name }),
	obj({ kind: lit("unchecked"), ...NUMBERED, into: Name }),
	obj({ kind: lit("send"), ...AT, title: Name }),
	obj({ kind: lit("push"), ...NUMBERED }),
	obj({ kind: lit("look"), ...AT, expected: Count }),
	obj({ kind: lit("stopped"), ...AT }),
	obj({ kind: lit("broken"), ...AT }),
]);
export type Wait = Static<typeof Wait>;

/**
 * The one short sentence of a line, for the page to word (`metro-messages.ts`). `skipped`: what waits is `unchecked`, as all
 * checks were skipped. `approvedDraft`: the pull request is approved, and still a draft.
 */
export const SAYS = [
	"asked",
	"reviewer",
	"incomplete",
	"merge",
	"unchecked",
	"skipped",
	"send",
	"push",
	"look",
	"stopped",
	"broken",
	"reading",
	"noRight",
	"unreachable",
	"forgeUnknown",
	"unstarted",
	"changes",
	"checksFailed",
	"reviewOld",
	"checksOld",
	"checksRunning",
	"inReview",
	"approvedDraft",
	"merged",
	"closed",
	"working",
	"idle",
] as const;
export const Says = oneOf(...SAYS);
export type Says = Static<typeof Says>;

/** Whose move it is, as far as that is known. `nobody`: nobody is at it, and nothing asks for this person. */
export const Turn = oneOf("you", "agent", "checks", "reviewer", "nobody", "unknown");
export type Turn = Static<typeof Turn>;

/**
 * One session. `name`, `agent` and `waits` of kinds `asked` and `reviewer` are Pi's, live. All else is as it was read: git at `gitAt`, the
 * forge at `forgeAt` (`null`: not so far). `busy`: it is being read again; what is shown is the reading before. `here`: the
 * last station it has reached. `under`: the marks as they would be if nothing waited for this person, so never `you`.
 * `worker`: an orchestrator started it. `defaultBranch`: origin's default branch by name, as it is known here, `host`: the
 * forge's; both `""` while not known.
 */
export const Line = obj({
	session: SessionId,
	name: str({ max: 1000 }),
	worktree: union([WorktreeId, nul()]),
	branch: Name,
	worker: bool(),
	agent: AgentNow,
	tree: TreeFact,
	stations: Stations,
	marks: Marks,
	under: Marks,
	here: StationName,
	waits: arr(Wait),
	says: Says,
	turn: Turn,
	shared: SharedFact,
	defaultBranch: Name,
	host: Name,
	gitAt: union([EpochMs, nul()]),
	forgeAt: union([EpochMs, nul()]),
	busy: bool(),
});
export type Line = Static<typeof Line>;

/**
 * The map of one project for one person: only sessions Pi shows them there, and nothing at all of others, not even that
 * there are any. `more`: how many more of theirs there are than shown. `asks`: whether Pi could say who asks. `unsure`:
 * of how many, those of `more` among them, it can't be told whether they wait: with any, "nothing waits" is not said.
 * `unplaced`: how many open requests this person may answer that no line shows, of a session right in the project, of an
 * orchestrator there, or of the project itself: they are in the Inbox, and with any "nothing waits" is not said either.
 * `readAt`: the oldest reading among the lines that have a worktree, `null` while one of those has none.
 */
export const MetroMap = union([
	Reading,
	obj({
		kind: lit("read"),
		lines: arr(Line),
		more: Count,
		asks: oneOf("known", "unknown"),
		unsure: Count,
		unplaced: Count,
		readAt: union([EpochMs, nul()]),
	}),
]);
export type MetroMap = Static<typeof MetroMap>;
export type MetroRead = Extract<MetroMap, { readonly kind: "read" }>;

/**
 * Metro of the place `project`, for a person present there; no agent holds it. `look` asks for a reading and answers at
 * once: the lines change as each is read. With `now` everything is read again (a person pressed Refresh), else only what
 * is old enough. What lies behind Configure and Use is told of a session only to one who has both there, asked again
 * before each telling.
 */
export const ProjectMetro = worktreesPlugin.remote("project-metro", {
	version: 1,
	params: { project: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	// Followed: a plain member may not read Pi's own list of sessions.
	state: { map: whileFollowed(MetroMap) },
	methods: { look: method(obj({ now: bool() })) },
});
