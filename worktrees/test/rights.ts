// Someone who may do what the owner may on one session, until a test takes one right back.

import {
	callerKeyOf,
	BACKGROUND_CONTEXT as context,
	editor,
	type ThingId,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { type PagePerson, person, type TestHarness } from "@earendil-works/pi-roam/v1/testing";
import type { World } from "./world.ts";

/** Bo, an Editor of the session of `h`, and of those `also` names; `lose` takes Configure there, or Use of the machine, back. */
export async function helper(
	w: World,
	h: TestHarness,
	also: readonly TestHarness[] = [],
): Promise<{ readonly who: PagePerson; lose(right: "configure" | "use"): Promise<void> }> {
	const who = await person(w.t, { name: "Bo", in: [h, ...also].map((each) => each.workspace), role: editor }, context);
	const party = { kind: "person", person: who.person } as const;
	/** The session's agent thing, or the machine: the one right goes, the other stays. */
	const thingOf = (right: "configure" | "use") =>
		w.t.host.root(async (root) => {
			if (right === "use")
				return {
					workspace: await (await root.get(Things, {})).pi({}, root),
					thing: w.machine as unknown as ThingId,
				};
			const callerKey = callerKeyOf({ kind: "agent", session: h.session });
			const access = await root.get(SessionAccess, { session: h.session, callerKey });
			const thing = access.answer.value!.agentThing as unknown as ThingId;
			access.release();
			return { workspace: h.workspace, thing };
		}, context);
	return {
		who,
		lose: async (right) => {
			const { workspace, thing } = await thingOf(right);
			await w.as(async (ctx) => {
				const shared = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
				await shared.setRole({ party, role: right === "use" ? "none" : "viewer", thing }, ctx);
			});
		},
	};
}
