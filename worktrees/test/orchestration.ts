// What the orchestrator's tests share: a project, a session in it with the role, and its agents' calls, each made as that
// session's worker makes them, over the plugin's public contract.

import assert from "node:assert/strict";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { PagePerson, TestHarness } from "@earendil-works/pi-roam/v1/testing";
import { type RoleAnswer, SessionWorkers, type StartAnswer, type Worker } from "../workers-contract.ts";
import { WorkersStore } from "../workers-store.ts";
import type { Placed, World } from "./world.ts";

/** The helpers on the world `w` gives. */
export function orchestration(w: () => World) {
	/** A project whose switch is on and whose workers' model is `model`. */
	const project = (name: string, model: ModelChoice, options: Partial<Parameters<World["project"]>[1]> = {}) =>
		w().project(name, { on: true, model, ...options });
	/** A session in `place`, no role yet. */
	const sessionIn = async (place: Placed, folder?: string): Promise<TestHarness> => {
		const h = await w().session(folder);
		await w().moveTo(place, h);
		return h;
	};
	/** Flips session `session`'s role as `who`. */
	const setRole = (session: SessionId, on = true, who?: PagePerson): Promise<RoleAnswer> =>
		w().as(async (ctx) => (await ctx.get(SessionWorkers, { session })).setRole({ on }, ctx), who);
	/** A session in `place` with the role, given by `who`. */
	const orchestrator = async (place: Placed, folder?: string, who?: PagePerson): Promise<TestHarness> => {
		const h = await sessionIn(place, folder);
		const answer = await setRole(h.session, true, who);
		assert.equal(answer.kind, "on", JSON.stringify(answer));
		return h;
	};
	/** Runs `act` as the agents of `h`'s session (its worker's own principal), on session `of`'s workers. */
	const agents = <T>(
		h: TestHarness,
		act: (workers: Reference<typeof SessionWorkers>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
		of = h.session,
	): Promise<T> => h.host.root(async (ctx) => act(await ctx.get(SessionWorkers, { session: of }), ctx), context);
	const start = (h: TestHarness, key: string, task = `Do ${key}.`, of?: SessionId): Promise<StartAnswer> =>
		agents(h, (workers, ctx) => workers.start({ key, name: `Task ${key}`, task }, ctx), of);
	const read = (h: TestHarness, key: string, waitSeconds = 60) =>
		agents(h, (workers, ctx) => workers.read({ key, waitSeconds }, ctx));
	const message = (h: TestHarness, key: string, call = "c1") =>
		agents(h, (workers, ctx) => workers.message({ key, message: "Go on.", call }, ctx));
	/** The place right above `session`, by the server's own read. */
	const parentOf = (session: string): Promise<WorkspaceId | null> =>
		w().t.host.root(async (ctx) => {
			const place = await ctx.get(Workspace, { workspace: session as WorkspaceId });
			return (await until(place.info, () => true, ctx)).parent;
		}, context);
	/** `h`'s workers as the store has them. */
	const rowsOf = (h: TestHarness) =>
		w().t.host.root(async (ctx) => (await ctx.get(WorkersStore, {})).rows({ orchestrator: h.session }, ctx), context);
	/** How many final answers session `session` gave: one per input its agent was given. */
	const answersOf = (session: string, host = w().t.host): Promise<number> =>
		host.root(async (ctx) => {
			const control = await ctx.get(SessionControl, { session: session as SessionId });
			return (await control.answer({ entries: 100 }, ctx)).answers.length;
		}, context);
	return { project, sessionIn, setRole, orchestrator, agents, start, read, message, parentOf, rowsOf, answersOf };
}

/** The worker a start answered. */
export function started(answer: StartAnswer): Worker {
	assert.equal(answer.kind, "started", JSON.stringify(answer));
	return (answer as Extract<StartAnswer, { kind: "started" }>).worker;
}

/** That a call was refused, and why. */
export function refused(answer: { readonly kind: string }, why: RegExp): void {
	assert.equal(answer.kind, "refused", JSON.stringify(answer));
	assert.match((answer as unknown as { why: string }).why, why);
}
