// Metro as a page holds it, for the tests on a real server: one person's map of a project, followed, and what the tests
// put in it: sessions with a worktree and a commit, and what the forge has of their branches.

import assert from "node:assert/strict";
import { BACKGROUND_CONTEXT as context, epochNow, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { PagePerson, TestHarness, TestServer } from "@earendil-works/pi-roam/v1/testing";
import type { WorktreeId } from "../contract.ts";
import { type Line, type MetroMap, type MetroRead, ProjectMetro } from "../metro-contract.ts";
import { commit, git } from "./repositories.ts";
import { create, madeAt, type Placed, type World } from "./world.ts";

/** One person's Metro, open. */
export type Metro = {
	now(): MetroMap;
	/** Every map since it was opened, or `from` on, as JSON. */
	told(from?: number): readonly string[];
	/** Waits until the map is as `is` wants it; fails with what it was last. */
	until(is: (map: MetroRead) => boolean, what?: string, ms?: number): Promise<MetroRead>;
	/** Waits until nothing is being read, and every line shown is as it will stay. */
	settled(ms?: number): Promise<MetroRead>;
	look(now?: boolean): Promise<void>;
	close(): Promise<void>;
};

export async function openMetro(t: TestServer, who: PagePerson, project: WorkspaceId): Promise<Metro> {
	const client = await t.client(who, context);
	const held = await client.get(ProjectMetro, { project }, context, { readyTimeout: 10_000 });
	const watch = await held.map.watch(context);
	const all = [JSON.stringify(watch.value)];
	watch.start(async () => {
		all.push(JSON.stringify(watch.value));
	});
	const metro: Metro = {
		now: () => watch.value,
		told: (from = 0) => all.slice(from),
		until: async (is, what = "the map", ms = 20_000) => {
			for (const end = Date.now() + ms; Date.now() < end; await new Promise((next) => setTimeout(next, 10))) {
				const map = watch.value;
				if (map.kind === "read" && is(map)) return map;
			}
			throw new Error(`${what}: still ${JSON.stringify(watch.value, null, 1)}`);
		},
		settled: (ms) => metro.until((map) => map.lines.every(isRead), "settled", ms),
		look: async (now = false) => {
			await held.look({ now }, context);
		},
		close: async () => {
			await watch.stop();
			held.release();
			await client.close(context);
		},
	};
	return metro;
}

/** Whether nothing of `line` is still to come. */
const isRead = ({ busy, shared, stations }: Line) =>
	!busy && shared.kind !== "reading" && Object.values(stations).every(({ kind }) => kind !== "reading");

export const lineOf = (map: MetroRead, { h }: { readonly h: TestHarness }): Line | undefined =>
	map.lines.find(({ session }) => session === h.session);

export type Made = {
	readonly h: TestHarness;
	readonly session: SessionId;
	readonly worktree: WorktreeId;
	readonly folder: string;
	readonly branch: string;
	readonly head: string;
};

/** A session in `project` in a worktree of its own, with a commit adding `name` if there is one; `there`: one in it. */
export async function working(w: World, project: Placed, name?: string, there?: TestHarness): Promise<Made> {
	const h = there ?? (await w.session());
	if (there === undefined) await w.moveTo(project, h);
	const made = await create(w, h.session);
	const folder = madeAt(made);
	assert.ok(made.kind === "made");
	const head = name === undefined ? git(folder, "rev-parse", "HEAD") : await commit(folder, name);
	const { worktree, branch } = made.worktree;
	return { h, session: h.session, worktree, folder, branch, head };
}

/** The review of an account that is not the one that opened the pull request. */
export const reviewed = (at: string, state = "APPROVED") => ({ state, commit_id: at, user: { login: "bo" } });

/** Has Pi list the agents of `made`'s session as at work, or as they are once they stopped; a test's session has no facts. */
export const agentIs = (w: World, { h }: Pick<Made, "h">, attention: "working" | "none" | "failed"): Promise<unknown> =>
	w.t.host.root(async (ctx) => {
		const facts = { row: h.workspace, attention, touchedAt: epochNow() };
		return setRowFacts(await ctx.get(Things, {}), SessionWorkspace, facts as never, ctx);
	}, context);

/** How often a git command of `commands` has `text` in it, or a forge's call of `calls`. */
export const times = (commands: readonly (string | readonly string[])[], text: string): number =>
	commands.filter((each) => (typeof each === "string" ? each : each.join(" ")).includes(text)).length;
