// Why there is no automatic mode: the plugin installed as an owner installs it (in the data directory's user root), its
// gate holding, and then switched off like any other. The gate goes with it, and the same call changes the main
// checkout. Nothing a plugin can do prevents that; this case is here to fail the day Pi Roam changes it.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { assertBlocked, call, type World, world } from "./world.ts";

let w: World;
before(async () => {
	w = await world({ installed: true });
});
after(() => w?.close());

it("the gate is gone once an owner switches the plugin off", async () => {
	const h = await w.session();
	assertBlocked(await call(h, "bash", { command: "echo x > marker" }), /not a worktree made/);
	const runtime = await w.t.host.registry(ServerRuntime, context);
	const answer = await runtime.value.plugins.change(
		{ kind: "switch", request: { plugins: ["domko.worktrees"], on: false } } as never,
		context,
	);
	assert.notEqual(answer.kind, "refused", JSON.stringify(answer));
	const shipped = (await runtime.value.workerScripts(context)).map(({ plugin }) => plugin.dir);
	assert.equal(
		shipped.some((dir) => dir.endsWith("domko-worktrees")),
		false,
		"no worker gets the gate any more",
	);
	const without = await w.session(undefined, undefined, false);
	const ran = await call(without, "bash", { command: "echo x > marker" });
	assert.equal(ran.isError, false, ran.text);
	assert.equal(existsSync(join(w.at.shop, "marker")), true);
});
