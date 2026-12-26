// The agents' tool, behind code mode in the namespace `domko__worktrees__tools`: where the calling conversation works in
// git (`info`). It holds `SessionWorktree { session }` as the session's worker, so the server checks the machine rule
// (Work). No tool makes, attaches, moves or removes a worktree: a person does, in the session's Worktree pane.

import { agentTool, type Context, invalid, obj, type SessionId, str } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { SessionWorktree, WorktreesToolsKind } from "./contract.ts";

/** Where a conversation works now, by its key; none when it works nowhere. */
export type LocationOf = (conversation: ConversationKey, context: Context) => Promise<Location | undefined>;

/** The calling conversation's key, from the tool call's conversation id. */
export type KeyOf = (conversationId: ConversationId) => ConversationKey;

/** The tools for session `session`'s agents. */
export function worktreeTools(session: SessionId, locationOf: LocationOf, keyOf: KeyOf): readonly CodeModeTool[] {
	return [infoTool(session, locationOf, keyOf)];
}

/** `domko__worktrees__tools__info`: where the calling conversation works in git. */
function infoTool(session: SessionId, locationOf: LocationOf, keyOf: KeyOf) {
	return defineTool({
		name: agentTool(WorktreesToolsKind.name, "info"),
		description:
			"Where this conversation works in git: { repository (the main checkout's folder), folder (this worktree's " +
			'top folder), branch ("": detached), worktree: the session\'s own there: { path ("": it has none), ' +
			'branch, base (what a new branch was made from, "" for an existing branch), note (why the base is a local ' +
			'branch, when the fetch failed), session } }. Every field is "" outside a git repository.',
		parameters: obj({}),
		structuredOutputSchema: obj({
			repository: str(),
			folder: str(),
			branch: str(),
			worktree: obj({ path: str(), branch: str(), base: str(), note: str(), session: str() }),
		}),
		execute: async (_args, api, context) => {
			const at = await locationOf(keyOf(api.conversationId), context);
			if (at === undefined) throw invalid("args", "worktrees: this conversation works on no machine");
			const where = await chord(
				async (ctx) => (await ctx.get(SessionWorktree, { session })).where({ at }, ctx),
				context,
			);
			if (where.kind === "gitMissing") throw invalid("args", "worktrees: git is not installed on this machine");
			// Not what git printed: it may repeat what is in a file. A person sees it in the Worktree pane.
			if (where.kind === "failed") throw invalid("args", "worktrees: git failed");
			const none = { path: "", branch: "", base: "", note: "", session: "" };
			if (where.kind === "notRepository")
				return answered({ repository: "", folder: "", branch: "", worktree: none });
			const ours = where.worktree;
			return answered({
				repository: where.repository,
				folder: where.folder,
				branch: where.branch,
				worktree:
					ours === null
						? none
						: {
								path: ours.path,
								branch: ours.branch,
								base: ours.base,
								note: ours.note === "" ? "" : "origin could not be read",
								session: ours.session,
							},
			});
		},
	});
}
