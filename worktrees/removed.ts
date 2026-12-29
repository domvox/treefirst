// Rows of sessions that were removed for good while nobody here was told: this plugin was off, or an earlier version ran
// that knows of fewer tables. Pi says it of a removed session once and never again. So each store looks through its own as
// it opens, before it answers anything (Chord makes an object live only once what it `open`s is there), and drops them as
// it would have then. Archived is not removed; and where Pi can't say, the store does not open, and nothing is dropped.

import type { Context, Reference, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Things } from "@earendil-works/pi-roam/v1/server";

/** How a store finds each session it has rows of: the first after `last` in the order of its index, or none any more. */
export type NextSession = (last: string, context: Context) => Promise<string | undefined>;

/** Has `forget` drop the rows of every session that `finds` name and that is not there any more, archived ones neither. */
export async function forgetRemoved(
	things: Pick<Reference<typeof Things>, "archivedOf">,
	finds: readonly NextSession[],
	forget: (session: SessionId, context: Context) => Promise<unknown>,
	context: Context,
): Promise<void> {
	const named = new Set<string>();
	for (const find of finds)
		for (let last = await find("", context); last !== undefined; last = await find(last, context)) named.add(last);
	if (named.size === 0) return;
	const there = new Set<string>(
		(await things.archivedOf({ workspaces: [...named] as WorkspaceId[] }, context)).map(({ workspace }) => workspace),
	);
	for (const session of named) if (!there.has(session)) await forget(session as SessionId, context);
}
