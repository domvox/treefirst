// The contract of the warning that two worktrees change the same files: data only, as `contract.ts`. It only reads. A
// remote of its own, so that what earlier versions of the plugin have stored and serve stays as it is.

import { arr, int, lit, method, obj, Server, SessionId, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { WorktreeId } from "./contract.ts";
import { worktreesPlugin } from "./plugin.ts";

const Name = str({ max: 500 });
const Path = str({ max: 4096 });

/**
 * One other worktree of the repository whose commits change files this one's change, too: a possible overlap, whether git
 * could merge them is not known. `files`: the first of them, `more` how many are not named. What is not committed, in
 * either, is not in it.
 */
export const Overlap = obj({
	worktree: WorktreeId,
	session: SessionId,
	branch: Name,
	files: arr(Path),
	more: int({ min: 0 }),
});
export type Overlap = Static<typeof Overlap>;

/**
 * This worktree beside those of the other open sessions. `clear`: how many share no file with it; `hidden`: how many are of
 * sessions the person may not configure, about which nothing else is said; `unread`: the branches of those that can't be
 * told or were too many, `unreadMore` how many of them are not named. `none`: the session is in no worktree of its own that stands; `unknown`: its own changes can't be told.
 */
export const OverlapLook = union([
	obj({ kind: lit("none") }),
	obj({ kind: lit("unknown") }),
	obj({
		kind: lit("read"),
		overlaps: arr(Overlap),
		clear: int({ min: 0 }),
		hidden: int({ min: 0 }),
		unread: arr(Name),
		unreadMore: int({ min: 0 }),
	}),
]);
export type OverlapLook = Static<typeof OverlapLook>;

/** Session `session`'s worktree beside the others, for a person with Configure on its agents and Use on the machine. */
export const SessionOverlap = worktreesPlugin.remote("session-overlap", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: { look: method(obj({}), OverlapLook) },
});
