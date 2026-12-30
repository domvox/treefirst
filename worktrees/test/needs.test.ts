// Whether a worker has the work of another its orchestrator says it needs (`needs` of `read`), on a real server with real
// git: by the exact commits of now, never by files, and never as a reason to hold anything up. Each worker commits one
// file of its own name, so no two ever change the same one. What can't be told is never told as included.

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { type TestHarness, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import type { Need, ReadAnswer, Worker } from "../workers-contract.ts";
import { amid, withGit } from "./between.ts";
import { orchestration, refused, started } from "./orchestration.ts";
import { commit, git, mainState } from "./repositories.ts";
import { call, type Placed, type World, world } from "./world.ts";

let w: World;
let main: readonly string[];
let model: ModelChoice;
const PATH = process.env.PATH;
before(async () => {
	w = await world();
	// Where `between.ts` puts its git.
	await mkdir(join(w.at.dir, "bin"));
	process.env.PATH = `${join(w.at.dir, "bin")}:${PATH}`;
	main = mainState(w.at.shop);
	const command = 'name=$(basename "$PWD") && echo x > "$name" && git add "$name" && git commit --quiet -m "Add own"';
	const script = [`\u0001call bash ${JSON.stringify({ command })}`, "Done."];
	const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
	const provider = await testModelProvider(w.t, { workspace: pi, by: w.owner, script }, context);
	model = { provider, model: "faux-1", thinking: "off" } as ModelChoice;
});
after(async () => {
	process.env.PATH = PATH;
	await w?.close();
});
afterEach(() => {
	assert.deepEqual(mainState(w.at.shop), main, "the main checkout is untouched");
	assert.deepEqual(w.t.errors, []);
});

const o = orchestration(() => w);
const COMPARE = "--no-pager --no-optional-locks merge-base --is-ancestor";

type Pair = { readonly place: Placed; readonly h: TestHarness; readonly api: Worker; readonly page: Worker };
/** An orchestrator whose workers `api` and `page` each committed a file of their own and are done. */
async function pair(name: string): Promise<Pair> {
	const place = await o.project(name, model);
	const h = await o.orchestrator(place);
	const [api, page] = [started(await o.start(h, "api")), started(await o.start(h, "page"))];
	for (const key of ["api", "page"]) await o.read(h, key);
	for (const { path } of [api, page]) assert.equal(git(path, "log", "-1", "--format=%s"), "Add own");
	return { place, h, api, page };
}

const ask = (h: TestHarness, key: string, needs: string[]): Promise<ReadAnswer> =>
	o.agents(h, (workers, ctx) => workers.read({ key, waitSeconds: 0, needs }, ctx));
type Read = Extract<ReadAnswer, { readonly kind: "read" }>;
const readOf = (answer: ReadAnswer): Read => {
	assert.equal(answer.kind, "read", JSON.stringify(answer));
	return answer as Read;
};
/** What is said of `api`, which `page` needs. */
async function need({ h }: Pair): Promise<Need> {
	const { needs } = readOf(await ask(h, "page", ["api"]));
	assert.equal(needs?.length, 1);
	return needs![0]!;
}
const head = ({ path }: Worker) => git(path, "rev-parse", "HEAD");
const merge = ({ api, page }: Pair) => git(page.path, "merge", "--quiet", "--no-edit", api.branch);
/** That `said` tells no commit, and why. */
function unknown(said: Need | undefined, why: RegExp): void {
	assert.deepEqual([said?.state, said?.commit, said?.within], ["notKnown", "", ""], JSON.stringify(said));
	assert.match(said!.why, why);
}

describe("a worker that needs another's work", () => {
	it("lacks it though they share no file, has it once merged, and lacks it again after one more commit", async () => {
		const p = await pair("Exact");
		const { h, api, page } = p;
		assert.notEqual(basename(api.path), basename(page.path), "a file of its own each");
		const said = (state: Need["state"]) => ({ key: "api", state, commit: head(api), within: head(page), why: "" });
		assert.deepEqual(await need(p), said("missing"));
		merge(p);
		assert.deepEqual(await need(p), said("included"));
		// The agent's own tool, end to end.
		const args = JSON.stringify({ key: "page", needs: ["api"] });
		const code = `return JSON.stringify(await tools.domko__worktrees__workers__read(${args}));`;
		const ran = await call(h, "codemode", { code });
		assert.equal(ran.isError, false, ran.text);
		assert.match(ran.text, /"state":"included"/);
		await commit(api.path, "later");
		assert.deepEqual(await need(p), said("missing"), "an earlier commit of it is not the one it is at now");
	});

	it("does not have it by a copy of the change under another commit", async () => {
		const p = await pair("Copied");
		await commit(p.page.path, "first");
		git(p.page.path, "cherry-pick", head(p.api));
		assert.equal((await need(p)).state, "missing");
	});

	it("is told of files the other left uncommitted, and of one that has no commit", async () => {
		const p = await pair("Unfinished");
		merge(p);
		await writeFile(join(p.api.path, "draft"), "x");
		assert.equal((await need(p)).state, "uncommitted");
		await commit(p.api.path, "draft");
		assert.equal((await need(p)).state, "missing");
		// Where it began is in every worker: git alone would call that contained.
		git(p.api.path, "reset", "--quiet", "--hard", "origin/main");
		git(p.page.path, "merge-base", "--is-ancestor", head(p.api), head(p.page));
		assert.equal((await need(p)).state, "empty");
	});

	it("is only told: the read is as without it, and a message goes out all the same", async () => {
		const p = await pair("Advice");
		const plain = readOf(await o.read(p.h, "page", 0));
		assert.equal("needs" in plain, false, "nobody who did not ask gets it");
		const { needs, ...rest } = readOf(await ask(p.h, "page", ["api"]));
		assert.equal(needs?.[0]?.state, "missing");
		assert.deepEqual(rest, plain);
		assert.deepEqual(readOf(await ask(p.h, "page", [])).needs, []);
		assert.equal(readOf(await ask(p.h, "page", ["api", "api"])).needs?.length, 1);
		assert.equal((await o.message(p.h, "page")).kind, "sent");
		await o.read(p.h, "page");
	});
});

describe("what can't be told is not known, never included", () => {
	it("while a merge is under way, in either, or one is on another branch", async () => {
		const p = await pair("Under way");
		const { api, page } = p;
		const begin = (at: Worker, other: Worker) =>
			git(at.path, "merge", "--quiet", "--no-commit", "--no-ff", other.branch);
		for (const [at, other, why] of [
			[api, page, /^a merge is under way in its worktree/],
			[page, api, /^the worker of page: a merge is under way/],
		] as const) {
			begin(at, other);
			unknown(await need(p), why);
			git(at.path, "merge", "--abort");
		}
		merge(p);
		git(api.path, "switch", "--quiet", "-c", "elsewhere");
		unknown(await need(p), /is on elsewhere/);
		git(api.path, "switch", "--quiet", api.branch);
		assert.equal((await need(p)).state, "included");
	});

	it("when git fails to compare them, or one commits meanwhile", async () => {
		const p = await pair("Meanwhile");
		merge(p);
		const failing = `case "$*" in "${COMPARE}"*) exit 128;; esac`;
		unknown((await withGit(w.at.dir, failing, () => need(p))).answer, /git can't compare/);
		for (const at of [p.api, p.page]) {
			const act = () => commit(at.path, `during-${basename(at.path)}`);
			const { answer } = await amid(w.at.dir, "after", COMPARE, act, () => need(p));
			unknown(answer, /moved while they were compared/);
			merge(p);
		}
		assert.equal((await need(p)).state, "included");
	});

	it("once a person archived one of them: nothing of it is told", async () => {
		const p = await pair("Archived");
		merge(p);
		const archive = (worker: Worker) =>
			w.as(async (ctx) => {
				const held = withTicks(await ctx.get(Workspace, { workspace: p.place.workspace }), "move")!;
				await held.archiveWorkspace({ workspace: worker.session as WorkspaceId, archived: true }, ctx);
			});
		await archive(p.api);
		unknown(await need(p), /the worker of api was archived, removed or moved/);
		const own = readOf(await ask(p.h, "api", ["page"]));
		assert.equal(own.state, "gone");
		unknown(own.needs?.[0], /the worker of api was archived, removed or moved/);
	});
});

it("a key that is none of its other workers refuses the read: a slip is no answer", async () => {
	const { h } = await pair("Keys");
	refused(await ask(h, "page", ["api", "ap1"]), /started no worker for ap1/);
	refused(await ask(h, "page", ["page"]), /can't need itself/);
	await o.setRole(h.session, false);
	refused(await ask(h, "page", ["api"]), /not its project's orchestrator/);
});
