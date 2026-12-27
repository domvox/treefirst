// The Worktrees plugin's web contract (`domko-worktrees/contract.web`): its side entry's token, so another page part
// opens the Worktree pane of a session.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The plugin's names on the page: its side entry's token. */
const worktreesWeb = plugin("domko.worktrees");

/** The Worktree pane, a side entry of `SessionParts`: the session's worktree, and making or attaching one. */
export const WorktreePane = worktreesWeb.sidePart<undefined>("worktree");

/** Metro, a side entry of `SessionParts`: every line of the place the session is in, on one map. */
export const MetroPane = worktreesWeb.sidePart<undefined>("metro");
