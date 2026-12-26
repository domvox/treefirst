// Pi stopped and started again under an orchestrator's workers, each a session with a process of its own: what is on
// record of a worker, its session and its very worktree, holds after it as before, and nothing takes the place of a
// worktree that was changed meanwhile. A file of its own: its server ends with it.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { after, before as first, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { SessionWorkers } from "../workers-contract.ts";
import { orchestration, refused, started } from "./orchestration.ts";
import { git, mainState } from "./repositories.ts";
import { type World, world } from "./world.ts";

let w: World;
let model: ModelChoice;
first(async () => {
	w = await world();
	const command = 'pwd -P > marker && git add marker && git commit --quiet --allow-empty -m "Add marker"';
	// Once for the task and once for the message after: the last answer is what repeats.
	const once = [`\u0001call bash ${JSON.stringify({ command })}`, "Committed."];
	const script = [...once, ...once];
	const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
	const provider = await testModelProvider(w.t, { workspace: pi, by: w.owner, script }, context);
	model = { provider, model: "faux-1", thinking: "off" } as ModelChoice;
});
after(() => w?.close());

const { project, orchestrator, start, read, rowsOf, answersOf } = orchestration(() => w);
const trees = () => git(w.at.shop, "worktree", "list").split("\n").length;

it("after the server restarts each worker is held to the very worktree on record, and to no other", async () => {
	const h = await orchestrator(await project("Restart workers", model));
	const keys = ["same", "replaced", "gone", "lost"] as const;
	const workers = Object.fromEntries(
		await Promise.all(keys.map(async (key) => [key, started(await start(h, key))] as const)),
	) as Record<(typeof keys)[number], ReturnType<typeof started>>;
	await Promise.all(keys.map((key) => read(h, key)));
	const rows = await rowsOf(h);
	const main = mainState(w.at.shop);
	const before = trees();
	const commits = (key: (typeof keys)[number]) =>
		git(w.at.shop, "rev-list", "--count", `main..${workers[key].branch}`);
	await h.close(context);
	// While Pi is down: one made anew by hand at the same path and branch, one gone, one without its `.git` in a repository.
	const { replaced, gone, lost } = workers;
	git(w.at.shop, "worktree", "unlock", replaced.path);
	git(w.at.shop, "worktree", "remove", "--force", replaced.path);
	git(w.at.shop, "worktree", "add", "--quiet", replaced.path, replaced.branch);
	await rename(gone.path, `${gone.path}.away`);
	const up = join(lost.path, "..");
	git(up, "init", "--quiet");
	await rename(join(lost.path, ".git"), join(w.at.dir, "taken"));
	const next = await w.t.restart(context);
	try {
		const link = await next.client({ kind: "worker", session: h.session }, context);
		await link.root(async (ctx) => {
			const held = await ctx.get(SessionWorkers, { session: h.session });
			const listed = await held.list({}, ctx);
			assert.deepEqual(
				listed.workers.map(({ key, session, path, branch }) => [key, session, path, branch]),
				rows.map(({ key, session, path, branch }) => [key, session, path, branch]),
			);
			const say = (key: string) => held.message({ key, message: "Go on.", call: "after" }, ctx);
			const answers = await answersOf(workers.same.session, next.host);
			assert.equal((await say("same")).kind, "sent");
			for (let tries = 0; (await answersOf(workers.same.session, next.host)) === answers && tries < 200; tries++)
				await new Promise((settle) => setTimeout(settle, 100));
			const same = await held.read({ key: "same", waitSeconds: 60 }, ctx);
			assert.deepEqual(same.kind === "read" && [same.worker.path, same.amiss, same.state], [
				workers.same.path,
				"",
				"idle",
			]);
			const bad = ["replaced", "gone", "lost"] as const;
			for (const answer of await Promise.all(bad.map(say)))
				refused(answer, /not held to its worktree, so nothing was sent/);
			for (const key of bad) {
				const again = await held.start({ key, name: key, task: `Do ${key}.` }, ctx);
				assert.equal(again.kind === "started" && again.again && again.worker.session, workers[key].session);
			}
		}, context);
		assert.equal(git(workers.same.path, "show", "HEAD:marker"), workers.same.path);
		assert.equal(commits("same"), "2", "it went on in its own worktree");
		assert.deepEqual([commits("replaced"), commits("gone"), commits("lost")], ["1", "1", "1"]);
		assert.equal(trees(), before, "nothing was made in anyone's place");
		assert.equal(git(up, "for-each-ref"), "");
		assert.equal(existsSync(gone.path), false);
		assert.deepEqual(mainState(w.at.shop), main);
	} finally {
		await next.close(context);
		await rm(join(up, ".git"), { recursive: true });
		await rename(join(w.at.dir, "taken"), join(lost.path, ".git"));
	}
});
