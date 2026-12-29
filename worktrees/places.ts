// What the orchestrator's checks read of the World, as the server and anew at each call: a session as it is now, the
// place switch in effect at a place, and whether a person may make sessions there.

import {
	type Ctx,
	callerKeyOf,
	idOf,
	isChordError,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { PlaceKind } from "./contract.ts";

/** A live session: its name, the place right above it, and whether only those let in on it itself see it. */
export type LiveSession = { readonly name: string; readonly parent: WorkspaceId; readonly isPrivate: boolean };

/** Session `session` as it is now; `undefined`: archived, removed, or no session. */
export async function sessionNow(session: string, root: Ctx<PiRoamPrincipal>): Promise<LiveSession | undefined> {
	try {
		const place = await root.get(Workspace, { workspace: session as WorkspaceId });
		try {
			const info = await until(place.info, () => true, root);
			if (info.kind !== SessionWorkspace.name || info.parent === null) return undefined;
			return { name: info.name, parent: info.parent, isPrivate: info.present && info.private };
		} finally {
			place.release();
		}
	} catch (error) {
		// An archived or removed workspace gives nobody anything, the server neither.
		if (isChordError(error, "forbidden")) return undefined;
		throw error;
	}
}

/**
 * Whether the place switch in effect at `workspace` is on; `undefined` when none can be read there (Disable here hides
 * the nearest).
 */
export async function switchAt(workspace: WorkspaceId, root: Ctx<PiRoamPrincipal>): Promise<boolean | undefined> {
	const things = await root.get(ThingsList, { workspace, kind: PlaceKind.name, from: "" });
	try {
		// The list is sent only while followed: one look, then let go. The nearest has the highest level (Pi's is 0).
		const listed = await things.list.watch(root);
		const nearest = [...listed.value.rows].sort((one, two) => two.level - one.level)[0];
		await listed.stop();
		const thing = nearest === undefined || nearest.hidden ? undefined : idOf(PlaceKind, nearest);
		if (thing === undefined) return undefined;
		const held = await root.get(PlaceKind.contract, { workspace, thing });
		try {
			return withTicks(held, "read")?.on.value;
		} finally {
			held.release();
		}
	} finally {
		things.release();
	}
}

/** Whether person `person` may make a session right below `place` now. */
export async function mayMakeIn(
	things: Reference<typeof Things>,
	place: WorkspaceId,
	person: PersonId,
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const callerKey = callerKeyOf({ kind: "person", person });
	const answer = await things.answerOf({ workspace: place, thing: place, callerKey }, root);
	return answer?.makes?.includes(SessionWorkspace.name) === true;
}
