// The pane follows the main conversation. A chip follows the conversation its host shows. Neither the chosen
// location nor the session's recorded assignment tells us what is on disk.

import { lastName, pathBelow, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionWorktree, type Worktree } from "./contract.ts";

/** The folder as Pi spells it, with the session's assignment there, if known. A root keeps its full name. */
export function chosenFolder(session: SessionId, at: Location, rows: readonly Worktree[]) {
	const current = rows.find((row) => {
		if (row.session !== session || row.machine !== at.machine) return false;
		// Git uses / even on Windows. The SDK recognises drive letters but needs a UNC root spelled with backslashes.
		const root = at.folder.startsWith("\\\\") ? row.path.replaceAll("/", "\\") : row.path;
		return pathBelow(root, at.folder) !== undefined;
	});
	return { at, name: lastName(at.folder) || at.folder, current };
}

/** Keep the location's read state separate from a known choice of no folder. */
export function useSessionWorktree(session: SessionId, conversation?: ConversationKey) {
	const hold = useHeld(SessionWorktree, { session }, ["worktrees"]);
	const where = useConversationLocation(session, conversation);
	const at = where.kind === "ready" ? where.chosen : null;
	const rows = hold.kind === "ready" ? hold.held.data.worktrees.rows : [];
	const folder = at === null ? { at, name: undefined, current: undefined } : chosenFolder(session, at, rows);
	return { hold, location: where.kind, placed: where.kind !== "loading", ...folder };
}
