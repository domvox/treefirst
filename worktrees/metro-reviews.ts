// What Metro asks of this plugin's Reviewer, for the server alone: whether a question of its still needs an answer (`asksNow`),
// what of a worker a person has to judge (`leftOf`), and when any of that may be another (`ReviewsChanged`). By the
// Reviewer's own rules (`review-rules.ts`): Metro has none of its own on what a review comes to.

import {
	type Ctx,
	type FacetHost,
	type PiRoamPrincipal,
	type Reference,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { REVIEWER_ASKS, type ReviewerAsks } from "./metro-contract.ts";
import type { Left } from "./metro-lines.ts";
import { worktreesPlugin } from "./plugin.ts";
import { markOf } from "./review-rules.ts";
import { taskFrom } from "./review-subject.ts";
import { ReviewsStore, stillAsked } from "./reviews-store.ts";
import type { WorkerRow } from "./workers-store.ts";

type Reviews = Reference<typeof ReviewsStore>;

/** What question `request` asks about one of `workers`; `null`: it is one of these, and stands no more. */
export async function asksNow(
	reviews: Reviews,
	request: string,
	workers: readonly WorkerRow[],
	root: Ctx<PiRoamPrincipal>,
): Promise<{ readonly of: SessionId; readonly why: ReviewerAsks } | null | undefined> {
	for (const row of workers) {
		const asked = (await reviews.rulings({ worker: row.worker }, root)).find((each) => each.request === request);
		if (asked === undefined) continue;
		const why = REVIEWER_ASKS.find((each) => each === asked.reason);
		return why !== undefined && (await stillAsked(asked, row, root)) ? { of: row.session as SessionId, why } : null;
	}
	return undefined;
}

/** What the reviewer could not judge whole of worker `row`, as it did not get everything; `null`: nothing. */
export async function leftOf(reviews: Reviews, row: WorkerRow, ctx: Ctx): Promise<Left | null> {
	const { worker, digest, orchestrator } = row;
	const runs = await reviews.runs({ worker }, ctx);
	const last = runs.at(-1)?.line;
	if (last?.state !== "incomplete") return null;
	const setting = (await reviews.setting({ session: orchestrator }, ctx))?.setting ?? last.setting;
	const ruled = (await reviews.rulings({ worker }, ctx)).flatMap(({ after, reason, say, setting: its }) =>
		its === setting && (say === "goOn" || say === "stop") ? [{ after, reason, say }] : [],
	);
	const { digest: task } = taskFrom(digest, await reviews.task({ worker }, ctx));
	const { commit, base } = last;
	// How its worktree is the reader says (`metro-lines.ts`).
	const { state } = markOf(
		runs.map(({ line }) => line),
		ruled,
		undefined,
		{ commit, base, task, clean: true },
	);
	return state === "incomplete" ? { commit, base } : null;
}

/** Another text whenever a review `orchestrator` asked for is another or in another state, or its reviewer or a question is. */
export const ReviewsChanged = worktreesPlugin.local("metro-reviews-changed", {
	version: 1,
	params: { orchestrator: SessionId },
	members: { said: str() },
});

/** Serves `ReviewsChanged` on `host`. */
export function serveReviewsChanged(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ReviewsChanged, ({ orchestrator }, self) => {
		const reviews = self.get(ReviewsStore, {});
		const settings = self.liveQuery(reviews.settings.ofSession, { session: orchestrator }, { first: 1 });
		const lines = self.liveQuery(reviews.lines.ofOrchestrator, { orchestrator }, { first: MOST });
		const questions = self.liveQuery(reviews.questions.open, { orchestrator }, { first: MOST });
		return {
			said: self.derive([settings, lines, questions], ([setting, runs, asked]) =>
				[
					setting.rows[0]?.setting ?? "",
					...runs.rows.map(({ review, state }) => `${review} ${state}`),
					...asked.rows.map(({ request }) => request),
				].join("\n"),
			),
		};
	});
}
/** More than an orchestrator has: 8 workers at once, 40 reviews at most for each time its reviewer is turned on. */
const MOST = 1000;
