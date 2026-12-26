// A real Pi Roam server with this plugin and sessions on it, for the end-to-end tests: `testServer` (the server, its
// store, This device, real git) and, per session, `testHarness` (the session's worker with Durable and the real tools,
// in the test's process, a model the test drives). Pi's own place switch is on unless a test says otherwise.

import assert from "node:assert/strict";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	type ThingId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	builtInPlugin,
	ids,
	owner as machineOwner,
	type PagePerson,
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	type ToolResultText,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { type MakeAnswer, PlaceKind, SessionWorktree } from "../contract.ts";
import { COPY, copyPlugin, removeCopy } from "./plugin-copy.ts";
import { type Repositories, repositories } from "./repositories.ts";

/** The built-in plugins whose tools a session has, their worker facets loaded beside this plugin's. */
const TOOLS = ["environments", "ssh", "tools", "subagents", "terminals", "docs"].map(builtInPlugin);

/** A project of a test's: its workspace and its own place switch, if it has one. */
export type Placed = { readonly workspace: WorkspaceId; readonly place: ThingId | undefined };

export type World = {
	readonly at: Repositories;
	readonly t: TestServer;
	readonly owner: PagePerson;
	readonly machine: Location["machine"];
	/**
	 * A session at `folder` (the main checkout by default) of `on` (This device by default). `held` false: its worker
	 * without this plugin, once the server has it no more.
	 */
	session(folder?: string, on?: Location["machine"], held?: boolean): Promise<TestHarness>;
	/** Runs `fn` as `who` (the owner by default), over a link signed in as them. */
	as<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>, who?: PagePerson): Promise<T>;
	/** Flips Pi's own place switch. */
	need(on: boolean): Promise<void>;
	/**
	 * A project below Pi, or `below` another, with a place switch of its own (Override here), or, `on` undefined, with
	 * Pi's disabled there (Disable here). Its folder is the shop unless `folder`; its new sessions' model is `model`.
	 */
	project(
		name: string,
		options: {
			readonly on: boolean | undefined;
			readonly below?: Placed;
			readonly folder?: string;
			readonly model?: ModelChoice;
		},
	): Promise<Placed>;
	/** Moves the session of `h` from below Pi into `project`, and waits until its worker holds what applies there. */
	moveTo(project: Placed, h: TestHarness): Promise<void>;
	close(): Promise<void>;
};

/**
 * Starts one, Pi's switch on. The plugin is one the server requires (a test's own); `installed`: as an owner installs it
 * instead, in the data directory's user root, applied while the server runs; `dataDir`: one to start on, a new one by default;
 * `prompt`: its sessions get their prompt as in production, instruction files too.
 */
export async function world({
	installed = false,
	dataDir,
	prompt = false,
}: {
	installed?: boolean;
	dataDir?: string;
	prompt?: boolean;
} = {}): Promise<World> {
	const at = await repositories();
	await copyPlugin();
	const plugins = [...(installed ? [] : [COPY]), TEST_MODEL_PROVIDER];
	const t = await testServer({ plugins, ...(dataDir === undefined ? {} : { dataDir }) }, context);
	const plugin = installed ? join(t.userRoot, "domko-worktrees") : COPY;
	if (installed) {
		await cp(COPY, plugin, { recursive: true });
		await t.apply(context);
	}
	const one = await t.host.get(OneThing, { kind: ThisDevice.name }, context);
	const machine = ids.thing(await until(one.thing, (id) => id !== "", within("This device", context)), ThisDevice);
	const owner = await machineOwner(t, context);
	const open: TestHarness[] = [];
	const as: World["as"] = async (fn, who = owner) => (await t.client(who, context)).root(fn, context);
	/** Pi's workspace and its own place switch. */
	const piSwitch = async (ctx: Ctx<PiRoamPrincipal>) => {
		const pi = await t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
		const list = await ctx.get(ThingsList, { workspace: pi, kind: PlaceKind.name, from: "" });
		const rows = (await until(list.list, (each) => each.rows.length > 0, within("Pi's switch", ctx))).rows;
		return { pi, thing: idOf(PlaceKind, rows[0]!)! };
	};
	const made: World = {
		at,
		t,
		owner,
		machine,
		as,
		session: async (folder = at.shop, on = machine, held = true) => {
			const location = { machine: on, folder: ids.folder(folder) };
			const h = await testHarness(
				t,
				{
					plugins: [...(held ? [plugin] : []), ...TOOLS, ...(prompt ? [builtInPlugin("prompt")] : [])],
					location,
					settings: "agent thing",
				},
				context,
			);
			open.push(h);
			return h;
		},
		need: (on) =>
			as(async (ctx) => {
				const { pi, thing } = await piSwitch(ctx);
				await withTicks(await ctx.get(PlaceKind.contract, { workspace: pi, thing }), "edit")!.setOn({ on }, ctx);
			}),
		project: async (name, { on, below, folder = at.shop, model }) => {
			const placed = await t.host.root(async (ctx): Promise<Placed> => {
				const things = await ctx.get(Things, {});
				const by = { kind: "person", person: owner.person } as const;
				const { workspace } = await makeWorkspace(
					things,
					Project,
					{
						workspace: below?.workspace ?? (await things.pi({}, ctx)),
						name,
						input: { folder, ...(model === undefined ? {} : { model }) },
						by,
					} as never,
					ctx,
				);
				if (on === undefined) return { workspace, place: undefined };
				const input = { workspace, name: "Worktrees", input: { on }, by };
				return { workspace, place: (await makeThing(things, PlaceKind, input as never, ctx)).thing };
			}, context);
			if (on === undefined)
				await as(async (ctx) => {
					const { thing } = await piSwitch(ctx);
					const here = await ctx.get(Workspace, { workspace: placed.workspace });
					await withTicks(here, "hide")!.hideThing({ thing, shown: false }, ctx);
				});
			return placed;
		},
		moveTo: async (project, h) => {
			await as(async (ctx) => {
				const { pi } = await piSwitch(ctx);
				const from = withTicks(await ctx.get(Workspace, { workspace: pi }), "move")!;
				await from.moveWorkspace({ workspace: h.workspace, to: project.workspace }, ctx);
			});
			if (project.place !== undefined) await h.held(project.place, () => true, context);
			// Nothing tells a test that a thing is held no more: its worker hears of it well within this.
			else await new Promise((next) => setTimeout(next, 1000));
		},
		close: async () => {
			try {
				for (const h of open) await h.close(context);
				await t.close(context);
			} finally {
				await at.remove();
				await removeCopy();
			}
		},
	};
	await made.need(true);
	return made;
}

/** One tool call by the session's model, and what it got back. */
export async function call(h: TestHarness, tool: string, args: Record<string, unknown>): Promise<ToolResultText> {
	return (await calls(h, [[tool, args]]))[0]!;
}

/** Tool calls of one answer of the model (Durable runs them at once), and what each got back. */
export async function calls(
	h: TestHarness,
	wanted: readonly (readonly [string, Record<string, unknown>])[],
): Promise<readonly ToolResultText[]> {
	h.respond([
		fauxAssistantMessage(
			wanted.map(([tool, args]) => fauxToolCall(tool, args as never)),
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("ok")]),
	]);
	const asked = await h.ask("Go.", context);
	assert.equal(asked.status, "done", JSON.stringify(asked));
	return h.results().slice(-wanted.length);
}

/** What the gate said: the call is blocked. */
export function assertBlocked(result: ToolResultText, why: RegExp): void {
	assert.equal(result.isError, true, result.text);
	assert.match(result.text, /worktrees: nothing was run/);
	assert.match(result.text, why);
}

/** A person's Create for `session`. */
export const create = (w: World, session: SessionId): Promise<MakeAnswer> =>
	w.as(async (ctx) => (await ctx.get(SessionWorktree, { session })).create({}, ctx));

/** A person's Attach of branch `ref` for `session`. */
export const attach = (w: World, session: SessionId, ref: string): Promise<MakeAnswer> =>
	w.as(async (ctx) => (await ctx.get(SessionWorktree, { session })).attach({ ref }, ctx));

/** The folder a make moved the session to. */
export function madeAt(answer: MakeAnswer): string {
	assert.equal(answer.kind, "made", JSON.stringify(answer));
	return answer.kind === "made" ? answer.location.folder : "";
}

/** Moves the session of `h` to `folder`, as a person does, and waits until its worker works there. */
export async function move(w: World, h: TestHarness, folder: string): Promise<void> {
	await w.as(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: h.workspace, kind: AgentKind.name, from: "" });
		const [row] = (await until(list.list, (each) => each.rows.length > 0, within("the agent thing", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: h.workspace, thing: idOf(AgentKind, row!)! });
		const location = { machine: w.machine, folder: ids.folder(folder) };
		return withTicks(agent, "configure")!.moveLocation({ conversation: ROOT_CONVERSATION, location }, ctx);
	});
	const harness = await h.harness(context);
	for (let tries = 0; tries < 200; tries++) {
		if ((await harness.location(ROOT_CONVERSATION, context))?.folder === folder) return;
		await new Promise((next) => setTimeout(next, 25));
	}
	throw new Error(`the session's worker never got to ${folder}`);
}
