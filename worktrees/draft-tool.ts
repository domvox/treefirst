// The agents' other tool, behind code mode in the namespace `domko__worktrees__drafts`: `propose` writes the draft of the
// pull request of the worktree the calling conversation works in. It is text on the server and nothing more: a person
// reads it in the Worktree pane, changes it, and sends it or not. No tool looks at a forge, pushes, opens or removes.

import { agentTool, bool, described, invalid, obj, opt, type SessionId, str } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { DRAFT_FIELDS, DraftToolsKind, SessionLifecycle } from "./lifecycle-contract.ts";
import type { KeyOf, LocationOf } from "./tools.ts";

/** `domko__worktrees__drafts__propose` (see the file's head). */
export function draftTool(session: SessionId, locationOf: LocationOf, keyOf: KeyOf): CodeModeTool {
	return defineTool({
		name: agentTool(DraftToolsKind.name, "propose"),
		description:
			"Writes the draft of the pull request for this worktree's branch, in the place of your earlier one. It sends " +
			"nothing: a person reads it in the Worktree pane, may change it, and pushes and opens it, or not. Commit first. " +
			"`{ written, why }`: not written (`why`) once a person changed the draft, or outside a worktree made here.",
		parameters: obj({
			title: str({ min: 1, max: 250 }),
			body: described(DRAFT_FIELDS.body, "Markdown: what changed and why, and how it was checked."),
			base: opt(described(DRAFT_FIELDS.base, "The branch it goes into; left out: origin's default branch.")),
		}),
		structuredOutputSchema: obj({ written: bool(), why: str() }),
		execute: async ({ title, body, base = "" }, api, context) => {
			const at = await locationOf(keyOf(api.conversationId), context);
			if (at === undefined) throw invalid("args", "worktrees: this conversation works on no machine");
			const { machine, folder } = at;
			const answer = await chord(
				async (ctx) =>
					(await ctx.get(SessionLifecycle, { session })).propose({ title, body, base, machine, folder }, ctx),
				context,
			);
			return answered({ written: answer === "written", why: WHY[answer] });
		},
	});
}

const WHY = {
	written: "",
	personsStays: "a person changed the draft: theirs stays",
	noWorktree: "this conversation is in no worktree made for its session",
} as const;
