// The Reviewer's two tools, behind code mode in the namespace `domko__worktrees__reviews`, the main conversation's only:
// `ask` for an orchestrator, `submit` for a reviewer, each a call of `SessionReviews { session }` of the calling session.
// The server decides every call. The orchestrator gets states and numbers, never the findings' words: those come from a
// model that read what others wrote, and go to the one worker they are about. A person reads them in the pane.

import { agentTool, int, invalid, obj, oneOf, opt, type SessionId, str } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { type AskAnswer, ReviewState, ReviewToolsKind, SessionReviews, Verdict } from "./reviewer-contract.ts";
import { Key, MAX_WAIT_SECONDS } from "./workers-contract.ts";

/** The namespace's line in every request. */
export const REVIEWS_DESCRIPTION =
	"For an orchestrator with a reviewer: have a fresh session judge a worker's commit. For that reviewer: hand its verdict in.";

/** What both tools need, on demand. */
export const REVIEWS_INSTRUCTIONS =
	"`ask` is refused unless a person turned a reviewer on in this session's Worktree pane; `submit` in any session but a " +
	"reviewer's. A verdict is good for one commit and one task, and is an opinion: a person still decides what is sent.";

/** What `ask` says to the agent of `answer`: states and numbers. */
function said(answer: Exclude<AskAnswer, { readonly kind: "refused" }>) {
	const none = { round: 0, commit: "", open: 0, failedChecks: 0 };
	if (answer.kind === "stopped")
		return { state: answer.kind, ...none, note: "a person ended the reviews of this worker: don't ask again" };
	if (answer.kind === "owner") return { state: answer.kind, ...none, note: answer.why };
	const { round, commit, open, failedChecks } = answer.review;
	const at = { round, commit, open, failedChecks };
	const checks = failedChecks === 1 ? "1 check" : `${failedChecks} checks`;
	const failed = failedChecks === 0 ? "" : `, with ${checks} called failed and explained: tell the person to read why`;
	if (answer.kind === "reviewing") return { state: answer.kind, ...at, note: "under way: ask again to wait on" };
	if (answer.kind === "approved") return { state: answer.kind, ...at, note: `for this very commit and task${failed}` };
	if (answer.kind === "incomplete") {
		const note = `NOT approved: the reviewer found nothing that blocks, but ${answer.why}${failed}. A person has to judge the rest: tell them, and don't ask again for this commit`;
		return { state: answer.kind, ...at, note };
	}
	const note = answer.sure
		? "the worker has the problems: read it with `waitSeconds`, and ask again once it ended its turn"
		: "whether the worker got the problems is not known: ask again, it gets them once";
	return { state: answer.kind, ...at, note };
}

/** The tools for session `session`'s agents (see the file's head). */
export function reviewTools(session: SessionId): readonly CodeModeTool[] {
	return [
		defineTool({
			name: agentTool(ReviewToolsKind.name, "ask"),
			description:
				"Asks for the review of one of your workers, by its `key`, once it committed and ended its turn: a fresh " +
				"session on another model judges the commit against the task. Asked again it goes on from where it is: it " +
				"waits for the review under way, sends the worker the problems found, or starts the next round after its " +
				'fix. `{ state, round, commit, open, failedChecks, note }`: `state` "reviewing", "approved", "incomplete" (not approved: the ' +
				'reviewer did not get everything, and a person has to judge the rest), "changes" (`open` problems, ' +
				'which the worker has), "owner" (a person has to decide: stop asking) or "stopped". With `waitSeconds` it ' +
				`waits that long, ${MAX_WAIT_SECONDS} at most: call it again to wait on. Each review costs its person what its ` +
				"model costs.",
			parameters: obj({ key: Key, waitSeconds: opt(int({ min: 0, max: MAX_WAIT_SECONDS })) }),
			structuredOutputSchema: obj({
				state: oneOf("reviewing", "approved", "incomplete", "changes", "owner", "stopped"),
				round: int(),
				commit: str(),
				open: int(),
				failedChecks: int(),
				note: str(),
			}),
			scope: "main",
			replay: "safe",
			execute: async ({ key, waitSeconds = 0 }, _api, context) => {
				const answer = await chord(
					async (ctx) => (await ctx.get(SessionReviews, { session })).ask({ key, waitSeconds }, ctx),
					context,
				);
				if (answer.kind === "refused") throw invalid("args", `worktrees: ${answer.why}`);
				return answered(said(answer));
			},
		}),
		defineTool({
			name: agentTool(ReviewToolsKind.name, "submit"),
			description:
				"Hands in your verdict on the commit you review, once. `verdict`: `approve` (nothing that blocks is open), " +
				"`changes` (something is) or `cannot` (you could not judge: `summary` says why). `findings`: each `kind` " +
				"`defect`, `rule` or `proof` blocks, `advice` never does; `file` and `line` in the commit, or in the base for " +
				'what was taken away (`""` and 0 only for missing proof); `what` is wrong, its `consequence`, how it was `shown`. ' +
				"`earlier`: one for each earlier problem that is open: `fixed`, `open` or `notKnown`, and how that was `shown`. " +
				"`checks`: what you ran; one that `failed` needs a `note` why it does not concern this commit before you approve. " +
				"`unverified`: what you did not check. After an error nothing was kept: put it right and " +
				"call it again.",
			parameters: Verdict,
			structuredOutputSchema: obj({ state: ReviewState, open: int(), note: str() }),
			scope: "main",
			// Run again after a restart it finds the review over, and says so.
			replay: "safe",
			execute: async (verdict, _api, context) => {
				const answer = await chord(
					async (ctx) => (await ctx.get(SessionReviews, { session })).submit(verdict, ctx),
					context,
				);
				if (answer.kind === "refused") throw invalid("args", `worktrees: ${answer.why}`);
				if (answer.kind === "void") return answered({ state: "void" as const, open: 0, note: answer.why });
				return answered({ state: answer.state, open: answer.open, note: "Recorded. End your turn." });
			},
		}),
	];
}
