// A session's worktree on the page, for its pane and its chip: the hold of `SessionWorktree`, and which of the
// session's worktrees its main conversation works in now (none once it was moved elsewhere). It says where the session
// points, not that the worktree is there: the gate alone asks git (`gate.ts`).

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { type Hold, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionWorktree, type Worktree } from "./contract.ts";
import { below } from "./names.ts";

/** What the pane and the chip read. */
const READ = ["worktrees"] as const;

/** Session `session`'s hold, where it works (`placed`: whether that is read), and its worktree there, if one of the plugin's. */
export function useSessionWorktree(session: SessionId): {
	readonly hold: Hold<typeof SessionWorktree, typeof READ>;
	readonly placed: boolean;
	readonly at: Location | null;
	readonly current: Worktree | undefined;
} {
	const hold = useHeld(SessionWorktree, { session }, READ);
	const where = useConversationLocation(session, undefined);
	const at = where.kind === "ready" ? where.chosen : null;
	const rows = hold.kind === "ready" ? hold.held.data.worktrees.rows : [];
	const current =
		at === null
			? undefined
			: rows.find((row) => row.machine === at.machine && below(row.path, at.folder) !== undefined);
	return { hold, placed: where.kind !== "loading", at, current };
}
