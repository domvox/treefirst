// A session on the server, as this plugin acts on it: where its main conversation works, moving it, and what a caller
// holds on it. Read and moved as the server through the server runtime's host, after the plugin's own checks (the move's
// own check still runs: the machine rule for the session's agents).

import {
	type Caller,
	type Context,
	type Ctx,
	callerKeyOf,
	invalid,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { messages } from "./messages.ts";

/** The base's host, as the server runtime gives it. */
export type Host = ServerRuntime["host"];

/** What `caller` holds on session `session`'s agent thing: its ticks; none when not let in, archived or removed. */
export async function ticksOn(
	host: Host,
	session: SessionId,
	caller: Caller,
	context: Context,
): Promise<readonly string[]> {
	return host.root(async (root) => {
		const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf(caller) });
		try {
			return access.answer.value?.ticks ?? [];
		} finally {
			access.release();
		}
	}, context);
}

/** A session's agent thing as this plugin holds it: with Configure. */
const configured = (held: Reference<typeof AgentKind.contract>) => withTicks(held, "configure");
type Agent = NonNullable<ReturnType<typeof configured>>;

/** Runs `act` with session `session`'s agent thing held as the server; refused in words when it has none. */
async function withAgent<T>(
	host: Host,
	session: SessionId,
	act: (agent: Agent, root: Ctx<PiRoamPrincipal>) => Promise<T>,
	context: Context,
): Promise<T> {
	return host.root(async (root) => {
		const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "agent", session }) });
		const own = access.answer.value;
		access.release();
		if (own === null) throw noSession(session);
		const held = await root.get(AgentKind.contract, { workspace: session, thing: own.agentThing });
		try {
			const agent = configured(held);
			if (agent === undefined) throw noSession(session);
			return await act(agent, root);
		} finally {
			held.release();
		}
	}, context);
}

/** The refusal of a session with no agent thing (archived, removed). */
function noSession(session: SessionId) {
	return invalid("args", `worktrees: session ${session} has no agents now`, {
		message: messages.message("noSession"),
	});
}

/** Where session `session`'s main conversation works: its own location, else the session's; `null`: nowhere. */
export function mainLocation(host: Host, session: SessionId, context: Context): Promise<Location | null> {
	return withAgent(
		host,
		session,
		async (agent, root) => {
			const main = await until(agent.main, (key) => key !== null, root);
			// The choices are sent only while followed: one look, then let go.
			const listed = await agent.settings.watch(root);
			const own = listed.value.rows.find(({ conversation }) => conversation === main)?.location;
			await listed.stop();
			return own === undefined ? agent.location.value : own;
		},
		context,
	);
}

/** The model session `session` works with by default; `null`: none chosen. */
export function sessionModel(host: Host, session: SessionId, context: Context): Promise<ModelChoice | null> {
	return withAgent(host, session, async (agent) => agent.model.value, context);
}

/** The model session `session`'s main conversation works with: its own, else the session's; `null`: none chosen. */
export function mainModel(host: Host, session: SessionId, context: Context): Promise<ModelChoice | null> {
	return withAgent(
		host,
		session,
		async (agent, root) => {
			const main = await until(agent.main, (key) => key !== null, root);
			const listed = await agent.settings.watch(root);
			const own = listed.value.rows.find(({ conversation }) => conversation === main)?.model;
			await listed.stop();
			return own ?? agent.model.value;
		},
		context,
	);
}

/** The model somebody gave the main conversation of session `session` itself; `undefined`: it has the one it began with. */
export function givenModel(host: Host, session: SessionId, context: Context): Promise<ModelChoice | null | undefined> {
	return withAgent(
		host,
		session,
		async (agent, root) => {
			const main = await until(agent.main, (key) => key !== null, root);
			const listed = await agent.settings.watch(root);
			const own = listed.value.rows.find(({ conversation }) => conversation === main)?.model;
			await listed.stop();
			return own;
		},
		context,
	);
}

/** Moves session `session`'s main conversation, and so its default, to `location`; answers it as the machine spells it. */
export function moveSession(host: Host, session: SessionId, location: Location, context: Context): Promise<Location> {
	return withAgent(
		host,
		session,
		async (agent, root) => {
			const main = (await until(agent.main, (key) => key !== null, root))!;
			return (await agent.moveLocation({ conversation: main, location }, root)) ?? location;
		},
		context,
	);
}

/** Whether any of session `session`'s agents (the main one, a subagent) is at work now. */
export function isWorking(host: Host, session: SessionId, context: Context): Promise<boolean> {
	return withAgent(
		host,
		session,
		async (agent, root) => {
			const listed = await agent.conversations.watch(root);
			await listed.stop();
			return listed.value.rows.some(({ run }) => run.kind === "busy");
		},
		context,
	);
}
