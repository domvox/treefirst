// The module on a real Pi Roam server with real session workers, real tools and real git (`world.ts`), the place switch
// on: sessions side by side, an existing session, a failed make, a duplicate, a move, a restart, a tree gone, a
// subagent, code mode, and who may make one. After every case the main checkout is as it was.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, editor, until, viewer } from "@earendil-works/pi-roam/v1";
import { person, within } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { SessionWorktree } from "../contract.ts";
import { breakIn, git, mainState } from "./repositories.ts";
import { assertBlocked, attach, call, calls, create, madeAt, move, type World, world } from "./world.ts";

let w: World;
let main: readonly string[];
let README: string;
before(async () => {
	w = await world();
	main = mainState(w.at.shop);
	README = (await readFile(join(w.at.shop, "readme"), "utf8")).trim();
});
after(() => w?.close());
afterEach(() => {
	assert.deepEqual(mainState(w.at.shop), main, "the main checkout is untouched");
	assert.deepEqual(w.t.errors, []);
});

const trees = (repository = w.at.shop) => git(repository, "worktree", "list").split("\n").length;
const last = (text: string) => text.trim().split("\n").at(-1);

describe("two sessions at once", () => {
	it("get a worktree and a branch each, and write only there", async () => {
		const [a, b] = await Promise.all([w.session(), w.session()]);
		const [atA, atB] = (await Promise.all([create(w, a.session), create(w, b.session)])).map(madeAt) as [
			string,
			string,
		];
		assert.notEqual(atA, atB);
		const work = (name: string) =>
			[
				["bash", { command: `echo ${name} > marker && pwd -P && git branch --show-current` }],
				["write", { path: "app/written", content: name }],
				["edit", { path: "readme", edits: [{ oldText: README, newText: name }] }],
			] as const;
		const [didA, didB] = await Promise.all([calls(a, work("one")), calls(b, work("two"))]);
		for (const [did, folder, name] of [
			[didA, atA, "one"],
			[didB, atB, "two"],
		] as const) {
			for (const result of did) assert.equal(result.isError, false, result.text);
			assert.match(did[0]!.text, new RegExp(`${folder}\\npi/`), "the shell's real folder");
			for (const file of ["marker", "app/written"])
				assert.equal((await readFile(join(folder, file), "utf8")).trim(), name);
			assert.match(await readFile(join(folder, "readme"), "utf8"), new RegExp(name));
		}
		assert.notEqual(git(atA, "branch", "--show-current"), git(atB, "branch", "--show-current"));
		assert.deepEqual([...a.errors, ...b.errors], []);
	});
});

describe("a session in the main checkout", () => {
	it("may read; nothing that changes runs, called by the model or by a script", async () => {
		const h = await w.session();
		const [read, bash, write, edit] = await calls(h, [
			["read", { path: "readme" }],
			["bash", { command: "echo x > marker" }],
			["write", { path: join(w.at.shop, "marker"), content: "x" }],
			["edit", { path: "readme", edits: [{ oldText: README, newText: "x" }] }],
		]);
		assert.equal(read!.isError, false, read!.text);
		for (const result of [bash!, write!, edit!]) assertBlocked(result, /is not a worktree made for this session/);
		const script = await call(h, "codemode", {
			code: `const said = [];
for (const go of [() => tools.bash({ command: "echo x > marker" }), () => tools.write({ path: "marker", content: "x" }),
	() => tools.pi__terminals__tools__open({ command: "echo x > marker" })])
	said.push(await go().then(() => "RAN", (error) => String(error)));
return said.join("\\n");`,
		});
		assert.equal(script.text.match(/nothing was run/g)?.length, 3, script.text);
		assert.match(script.text, /terminals__tools__open can't be held to a worktree/);
		assert.doesNotMatch(script.text, /RAN/);
	});

	it("goes on once a person made its worktree; asking again makes no other", async () => {
		const h = await w.session(join(w.at.shop, "app"));
		assertBlocked(await call(h, "bash", { command: "echo x > marker" }), /not a worktree made/);
		const before = trees();
		const all = await Promise.all([create(w, h.session), create(w, h.session)]);
		const folder = madeAt(all[0]!);
		assert.equal(madeAt(all[1]!), folder);
		assert.equal(madeAt(await create(w, h.session)), folder);
		assert.equal(trees(), before + 1);
		assert.equal(last((await call(h, "bash", { command: "pwd -P" })).text), folder);
		assert.match(folder, /\/app$/);
	});

	it("goes on once a person attached a branch; never the default one", async () => {
		const h = await w.session();
		git(w.at.shop, "branch", "feature/cart", "main");
		const answer = await attach(w, h.session, "main");
		assert.deepEqual(answer, { kind: "refused", reason: "defaultBranch", detail: "main" });
		madeAt(await attach(w, h.session, "feature/cart"));
		assert.equal(last((await call(h, "bash", { command: "git branch --show-current" })).text), "feature/cart");
	});
});

describe("a make that fails", () => {
	it("leaves the session where it is, blocked; the next one makes one worktree", async () => {
		const other = join(w.at.dir, "other");
		git(w.at.dir, "clone", "--quiet", w.at.origin, other);
		const before = mainState(other);
		// A file where the worktrees' folder goes: git can't make it.
		await writeFile(`${other}.worktrees`, "in the way");
		const h = await w.session(other);
		assert.equal((await create(w, h.session)).kind, "refused");
		assertBlocked(await call(h, "bash", { command: "pwd; echo x > marker" }), /not a worktree made/);
		assert.deepEqual([mainState(other), trees(other)], [before, 1]);
		await rename(`${other}.worktrees`, `${other}.was`);
		const folder = madeAt(await create(w, h.session));
		assert.equal(last((await call(h, "bash", { command: "pwd -P" })).text), folder);
		assert.deepEqual([mainState(other), trees(other)], [before, 2]);
	});
});

describe("a session in another's worktree", () => {
	it("as a duplicate starts, is blocked there, and gets one of its own", async () => {
		const first = await w.session();
		const folder = madeAt(await create(w, first.session));
		const copy = await w.session(folder);
		assertBlocked(await call(copy, "bash", { command: "echo x > marker" }), /not a worktree made for this session/);
		assertBlocked(await call(copy, "write", { path: "marker", content: "x" }), /not a worktree made/);
		const own = madeAt(await create(w, copy.session));
		assert.notEqual(own, folder);
		await call(copy, "bash", { command: "echo copy > marker" });
		assert.deepEqual([existsSync(join(own, "marker")), existsSync(join(folder, "marker"))], [true, false]);
	});
});

describe("a worktree changed under the session", () => {
	it("is asked of git at each call: moved to main, on another branch", async () => {
		const h = await w.session();
		const folder = madeAt(await create(w, h.session));
		assert.equal((await call(h, "bash", { command: "true" })).isError, false);
		await move(w, h, w.at.shop);
		assertBlocked(await call(h, "bash", { command: "echo x > marker" }), /not a worktree made/);
		assert.equal(madeAt(await create(w, h.session)), folder, "back to its own");
		git(folder, "checkout", "--quiet", "--detach");
		assertBlocked(await call(h, "bash", { command: "echo x > marker" }), /on no branch/);
	});

	it("git fails in: a block doesn't repeat what git prints, the pane does", async () => {
		const shop = join(w.at.dir, "broken");
		git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
		const h = await w.session(shop);
		const folder = madeAt(await create(w, h.session));
		breakIn(shop, folder, "CANARY");
		const result = await call(h, "bash", { command: "echo x > marker" });
		assertBlocked(result, /is in no git worktree/);
		assert.doesNotMatch(result.text, /CANARY/);
		const at = { machine: w.machine, folder };
		const seen = await w.as(async (ctx) =>
			(await ctx.get(SessionWorktree, { session: h.session })).amiss({ at }, ctx),
		);
		assert.match(seen, /is in no git worktree .*CANARY/);
	});

	it("works on a disk that takes one spelling of a folder for another, made again after it was removed too", async (t) => {
		const shop = join(w.at.dir, "case");
		git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
		if (!existsSync(join(w.at.dir, "CASE"))) return t.skip("this disk tells them apart");
		const h = await w.session(shop);
		const at = (folder: string) => ({ machine: w.machine, folder });
		const holds = async (folder: string) => {
			const seen = await w.as(async (ctx) => {
				const mine = await ctx.get(SessionWorktree, { session: h.session });
				const rows = (await until(mine.worktrees, () => true, within("the worktrees", ctx))).rows.map(
					({ path }) => path,
				);
				return {
					own: (await mine.own({ at: at(folder) }, ctx))?.path,
					amiss: await mine.amiss({ at: at(folder) }, ctx),
					rows,
				};
			});
			assert.deepEqual(seen, { own: folder, amiss: "", rows: [folder] });
			const wrote = await call(h, "bash", { command: "echo x > marker && pwd -P" });
			assert.equal(wrote.isError, false, wrote.text);
			assert.match(wrote.text, new RegExp(folder));
		};
		const remove = (folder: string) => {
			const listed = folder.replace("CASE.worktrees", "case.worktrees");
			git(shop, "worktree", "unlock", listed);
			git(shop, "worktree", "remove", "--force", listed);
		};
		// Git makes the folder as the plugin asks; then it is renamed on disk.
		const first = madeAt(await create(w, h.session));
		assert.match(first, /\/case\.worktrees\//);
		await holds(first);
		remove(first);
		await rename(join(w.at.dir, "case.worktrees"), join(w.at.dir, "CASE.worktrees"));
		const second = madeAt(await create(w, h.session));
		assert.match(second, /\/CASE\.worktrees\//, "as the disk has it");
		await holds(second);
		remove(second);
		assert.equal(madeAt(await create(w, h.session)), second);
		await holds(second);
	});

	it("tells an agent that asks the server itself nothing git printed", async () => {
		const shop = join(w.at.dir, "asked");
		git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
		git(shop, "remote", "set-url", "origin", "/CANARY");
		const h = await w.session(shop);
		const folder = madeAt(await create(w, h.session));
		const at = { machine: w.machine, folder };
		const ask = async (ctx: Parameters<Parameters<typeof w.as>[0]>[0]) => {
			const mine = await ctx.get(SessionWorktree, { session: h.session });
			const rows = await until(mine.worktrees, (each) => each.rows.length > 0, within("the worktrees", ctx));
			return JSON.stringify([await mine.own({ at }, ctx), await mine.where({ at }, ctx), rows.rows]);
		};
		const agent = await h.host.root(ask, context);
		assert.equal(agent.split("origin could not be read").length, 4, agent);
		assert.doesNotMatch(agent, /CANARY/);
		assert.equal((await w.as(ask)).split("CANARY").length, 4);
		git(shop, "config", "core.repositoryformatversion", "CANARY");
		const where = async (ctx: Parameters<Parameters<typeof w.as>[0]>[0]) =>
			(await ctx.get(SessionWorktree, { session: h.session })).where({ at }, ctx);
		assert.deepEqual(await h.host.root(where, context), { kind: "failed", detail: "git failed" });
		assert.match(JSON.stringify(await w.as(where)), /"failed".*CANARY/);
	});

	it("tells agents that origin was not read, and only people what git printed", async () => {
		const shop = join(w.at.dir, "offline");
		git(w.at.dir, "clone", "--quiet", w.at.origin, shop);
		git(shop, "remote", "set-url", "origin", "/CANARY");
		const h = await w.session(shop);
		const made = await create(w, h.session);
		assert.match(made.kind === "made" ? made.worktree.note : "", /CANARY/);
		const code = "return JSON.stringify(await tools.domko__worktrees__tools__info({}));";
		const info = await call(h, "codemode", { code });
		assert.equal(info.isError, false, info.text);
		assert.match(info.text, /origin could not be read/);
		git(shop, "config", "core.repositoryformatversion", "CANARY");
		const failed = await call(h, "codemode", { code });
		assert.match(failed.text, /git failed/);
		assert.doesNotMatch(info.text + failed.text, /CANARY/);
	});

	it("blocks once it is gone, after a restart too, and nothing takes its place", async () => {
		const h = await w.session();
		const folder = madeAt(await create(w, h.session));
		await h.restart(context);
		assert.equal(last((await call(h, "bash", { command: "echo kept > marker; pwd -P" })).text), folder, "restored");
		await rename(folder, `${folder}.away`);
		assertBlocked(await call(h, "write", { path: "marker", content: "x" }), /./);
		await h.restart(context);
		for (const [tool, args] of [
			["bash", { command: "echo x > marker" }],
			["write", { path: "marker", content: "x" }],
		] as const)
			assertBlocked(await call(h, tool, args), /./);
		assert.equal(existsSync(folder), false, "not made again by a write");
		assert.deepEqual(await create(w, h.session), { kind: "refused", reason: "gone", detail: folder });
		await rename(`${folder}.away`, folder);
		assert.equal(last((await call(h, "bash", { command: "cat marker" })).text), "kept", "its changes are there");
		await rename(folder, `${folder}.away`);
		git(w.at.shop, "branch", "feature/next", "main");
		const next = madeAt(await attach(w, h.session, "feature/next"));
		assert.equal(last((await call(h, "bash", { command: "pwd -P" })).text), next);
	});
});

describe("a file outside the worktree", () => {
	it("is not written by its full path; a command's own paths are not held (a known limit)", async () => {
		const h = await w.session();
		const folder = madeAt(await create(w, h.session));
		assertBlocked(await call(h, "write", { path: join(w.at.shop, "marker"), content: "x" }), /is outside/);
		assertBlocked(await call(h, "write", { path: "../../shop/marker", content: "x" }), /is outside/);
		const beside = join(w.at.dir, "beside");
		assert.equal((await call(h, "bash", { command: `echo x > '${beside}'` })).isError, false);
		assert.equal(existsSync(beside), true, "no sandbox");
		await rm(beside);
		assert.equal(git(folder, "status", "--porcelain"), "");
	});
});

describe("a subagent", () => {
	/** Has the main agent spawn one that runs `command`, or the script `code`, and waits for what it was told. */
	async function spawned(h: Awaited<ReturnType<World["session"]>>, command: string, code?: string): Promise<string> {
		let heard = "";
		let ran = false;
		let asked = false;
		const step = (request: { readonly messages: readonly unknown[] }) => {
			const text = JSON.stringify(request.messages);
			if (!text.includes("SUBTASK-ONLY") || text.includes("Go and spawn.")) {
				if (asked) return fauxAssistantMessage([fauxText("ok")]);
				asked = true;
				const code = `return await tools.pi__subagents__tools__spawn({ name: "helper", task: "SUBTASK" + "-ONLY" });`;
				return fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
			}
			if (ran) {
				heard = text;
				return fauxAssistantMessage([fauxText("done")]);
			}
			ran = true;
			const asks = code === undefined ? fauxToolCall("bash", { command }) : fauxToolCall("codemode", { code });
			return fauxAssistantMessage([asks], { stopReason: "toolUse" });
		};
		h.respond(Array.from({ length: 12 }, () => step as never));
		await h.ask("Go and spawn.", context);
		for (let tries = 0; heard === "" && tries < 200; tries++) await new Promise((next) => setTimeout(next, 50));
		assert.notEqual(heard, "", `the subagent ran: ${JSON.stringify(h.results())}`);
		return heard;
	}

	it("has none of the orchestrator's tools: only the main conversation does", async () => {
		const h = await w.session();
		const code = `return "the tool is there: " + ("domko__worktrees__workers__start" in tools);`;
		assert.match((await call(h, "codemode", { code })).text, /the tool is there: true/);
		assert.match(await spawned(h, "", code), /the tool is there: false/);
	});

	it("is held as its session's main agent is", async () => {
		const h = await w.session();
		assert.match(await spawned(h, "echo x > marker"), /worktrees: nothing was run/);
		const own = await w.session();
		const folder = madeAt(await create(w, own.session));
		assert.doesNotMatch(await spawned(own, "echo sub > marker"), /nothing was run/);
		assert.equal((await readFile(join(folder, "marker"), "utf8")).trim(), "sub");
	});
});

describe("who makes one", () => {
	let h: Awaited<ReturnType<World["session"]>>;
	beforeEach(async () => {
		h = await w.session();
	});

	it("is a person with Configure; no agent, and no one who may only look", async () => {
		const byAgent = h.host.root(
			async (ctx) => (await ctx.get(SessionWorktree, { session: h.session })).create({}, ctx),
			context,
		);
		await assert.rejects(byAgent, /a person makes/);
		const ask = async (role: typeof editor | typeof viewer) => {
			const who = await person(w.t, { name: `Ann ${role}`, in: [h.workspace], role }, context);
			return w.as(async (ctx) => (await ctx.get(SessionWorktree, { session: h.session })).create({}, ctx), who);
		};
		const before = trees();
		await assert.rejects(ask(viewer));
		assert.equal(trees(), before);
		assert.equal((await ask(editor)).kind, "made");
	});
});
