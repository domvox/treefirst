// The end of an orchestrator's reviewer, whatever ends it: turned off by a person, or gone with the role it was turned on
// under. In the store first, so that no verdict of a run under way counts any more, whatever becomes of its agent; then
// those agents are stopped. If a stop doesn't arrive its agent may go on, and cost: what it says is lost either way.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type PiRoamPrincipal,
	type SessionId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { ReviewsStore } from "./reviews-store.ts";
import type { Host } from "./session.ts";
import type { GrantId } from "./workers-contract.ts";

/** How long a stop may take to arrive: a session's process may have to start for it. */
const STOP_MS = 60_000;

/** Stops the agent of reviewer session `session`, as a person's Stop does; nobody waits for it. */
export function stopReviewer(host: Host, session: string): void {
	if (session === "") return;
	const bound = withAbortSignal(AbortSignal.timeout(STOP_MS), BACKGROUND_CONTEXT);
	void host
		.root(async (ctx) => {
			await (await ctx.get(SessionControl, { session: session as SessionId })).stop({}, ctx);
		}, bound)
		// Archived, or out of reach: its run is over all the same.
		.catch(() => undefined);
}

/** Turns the reviewer of `session` off (with `grant`: only that of this giving of the role) and ends its reviews. */
export async function endReviews(
	host: Host,
	session: SessionId,
	grant: GrantId | undefined,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const store = await root.get(ReviewsStore, {});
	const ended = await store.turnOff({ session, ...(grant === undefined ? {} : { grant }) }, root);
	for (const { line } of ended) stopReviewer(host, line.session);
}
