// The module on a machine reached over SSH (`ssh.ts`: this machine's sshd, a home and keys of the test's): the worktree
// is made there, the tools' real folder is there, and a lost connection blocks.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SshHost } from "@earendil-works/pi-roam/v1/ssh";
import { testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { moveSession } from "../session.ts";
import { SessionWorkers } from "../workers-contract.ts";
import { WorkersStore } from "../workers-store.ts";
import { git, mainState } from "./repositories.ts";
import { SSH_SKIP, type SshServer, sshServer } from "./ssh.ts";
import { assertBlocked, attach, call, create, madeAt, type World, world } from "./world.ts";

describe("over SSH", { skip: SSH_SKIP }, () => {
	let w: World;
	let ssh: SshServer;
	before(async () => {
		w = await world();
		ssh = await sshServer(join(w.at.dir, "ssh"));
	});
	after(async () => {
		await ssh?.cut();
		await w?.close();
	});

	/** The host as a machine named `name`. */
	const hostAs = (name: string) =>
		w.t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const input = {
				address: { host: "127.0.0.1", port: ssh.port, user: ssh.user },
				hostKeys: [ssh.hostKey],
				signIn: { kind: "system" },
			};
			const workspace = await things.pi({}, ctx);
			const by = { kind: "person", person: w.owner.person };
			return (await makeThing(things, SshHost, { workspace, name, input, by } as never, ctx)).thing as never;
		}, context);

	it("an orchestrator's worker gets its worktree on the host, and works there", async () => {
		const main = mainState(w.at.shop);
		const machine = await hostAs("Far away");
		const commit =
			'echo "$HOME" > marker && pwd -P >> marker && git add marker && git commit --quiet -m "Add marker"';
		const script = [`\u0001call bash ${JSON.stringify({ command: commit })}`, "Done."];
		const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
		const provider = await testModelProvider(w.t, { workspace: pi, by: w.owner, script }, context);
		const model = { provider, model: "faux-1", thinking: "off" } as ModelChoice;
		const h = await w.session(w.at.shop, machine);
		await w.moveTo(await w.project("Far project", { on: true, model }), h);
		const role = await w.as(async (ctx) =>
			(await ctx.get(SessionWorkers, { session: h.session })).setRole({ on: true }, ctx),
		);
		assert.equal(role.kind, "on", JSON.stringify(role));
		const [made, read] = await h.host.root(async (ctx) => {
			const workers = await ctx.get(SessionWorkers, { session: h.session });
			const made = await workers.start({ key: "far", name: "Far", task: "Work there." }, ctx);
			return [made, await workers.read({ key: "far", waitSeconds: 60 }, ctx)];
		}, context);
		assert.equal(made!.kind, "started", JSON.stringify(made));
		assert.equal(read!.kind, "read", JSON.stringify(read));
		if (read!.kind !== "read") return;
		assert.deepEqual([read!.worker.machine, read!.state, read!.amiss], [machine, "idle", ""]);
		assert.equal(git(read!.worker.path, "show", "HEAD:marker"), `${ssh.home}\n${read!.worker.path}`);
		assert.deepEqual(mainState(w.at.shop), main);
	});

	it("an orchestrator moved to another machine is none any more; a worker moved to one gets no worktree there", async () => {
		const machine = await hostAs("Another");
		const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
		const provider = await testModelProvider(w.t, { workspace: pi, by: w.owner, name: "Unasked" }, context);
		const model = { provider, model: "faux-1", thinking: "off" } as ModelChoice;
		const shop = join(w.at.dir, "machines");
		git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
		const h = await w.session(shop);
		await w.moveTo(await w.project("Machines", { on: true, folder: shop, model }), h);
		const setRole = () =>
			w.as(async (ctx) => (await ctx.get(SessionWorkers, { session: h.session })).setRole({ on: true }, ctx));
		assert.equal((await setRole()).kind, "on");
		const start = () =>
			h.host.root(async (ctx) => {
				const workers = await ctx.get(SessionWorkers, { session: h.session });
				return workers.start({ key: "a", name: "A", task: "Work." }, ctx);
			}, context);
		// A file where the worktrees' folder goes: git can't make it.
		await writeFile(`${shop}.worktrees`, "in the way");
		const why = (answer: Awaited<ReturnType<typeof start>>) => (answer.kind === "refused" ? answer.why : answer.kind);
		assert.match(why(await start()), /has no worktree/);
		await rm(`${shop}.worktrees`);
		const [row] = await w.t.host.root(
			async (ctx) => (await ctx.get(WorkersStore, {})).rows({ orchestrator: h.session }, ctx),
			context,
		);
		const there = { machine, folder: shop } as unknown as Location;
		await moveSession(w.t.host, row!.session as SessionId, there, context);
		assert.match(why(await start()), /it works on another machine now/);
		assert.equal(git(shop, "worktree", "list").split("\n").length, 1);
		await moveSession(w.t.host, h.session, there, context);
		assert.match(why(await start()), /works on another machine now, or on none, so its role ended/);
		assert.equal((await setRole()).kind, "on");
		assert.match(why(await start()), /an earlier role/);
	});

	it("makes and verifies the worktree on the host; a lost host blocks", async () => {
		const main = mainState(w.at.shop);
		const thing = await hostAs("Far");
		const h = await w.session(w.at.shop, thing);
		assertBlocked(await call(h, "bash", { command: "echo x > marker" }), /not a worktree made/);
		const folder = madeAt(await create(w, h.session));
		const ran = await call(h, "bash", { command: 'pwd -P; echo "$HOME"; echo "$SSH_CONNECTION"; echo far > marker' });
		assert.equal(ran.isError, false, ran.text);
		assert.match(ran.text, new RegExp(`${folder}\\n${ssh.home}\\n127\\.0\\.0\\.1 `), "in a shell of the host's");
		assert.equal((await readFile(join(folder, "marker"), "utf8")).trim(), "far");
		assert.equal((await call(h, "write", { path: "written", content: "far" })).isError, false);

		const other = await w.session(w.at.shop, thing);
		// The machine twice: as This device and over SSH. A branch is one session's all the same.
		git(w.at.shop, "branch", "feature/both", "main");
		const [near, far] = [await w.session(), await w.session(w.at.shop, thing)];
		const both = await Promise.all([near, far].map((each) => attach(w, each.session, "feature/both")));
		assert.deepEqual(both.map(({ kind }) => kind).sort(), ["made", "refused"], JSON.stringify(both));
		const [mine, others] = both[0]!.kind === "made" ? [near, far] : [far, near];
		const its = madeAt(both.find(({ kind }) => kind === "made")!);
		assert.match((await call(mine, "bash", { command: "pwd -P" })).text, new RegExp(its));
		const again = await attach(w, others.session, "feature/both");
		assert.equal(again.kind === "refused" && again.reason, "checkedOut", JSON.stringify(again));

		await ssh.cut();
		for (const [tool, args] of [
			["bash", { command: "echo x > lost" }],
			["write", { path: "lost", content: "x" }],
		] as const) {
			assertBlocked(await call(h, tool, args), /can't be (read|used)/);
		}
		const refused = await create(w, other.session);
		assert.equal(refused.kind === "refused" && refused.reason, "unreachable", JSON.stringify(refused));
		assert.equal(existsSync(join(folder, "lost")), false);

		await ssh.start();
		let back = await call(h, "bash", { command: "cat marker" });
		// The machine is tried anew a moment later: until then calls stay blocked.
		for (let tries = 0; back.isError && tries < 40; tries++) {
			assertBlocked(back, /./);
			await new Promise((next) => setTimeout(next, 250));
			back = await call(h, "bash", { command: "cat marker" });
		}
		assert.match(back.text, /far/);
		assert.deepEqual(mainState(w.at.shop), main);
	});
});
