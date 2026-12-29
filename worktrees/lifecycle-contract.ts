// The contract of what comes after the work in a worktree: the branch's pull request, drafted in Pi and opened by a
// person, and the worktree's removal, by a person too. Data only, as `contract.ts`. No agent looks at a forge, sends,
// opens or removes anything here: it may write the draft (`propose`), nothing else.

import {
	arr,
	bool,
	EpochMs,
	int,
	listOf,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { WorktreeId } from "./contract.ts";
import { worktreesPlugin } from "./plugin.ts";

const Words = str({ max: 1000 });
const Name = str({ max: 500 });
const Path = str({ max: 4096 });

/** What a pull request says, as written: its title, its text (Markdown) and the branch it is to go into (`""`: origin's default). */
export const DRAFT_FIELDS = { title: str({ max: 250 }), body: str({ max: 20_000 }), base: str({ max: 300 }) };

/** The draft of one worktree's pull request, and who wrote it last: an agent never writes over a person's. */
export const Draft = obj({ ...DRAFT_FIELDS, worktree: WorktreeId, by: oneOf("agent", "person"), at: EpochMs });
export type Draft = Static<typeof Draft>;

/** A pull request as its forge has it. `url` is `""` unless it is on that forge's own address. */
export const PullRequest = obj({
	number: int({ min: 1 }),
	title: Name,
	state: oneOf("open", "draft", "merged", "closed"),
	url: str({ max: 2000 }),
	commit: str({ max: 100 }),
	base: Name,
});
export type PullRequest = Static<typeof PullRequest>;

const CHECKS = { passed: int({ min: 0 }), failed: int({ min: 0 }), pending: int({ min: 0 }) };
/** How many checks of a commit passed, failed and are not done. Recorded so (`resume.ts`): it stays as it is. */
export const Checks = obj(CHECKS);
export type Checks = Static<typeof Checks>;

/** The same as the forge has them now. `skipped`: did not run, or ended without a verdict; left out for none. No counts: it has none. */
export const ChecksNow = obj({ ...CHECKS, skipped: opt(int({ min: 1 })) });
export type ChecksNow = Static<typeof ChecksNow>;

/**
 * Why a forge says nothing: its command is not installed there, not signed in to that host or in more ways than one, the
 * host is neither GitHub nor one `tea` is signed in to, origin's address is none a pull request can go to, the forge said
 * no, or its answer did not come or can't be read.
 */
export const FORGE_REASONS = [
	"noTool",
	"noSignIn",
	"manySignIns",
	"otherHost",
	"noAddress",
	"forgeRefused",
	"unclear",
] as const;
export const ForgeReason = oneOf(...FORGE_REASONS);
export type ForgeReason = Static<typeof ForgeReason>;

/** Something not known, and why: never the same as nothing there. */
export const Unknown = obj({ kind: lit("unknown"), reason: ForgeReason, detail: Words });
export type Unknown = Static<typeof Unknown>;

/** Where origin is: which forge, its host, and the repository there. */
export const Forge = obj({ kind: oneOf("github", "forgejo"), host: Name, repository: Name, page: str({ max: 2000 }) });
export type Forge = Static<typeof Forge>;

/** How the branch stands on origin: not there, at this commit, behind it, with commits this one lacks, or not known. */
export const OnOrigin = oneOf("absent", "same", "behind", "diverged", "unknown");
export type OnOrigin = Static<typeof OnOrigin>;

/**
 * One was asked for here, and the forge does not show it: whether it was opened is not known (`expected` 0), or it is
 * number `expected`. Until it shows, or a person looked and says there is none (`giveUp`, with `opening`), no other one
 * is opened from the branch.
 */
export const Sent = obj({
	kind: lit("sent"),
	opening: str({ max: 100 }),
	expected: int({ min: 0 }),
	at: EpochMs,
});
export type Sent = Static<typeof Sent>;

/** The session's branch now, and its pull request. `none`: the session is in no worktree of its own that stands. */
export const BranchLook = union([
	obj({ kind: lit("none") }),
	obj({
		kind: lit("branch"),
		worktree: WorktreeId,
		branch: Name,
		commit: str({ max: 100 }),
		uncommitted: int({ min: 0 }),
		onOrigin: OnOrigin,
		defaultBranch: Name,
		forge: union([Forge, Unknown]),
		pull: union([PullRequest, obj({ kind: lit("noPull") }), Sent, Unknown]),
		checks: union([ChecksNow, nul(), Unknown]),
	}),
]);
export type BranchLook = Static<typeof BranchLook>;
export type BranchNow = Extract<BranchLook, { readonly kind: "branch" }>;

/** Why nothing is sent, each with its detail. */
export const PLAN_BLOCKERS = [
	"notStanding",
	"underWay",
	"noTitle",
	"badBase",
	"sameBranch",
	"noCommits",
	"nothingNew",
	"diverged",
	"passwordInAddress",
	"pushElsewhere",
	"lfs",
	"originSilent",
	"openingUnclear",
	"openingUnseen",
	...FORGE_REASONS,
] as const;
export const PlanBlocker = obj({ reason: oneOf(...PLAN_BLOCKERS), detail: Words });
export type PlanBlocker = Static<typeof PlanBlocker>;

/**
 * What would be sent, exactly. `to`: the host, its port unless the usual one, and the repository git sends to. `push`:
 * the branch is new on origin, gets this one's commits, or has them. `pull`: the open pull request there is already,
 * which then only gets the commits, and no `body`. `seal` stands for all of it: `open` takes that one, and nothing else.
 */
export const Plan = obj({
	seal: str({ max: 100 }),
	forge: Forge,
	to: Name,
	visibility: oneOf("public", "private"),
	branch: Name,
	commit: str({ max: 100 }),
	base: Name,
	title: DRAFT_FIELDS.title,
	body: DRAFT_FIELDS.body,
	push: oneOf("new", "update", "none"),
	commits: int({ min: 0 }),
	files: int({ min: 0 }),
	uncommitted: int({ min: 0 }),
	pull: union([PullRequest, nul()]),
});
export type Plan = Static<typeof Plan>;

/** What `preview` answers: the plan, or every reason why there is none. `changed`: the draft is not the one asked about. */
export const PlanAnswer = union([
	obj({ kind: lit("plan"), plan: Plan }),
	obj({ kind: lit("changed") }),
	obj({ kind: lit("blocked"), blockers: arr(PlanBlocker) }),
]);
export type PlanAnswer = Static<typeof PlanAnswer>;

/**
 * What `open` did. `open`: the forge has it open from this very branch and commit, into this base. `changed`: it is not
 * what was confirmed any more, nothing was sent. `there`: the branch is on origin, and someone else's pull request of it
 * came first, so none was opened. `notPushed`: origin refused the commits. `notOpened`: the branch is on origin, no pull
 * request was opened. `unclear`: not known whether the push arrived, the pull request was opened, or the one that is
 * there got the commits (`what`); it is not sent again before someone looked. The draft stays unless a pull request was
 * opened with it.
 */
export const OpenAnswer = union([
	obj({ kind: lit("open"), pull: PullRequest, pushed: bool() }),
	obj({ kind: lit("changed") }),
	obj({ kind: lit("blocked"), blockers: arr(PlanBlocker) }),
	obj({ kind: lit("there"), pull: PullRequest }),
	obj({ kind: lit("notPushed"), detail: Words }),
	obj({ kind: lit("notOpened"), detail: Words }),
	obj({ kind: lit("unclear"), what: oneOf("push", "pull", "commits"), detail: Words }),
]);
export type OpenAnswer = Static<typeof OpenAnswer>;

/**
 * What `giveUp` did. `givenUp`: the forge was asked again and shows none, one can be opened. `settled`: it shows it by
 * now. `tooSoon`: it was asked for a moment ago and may still come. `changed`: it is another opening. `unknown`: the forge
 * can't be asked. All but the first leave it as it is.
 */
export const GiveUpAnswer = oneOf("givenUp", "settled", "tooSoon", "changed", "unknown");
export type GiveUpAnswer = Static<typeof GiveUpAnswer>;

/**
 * One of the repository's worktrees this plugin made, for the list a person removes from. `cutOff`: `null`, or its removal
 * was cut off and no agent works in it, whatever is there: how many committed files are missing now, 0 also when that can't
 * be told.
 */
export const KeptWorktree = obj({
	worktree: WorktreeId,
	session: SessionId,
	sessionState: oneOf("open", "archived", "removed"),
	branch: Name,
	path: Path,
	cutOff: union([int({ min: 0 }), nul()]),
});
export type KeptWorktree = Static<typeof KeptWorktree>;

/** Why a worktree is not removed, each with its detail. What can't be told is a reason as well (`unknown`). */
export const REMOVAL_BLOCKERS = [
	"notOurs",
	"notThere",
	"cutOff",
	"notYours",
	"placeUnsafe",
	"working",
	"otherSession",
	"process",
	"changes",
	"hidden",
	"underWay",
	"submodules",
	"unmerged",
	"onlyHere",
	"unknown",
] as const;
export const RemovalBlocker = obj({ reason: oneOf(...REMOVAL_BLOCKERS), detail: Words });
export type RemovalBlocker = Static<typeof RemovalBlocker>;

/**
 * What a removal would do, or every reason against it. `ignoredCount`: how many files or folders git ignores there, which
 * so would go for good; a person agrees to it separately. `instructions`: every file of instructions for agents among
 * them, wherever it is; `ignored`: the first names of the others, and `more` how many are not named. `merged`: how the
 * branch's commits are kept.
 */
export const RemovalAnswer = union([
	obj({
		kind: lit("removable"),
		seal: str({ max: 100 }),
		branch: Name,
		path: Path,
		merged: oneOf("inDefault", "pullRequest"),
		into: Name,
		ignoredCount: int({ min: 0 }),
		instructions: arr(Path),
		ignored: arr(Path),
		more: int({ min: 0 }),
	}),
	obj({ kind: lit("blocked"), blockers: arr(RemovalBlocker) }),
]);
export type RemovalAnswer = Static<typeof RemovalAnswer>;

/**
 * What `remove` did. `kept`: git took nothing away, the worktree is as it was, its lock too. `partly`: git let go of it,
 * files are left. `unclear`: it can't be told how it stands; the list says whether agents still work there.
 */
export const RemoveAnswer = union([
	obj({ kind: lit("removed"), branch: Name }),
	obj({ kind: lit("changed") }),
	obj({ kind: lit("blocked"), blockers: arr(RemovalBlocker) }),
	obj({ kind: lit("kept"), detail: Words }),
	obj({ kind: lit("partly"), detail: Words }),
	obj({ kind: lit("unclear"), detail: Words }),
]);
export type RemoveAnswer = Static<typeof RemoveAnswer>;

/** What an agent's draft became: written, or a person's stays. */
export const ProposeAnswer = oneOf("written", "personsStays", "noWorktree");

/**
 * What comes after the work of session `session`. `drafts`: the drafts of its worktrees, for whoever is present.
 * `propose` writes the draft of the worktree at `at`, for its agents. All else is a person's with Configure on the
 * session's agents and Use on the machine, asked for again right before anything is sent or removed. `look`, `preview`,
 * `worktrees` and `inspect` change no file, branch or pull request (origin's branches may be fetched). `preview` is asked
 * about the draft as the person sees it: with another one by then there is no plan. `open` sends the plan with that `seal`, `remove` takes away the worktree
 * inspected with that `seal`: anything else by then, and they do nothing. `giveUp` sends nothing: it only lets one be
 * opened again after an opening whose end nobody knows.
 */
export const SessionLifecycle = worktreesPlugin.remote("session-lifecycle", {
	// 1 was 0.4.0's, whose `look` could not say which checks were skipped.
	version: 2,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { drafts: listOf(Draft) },
	methods: {
		propose: method(obj({ ...DRAFT_FIELDS, folder: Path, machine: str({ max: 200 }) }), ProposeAnswer),
		look: method(obj({}), BranchLook),
		draft: method(obj({ ...DRAFT_FIELDS, worktree: WorktreeId })),
		preview: method(obj({ ...DRAFT_FIELDS, worktree: WorktreeId }), PlanAnswer),
		open: method(obj({ worktree: WorktreeId, seal: str({ min: 1, max: 100 }) }), OpenAnswer),
		giveUp: method(obj({ worktree: WorktreeId, opening: str({ min: 1, max: 100 }) }), GiveUpAnswer),
		worktrees: method(obj({}), arr(KeptWorktree)),
		inspect: method(obj({ worktree: WorktreeId }), RemovalAnswer),
		remove: method(obj({ worktree: WorktreeId, seal: str({ min: 1, max: 100 }), ignoredToo: bool() }), RemoveAnswer),
	},
});

/** The agents' tool's switch: the last part of its name. */
export const DRAFT_SWITCHES = ["propose"] as const;

/**
 * The draft tool (`domko.worktrees.drafts`), seeded in Pi and on; its namespace is `domko__worktrees__drafts`. A kind of
 * its own: one more switch in the Worktrees tools would change what an earlier version of the plugin has stored.
 */
export const DraftToolsKind = worktreesPlugin.thing(
	"drafts",
	toolSwitches(DRAFT_SWITCHES, "Worktree pull request drafts"),
);
