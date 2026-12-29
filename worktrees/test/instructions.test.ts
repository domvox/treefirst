// What a worker is told: on a real server, its orchestrator's session and it get the same instruction files, compared in
// the requests their models really got; and a file only the main checkout has starts no worker, says which file it is
// and never what is in it. What stands in the way is then settled as the refusal says, and the same task starts.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, type SessionId, ThingsList, until } from "@earendil-works/pi-roam/v1";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { CompatibleKind } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { type TestHarness, within } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";
import { branchOf, slugOf } from "../names.ts";
import { moveSession } from "../session.ts";
import { WorktreeStore } from "../store.ts";
import { WorkersStore } from "../workers-store.ts";
import { claimOf } from "../worktree-git.ts";
import { orchestration, refused, started } from "./orchestration.ts";
import { breakIn, git } from "./repositories.ts";
import { type Asked, askedIn, standIn } from "./stand-in.ts";
import { type Placed, type World, world } from "./world.ts";

let w: World;
let model: ModelChoice;
let models: Awaited<ReturnType<typeof standIn>>;
/** This test's own home: `~/.config/pi/AGENTS.md` of whoever runs it would reach the sessions here and their workers. */
let home: string;
const HOME = process.env.HOME;
before(async () => {
	home = await realpath(await mkdtemp(join(tmpdir(), "worktrees-home-")));
	process.env.HOME = home;
	models = await standIn();
	w = await world({ dataDir: models.dataDir, prompt: true });
	const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
	const provider = await w.as(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: pi, kind: CompatibleKind.name, from: "" });
		const { rows } = await until(list.list, (each) => each.rows.length > 0, within("the stand-in", ctx));
		return idOf(CompatibleKind, rows[0]!)!;
	});
	model = { provider, model: "stand-in", thinking: "off" } as unknown as ModelChoice;
});
after(async () => {
	await w?.close();
	models?.close();
	if (HOME === undefined) delete process.env.HOME;
	else process.env.HOME = HOME;
	await rm(home, { recursive: true, force: true });
});
afterEach(() => assert.deepEqual(w.t.errors, []));

const o = orchestration(() => w);

/** No refusal may hold this: every file here has it. */
const TEXT = "RULE-TEXT";

type Case = { readonly shop: string; readonly place: Placed; readonly h: TestHarness };

/**
 * A repository of its own with a pushed `AGENTS.md`, rules above it too, and an orchestrator in it, or in `folder`; or in
 * a worktree of a person's, `apart`, in a folder of its own.
 */
async function shopOf(name: string, folder = "", apart = ""): Promise<Case> {
	const dir = join(w.at.dir, name);
	await mkdir(dir);
	const [origin, shop] = [join(dir, "origin.git"), join(dir, "shop")];
	git(dir, "clone", "--quiet", "--bare", w.at.origin, origin);
	git(dir, "clone", "--quiet", origin, shop);
	await writeFile(join(dir, "AGENTS.md"), `${TEXT} above\n`);
	await writeFile(join(shop, "AGENTS.md"), `${TEXT} tracked\n`);
	push(shop, "AGENTS.md");
	const place = await o.project(name, model, { folder: shop });
	if (apart === "") return { shop, place, h: await o.orchestrator(place, join(shop, folder)) };
	const own = join(w.at.dir, `${name}-${apart}`, apart);
	git(shop, "worktree", "add", "--quiet", "--detach", own, "main");
	return { shop, place, h: await o.orchestrator(place, own) };
}

function push(shop: string, ...files: readonly string[]): void {
	git(shop, "add", ...files);
	git(shop, "commit", "--quiet", "-m", "Rules");
	git(shop, "push", "--quiet", "origin", "main");
}

const trees = (shop: string) => git(shop, "worktree", "list").split("\n").length;

/** What the orchestrator's own model gets now. */
async function askedOf(h: TestHarness): Promise<Asked> {
	let asked: Asked | undefined;
	h.respond([
		(transcript) => {
			asked = askedIn(everyText(transcript));
			return fauxAssistantMessage([fauxText("ok")]);
		},
	]);
	await h.ask("Go.", context);
	return asked!;
}

/** Every string in `value`, a line each. */
function everyText(value: unknown): string {
	if (typeof value === "string") return value;
	if (typeof value !== "object" || value === null) return "";
	return Object.values(value).map(everyText).join("\n");
}

/** Starts `key`; its worker did its task, and was told what its orchestrator is, file by file. */
async function same({ shop, h }: Case, key: string): Promise<{ readonly main: Asked; readonly worker: Asked }> {
	const { path } = started(await o.start(h, key));
	const done = await o.read(h, key);
	assert.equal(done.kind === "read" && done.commits.endsWith(" Marker"), true, JSON.stringify(done));
	const worker = models.asked.findLast(({ files }) => files.some(([file]) => file.startsWith(`${path}/`)))!;
	const main = await askedOf(h);
	const from = (top: string, { files }: Asked) => files.map(([file, hash]) => [file.replace(`${top}/`, "./"), hash]);
	assert.ok(main.files.length >= 1, "its own file at least");
	assert.deepEqual(from(path, worker), from(shop, main));
	return { main, worker };
}

/** That `key` is refused for `why`, says nothing of what a file holds, and made no worktree. */
async function unlike({ shop, h }: Case, key: string, why: RegExp, before = 1): Promise<void> {
	const answer = await o.start(h, key);
	refused(answer, why);
	refused(answer, /not get the same instructions/);
	assert.equal(JSON.stringify(answer).includes(TEXT), false);
	assert.equal(trees(shop), before);
	const rows = await o.rowsOf(h);
	assert.equal(
		rows.some((row) => row.started),
		false,
	);
}

describe("a worker is told what its orchestrator is", { concurrency: false }, () => {
	it("files above the repository and pushed ones; one ignored is refused until it is in the project's Instructions", async () => {
		const at = await shopOf("ignored");
		assert.equal((await same(at, "a")).main.files.length, 2, "the file above the repository, and its own");
		const local = join(at.shop, "AGENTS.override.md");
		await writeFile(join(at.shop, ".git", "info", "exclude"), "AGENTS.override.md\n");
		await writeFile(local, `${TEXT} override\n`);
		assert.equal(git(at.shop, "status", "--porcelain"), "");
		refused(await o.start(at.h, "b"), /shop\/AGENTS\.override\.md is not in git/);
		assert.equal(existsSync(local), true);
		assert.equal((await o.rowsOf(at.h)).length, 1, "not even a session");
		await rm(local);
		await w.t.host.root(async (ctx) => {
			const by = { kind: "person", person: w.owner.person } as const;
			const input = { text: `${TEXT} in Pi` };
			const things = await ctx.get(Things, {});
			await makeThing(
				things,
				InstructionsKind,
				{ workspace: at.place.workspace, name: "Rules", input, by } as never,
				ctx,
			);
		}, context);
		const { main, worker } = await same(at, "b");
		for (const each of [main, worker]) assert.equal(each.text.includes(`${TEXT} in Pi`), true);
	});

	it("not with a CLAUDE.local.md, which no agent here reads", async () => {
		const at = await shopOf("local");
		await writeFile(join(at.shop, "CLAUDE.local.md"), TEXT);
		assert.equal((await askedOf(at.h)).text.includes("CLAUDE.local.md"), false);
		await unlike(at, "a", /shop\/CLAUDE\.local\.md is read by no agent here/);
		await rm(join(at.shop, "CLAUDE.local.md"));
		await same(at, "a");
	});

	it("not with a change that is not on origin's default branch: not committed, then not pushed", async () => {
		const at = await shopOf("changed");
		await writeFile(join(at.shop, "AGENTS.md"), `${TEXT} changed\n`);
		await unlike(at, "a", /shop\/AGENTS\.md is not as in origin\/main/);
		git(at.shop, "commit", "--quiet", "--all", "-m", "Change the rules");
		await unlike(at, "a", /shop\/AGENTS\.md is not as in origin\/main/);
		assert.equal((await o.rowsOf(at.h)).length, 1, "one session, asked again");
		git(at.shop, "push", "--quiet", "origin", "main");
		await same(at, "a");
	});

	it("not with rules of a folder below the top, nor with some beside the worktrees", async () => {
		const at = await shopOf("placed", "app");
		await writeFile(join(at.shop, "app", "CLAUDE.md"), TEXT);
		push(at.shop, "app/CLAUDE.md");
		await unlike(at, "a", /app\/CLAUDE\.md is below the repository's top folder/);
		git(at.shop, "rm", "--quiet", "app/CLAUDE.md");
		git(at.shop, "commit", "--quiet", "-m", "Without them");
		git(at.shop, "push", "--quiet", "origin", "main");
		await mkdir(`${at.shop}.worktrees`);
		await writeFile(join(`${at.shop}.worktrees`, "AGENTS.md"), TEXT);
		await unlike(at, "a", /shop\.worktrees\/AGENTS\.md would reach workers only/);
		await rm(join(`${at.shop}.worktrees`, "AGENTS.md"));
		await same(at, "a");
	});

	it("nothing is sent when the files differ and git says they don't", async () => {
		const at = await shopOf("hidden");
		git(at.shop, "update-index", "--skip-worktree", "AGENTS.md");
		await writeFile(join(at.shop, "AGENTS.md"), `${TEXT} hidden\n`);
		const before = models.asked.length;
		const answer = await o.start(at.h, "a");
		refused(answer, /shop\/AGENTS\.md reads otherwise in .*shop\.worktrees\//);
		assert.equal(JSON.stringify(answer).includes(TEXT), false);
		const [row] = await o.rowsOf(at.h);
		assert.deepEqual([row!.started, models.asked.length], [false, before]);
	});

	it("not when rules above the orchestrator's own worktree, elsewhere, are not above its worker", async () => {
		const at = await shopOf("apart", "", "orch");
		const above = join(w.at.dir, "apart-orch", "AGENTS.md");
		await unlike(at, "a", /apart\/AGENTS\.md does not reach both/, 2);
		await rm(join(w.at.dir, "apart", "AGENTS.md"));
		await writeFile(above, TEXT);
		await unlike(at, "a", /apart-orch\/AGENTS\.md does not reach both/, 2);
		await rm(above);
		await same({ ...at, shop: join(w.at.dir, "apart-orch", "orch") }, "a");
	});

	it("not one that a person moved below its worktree's top before it got its task", async () => {
		const at = await shopOf("below");
		await writeFile(join(at.shop, "app", "AGENTS.md"), `${TEXT} app\n`);
		push(at.shop, "app/AGENTS.md");
		git(at.shop, "update-index", "--skip-worktree", "AGENTS.md");
		await writeFile(join(at.shop, "AGENTS.md"), `${TEXT} hidden\n`);
		refused(await o.start(at.h, "a"), /reads otherwise/);
		await writeFile(join(at.shop, "AGENTS.md"), `${TEXT} tracked\n`);
		const [row] = await o.rowsOf(at.h);
		const moved = (folder: string) =>
			moveSession(w.t.host, row!.session as SessionId, { machine: w.machine, folder } as Location, context);
		await moved(join(row!.path, "app"));
		const before = models.asked.length;
		refused(await o.start(at.h, "a"), /the worker of a works in .*\/app, not at the top of its worktree/);
		assert.equal(models.asked.length, before);
		await moved(row!.path);
		await same(at, "a");
	});

	it("not with a CLAUDE.local.md that only the worker would have, nor with a file neither can read", async () => {
		const at = await shopOf("theirs");
		const other = join(w.at.dir, "theirs", "other");
		git(w.at.dir, "clone", "--quiet", join(w.at.dir, "theirs", "origin.git"), other);
		await writeFile(join(other, "CLAUDE.local.md"), TEXT);
		push(other, "CLAUDE.local.md");
		await unlike(at, "a", /shop\/CLAUDE\.local\.md is not as in origin\/main/);
		git(other, "rm", "--quiet", "CLAUDE.local.md");
		await symlink("app", join(other, "CLAUDE.md"));
		git(other, "add", "CLAUDE.md");
		git(other, "commit", "--quiet", "-m", "A link to a folder");
		git(other, "push", "--quiet", "origin", "main");
		git(at.shop, "pull", "--quiet");
		refused(await o.start(at.h, "a"), /CLAUDE\.md can't be read/);
		assert.equal((await o.rowsOf(at.h))[0]!.started, false);
	});

	it("not with a CLAUDE.local.md beside the worktrees, above every worker", async () => {
		const at = await shopOf("sibling");
		const beside = join(`${at.shop}.worktrees`, "CLAUDE.local.md");
		await mkdir(`${at.shop}.worktrees`);
		await writeFile(beside, TEXT);
		await unlike(at, "a", /shop\.worktrees\/CLAUDE\.local\.md is read by no agent/);
		await rm(beside);
		await same(at, "a");
	});

	it("not one whose worktree an earlier version made elsewhere, through a link, with other rules above it", async () => {
		const at = await shopOf("moved");
		const trees = join(w.at.dir, "moved-elsewhere", "trees");
		await mkdir(trees, { recursive: true });
		await symlink(trees, `${at.shop}.worktrees`);
		// Its session is made, no worktree.
		refused(await o.start(at.h, "a"), /never elsewhere instead/);
		const [row] = await o.rowsOf(at.h);
		const session = row!.session as SessionId;
		const [path, branch] = [join(trees, slugOf(session)), branchOf(slugOf(session))];
		const rest = { base: "origin/main", note: "", made: true, newBranch: true, place: "" };
		await w.t.host.root(async (ctx) => {
			const store = await ctx.get(WorktreeStore, {});
			const making = { session, machine: w.machine, repository: at.shop, path, branch, ...rest };
			const worktree = await store.add(making, ctx);
			const claim = ["--lock", "--reason", claimOf(worktree)];
			git(at.shop, "worktree", "add", "--quiet", ...claim, "-b", branch, path, "origin/main");
			await store.finish({ worktree }, ctx);
		}, context);
		await rm(join(w.at.dir, "moved", "AGENTS.md"));
		const asked = models.asked.length;
		for (const name of ["AGENTS.md", "CLAUDE.local.md"]) {
			await writeFile(join(w.at.dir, "moved-elsewhere", name), TEXT);
			const answer = await o.start(at.h, "a");
			refused(answer, new RegExp(`moved-elsewhere/${name.replaceAll(".", "\\.")} `));
			assert.equal(JSON.stringify(answer).includes(TEXT), false);
			await rm(join(w.at.dir, "moved-elsewhere", name));
		}
		assert.equal(models.asked.length, asked);
		assert.equal(started(await o.start(at.h, "a")).path, path, "it stays its session's");
		await o.read(at.h, "a");
	});

	it("a refusal never repeats what git or its filters print", async () => {
		const at = await shopOf("canary");
		const filter = async (which: "clean" | "smudge") => {
			git(at.shop, "config", "--remove-section", "filter.leak");
			git(at.shop, "config", `filter.leak.${which}`, `echo '${TEXT} canary' >&2; exit 1`);
			git(at.shop, "config", "filter.leak.required", "true");
		};
		git(at.shop, "config", "filter.leak.required", "true");
		await writeFile(join(at.shop, ".git", "info", "attributes"), "AGENTS.md filter=leak\n");
		await filter("clean");
		// The same text, newer than git's index: git has to read it.
		await utimes(join(at.shop, "AGENTS.md"), new Date(), new Date(Date.now() + 5000));
		await unlike(at, "a", /shop can't be compared by git/);
		await filter("smudge");
		git(at.shop, "update-index", "--assume-unchanged", "AGENTS.md");
		const answer = await o.start(at.h, "a");
		refused(answer, /has no worktree: git failed\./);
		assert.equal(JSON.stringify(answer).includes(TEXT), false, JSON.stringify(answer));
	});

	it("nor does one of a worktree made before that git fails in", async () => {
		const at = await shopOf("broken");
		git(at.shop, "update-index", "--skip-worktree", "AGENTS.md");
		await writeFile(join(at.shop, "AGENTS.md"), "hidden\n");
		refused(await o.start(at.h, "a"), /reads otherwise/);
		await writeFile(join(at.shop, "AGENTS.md"), `${TEXT} tracked\n`);
		const [row] = await o.rowsOf(at.h);
		// As a start cut off right after git made it: back in the main checkout, and the worker's row knows no worktree.
		const back = { machine: w.machine, folder: at.shop } as unknown as Location;
		await moveSession(w.t.host, row!.session as SessionId, back, context);
		await w.t.host.root(async (ctx) => {
			const none = { worktree: "", path: "", branch: "", started: false };
			await (await ctx.get(WorkersStore, {})).update({ worker: row!.worker, session: row!.session, ...none }, ctx);
		}, context);
		breakIn(at.shop, row!.path, TEXT);
		const answer = await o.start(at.h, "a");
		refused(answer, /is in no git worktree/);
		assert.equal(JSON.stringify(answer).includes(TEXT), false, JSON.stringify(answer));
	});
});
