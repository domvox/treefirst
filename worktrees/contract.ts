// The Worktrees plugin's contract (`domko-worktrees/contract`): the place switch (`PlaceKind`, "Agents need a worktree
// of their own"), `SessionWorktree { session }`, a session's worktrees for the people and agents present in it (made or
// attached by a person, read, looked up for the gate), and the Worktrees tools kind (`info`). Data only: every facet
// imports it.
//
// Fork of Pepijn Senders' `atlas.worktrees` 0.1.1 (MIT). Nothing here makes, moves or removes a worktree by itself.

import {
	admin,
	type Brand,
	bool,
	EpochMs,
	editor,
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
	viewer,
} from "@earendil-works/pi-roam/v1";
import { Location, LocationInput, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { worktreesPlugin } from "./plugin.ts";

// The plugin's message catalog, for translations.
export { messages } from "./messages.ts";

/** A worktree's id in the plugin's store. */
export type WorktreeId = Brand<string, "domko.worktrees.worktree">;
export const WorktreeId = str<WorktreeId>({ min: 1, max: 100 });

/** A path on a machine as git prints it. */
const Path = str({ max: 4096 });

/**
 * A worktree the plugin made: for session `session` on machine `machine`, of the repository whose main folder is
 * `repository`, at `path` on branch `branch`. `made`: the plugin made the branch (`pi/<slug>`, from `base`, the
 * remote's default branch as fetched, or the local one when the fetch failed: `note` says why); otherwise it checked out
 * an existing branch (`base` empty).
 */
export const Worktree = obj({
	worktree: WorktreeId,
	session: SessionId,
	machine: str({ max: 200 }),
	repository: Path,
	path: Path,
	branch: str({ max: 500 }),
	base: str({ max: 500 }),
	note: str({ max: 500 }),
	made: bool(),
	createdAt: EpochMs,
});

/** A worktree the plugin made (see `Worktree`). */
export type Worktree = Static<typeof Worktree>;

/**
 * Why no worktree was made, each its own: the folder is in no git repository, git is not installed, the repository is
 * laid out as the plugin does not handle (bare, a submodule), the worktree's folder or branch is there already, an
 * earlier make left something half-made there (`leftover`; kept, a person looks), the session's worktree is gone from
 * disk (`gone`) or not as it was made (`changed`: on another branch, say; `detail`: how), no base (the fetch and the local default branch both failed), no such branch, the default branch
 * (never attached), the branch is checked out in another worktree (`detail`: where), a name that is no branch, the
 * folder of worktrees is not a plain one beside the repository on its disk (`unsafePlace`, `beside.ts`), a worker would
 * not get the instruction files its orchestrator does (`instructions`, `instructions.ts`), the session works on no machine, the machine can't be reached, git failed (`detail`: its words), the worktree was made but
 * the session could not move there.
 */
export const REFUSALS = [
	"notRepository",
	"gitMissing",
	"layout",
	"pathExists",
	"branchExists",
	"leftover",
	"gone",
	"changed",
	"noBase",
	"noBranch",
	"defaultBranch",
	"checkedOut",
	"badRef",
	"unsafePlace",
	"instructions",
	"nowhere",
	"unreachable",
	"failed",
	"moveFailed",
] as const;

/** Why no worktree was made (see `REFUSALS`). */
export const Refusal = oneOf(...REFUSALS);

/** Why no worktree was made (see `Refusal`). */
export type Refusal = Static<typeof Refusal>;

/** A refusal with its detail (a path, git's first line of error output; `""`: none). */
export const Refused = obj({ kind: lit("refused"), reason: Refusal, detail: str({ max: 1000 }) });

/** A refusal with its detail (see `Refused`). */
export type Refused = Static<typeof Refused>;

/** A worktree made, or found made before, and the session moved there (`location`: at the place's sub-folder). */
export const Made = obj({ kind: lit("made"), worktree: Worktree, location: Location });

/** A worktree made and the session moved there (see `Made`). */
export type Made = Static<typeof Made>;

/** What a make answered: made and the session moved there, or refused (the session stays where it is). */
export const MakeAnswer = union([Made, Refused]);

/** What a make answered (see `MakeAnswer`). */
export type MakeAnswer = Static<typeof MakeAnswer>;

/**
 * Where a location is in git: in a repository (its main folder, the worktree's folder, the branch checked out there,
 * `""` when detached, and the session's own worktree there if the plugin made it), in none, or git missing or failing.
 */
export const WhereAnswer = union([
	obj({
		kind: lit("repository"),
		repository: Path,
		folder: Path,
		branch: str({ max: 500 }),
		worktree: union([Worktree, nul()]),
	}),
	obj({ kind: lit("notRepository") }),
	obj({ kind: lit("gitMissing") }),
	obj({ kind: lit("failed"), detail: str({ max: 1000 }) }),
]);

/** Where a location is in git (see `WhereAnswer`). */
export type WhereAnswer = Static<typeof WhereAnswer>;

/**
 * A session's worktrees, for a person or an agent present in the session. `worktrees`: those the plugin made for it,
 * oldest first. `create` makes a new worktree on a new branch and moves the session there; asked again, it answers the
 * one made before and never makes a second. `attach` does the same on existing branch `ref`. Both are a person's, with
 * Configure on the session's agents and Use on the machine. `own` is the session's own worktree that holds `at`, `null`
 * when none does (another session's never counts): what the gate compares with git on the machine. `amiss` is what is
 * wrong with that worktree now, asked of git as the gate does (`""`: nothing, or the caller may not ask that machine).
 * `where` reads where `at` is in git. Agents get fixed words where git printed any. Nothing here removes anything.
 */
export const SessionWorktree = worktreesPlugin.remote("session-worktree", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	// A present caller's admission carries no data.
	admission: obj({}),
	state: { worktrees: listOf(Worktree) },
	methods: {
		create: method(obj({}), MakeAnswer),
		attach: method(obj({ ref: str({ min: 1, max: 300 }) }), MakeAnswer),
		own: method(obj({ at: LocationInput }), union([Worktree, nul()])),
		amiss: method(obj({ at: LocationInput }), str({ max: 1000 })),
		where: method(obj({ at: LocationInput }), WhereAnswer),
	},
});

/**
 * The place switch (`domko.worktrees.place`): with `on`, the agents of every session at its place or below, sessions
 * from before it was on included, change nothing until their session has a verified worktree of its own (`gate.ts`). One
 * per place (`override`): seeded off in Pi; a place that wants it on makes its own (Override here, made on), and one
 * below made off turns it off again. Disable here leaves the agents no switch to read, which the gate takes as on. Read
 * (people and agents, Viewer: a session's worker reads it as its agents) sees the switch, Edit (people at Editor, agents
 * at Admin) flips it.
 */
export const PlaceKind = worktreesPlugin.thing("place", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	appliesOnlyBelow: true,
	state: { on: bool() },
	methods: { setOn: method(obj({ on: bool() })) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["on"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setOn"],
			atLeast: { people: editor, agents: admin },
		},
	},
	// Made on: making one at a place is how a person switches it on there.
	input: obj({ on: opt(bool()) }),
	seed: { name: "Worktrees", input: { on: false } },
});

/** The agents' tools' switches, in the order Settings shows them: each the last part of its tool's name. */
export const TOOL_SWITCHES = ["info"] as const;

/**
 * The Worktrees tools (`domko.worktrees.tools`): one switch per tool, seeded in Pi with every tool on; Use gives the
 * agents those switched on (`toolSwitches`). Their namespace is `domko__worktrees__tools`.
 */
export const WorktreesToolsKind = worktreesPlugin.thing("tools", toolSwitches(TOOL_SWITCHES, "Worktree tools"));
