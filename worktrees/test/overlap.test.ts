// The warning that two open worktrees change the same files, on a real server with real git: what is an overlap, what is
// not known, who is told of whom, and that looking writes nothing, runs no program of the repository and fetches nothing.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, rm, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type Reference,
	type ThingId,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { PagePerson, TestHarness } from "@earendil-works/pi-roam/v1/testing";
import { type OverlapLook, SessionOverlap } from "../overlap-contract.ts";
import { WorktreeStore } from "../store.ts";
import { amid, withGit } from "./between.ts";
import { commit, git, mainState, pushElsewhere } from "./repositories.ts";
import { helper } from "./rights.ts";
import { create, madeAt, type World, world } from "./world.ts";

let w: World;
const PATH = process.env.PATH;
before(async () => {
	w = await world();
	// Where `between.ts` puts its git.
	await mkdir(join(w.at.dir, "bin"));
	process.env.PATH = `${join(w.at.dir, "bin")}:${PATH}`;
	await pushElsewhere(w.at, "main", "shared");
	git(w.at.shop, "pull", "--quiet", "--ff-only");
});
after(async () => {
	process.env.PATH = PATH;
	await w?.close();
});

type Made = { readonly h: TestHarness; readonly folder: string; readonly branch: string };
const open: Made[] = [];
async function fresh(): Promise<Made> {
	const h = await w.session();
	const folder = madeAt(await create(w, h.session));
	const made = { h, folder, branch: git(folder, "branch", "--show-current") };
	open.push(made);
	return made;
}
const archive = ({ h }: Made) =>
	w.as(async (ctx) => {
		const at = await ctx.get(Workspace, { workspace: h.workspace });
		const above = await ctx.get(Workspace, { workspace: at.info.value.parent as WorkspaceId });
		await withTicks(above, "move")!.archiveWorkspace({ workspace: h.workspace, archived: true }, ctx);
	});
afterEach(async () => {
	for (const made of open.splice(0)) await archive(made);
});

const look = ({ h }: Made, who?: PagePerson): Promise<OverlapLook> =>
	w.as(async (ctx) => (await ctx.get(SessionOverlap, { session: h.session })).look({}, ctx), who);
type Read = Extract<OverlapLook, { readonly kind: "read" }>;
/** How each command here begins, up to the one that compares two trees. */
const READS = "--no-pager --no-optional-locks ";
const DIFF = `${READS}diff-tree`;
/** The last command that compares: both commits as they are now. */
const lastDiff = (a: Made, b: Made) => {
	const heads = [a, b].map(({ folder }) => git(folder, "rev-parse", "HEAD")).join(" ");
	return `${DIFF} -r -z --name-only --no-renames --no-ext-diff --no-textconv --ignore-submodules=none ${heads}`;
};
async function read(of: Made): Promise<Read> {
	const said = await look(of);
	assert.equal(said.kind, "read", JSON.stringify(said));
	return said as Read;
}

/**
 * Every file below `folder` with its content and mode, and when each folder last got or lost an entry: a file made and
 * taken away again shows, too.
 */
function whole(folder: string): string {
	const hash = createHash("sha256");
	const walk = (at: string) => {
		for (const name of readdirSync(at).sort()) {
			const path = join(at, name);
			const stat = statSync(path, { throwIfNoEntry: false });
			if (stat?.isDirectory()) {
				hash.update(`${path}\0${stat.mtimeMs}\0`);
				walk(path);
			} else hash.update(`${path}\0${stat?.mode}\0`).update(stat === undefined ? "" : readFileSync(path));
		}
	};
	walk(folder);
	return hash.digest("hex");
}

/** The answer when `clear` others share no file, and there is nothing else to say. */
const NOBODY = (clear: number) => ({ kind: "read", overlaps: [], clear, hidden: 0, unread: [], unreadMore: 0 });

describe("two open worktrees", () => {
	it("share no file: that is said, with how many were compared", async () => {
		const [a, b] = [await fresh(), await fresh()];
		await commit(a.folder, "only-a");
		await commit(b.folder, "only-b");
		await writeFile(join(b.folder, "app", "new"), "x");
		assert.deepEqual(await read(a), NOBODY(1));
	});

	it("change one file: a possible overlap, told on both sides, and nothing at all is written", async () => {
		const [a, b] = [await fresh(), await fresh()];
		await commit(a.folder, "shared", "one\n");
		await commit(b.folder, "shared", "two\n");
		await commit(b.folder, "other");
		const main = mainState(w.at.shop);
		// `mainState` asks `git status`, which locks the index: after it here, and before it at the end.
		const files = () => [w.at.shop, a.folder, b.folder].map(whole);
		const before = files();
		for (const [of, other] of [
			[a, b],
			[b, a],
		] as const) {
			const { overlaps, clear } = await read(of);
			assert.equal(clear, 0);
			const said = {
				session: other.h.session,
				branch: other.branch,
				files: ["shared"],
				more: 0,
			};
			assert.deepEqual(
				overlaps.map(({ worktree: _, ...each }) => each),
				[said],
			);
		}
		assert.deepEqual(files(), before);
		assert.deepEqual(mainState(w.at.shop), main);
		assert.notDeepEqual(files(), before, "a file made and taken away again is seen");
	});

	it("looks at commits only: staged, changed, new and deleted files are none of it", async () => {
		const [a, b] = [await fresh(), await fresh()];
		for (const name of ["shared", "readme", "app/index", "new"]) await commit(a.folder, name, `${name} of a`);
		await writeFile(join(b.folder, "shared"), "staged");
		git(b.folder, "add", "shared");
		await writeFile(join(b.folder, "readme"), "changed");
		await writeFile(join(b.folder, "new"), "new");
		await unlink(join(b.folder, "app", "index"));
		assert.deepEqual(await read(a), NOBODY(1));
		git(b.folder, "commit", "--quiet", "-m", "Staged");
		assert.deepEqual((await read(a)).overlaps[0]?.files, ["shared"]);
	});

	it("finds a renamed file, one deleted here and changed there, and a file that is a folder there", async () => {
		const [a, b] = [await fresh(), await fresh()];
		git(a.folder, "mv", "shared", "moved");
		git(a.folder, "rm", "--quiet", "readme");
		git(a.folder, "commit", "--quiet", "-m", "Move");
		await commit(a.folder, "place", "a file");
		await commit(b.folder, "shared", "changed");
		await commit(b.folder, "readme", "changed");
		await mkdir(join(b.folder, "place"));
		await commit(b.folder, "place/inside");
		const [overlap] = (await read(a)).overlaps;
		assert.deepEqual(overlap?.files, ["place", "readme", "shared"]);
	});

	it("leaves out what both have alike, and what only origin changed since", async () => {
		const a = await fresh();
		await commit(a.folder, "shared", "of both");
		const b = await fresh();
		git(b.folder, "merge", "--quiet", "--ff-only", a.branch);
		await commit(b.folder, "more");
		await pushElsewhere(w.at, "main", "drift");
		git(w.at.shop, "fetch", "--quiet", "origin");
		assert.deepEqual([(await read(a)).overlaps, (await read(a)).clear], [[], 1]);
		// Changed by origin since both left, and here: not there.
		await commit(a.folder, "drift", "here");
		assert.deepEqual([(await read(a)).overlaps, (await read(a)).clear], [[], 1]);
	});

	it("says it is not known when git can't compare them, or answers with less than a commit", async () => {
		const [a, b] = [await fresh(), await fresh()];
		for (const { folder } of [a, b]) await commit(folder, "shared", folder);
		const failing = (command: string, end: string) =>
			withGit(w.at.dir, `case "$*" in "${command}"*) ${end};; esac`, () => look(a));
		const unread = { ...NOBODY(0), unread: [b.branch] };
		assert.deepEqual((await failing(lastDiff(a, b), "exit 128")).answer, unread);
		for (const end of ["exit 1", "exit 0", "echo main; exit 0"])
			assert.deepEqual((await failing(`${READS}merge-base`, end)).answer, { kind: "unknown" }, end);
	});

	it("reads nothing in a worktree that is not as it was made", async () => {
		const [a, b] = [await fresh(), await fresh()];
		git(b.folder, "checkout", "--quiet", "-b", "not-as-made");
		const { answer, commands } = await withGit(w.at.dir, "", () => look(a));
		assert.deepEqual(answer, { ...NOBODY(0), unread: [b.branch] });
		assert.equal(commands.filter((line) => line.includes("merge-base")).length, 1);
	});

	it("names twenty files and counts the others", async () => {
		const [a, b] = [await fresh(), await fresh()];
		for (let i = 0; i < 23; i++)
			for (const { folder, branch } of [a, b]) await writeFile(join(folder, `many-${i}`), branch);
		for (const { folder } of [a, b]) {
			git(folder, "add", ".");
			git(folder, "commit", "--quiet", "-m", "Many");
		}
		const [overlap] = (await read(a)).overlaps;
		assert.deepEqual([overlap?.files.length, overlap?.more], [20, 3]);
	});

	it("runs no program the repository names, also not one named while it is read", async () => {
		const [a, b] = [await fresh(), await fresh()];
		const ran = join(w.at.dir, "ran");
		const program = (name: string) => `sh -c "echo ${name} >> '${ran}'; cat"`;
		const programs = [
			["filter.own.clean", program("clean")],
			["filter.own.smudge", program("smudge")],
			["filter.own.required", "true"],
			["filter.long.process", program("process")],
			["core.fsmonitor", program("monitor")],
			["merge.own.driver", program("merge")],
			["diff.own.textconv", program("textconv")],
			["diff.own.command", program("diff")],
		] as const;
		for (const { folder } of [a, b])
			await commit(folder, ".gitattributes", "shared filter=own merge=own diff=own\nreadme filter=long\n");
		for (const { folder } of [a, b]) await commit(folder, "shared", folder);
		const name = () => {
			for (const [key, value] of programs) git(w.at.shop, "config", key, value);
		};
		try {
			// Written with the index in one moment: git can't tell by the times, and compares what is in them.
			const now = new Date();
			for (const name of ["shared", "readme"]) await writeFile(join(a.folder, name), "changed\n");
			for (const name of ["shared", "readme"]) await utimes(join(a.folder, name), now, now);
			await utimes(join(git(a.folder, "rev-parse", "--absolute-git-dir"), "index"), now, now);
			const none = () => assert.equal(existsSync(ran), false, existsSync(ran) ? readFileSync(ran, "utf8") : "");
			const { answer } = await amid(w.at.dir, "before", DIFF, name, () => read(a));
			assert.deepEqual(answer.overlaps[0]?.files, ["shared"]);
			none();
			assert.deepEqual((await read(a)).overlaps[0]?.files, ["shared"]);
			none();
			git(a.folder, "status", "--porcelain");
			assert.equal(existsSync(ran), true, "git status by itself does run them");
		} finally {
			for (const section of ["filter.own", "filter.long", "merge.own", "diff.own", "core"])
				if (section === "core") git(w.at.shop, "config", "--unset", "core.fsmonitor");
				else git(w.at.shop, "config", "--remove-section", section);
		}
	});

	it("fetches nothing a partial clone lacks: that one is not known", async () => {
		const [a, b] = [await fresh(), await fresh()];
		await commit(a.folder, "shared", "one\n");
		await commit(b.folder, "shared", "partial\n");
		git(b.folder, "push", "--quiet", "origin", b.branch);
		const tree = git(b.folder, "rev-parse", "HEAD^{tree}");
		const object = join(w.at.shop, ".git", "objects", tree.slice(0, 2), tree.slice(2));
		const kept = readFileSync(object);
		git(w.at.origin, "config", "uploadpack.allowAnySHA1InWant", "true");
		git(w.at.origin, "config", "uploadpack.allowFilter", "true");
		git(w.at.shop, "config", "extensions.partialClone", "origin");
		git(w.at.shop, "config", "remote.origin.promisor", "true");
		const packs = () => readdirSync(join(w.at.shop, ".git", "objects", "pack"));
		const before = packs();
		await rm(object, { force: true });
		try {
			const { overlaps, clear, unread } = await read(a);
			assert.deepEqual([overlaps, clear, unread], [[], 0, [b.branch]]);
			assert.deepEqual([existsSync(object), packs()], [false, before]);
			git(b.folder, "cat-file", "-e", tree);
			assert.notDeepEqual([existsSync(object), packs()], [false, before], "git by itself does fetch it");
		} finally {
			await writeFile(object, kept);
			git(w.at.shop, "config", "--unset", "extensions.partialClone");
			git(w.at.shop, "config", "--unset", "remote.origin.promisor");
		}
	});

	it("are not compared, and nothing asked of origin, while its default branch isn't known here", async () => {
		const a = await fresh();
		git(w.at.shop, "remote", "set-head", "origin", "--delete");
		assert.deepEqual(await look(a), { kind: "unknown" });
		git(w.at.shop, "remote", "set-head", "origin", "main");
	});

	it("isn't told about one whose worktree is gone, on another branch, or archived: the first two are named as not known", async () => {
		const [a, b, c, d] = [await fresh(), await fresh(), await fresh(), await fresh()];
		for (const { folder } of [a, b, c, d]) await commit(folder, "shared", folder);
		await rm(b.folder, { recursive: true });
		git(c.folder, "checkout", "--quiet", "-b", "elsewhere");
		await archive(d);
		open.splice(open.indexOf(d), 1);
		const said = await read(a);
		assert.deepEqual([said.overlaps, said.clear], [[], 0]);
		assert.deepEqual([...said.unread].sort(), [b.branch, c.branch].sort());
		git(a.folder, "checkout", "--quiet", "-b", "off");
		assert.deepEqual(await look(a), { kind: "unknown" });
	});
});

describe("who is told", () => {
	it("a person of one session hears of another's only that there is one", async () => {
		const [a, b] = [await fresh(), await fresh()];
		for (const { folder } of [a, b]) await commit(folder, "shared", folder);
		const { who, lose } = await helper(w, a.h);
		const { answer, commands } = await withGit(w.at.dir, "", () => look(a, who));
		assert.deepEqual(answer, { ...NOBODY(0), hidden: 1 });
		assert.equal(
			commands.filter((line) => line.includes("merge-base")).length,
			1,
			"nothing is asked in the other one",
		);
		await assert.rejects(look(b, who));
		await lose("configure");
		await assert.rejects(look(a, who), /Configure/);
	});

	it("not what was read, when the right to it goes meanwhile", async () => {
		const [a, b] = [await fresh(), await fresh()];
		for (const { folder } of [a, b]) await commit(folder, "shared", folder);
		const other = await helper(w, b.h, [a.h]);
		const before = await look(a, other.who);
		assert.deepEqual(before.kind === "read" && before.overlaps[0]?.files, ["shared"]);
		const { answer } = await amid(
			w.at.dir,
			"before",
			`${READS}merge-base`,
			() => other.lose("configure"),
			() => look(a, other.who),
		);
		assert.deepEqual(answer, { ...NOBODY(0), hidden: 1 });
		const later = await helper(w, b.h, [a.h]);
		const atTheEnd = await amid(
			w.at.dir,
			"after",
			lastDiff(a, b),
			() => later.lose("configure"),
			() => look(a, later.who),
		);
		assert.deepEqual(atTheEnd.answer, { ...NOBODY(0), hidden: 1 }, "with everything read already");
		for (const [right, words] of [
			["configure", /Configure/],
			["use", /not available to the caller|needs Use/],
		] as const) {
			const own = await helper(w, a.h);
			const asked = amid(
				w.at.dir,
				"before",
				DIFF,
				() => own.lose(right),
				() => look(a, own.who),
			);
			await assert.rejects(asked, words, right);
		}
	});

	it("by git commands that only read", async () => {
		const [a, b] = [await fresh(), await fresh()];
		for (const { folder } of [a, b]) await commit(folder, "shared", folder);
		const { commands } = await withGit(w.at.dir, "", () => look(a));
		const asked = commands.map((line) => line.replace(READS, "").split(" ")[0]);
		assert.deepEqual([...new Set(asked)].sort(), [
			"diff-tree",
			"merge-base",
			"rev-parse",
			"symbolic-ref",
			"worktree",
		]);
		const trees = commands.filter((line) => line.startsWith(DIFF));
		assert.equal(trees.length, 3);
		for (const line of commands.filter((each) => each.startsWith(`${READS}merge-base`)))
			assert.match(line, / [0-9a-f]{40} [0-9a-f]{40}$/);
		for (const line of trees)
			assert.match(line, / [0-9a-f]{40} [0-9a-f]{40} --$/, "of fixed commits, never of files");
		assert.deepEqual(
			[...new Set(commands.filter((line) => line.startsWith("worktree")))],
			["worktree list --porcelain"],
		);
	});

	it("not of one where the machine may not be used at that session, before or by then", async () => {
		const [a, b] = [await fresh(), await fresh()];
		for (const { folder } of [a, b]) await commit(folder, "shared", folder);
		const use = (shown: boolean) =>
			w.as(async (ctx) => {
				const at = await ctx.get(Workspace, { workspace: b.h.workspace });
				await withTicks(at, "hide")!.hideThing({ thing: w.machine as unknown as ThingId, shown }, ctx);
			});
		const meanwhile = await amid(
			w.at.dir,
			"before",
			`${READS}merge-base`,
			() => use(false),
			() => look(a),
		);
		assert.deepEqual(meanwhile.answer, { ...NOBODY(0), hidden: 1 });
		const { answer, commands } = await withGit(w.at.dir, "", () => look(a));
		assert.deepEqual(answer, { ...NOBODY(0), hidden: 1 });
		assert.equal(commands.filter((line) => line.includes("merge-base")).length, 1);
		await use(true);
		assert.equal((await read(a)).overlaps.length, 1);
	});

	it("of the newest twelve they may read; the others are named or counted, never the hidden ones", async () => {
		const a = await fresh();
		await commit(a.folder, "shared", "a");
		const rest: Made[] = [];
		for (let i = 0; i < 29; i++) {
			const made = await fresh();
			await commit(made.folder, "shared", made.branch);
			rest.push(made);
		}
		// Two without a right from the start, one old and one new; and one new one's goes while it is read.
		const [hidden, lost] = [[rest[3]!, rest[24]!], rest[27]!];
		const may = rest.filter((each) => !hidden.includes(each));
		const { who, lose } = await helper(
			w,
			lost.h,
			[a, ...may.filter((each) => each !== lost)].map(({ h }) => h),
		);
		const { answer, commands } = await amid(
			w.at.dir,
			"before",
			`${READS}merge-base`,
			() => lose("configure"),
			() => look(a, who),
			// Not its own, the first one: the first of the others.
			DIFF,
		);
		assert.ok(answer.kind === "read", JSON.stringify(answer));
		const [old, newest] = [may.slice(0, -12), may.slice(-12).filter((each) => each !== lost)];
		assert.deepEqual(
			answer.overlaps.map(({ branch }) => branch),
			newest.map(({ branch }) => branch),
		);
		assert.deepEqual([answer.hidden, answer.clear], [3, 0]);
		assert.deepEqual(
			answer.unread,
			old.slice(-12).map(({ branch }) => branch),
		);
		assert.equal(answer.unreadMore, old.length - 12);
		assert.equal(commands.filter((line) => line.includes("merge-base")).length, 1 + 11, "nor is it read then");
		const said = JSON.stringify(answer);
		for (const { branch, h } of [...hidden, lost]) assert.ok(!said.includes(branch) && !said.includes(h.session));
	});

	it("nothing of a worktree that is not the one read any more", async () => {
		const [a, b] = [await fresh(), await fresh()];
		for (const { folder } of [a, b]) await commit(folder, "shared", folder);
		/** What is said when `act` happens after everything was read: the last command compares both commits. */
		const during = async (act: () => unknown) => {
			return (await amid(w.at.dir, "after", lastDiff(a, b), act, () => look(a))).answer;
		};
		const unread = { ...NOBODY(0), unread: [b.branch] };
		assert.deepEqual(await during(() => commit(b.folder, "later")), unread, "another commit");
		assert.deepEqual(
			await during(() => git(b.folder, "checkout", "--quiet", "-b", "away")),
			unread,
			"another branch",
		);
		git(b.folder, "checkout", "--quiet", b.branch);
		assert.deepEqual(await during(() => commit(a.folder, "later")), { kind: "unknown" }, "its own");
		open.splice(open.indexOf(b), 1);
		assert.deepEqual(await during(() => archive(b)), NOBODY(0), "archived");
	});

	it("nothing when git's own claims change right before the end", async () => {
		const [a, b] = [await fresh(), await fresh()];
		for (const { folder } of [a, b]) await commit(folder, "shared", folder);
		const unlock =
			({ folder }: Made) =>
			() =>
				git(w.at.shop, "worktree", "unlock", folder);
		const list = "worktree list";
		const during = async (act: () => unknown) =>
			(
				await amid(
					w.at.dir,
					"before",
					list,
					act,
					() => look(a),
					// Once both were compared.
					lastDiff(a, b),
				)
			).answer;
		const file = join(git(b.folder, "rev-parse", "--absolute-git-dir"), "locked");
		const claim = readFileSync(file, "utf8");
		assert.deepEqual(await during(unlock(b)), NOBODY(0), "the other one's");
		git(w.at.shop, "worktree", "lock", "--reason", claim.trim(), b.folder);
		assert.deepEqual(await during(unlock(a)), { kind: "unknown" }, "its own");
	});

	it("nothing at all of one removed or replaced meanwhile, not even that it is there", async () => {
		const a = await fresh();
		await commit(a.folder, "shared", "a");
		const store = <T>(act: (held: Reference<typeof WorktreeStore>, ctx: Ctx) => Promise<T>) =>
			w.t.host.root(async (ctx) => act(await ctx.get(WorktreeStore, {}), ctx), context);
		const rowOf = async ({ h, folder }: Made) =>
			(await store((held, ctx) => held.rows({ session: h.session }, ctx))).find(({ path }) => path === folder)!;
		const gone: Record<string, (b: Made) => unknown> = {
			removed: ({ folder }) => {
				git(w.at.shop, "worktree", "unlock", folder);
				git(w.at.shop, "worktree", "remove", folder);
			},
			"with another claim": ({ folder }) => {
				git(w.at.shop, "worktree", "unlock", folder);
				git(w.at.shop, "worktree", "lock", "--reason", "someone else", folder);
			},
			"without a row": async (b) => {
				const { worktree } = await rowOf(b);
				await store((held, ctx) => held.forget({ worktree }, ctx));
			},
			"with another row": async (b) => {
				const { worktree: _, createdAt: __, ready: ___, ...row } = await rowOf(b);
				await store(async (held, ctx) => held.finish({ worktree: await held.add(row, ctx) }, ctx));
			},
		};
		for (const [how, act] of Object.entries(gone))
			for (const seen of [true, false]) {
				const b = await fresh();
				await commit(b.folder, "shared", "b");
				const who = seen ? undefined : (await helper(w, a.h)).who;
				// The last command of the reading: both compared, or, with nothing else to read, this one's own changes.
				const last = seen ? lastDiff(a, b) : DIFF;
				const { answer } = await amid(
					w.at.dir,
					"after",
					last,
					() => act(b),
					() => look(a, who),
				);
				assert.deepEqual(answer, NOBODY(0), `${how}, ${seen ? "read" : "hidden"}`);
				await archive(b);
				open.splice(open.indexOf(b), 1);
			}
	});

	it("nor of one that was removed, though its session is open", async () => {
		const [a, b] = [await fresh(), await fresh()];
		for (const { folder } of [a, b]) await commit(folder, "shared", folder);
		git(w.at.shop, "worktree", "unlock", b.folder);
		git(w.at.shop, "worktree", "remove", b.folder);
		assert.deepEqual(await read(a), NOBODY(0));
	});

	it("a session without a worktree has nothing to compare", async () => {
		const h = await w.session();
		assert.deepEqual(await look({ h, folder: "", branch: "" }), { kind: "none" });
	});
});
