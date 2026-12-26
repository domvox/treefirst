// Removing a session's worktree, on a real server with real git, the forge a stand-in: what goes and what stays, every
// reason against it, and that one cut off on the way is never given back by itself.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	viewer,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { person, type TestHarness } from "@earendil-works/pi-roam/v1/testing";
import { SessionWorktree } from "../contract.ts";
import { type RemovalAnswer, type RemovalBlocker, SessionLifecycle } from "../lifecycle-contract.ts";
import { type Around, inspect, takeAway } from "../removal.ts";
import { claimOf } from "../worktree-git.ts";
import { amid, ending, timingOut, withGit } from "./between.ts";
import { type ForgeWorld, forgeWorld } from "./forge-world.ts";
import { commit, git, mainState } from "./repositories.ts";
import { helper } from "./rights.ts";
import { assertBlocked, attach, call, create, madeAt, move, type World, world } from "./world.ts";

let w: World;
let forge: ForgeWorld;
let main: readonly string[];
before(async () => {
	w = await world();
	forge = await forgeWorld(w.at);
	main = mainState(w.at.shop);
});
after(() => w?.close());
beforeEach(() => forge.set({}));

type Lifecycle = Reference<typeof SessionLifecycle>;
const asPerson = <T>(h: TestHarness, act: (held: Lifecycle, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
	w.as(async (ctx) => act(await ctx.get(SessionLifecycle, { session: h.session }), ctx));

/** A session in a worktree of its own, with nothing done there. */
async function fresh() {
	const h = await w.session();
	const folder = madeAt(await create(w, h.session));
	const listed = await asPerson(h, (held, ctx) => held.worktrees({}, ctx));
	const row = listed.find(({ path }) => path === folder)!;
	return { h, folder, worktree: row.worktree, branch: row.branch };
}
type Fresh = Awaited<ReturnType<typeof fresh>>;

const inspected = ({ h, worktree }: Pick<Fresh, "h" | "worktree">) =>
	asPerson(h, (held, ctx) => held.inspect({ worktree }, ctx));
const removed = ({ h, worktree }: Pick<Fresh, "h" | "worktree">, seal: string, ignoredToo = false) =>
	asPerson(h, (held, ctx) => held.remove({ worktree, seal, ignoredToo }, ctx));

async function removable(of: Pick<Fresh, "h" | "worktree">) {
	const answer = await inspected(of);
	assert.equal(answer.kind, "removable", JSON.stringify(answer));
	return answer as Extract<RemovalAnswer, { kind: "removable" }>;
}
async function blocked(of: Pick<Fresh, "h" | "worktree">): Promise<readonly RemovalBlocker["reason"][]> {
	const answer = await inspected(of);
	assert.equal(answer.kind, "blocked", JSON.stringify(answer));
	return (answer as { blockers: RemovalBlocker[] }).blockers.map(({ reason }) => reason);
}
const lockOf = ({ folder, branch }: Fresh) =>
	git(w.at.shop, "worktree", "list", "--porcelain")
		.split("\n\n")
		.find((block) => block.includes(`refs/heads/${branch}`) && block.includes(folder))
		?.split("\n")
		.find((line) => line.startsWith("locked"));
/** That the worktree of `of` is there, with its claim: nothing was taken away. */
const whole = (of: Fresh) => {
	assert.equal(existsSync(join(of.folder, "readme")), true);
	assert.equal(lockOf(of), `locked ${claimOf(of.worktree)}`);
};

describe("removing a worktree", () => {
	it("takes the folder and keeps the branch; its agents are blocked until Create brings it back", async () => {
		const of = await fresh();
		const head = git(of.folder, "rev-parse", "HEAD");
		const { seal, merged, into } = await removable(of);
		assert.deepEqual([merged, into], ["inDefault", "main"]);
		assert.deepEqual(await removed(of, seal), { kind: "removed", branch: of.branch });
		assert.equal(existsSync(of.folder), false);
		assert.equal(git(w.at.shop, "rev-parse", of.branch), head);
		assert.equal(lockOf(of), undefined);
		assertBlocked(await call(of.h, "bash", { command: "echo x > marker" }), /./);
		assert.deepEqual(mainState(w.at.shop), main);
		assert.equal(madeAt(await create(w, of.h.session)), of.folder);
		assert.equal((await call(of.h, "bash", { command: "git branch --show-current" })).text.trim(), of.branch);
	});

	it("goes for merged commits, also squashed by a pull request at that very commit; not for others", async () => {
		const of = await fresh();
		const made = await commit(of.folder, "squashed");
		assert.deepEqual(await blocked(of), ["unmerged"]);
		const pull = {
			number: 4,
			title: "Squashed",
			state: "closed",
			draft: false,
			html_url: "https://github.com/acme/shop/pull/4",
			merged_at: "2026-12-25T10:00:00Z",
			head: { sha: made, ref: of.branch, label: of.branch, repo: { full_name: "acme/shop" } },
			base: { ref: "main", repo: { full_name: "acme/shop" } },
		};
		for (const other of [
			{ ...pull, merged_at: null },
			{ ...pull, head: { ...pull.head, sha: git(w.at.shop, "rev-parse", "main") } },
			{ ...pull, head: { ...pull.head, repo: { full_name: "mallory/shop" } } },
		]) {
			await forge.set({ pulls: [other] });
			assert.deepEqual(await blocked(of), ["unmerged"]);
		}
		await forge.set({ pulls: [pull] });
		const answer = await removable(of);
		assert.deepEqual([answer.merged, answer.into], ["pullRequest", "#4 → main"]);
		assert.equal((await removed(of, answer.seal)).kind, "removed");
		assert.equal(git(w.at.shop, "rev-parse", of.branch), made);
	});

	it("names what git ignores there, and takes it only when told to", async () => {
		const of = await fresh();
		await writeFile(join(w.at.shop, ".git", "info", "exclude"), ".env\nbuild/\nCLAUDE.local.md\n");
		await writeFile(join(of.folder, "CLAUDE.local.md"), "SENTINEL-LOCAL");
		await writeFile(join(of.folder, ".env"), "KEY=1");
		await mkdir(join(of.folder, "build"));
		await writeFile(join(of.folder, "build", "out"), "x");
		const { seal, instructions, ignored, ignoredCount } = await removable(of);
		assert.deepEqual([instructions, ignored, ignoredCount], [["CLAUDE.local.md"], [".env", "build/"], 3]);
		assert.equal((await removed(of, seal)).kind, "changed");
		whole(of);
		assert.equal(
			await readFile(join(of.folder, "CLAUDE.local.md"), "utf8"),
			"SENTINEL-LOCAL",
			"not without its own yes",
		);
		await writeFile(join(of.folder, "build2"), "");
		assert.deepEqual(await blocked(of), ["changes"]);
		await rm(join(of.folder, "build2"));
		assert.equal((await removed(of, seal, true)).kind, "removed");
		await writeFile(join(w.at.shop, ".git", "info", "exclude"), "");
	});

	it("names every file of instructions git ignores there, however many others there are", async () => {
		const of = await fresh();
		const exclude = join(w.at.shop, ".git", "info", "exclude");
		await writeFile(exclude, ".a*\nprivate/\nnode_modules/\nCLAUDE.local.md\n");
		for (let i = 0; i < 60; i++) await writeFile(join(of.folder, `.a${i}`), "");
		for (const folder of ["private/deep", "node_modules/some"])
			await mkdir(join(of.folder, folder), { recursive: true });
		for (const name of ["CLAUDE.local.md", "private/deep/AGENTS.md", "node_modules/some/AGENTS.md"])
			await writeFile(join(of.folder, name), "x");
		const { instructions, ignored, ignoredCount, more, seal } = await removable(of);
		assert.deepEqual(instructions, ["CLAUDE.local.md", "private/deep/AGENTS.md"]);
		assert.deepEqual([ignored.length, more, ignoredCount], [50, 12, 63]);
		await writeFile(join(of.folder, "private/deep/CLAUDE.local.md"), "x");
		assert.equal((await removed(of, seal, true)).kind, "changed", "a new one in a folder ignored as a whole");
		whole(of);
		await writeFile(exclude, "");
	});

	it("works for an archived session's, from another session", async () => {
		const [of, other] = [await fresh(), await w.session()];
		await w.as(async (ctx) => {
			const at = await ctx.get(Workspace, { workspace: of.h.workspace });
			const above = await ctx.get(Workspace, { workspace: at.info.value.parent as WorkspaceId });
			await withTicks(above, "move")!.archiveWorkspace({ workspace: of.h.workspace, archived: true }, ctx);
		});
		const from = { h: other, worktree: of.worktree };
		const listed = await asPerson(other, (held, ctx) => held.worktrees({}, ctx));
		assert.equal(listed.find(({ worktree }) => worktree === of.worktree)?.sessionState, "archived");
		assert.equal((await removed(from, (await removable(from)).seal)).kind, "removed");
		assert.equal(existsSync(of.folder), false);
	});
});

describe("a worktree stays", () => {
	it("with anything not committed, under way, overlooked, or known to it alone", async () => {
		const of = await fresh();
		const { folder } = of;
		const own = git(folder, "rev-parse", "--path-format=absolute", "--git-dir");
		await writeFile(join(folder, "new"), "x");
		assert.deepEqual(await blocked(of), ["changes"]);
		await rm(join(folder, "new"));
		await writeFile(join(own, "MERGE_HEAD"), "");
		assert.ok((await blocked(of)).includes("underWay"));
		await rm(join(own, "MERGE_HEAD"));
		git(folder, "update-index", "--skip-worktree", "readme");
		await writeFile(join(folder, "readme"), "my local change");
		assert.deepEqual(await blocked(of), ["hidden"]);
		git(folder, "update-index", "--no-skip-worktree", "readme");
		git(folder, "checkout", "--quiet", "--", "readme");
		git(folder, "checkout", "--quiet", "--detach");
		await commit(folder, "lone");
		assert.deepEqual(await blocked(of), ["notOurs"], "on no branch now");
		git(folder, "checkout", "--quiet", of.branch);
		assert.deepEqual(await blocked(of), ["onlyHere"]);
		whole(of);
	});

	it("while a program stands in it or another session works in it", async () => {
		const of = await fresh();
		const program = spawn("sleep", ["30"], { cwd: join(of.folder, "app") });
		try {
			await new Promise((next) => program.once("spawn", next));
			assert.deepEqual(await blocked(of), ["process"]);
		} finally {
			program.kill();
		}
		await new Promise((next) =>
			program.exitCode === null && program.signalCode === null ? program.once("exit", next) : next(null),
		);
		const other = await w.session();
		await move(w, other, join(of.folder, "app"));
		assert.deepEqual(await blocked(of), ["otherSession"]);
		await move(w, other, w.at.shop);
		await removable(of);
		whole(of);
	});

	it("when it is not the one made here, or its place is a link", async () => {
		const of = await fresh();
		git(w.at.shop, "worktree", "unlock", of.folder);
		await assert.rejects(inspected(of), /not there any more/);
		git(w.at.shop, "worktree", "lock", "--reason", claimOf(of.worktree), of.folder);
		await removable(of);
		const elsewhere = `${of.folder}-moved`;
		await rename(of.folder, elsewhere);
		await symlink(elsewhere, of.folder);
		assert.deepEqual((await blocked(of)).length, 1);
		await rm(of.folder);
		await rename(elsewhere, of.folder);
		await removable(of);
	});

	it("while its folder can't be found, say on a disk not connected: git's entry, claim and branch stay", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		const [head, locked] = [git(of.folder, "rev-parse", "HEAD"), lockOf(of)];
		const away = `${of.folder}-away`;
		await rename(of.folder, away);
		assert.deepEqual(await blocked(of), ["notThere"]);
		assert.equal((await removed(of, seal)).kind, "blocked");
		assertBlocked(await call(of.h, "bash", { command: "echo x > marker" }), /./);
		// Not even Create, which a person may press then, lets go of what git has.
		assert.deepEqual(await create(w, of.h.session), { kind: "refused", reason: "gone", detail: of.folder });
		assert.deepEqual([lockOf(of), git(w.at.shop, "rev-parse", of.branch)], [locked, head]);
		assert.equal(existsSync(of.folder), false);
		await rename(away, of.folder);
		whole(of);
		await removable(of);
	});

	it("while the repository itself can't be found", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		await rename(w.at.shop, `${w.at.shop}-away`);
		try {
			await assert.rejects(inspected(of));
			await assert.rejects(removed(of, seal, true));
		} finally {
			await rename(`${w.at.shop}-away`, w.at.shop);
		}
		whole(of);
		await removable(of);
	});

	it("when origin can't be read: merged or not is not known", async () => {
		const of = await fresh();
		await forge.set({ fail: { ssh: true } });
		assert.deepEqual(await blocked(of), ["unknown"]);
		await forge.set({});
		// Its default branch is known, what is in it now is not.
		const { answer } = await withGit(w.at.dir, '[ "$1" = fetch ] && exit 1', () => blocked(of));
		assert.deepEqual(answer, ["unknown"]);
	});

	it("when anything changed since it was looked at", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		git(of.folder, "commit", "--quiet", "--allow-empty", "-m", "More");
		assert.equal((await removed(of, seal)).kind, "blocked");
		git(of.folder, "reset", "--quiet", "--hard", "HEAD~1");
		assert.equal((await removed(of, "0".repeat(64))).kind, "changed");
		whole(of);
	});
});

describe("what changes while it is being removed", () => {
	const exclude = () => join(w.at.shop, ".git", "info", "exclude");
	const own = (of: Fresh) => git(of.folder, "rev-parse", "--path-format=absolute", "--git-dir");
	const midway = (
		of: Fresh,
		seal: string,
		when: "before" | "after",
		command: string,
		act: () => unknown,
		{ past = "", ignoredToo = false } = {},
	) => amid(w.at.dir, when, command, act, () => removed(of, seal, ignoredToo), past);

	it("asks origin before it unlocks, and looks at the files last", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		const { answer, commands } = await withGit(w.at.dir, "", () => removed(of, seal));
		assert.equal(answer.kind, "removed");
		const [unlock, remove] = ["worktree unlock", "worktree remove"].map((what) =>
			commands.findIndex((command) => command.startsWith(what)),
		) as [number, number];
		const between = commands.slice(unlock + 1, remove);
		assert.deepEqual(
			between.filter((command) => /^(fetch|ls-remote)/.test(command)),
			[],
		);
		assert.match(between.at(-1)!, /^--no-optional-locks status/);
		assert.match(between.at(-2)!, /^ls-files --others --ignored/);
		assert.match(between.at(-4)!, /^symbolic-ref --quiet HEAD/);
	});

	it("keeps a file git ignores that came while origin was read, or after the unlocking", async () => {
		await writeFile(exclude(), "CLAUDE.local.md\n");
		for (const [when, command, past] of [
			["before", "fetch", ""],
			["after", "worktree unlock", ""],
			["before", "rev-parse --verify refs/heads/", "worktree unlock"],
		] as const) {
			const of = await fresh();
			const { seal } = await removable(of);
			const file = join(of.folder, "CLAUDE.local.md");
			const write = () => writeFile(file, "SENTINEL-LOCAL");
			const { answer, commands } = await midway(of, seal, when, command, write, { past });
			const unlocked = commands.findIndex((each) => each.startsWith("worktree unlock"));
			if (past !== "") assert.ok(commands.findIndex((each, i) => i > unlocked && each.startsWith(command)) > 0);
			assert.deepEqual(answer, { kind: "changed" }, command);
			assert.equal(await readFile(file, "utf8"), "SENTINEL-LOCAL");
			whole(of);
		}
		await writeFile(exclude(), "");
	});

	it("keeps instructions that came last into an ignored folder that may go", async () => {
		await writeFile(exclude(), "private/\n");
		const of = await fresh();
		await mkdir(join(of.folder, "private"));
		await writeFile(join(of.folder, "private", "notes"), "x");
		const { seal, instructions } = await removable(of);
		assert.deepEqual(instructions, []);
		const file = join(of.folder, "private", "CLAUDE.local.md");
		const write = () => writeFile(file, "SENTINEL-LOCAL");
		// Every other look but the two at the files is over by then.
		const how = { past: "worktree unlock", ignoredToo: true };
		const { answer } = await midway(of, seal, "before", "rev-parse --verify refs/heads/", write, how);
		assert.deepEqual(answer, { kind: "changed" });
		assert.equal(await readFile(file, "utf8"), "SENTINEL-LOCAL");
		whole(of);
		await writeFile(exclude(), "");
	});

	it("reads nothing more there once Use was taken back while it waited for its turn", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		const bo = await helper(w, of.h);
		const { worktree } = of;
		const args = { worktree, seal, ignoredToo: false };
		const remove = async (ctx: Ctx<PiRoamPrincipal>) =>
			(await ctx.get(SessionLifecycle, { session: of.h.session })).remove(args, ctx);
		const { answer, commands } = await amid(
			w.at.dir,
			"after",
			"worktree list",
			() => bo.lose("use"),
			() => w.as(remove, bo.who).then(JSON.stringify, String),
		);
		assert.match(answer, /not available|needs Use/);
		// Which row it is was read before it waited; nothing after.
		assert.deepEqual([...new Set(commands.map((each) => each.split(" -")[0]))], ["worktree list"]);
		whole(of);
	});

	it("stays when HEAD, its claim, or who works in it is another after the unlocking", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		git(w.at.shop, "branch", "other", "main");
		const reasons = (answer: Awaited<ReturnType<typeof removed>>) =>
			answer.kind === "blocked" ? answer.blockers.map(({ reason }) => reason) : answer.kind;
		const after = (act: () => unknown) => midway(of, seal, "after", "worktree unlock", act);
		const switched = await after(() => git(of.folder, "checkout", "--quiet", "other"));
		assert.deepEqual(reasons(switched.answer), ["notOurs"]);
		git(of.folder, "checkout", "--quiet", of.branch);
		whole(of);
		const program = { kill: () => {} };
		const busy = await after(async () => {
			const started = spawn("sleep", ["30"], { cwd: of.folder });
			program.kill = () => started.kill();
			await new Promise((next) => started.once("spawn", next));
		});
		program.kill();
		assert.deepEqual(reasons(busy.answer), ["process"]);
		whole(of);
		// Another's claim there is not taken for this one's, and not put back over.
		const file = join(own(of), "domko-worktrees-removing");
		const claimed = await after(() => writeFile(file, "domko.worktrees another"));
		assert.equal(claimed.answer.kind, "unclear");
		assert.equal(lockOf(of), undefined);
		assert.equal(existsSync(join(of.folder, "readme")), true);
	});

	it("asks for both rights again right before", async () => {
		for (const right of ["use", "configure"] as const)
			for (const [when, command] of [
				["before", "ls-remote"],
				["after", "worktree unlock"],
			] as const) {
				const of = await fresh();
				const { seal } = await removable(of);
				const bo = await helper(w, of.h);
				const { worktree } = of;
				const asked = amid(
					w.at.dir,
					when,
					command,
					() => bo.lose(right),
					() =>
						w.as(
							async (ctx) =>
								(await ctx.get(SessionLifecycle, { session: of.h.session })).remove(
									{ worktree, seal, ignoredToo: false },
									ctx,
								),
							bo.who,
						),
				);
				await assert.rejects(
					asked,
					right === "use" ? /not available|needs Use/ : /no Configure/,
					`${right} ${command}`,
				);
				whole(of);
			}
	});
});

describe("what only the worktree leads to", () => {
	const lone = (of: Fresh) => git(of.folder, "commit-tree", "-m", "Lone", "-p", "HEAD", "HEAD^{tree}");
	const own = (of: Fresh) => git(of.folder, "rev-parse", "--path-format=absolute", "--git-dir");

	it("counts the entries of its log, not the commits they name", async () => {
		const of = await fresh();
		const log = join(own(of), "logs", "HEAD");
		const last = (await readFile(log, "utf8")).trim().split("\n").at(-1)!;
		const again = last.replace(/^\w+/, git(of.folder, "rev-parse", "HEAD"));
		await appendFile(log, `${again}\n`.repeat(2001));
		assert.deepEqual(await blocked(of), ["unknown"]);
	});

	it("knows its own refs, what a reset left, and says when it can't look", async () => {
		const of = await fresh();
		await removable(of);
		git(of.folder, "update-ref", "refs/worktree/kept", lone(of));
		assert.deepEqual(await blocked(of), ["onlyHere"]);
		git(of.folder, "update-ref", "refs/worktree/kept", "HEAD");
		await removable(of);
		await writeFile(join(own(of), "ORIG_HEAD"), `${lone(of)}\n`);
		assert.deepEqual(await blocked(of), ["onlyHere"]);
		await rm(join(own(of), "ORIG_HEAD"));
		await removable(of);
		git(of.folder, "update-ref", "refs/worktree/tree", "HEAD^{tree}");
		assert.deepEqual(await blocked(of), ["unknown"], "no commit");
		git(of.folder, "update-ref", "refs/worktree/tree", "HEAD");
		await mkdir(join(own(of), "logs", "refs"));
		assert.deepEqual(await blocked(of), ["unknown"], "logs of its own refs");
	});
});

describe("an ORIG_HEAD that can't be read is never taken for none", () => {
	const file = (of: Fresh) => join(git(of.folder, "rev-parse", "--path-format=absolute", "--git-dir"), "ORIG_HEAD");
	const lone = (of: Fresh) => git(of.folder, "commit-tree", "-m", "Lone", "-p", "HEAD", "HEAD^{tree}");
	const reasons = (answer: { kind: string }) =>
		"blockers" in answer ? (answer.blockers as RemovalBlocker[]).map(({ reason }) => reason) : answer.kind;

	it("when what it says is no commit git has", async () => {
		const of = await fresh();
		for (const text of ["1".repeat(40), "junk", ""]) {
			await writeFile(file(of), `${text}\n`);
			assert.deepEqual(await blocked(of), ["unknown"], text);
		}
	});

	it("when git fails, at the first look and at the last", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		await writeFile(file(of), `${lone(of)}\n`);
		const fails = (more: string) => `case "$*" in *ORIG_HEAD*) ${more} exit 128;; esac`;
		const first = await withGit(w.at.dir, fails(""), () => blocked(of));
		assert.deepEqual(first.answer, ["unknown"]);
		// Git may keep it elsewhere than in a file: that none is there is not enough.
		await rm(file(of));
		assert.deepEqual((await withGit(w.at.dir, fails(""), () => blocked(of))).answer, ["unknown"]);
		git(of.folder, "update-ref", "ORIG_HEAD", "HEAD");
		const past = join(w.at.dir, "past-unlock");
		const script = `[ "$1 $2" = "worktree unlock" ] && : > '${past}'\n${fails(`[ ! -e '${past}' ] ||`)}`;
		const { answer, commands } = await withGit(w.at.dir, script, () => removed(of, seal));
		assert.deepEqual(reasons(answer), ["unknown"]);
		assert.ok(commands.some((each) => each.startsWith("worktree unlock")));
		assert.equal(
			commands.some((each) => each.startsWith("worktree remove")),
			false,
		);
		whole(of);
	});

	it("when git runs out of time, at the first look and at the last", async () => {
		const of = await fresh();
		await removable(of);
		const around: Around = {
			allowed: async () => {},
			blockers: async () => [],
			mergedAs: async () => undefined,
		};
		const own = { worktree: of.worktree, repository: w.at.shop, path: of.folder, branch: of.branch };
		let unlocked = false;
		let late = false;
		const env = timingOut(of.folder, (argv) => {
			if (argv[2] === "unlock") unlocked = true;
			return argv.some((each) => each.includes("ORIG_HEAD")) && (unlocked || !late);
		});
		assert.deepEqual(reasons(await inspect(env, own, around, context)), ["unknown"]);
		await rm(file(of));
		assert.deepEqual(reasons(await inspect(env, own, around, context)), ["unknown"], "no file there");
		late = true;
		const seen = await inspect(env, own, around, context);
		assert.equal(seen.kind, "removable");
		const { seal } = seen as Extract<RemovalAnswer, { kind: "removable" }>;
		assert.deepEqual(reasons(await takeAway(env, own, around, { seal, ignoredToo: false }, context)), ["unknown"]);
		assert.equal(unlocked, true);
		whole(of);
	});
});

it("asks origin for its default branch, whatever the repository remembers", async () => {
	const of = await fresh();
	await removable(of);
	assert.equal(git(w.at.shop, "symbolic-ref", "refs/remotes/origin/HEAD"), "refs/remotes/origin/main");
	git(w.at.origin, "branch", "next", "main~1");
	git(w.at.origin, "symbolic-ref", "HEAD", "refs/heads/next");
	try {
		assert.deepEqual(await blocked(of), ["unmerged"]);
	} finally {
		git(w.at.origin, "symbolic-ref", "HEAD", "refs/heads/main");
	}
	assert.equal((await removable(of)).into, "main");
});

describe("a removal cut off", () => {
	const witness = (of: Fresh) =>
		join(git(of.folder, "rev-parse", "--path-format=absolute", "--git-dir"), "domko-worktrees-removing");
	/** `script`, and no list of worktrees from the moment it made the file `cut`. */
	const cutting = (script: string) => {
		const cut = join(w.at.dir, `cut-${next++}`);
		return `cut='${cut}'\n[ -e "$cut" ] && [ "$1 $2" = "worktree list" ] && exit 128\n${script}`;
	};
	let next = 0;

	it("keeps the witness, says nothing sure, and stays shut when its lock is not known to be back", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		// The unlocking worked, its answer was lost, and git can't be asked after.
		const script = cutting(`[ "$1 $2" = "worktree unlock" ] && { "$real" "$@"; : > "$cut"; exit 1; }`);
		const { answer } = await withGit(w.at.dir, script, () => removed(of, seal));
		assert.equal(answer.kind, "unclear");
		assert.equal(existsSync(witness(of)), true);
		await staysShut(of, seal, 0);
		await byHand(of);
	});

	it("is not called kept when it is gone and git can't be asked", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		const script = cutting(`[ "$1 $2" = "worktree remove" ] && { "$real" "$@"; : > "$cut"; exit 1; }`);
		const { answer } = await withGit(w.at.dir, script, () => removed(of, seal));
		assert.equal(answer.kind, "unclear");
		assert.equal(existsSync(of.folder), false);
	});

	it("is not called kept when files are gone", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		const script = `[ "$1 $2" = "worktree remove" ] && { rm "$3/readme"; exit 128; }`;
		const { answer } = await withGit(w.at.dir, script, () => removed(of, seal));
		assert.equal(answer.kind, "unclear");
		assert.deepEqual(await blocked(of), ["cutOff"]);
	});

	it("is not called kept when a file is another; as git refused and none is gone, its lock is back", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		const script = `[ "$1 $2" = "worktree remove" ] && { echo more >> "$3/readme"; exit 128; }`;
		const { answer } = await withGit(w.at.dir, script, () => removed(of, seal));
		assert.equal(answer.kind, "unclear");
		assert.deepEqual(await blocked(of), ["changes"], "the next look names it");
		whole(of);
	});

	it("stays shut when git refused and a file is gone only from the index, one it is to overlook, or git can't say", async () => {
		for (const [script, missing] of [
			['"$real" -C "$3" rm --quiet --cached readme', 1],
			['"$real" -C "$3" update-index --skip-worktree readme; rm "$3/readme"', 0],
			[': > "$blind"; rm "$3/readme"', 1],
		] as const) {
			const of = await fresh();
			const { seal } = await removable(of);
			const blind = `blind='${join(w.at.dir, `blind-${next++}`)}'\n[ -e "$blind" ] && case "$*" in *diff-index*) exit 128;; esac`;
			const refuses = `${blind}\n[ "$1 $2" = "worktree remove" ] && { ${script}; exit 128; }`;
			assert.equal((await withGit(w.at.dir, refuses, () => removed(of, seal))).answer.kind, "unclear", script);
			await staysShut(of, seal, missing);
			await byHand(of);
		}
	});

	it("stays shut after any end but git's own refusal, with every file there", async () => {
		const around: Around = { allowed: async () => {}, blockers: async () => [], mergedAs: async () => undefined };
		const ends: Readonly<Record<string, () => Promise<unknown>>> = {
			timeout: async () => ({ ok: false, error: { code: "timeout", message: "timeout" } }),
			lost: async () => ({ ok: false, error: { code: "unknown", message: "lost" } }),
			"exit 255": async () => ({ ok: true, value: { exitCode: 255 } }),
			"exit 1": async () => ({ ok: true, value: { exitCode: 1 } }),
			stopped: async () => {
				throw new Error("stopped");
			},
		};
		for (const [what, end] of Object.entries(ends)) {
			const of = await fresh();
			const { seal } = await removable(of);
			const own = { worktree: of.worktree, repository: w.at.shop, path: of.folder, branch: of.branch };
			const env = ending(of.folder, (argv) => argv[2] === "remove", end);
			const asked = takeAway(env, own, around, { seal, ignoredToo: false }, context);
			if (what === "stopped") await assert.rejects(asked, /stopped/);
			else assert.equal((await asked).kind, "unclear", what);
			await staysShut(of, seal, 0);
			await byHand(of);
		}
	});

	/** What the list says of it: `undefined` when it is not there. */
	const listed = async (of: Fresh) =>
		(await asPerson(of.h, (held, ctx) => held.worktrees({}, ctx))).find((row) => row.worktree === of.worktree);
	/** That no look gives it back: each says how many are missing, nothing is removed, and no agent commits. */
	const staysShut = async (of: Fresh, seal: string, missing: number) => {
		const [head, lock] = [git(w.at.shop, "rev-parse", of.branch), lockOf(of)];
		assert.equal(lock, undefined);
		const detail = missing === 0 ? "" : `${missing}`;
		for (let look = 0; look < 2; look++) {
			assert.equal((await listed(of))?.cutOff, missing);
			const said = { kind: "blocked", blockers: [{ reason: "cutOff", detail }] };
			assert.deepEqual(await inspected(of), said);
			assert.deepEqual(await removed(of, seal, true), said);
			for (const [tool, args] of [
				["bash", { command: "git add -A; git commit -m Mine; echo x > marker" }],
				["write", { path: "marker", content: "x" }],
			] as const)
				assertBlocked(await call(of.h, tool, args), /./);
			assert.equal((await create(w, of.h.session)).kind, "refused");
			assert.equal(lockOf(of), undefined);
		}
		assert.equal(existsSync(join(of.folder, "marker")), false);
		assert.equal(git(w.at.shop, "rev-parse", of.branch), head);
		assert.deepEqual(mainState(w.at.shop), main);
	};
	const PUT_BACK = ["restore", "-SW", ":/"] as const;
	/** Finishes the removal as the pane says to, never forced; then Create makes it again, on its branch. */
	const byHand = async (of: Fresh) => {
		const head = git(w.at.shop, "rev-parse", of.branch);
		if (existsSync(of.folder)) await rename(of.folder, `${of.folder}.away`);
		git(w.at.shop, "worktree", "remove", of.folder);
		assert.equal(await listed(of), undefined);
		assertBlocked(await call(of.h, "bash", { command: "echo x > marker" }), /./);
		assert.equal(madeAt(await create(w, of.h.session)), of.folder);
		assert.equal(git(of.folder, "rev-parse", "HEAD"), head);
		const ran = await call(of.h, "bash", { command: "git status --porcelain; cat readme > /dev/null && pwd -P" });
		assert.equal(ran.text.trim(), of.folder);
	};

	it("is never given back by a look, however often, also with every committed file put back", async () => {
		const of = await fresh();
		await mkdir(join(of.folder, "many"));
		for (const name of ["a", "b", "c\nd", "ż"]) await writeFile(join(of.folder, "many", name), name);
		git(of.folder, "add", "--", "many");
		git(of.folder, "commit", "--quiet", "-m", "Add many");
		git(w.at.origin, "fetch", "--quiet", w.at.shop, `${of.branch}:many`);
		git(w.at.origin, "symbolic-ref", "HEAD", "refs/heads/many");
		try {
			const { seal } = await removable(of);
			// Git stopped halfway: the machine it ran on, or the connection to it, went.
			const script = `[ "$1 $2" = "worktree remove" ] && { rm -r "$3/many"; kill -KILL $$; }`;
			assert.equal((await withGit(w.at.dir, script, () => removed(of, seal))).answer.kind, "unclear");
			await staysShut(of, seal, 4);
			assert.equal(existsSync(witness(of)), true);
			// Some are not all.
			git(of.folder, "restore", "--", "many/a", "many/b");
			await staysShut(of, seal, 2);
			git(of.folder, ...PUT_BACK);
			await staysShut(of, seal, 0);
			await byHand(of);
			assert.equal(git(of.folder, "ls-files", "many").split("\n").length, 4);
		} finally {
			git(w.at.origin, "symbolic-ref", "HEAD", "refs/heads/main");
			git(w.at.origin, "branch", "--quiet", "-D", "many");
		}
	});

	it("says how many files are missing, by the index too, and nothing when git can't say", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		const script = `[ "$1 $2" = "worktree remove" ] && { rm "$3/readme"; kill -KILL $$; }`;
		assert.equal((await withGit(w.at.dir, script, () => removed(of, seal))).answer.kind, "unclear");
		const silent = `case "$*" in *diff-index*) exit 128;; esac`;
		await withGit(w.at.dir, silent, () => staysShut(of, seal, 0));
		git(of.folder, "rm", "--quiet", "--cached", "readme");
		await writeFile(join(of.folder, "readme"), "there, not in the index");
		await staysShut(of, seal, 1);
		await byHand(of);
	});

	it("is shown, and stays shut, when its .git went first, also inside another repository, or all of it", async () => {
		for (const gone of ['"$3/.git" "$3/readme"', '-r "$3"']) {
			const of = await fresh();
			const { seal } = await removable(of);
			const script = `[ "$1 $2" = "worktree remove" ] && { rm ${gone}; kill -KILL $$; }`;
			assert.equal((await withGit(w.at.dir, script, () => removed(of, seal))).answer.kind, "unclear");
			await staysShut(of, seal, 0);
			const around = join(of.folder, "..", ".git");
			git(w.at.dir, "init", "--quiet", join(of.folder, ".."));
			// One of its files is missing: that is not the worktree's.
			await writeFile(join(of.folder, "..", "theirs"), "x");
			git(join(of.folder, ".."), "add", "theirs");
			git(join(of.folder, ".."), "commit", "--quiet", "-m", "Theirs");
			await rm(join(of.folder, "..", "theirs"));
			try {
				await staysShut(of, seal, 0);
			} finally {
				await rm(around, { recursive: true });
			}
			await byHand(of);
		}
	});

	it("is never given back while git goes on alone, whole as it looks, after a restart too", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		const place = join(w.at.dir, `alone-${next++}`);
		await mkdir(place);
		const [at, go, over, hook] = ["at", "go", "over", "hook"].map((name) => join(place, name)) as [
			string,
			string,
			string,
			string,
		];
		// The real git, in a process of its own: past its look for a lock, it waits in its look for changes.
		await writeFile(hook, `#!/bin/sh\n: > '${at}'\nwhile [ ! -e '${go}' ]; do sleep 0.02; done\nexit 1\n`, {
			mode: 0o755,
		});
		const alone = `"$real" -c core.fsmonitor='${hook}' worktree remove "$3"; echo $? > '${over}'`;
		const script = `[ "$1 $2" = "worktree remove" ] && {
	( trap '' HUP; ${alone} ) > /dev/null 2>&1 < /dev/null &
	while [ ! -e '${at}' ]; do sleep 0.02; done
	kill -KILL $$
}`;
		try {
			assert.equal((await withGit(w.at.dir, script, () => removed(of, seal))).answer.kind, "unclear");
			assert.equal(existsSync(over), false, "git goes on");
			await staysShut(of, seal, 0);
			await of.h.restart(context);
			await staysShut(of, seal, 0);
			assert.equal(existsSync(over), false, "git goes on still");
			assert.equal(git(of.folder, "status", "--porcelain"), "");
		} finally {
			await writeFile(go, "");
		}
		while (!existsSync(over)) await new Promise((next) => setTimeout(next, 10));
		assert.equal((await readFile(over, "utf8")).trim(), "0", "it was not stopped by a lock");
		assert.equal(existsSync(of.folder), false);
		assert.equal(await listed(of), undefined);
		assertBlocked(await call(of.h, "bash", { command: "echo x > marker" }), /./);
		assert.equal(madeAt(await create(w, of.h.session)), of.folder);
		assert.equal((await call(of.h, "bash", { command: "cat readme > /dev/null && pwd -P" })).text.trim(), of.folder);
		assert.deepEqual(mainState(w.at.shop), main);
	});

	it("is given back when git never began, also with a file someone deleted meanwhile", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		const { answer } = await amid(
			w.at.dir,
			"after",
			"worktree unlock",
			() => rm(join(of.folder, "readme")),
			() => removed(of, seal),
		);
		assert.deepEqual(answer, { kind: "blocked", blockers: [{ reason: "changes", detail: "readme" }] });
		assert.equal(lockOf(of), `locked ${claimOf(of.worktree)}`);
		assert.deepEqual(await blocked(of), ["changes"]);
		git(of.folder, "restore", "readme");
		whole(of);
	});

	it("is not called kept when a file git ignores is gone, or may be", async () => {
		const exclude = join(w.at.shop, ".git", "info", "exclude");
		await writeFile(exclude, "build/\n*.local\n");
		for (const [made, script] of [
			// Git names `build/` before and after, whatever is in it.
			[["build/CLAUDE.local.md", "build/out"], 'rm "$3/build/CLAUDE.local.md"'],
			// As many as before, but others.
			[["a.local"], 'mv "$3/a.local" "$3/b.local"'],
		] as const) {
			const of = await fresh();
			await mkdir(join(of.folder, "build"));
			for (const name of made) await writeFile(join(of.folder, name), "SENTINEL-LOCAL");
			const { seal } = await removable(of);
			const cut = `[ "$1 $2" = "worktree remove" ] && { ${script}; echo "fatal: no" >&2; exit 128; }`;
			const { answer } = await withGit(w.at.dir, cut, () => removed(of, seal, true));
			assert.equal(answer.kind, "unclear", script);
			// Git refused, so it is over, and every committed file is there.
			await removable(of);
			whole(of);
			assert.equal(existsSync(witness(of)), false);
		}
		const of = await fresh();
		await writeFile(join(of.folder, "a.local"), "SENTINEL-LOCAL");
		const { seal } = await removable(of);
		const refuses = `[ "$1 $2" = "worktree remove" ] && exit 128`;
		assert.equal((await withGit(w.at.dir, refuses, () => removed(of, seal, true))).answer.kind, "kept");
		whole(of);
		await writeFile(exclude, "");
	});

	it("leaves it locked for the same session when git refuses", async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		// Git's own last look finds what the plugin's did not: here a submodule it does not remove.
		const wrapped = join(w.at.dir, "bin", "git");
		await writeFile(
			wrapped,
			'#!/bin/sh\n[ "$1 $2" = "worktree remove" ] && { echo "fatal: no" >&2; exit 128; }\nexec /usr/bin/git "$@"\n',
			{ mode: 0o755 },
		);
		try {
			const answer = await removed(of, seal);
			assert.equal(answer.kind, "kept", JSON.stringify(answer));
		} finally {
			await rm(wrapped);
		}
		whole(of);
		assert.equal((await call(of.h, "bash", { command: "pwd -P" })).text.trim(), of.folder);
	});

	it("is known by its own witness; one a person unlocked is not listed, and a witness left over locks nothing", async () => {
		const of = await fresh();
		const own = git(of.folder, "rev-parse", "--path-format=absolute", "--git-dir");
		git(w.at.shop, "worktree", "unlock", of.folder);
		await writeFile(join(own, "domko-worktrees-removing"), "domko.worktrees another");
		await assert.rejects(inspected(of), /not there any more/);
		await writeFile(join(own, "domko-worktrees-removing"), claimOf(of.worktree));
		await staysShut(of, "any", 0);
		await rm(join(own, "domko-worktrees-removing"));
		await assert.rejects(inspected(of), /not there any more/);
		assert.equal(lockOf(of), undefined);
	});
});

describe("a worktree inside another repository", () => {
	const BRANCH = "feature/up";
	let up: string;
	before(async () => {
		up = join(w.at.dir, "shop.worktrees");
		await mkdir(up, { recursive: true });
		git(up, "init", "--quiet", "--initial-branch=main");
		await commit(up, "theirs");
		git(up, "branch", BRANCH);
		git(w.at.shop, "branch", BRANCH, "main");
	});
	after(async () => {
		await rm(join(up, ".git"), { recursive: true });
		await rm(join(up, "theirs"));
		git(w.at.shop, "worktree", "prune");
	});
	/** The worktrees of `at`, without git's own word on one whose `.git` the test took away. */
	const trees = (at: string) => git(at, "worktree", "list", "--porcelain").replaceAll(/\nprunable .*/g, "");
	/** Every branch and worktree of both repositories, and whether one was made beside the other. */
	const state = () => [
		...[up, w.at.shop].flatMap((at) => [git(at, "for-each-ref"), trees(at)]),
		existsSync(`${up}.worktrees`),
	];
	/** One whose removal was cut off with every file there. */
	const cutOff = async () => {
		const of = await fresh();
		const { seal } = await removable(of);
		const script = `[ "$1 $2" = "worktree remove" ] && kill -KILL $$`;
		assert.equal((await withGit(w.at.dir, script, () => removed(of, seal))).answer.kind, "unclear");
		return of;
	};
	const asks = {
		Create: (h: TestHarness) => create(w, h.session),
		Attach: (h: TestHarness) => attach(w, h.session, BRANCH),
	};
	/** That `ask` is refused, having only read, and nothing is another in either repository. */
	const refusesOnly = async (what: string, ask: () => ReturnType<typeof create>, act: () => unknown) => {
		const was = state();
		const first = "rev-parse --path-format=absolute --show-toplevel --git-common-dir";
		const { answer, commands } = await amid(w.at.dir, "before", first, act, ask);
		assert.equal(answer.kind, "refused", `${what}: ${JSON.stringify(answer)}`);
		assert.equal(answer.kind === "refused" && answer.reason, "changed", what);
		assert.deepEqual(
			commands.filter((each) => !/^(rev-parse|symbolic-ref) /.test(each)),
			[],
			what,
		);
		assert.deepEqual(state(), was, what);
	};

	for (const [what, ask] of Object.entries(asks)) {
		it(`whose .git goes right before git is asked where it is: ${what} makes nothing in that one`, async () => {
			const of = await cutOff();
			await refusesOnly(
				what,
				() => ask(of.h),
				() => rm(join(of.folder, ".git")),
			);
		});

		it(`whose .git is gone: ${what} of a session that is only a guest there makes nothing in that one`, async () => {
			const of = await cutOff();
			const guest = await w.session(of.folder);
			await rm(join(of.folder, ".git"));
			await refusesOnly(
				what,
				() => ask(guest),
				() => {},
			);
		});
	}

	it("whose .git is gone is told of its own repository, or none, never of that one", async () => {
		const of = await cutOff();
		const guest = await w.session(of.folder);
		await rm(join(of.folder, ".git"));
		for (const h of [of.h, guest]) {
			const listed = await asPerson(h, (held, ctx) => held.worktrees({}, ctx));
			assert.equal(listed.find((row) => row.worktree === of.worktree)?.cutOff, 0);
			const at = { machine: w.machine, folder: of.folder } as never;
			const where = await w.as(async (ctx) =>
				(await ctx.get(SessionWorktree, { session: h.session })).where({ at }, ctx),
			);
			assert.deepEqual(where, { kind: "notRepository" });
		}
		// Its own session may go on with another branch: in its own repository.
		git(w.at.shop, "branch", "feature/on", "main");
		const answer = await attach(w, of.h.session, "feature/on");
		assert.equal(madeAt(answer), join(up, "feature-on"));
		assert.equal(answer.kind === "made" && answer.worktree.repository, w.at.shop);
	});

	it("is known for its own repository's while it is whole, from a folder below its top too", async () => {
		const of = await fresh();
		const below = join(of.folder, "app");
		await move(w, of.h, below);
		assert.equal(madeAt(await create(w, of.h.session)), below);
		const answer = await attach(w, of.h.session, BRANCH);
		assert.equal(madeAt(answer), join(up, "feature-up", "app"));
		assert.equal(answer.kind === "made" && answer.worktree.repository, w.at.shop);
		assert.equal((await call(of.h, "bash", { command: "pwd -P" })).text.trim(), join(up, "feature-up", "app"));
	});
});

it("is a person's with Configure, as are pull requests: an agent and one who may only look are refused each call", async () => {
	const of = await fresh();
	const { seal } = await removable(of);
	const { worktree } = of;
	const acts: readonly ((held: Lifecycle, ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>)[] = [
		(held, ctx) => held.look({}, ctx),
		(held, ctx) => held.draft({ worktree, title: "Mine", body: "", base: "" }, ctx),
		(held, ctx) => held.preview({ worktree, title: "", body: "", base: "" }, ctx),
		(held, ctx) => held.open({ worktree, seal }, ctx),
		(held, ctx) => held.worktrees({}, ctx),
		(held, ctx) => held.inspect({ worktree }, ctx),
		(held, ctx) => held.remove({ worktree, seal, ignoredToo: true }, ctx),
	];
	const looker = await person(w.t, { name: "Bo", in: [of.h.workspace], role: viewer }, context);
	for (const act of acts) {
		const asked = async (ctx: Ctx<PiRoamPrincipal>) =>
			act(await ctx.get(SessionLifecycle, { session: of.h.session }), ctx);
		await assert.rejects(of.h.host.root(asked, context), /a person does this/);
		await assert.rejects(w.as(asked, looker), /no Configure/);
	}
	whole(of);
	assert.equal((await forge.calls()).filter((each) => each.includes("POST")).length, 0);
});

it("keeps a branch attached from origin, too", async () => {
	git(w.at.shop, "branch", "feature/kept", "main");
	const h = await w.session();
	const folder = madeAt(await attach(w, h.session, "feature/kept"));
	const { worktree } = (await asPerson(h, (held, ctx) => held.worktrees({}, ctx))).find((e) => e.path === folder)!;
	assert.equal((await removed({ h, worktree }, (await removable({ h, worktree })).seal)).kind, "removed");
	assert.notEqual(git(w.at.shop, "rev-parse", "feature/kept"), "");
	assert.equal(madeAt(await attach(w, h.session, "feature/kept")), folder);
});
