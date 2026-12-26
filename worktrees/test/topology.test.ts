// The place switch where people put it: Pi's own off or on, and a project's own over it (Override here), one project in
// another, and Disable here. On a real server, with sessions in real projects, what decides is the switch nearest the
// session; read from the tools' real folder, not from the plugin.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { mainState } from "./repositories.ts";
import { assertBlocked, call, calls, create, madeAt, type World, world } from "./world.ts";

let w: World;
let main: readonly string[];
before(async () => {
	w = await world();
	main = mainState(w.at.shop);
});
after(() => w?.close());
afterEach(() => assert.deepEqual(mainState(w.at.shop), main, "the main checkout is untouched"));

type Session = Awaited<ReturnType<World["session"]>>;

/** The real folder a command of `h`'s runs in. */
async function cwd(h: Session): Promise<string> {
	const ran = await call(h, "bash", { command: "pwd -P" });
	assert.equal(ran.isError, false, ran.text);
	return ran.text.trim().split("\n").at(-1)!;
}

/** That nothing `h`'s agents call changes the main checkout. */
async function blocked(h: Session, why: RegExp): Promise<void> {
	for (const result of await calls(h, [
		["bash", { command: "echo x > marker" }],
		["write", { path: "marker", content: "x" }],
		["edit", { path: "readme", edits: [{ oldText: "readme", newText: "x" }] }],
	]))
		assertBlocked(result, why);
	assert.equal(existsSync(join(w.at.shop, "marker")), false);
}

describe("Pi's switch off", () => {
	before(() => w.need(false));

	it("and a project's on: only its sessions are held, and work in their own worktree", async () => {
		const project = await w.project("Needs it", { on: true });
		const [held, free] = [await w.session(), await w.session()];
		await w.moveTo(project, held);
		await blocked(held, /not a worktree made for this session/);
		assert.equal(await cwd(free), w.at.shop, "a session outside the project is as it was");
		const folder = madeAt(await create(w, held.session));
		assert.equal(await cwd(held), folder);
		assert.notEqual(folder, w.at.shop);
	});

	it("and one project in another: the inner one's decides, both ways", async () => {
		const outerOn = await w.project("Outer on", { on: true });
		const innerOff = await w.project("Inner off", { on: false, below: outerOn });
		const outerOff = await w.project("Outer off", { on: false });
		const innerOn = await w.project("Inner on", { on: true, below: outerOff });
		const [free, held] = [await w.session(), await w.session()];
		await w.moveTo(innerOff, free);
		await w.moveTo(innerOn, held);
		assert.equal(await cwd(free), w.at.shop);
		await blocked(held, /not a worktree made for this session/);
	});

	it("and disabled at a project: its agents can't read it, so everything is blocked", async () => {
		const project = await w.project("Disabled", { on: undefined });
		const h = await w.session();
		assert.equal(await cwd(h), w.at.shop);
		await w.moveTo(project, h);
		await blocked(h, /switch of this place can't be read/);
	});
});

describe("Pi's switch on", () => {
	before(() => w.need(true));

	it("and a project's off: its sessions work where they are, the others are held", async () => {
		const project = await w.project("Needs none", { on: false });
		const [free, held] = [await w.session(), await w.session()];
		await w.moveTo(project, free);
		assert.equal(await cwd(free), w.at.shop);
		await blocked(held, /not a worktree made for this session/);
	});
});
