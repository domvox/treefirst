// Removing the worktree of an orchestrator's worker, a session with a process of its own whose model is a stand-in: not
// while it works, and then the orchestrator hears that it is gone.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type Reference,
	ThingsList,
	until,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { CompatibleKind } from "@earendil-works/pi-roam/v1/providers";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { within } from "@earendil-works/pi-roam/v1/testing";
import { type RemovalAnswer, SessionLifecycle } from "../lifecycle-contract.ts";
import { SessionReadiness } from "../readiness-contract.ts";
import { orchestration, started } from "./orchestration.ts";
import { git, mainState } from "./repositories.ts";
import { standIn } from "./stand-in.ts";
import { type World, world } from "./world.ts";

let w: World;
let model: Awaited<ReturnType<typeof standIn>>;
/** The worker is at work until this file is there, however slow the machine is. */
let gate: string;
before(async () => {
	gate = join(await realpath(await mkdtemp(join(tmpdir(), "worktrees-gate-"))), "go");
	model = await standIn(`cd / && while [ ! -e '${gate}' ]; do sleep 0.05; done`);
	w = await world({ dataDir: model.dataDir });
});
after(async () => {
	await writeFile(gate, "");
	await w?.close();
	model?.close();
});
const { project, orchestrator, start, read } = orchestration(() => w);

it("a worker's worktree stays while it works, and goes after", async () => {
	const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
	const provider = await w.as(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: pi, kind: CompatibleKind.name, from: "" });
		const { rows } = await until(list.list, (each) => each.rows.length > 0, within("the stand-in", ctx));
		return idOf(CompatibleKind, rows[0]!)!;
	});
	const choice = { provider, model: "stand-in", thinking: "off" } as unknown as ModelChoice;
	const h = await orchestrator(await project("Shop", choice));
	const main = mainState(w.at.shop);
	const { path, branch } = started(await start(h, "a"));
	const lifecycle = <T>(act: (held: Reference<typeof SessionLifecycle>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		w.as(async (ctx) => act(await ctx.get(SessionLifecycle, { session: h.session }), ctx));
	const [row] = await lifecycle((held, ctx) => held.worktrees({}, ctx));
	const inspect = () => lifecycle((held, ctx) => held.inspect({ worktree: row!.worktree }, ctx));
	let seen: readonly string[] = [];
	for (let tries = 0; tries < 30 && !seen.includes("working"); tries++) {
		const answer = await inspect();
		seen = answer.kind === "blocked" ? answer.blockers.map(({ reason }) => reason) : [];
	}
	assert.deepEqual(seen, ["working"]);
	// Nor is it recorded or handed on then: not even from its own session.
	const busy = await w.as(async (ctx) => {
		const held = await ctx.get(SessionReadiness, { session: row!.session });
		return [await held.record({ worktree: row!.worktree, last: "", note: "" }, ctx), await held.resume({}, ctx)];
	});
	for (const answer of busy)
		assert.ok(
			answer.kind === "blocked" && answer.blockers.some(({ reason }) => reason === "working"),
			JSON.stringify(answer),
		);
	assert.equal(existsSync(path), true);
	await writeFile(gate, "");
	assert.equal((await read(h, "a")).kind, "read");
	let last = await inspect();
	// The worker tells the server that it ended a moment after.
	for (let tries = 0; tries < 20 && last.kind === "blocked"; tries++) last = await inspect();
	assert.equal(last.kind, "removable", JSON.stringify(last));
	const { seal } = last as Extract<RemovalAnswer, { kind: "removable" }>;
	const gone = await lifecycle((held, ctx) => held.remove({ worktree: row!.worktree, seal, ignoredToo: false }, ctx));
	assert.deepEqual(gone, { kind: "removed", branch });
	assert.equal(existsSync(path), false);
	assert.notEqual(git(w.at.shop, "rev-parse", branch), "");
	assert.deepEqual(mainState(w.at.shop), main);
	const said = await read(h, "a", 0);
	assert.equal(said.kind === "read" && said.answer, "", JSON.stringify(said));
	assert.match(said.kind === "read" ? `${said.state} ${said.amiss}` : "", /gone|not on disk/);
});
