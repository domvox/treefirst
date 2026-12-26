// The switch off, and the plugin gone: a place that needs no worktrees is as it was without the plugin, and a flip
// holds from the next call. A plugin required by the base can't be switched off.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionWorktree } from "../contract.ts";
import { assertBlocked, call, create, madeAt, type World, world } from "./world.ts";

let w: World;
before(async () => {
	w = await world();
});
after(() => w?.close());

it("off, changes nothing; on again, blocks the next call", async () => {
	const h = await w.session();
	await w.need(false);
	const ran = await call(h, "bash", { command: "echo $GIT_CONFIG_COUNT; echo x > off; pwd -P" });
	assert.equal(ran.isError, false, ran.text);
	assert.equal(existsSync(join(w.at.shop, "off")), true);
	await w.need(true);
	assertBlocked(await call(h, "bash", { command: "echo x > on" }), /not a worktree made/);
	assert.equal(existsSync(join(w.at.shop, "on")), false);
});

describe("the plugin itself", () => {
	const off = async () => {
		const runtime = await w.t.host.registry(ServerRuntime, context);
		return runtime.value.plugins.change(
			{ kind: "switch", request: { plugins: ["domko.worktrees"], on: false } } as never,
			context,
		);
	};

	it("can't be switched off where it is required (as these tests' plugins are)", async () => {
		const answer = await off();
		assert.match(JSON.stringify(answer), /^{"kind":"refused","refusals":\[{"kind":"required"/);
	});
});

it("a session's worktree is still its own after the server restarts", async () => {
	const h = await w.session();
	const made = await create(w, h.session);
	const folder = madeAt(made);
	await h.close(context);
	const next = await w.t.restart(context);
	try {
		const own = (session: typeof h.session) =>
			next.host.root(async (ctx) => {
				const link = await next.client(w.owner, ctx);
				return link.root(
					async (root) =>
						(await root.get(SessionWorktree, { session })).own(
							{ at: { machine: w.machine, folder } as never },
							root,
						),
					context,
				);
			}, context);
		assert.equal((await own(h.session))?.path, folder);
	} finally {
		await next.close(context);
	}
});
