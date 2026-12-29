// What Metro says when something is lost: a machine, the forge, one slow worktree, a commit made in the middle, and
// that it stays away from a worktree Pi is changing. On a real server where that is quick, else the reader alone on real
// worktrees, with the forge's commands of the test's own.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import {
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	type SessionId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SshHost } from "@earendil-works/pi-roam/v1/ssh";
import type { WorktreeId } from "../contract.ts";
import { SessionLifecycle } from "../lifecycle-contract.ts";
import type { MetroRead } from "../metro-contract.ts";
import { type Known, Readings } from "../metro-reads.ts";
import type { Opening } from "../openings.ts";
import type { WorktreeRecord } from "../store.ts";
import { claimOf } from "../worktree-git.ts";
import { amid, ending, withGit } from "./between.ts";
import { type ForgeWorld, forgeWorld, LOGIN, pullOf } from "./forge-world.ts";
import { until } from "./metro-desk.ts";
import { agentIs, lineOf, type Made, type Metro, openMetro, reviewed, working } from "./metro-world.ts";
import { COPY } from "./plugin-copy.ts";
import { commit, git, repositories } from "./repositories.ts";
import { SSH_SKIP, type SshServer, sshServer } from "./ssh.ts";
import { create, madeAt, type Placed, type World, world } from "./world.ts";

let w: World;
const opened: Metro[] = [];
afterEach(async () => {
	for (const metro of opened.splice(0)) await metro.close();
});
const open = async (at: Placed): Promise<Metro> => {
	const metro = await openMetro(w.t, w.owner, at.workspace);
	opened.push(metro);
	return metro;
};

describe("on a server", () => {
	let forge: ForgeWorld;
	before(async () => {
		w = await world();
		forge = await forgeWorld(w.at);
	});
	after(() => w?.close());
	beforeEach(() => forge.set({}));
	const approved = ({ branch, head }: Made) => ({
		pulls: [pullOf(1, branch, head, { user: { login: "ann" } })],
		checks: ["success"],
		reviews: [{ ...reviewed(head), stale: false }],
	});

	it("24: one worktree where git hangs holds up no other line", async () => {
		const at = await w.project("Slow", { on: true });
		const made: Made[] = [];
		for (let i = 0; i < 8; i++) made.push(await working(w, at, `slow-${i}`));
		const slow = made[2]!;
		const go = join(w.at.dir, "go");
		const script = `case "$PWD $*" in "${slow.folder} "*status*) while [ ! -e '${go}' ]; do sleep 0.05; done;; esac`;
		const { answer } = await withGit(w.at.dir, script, async () => {
			const metro = await open(at);
			try {
				const isDone = (map: MetroRead, of: Made) => lineOf(map, of)?.forgeAt != null;
				const map = await metro.until(
					(now) => made.every((each) => each === slow || isDone(now, each)),
					"the seven others",
				);
				assert.equal(existsSync(go), false);
				return lineOf(map, slow)!;
			} finally {
				await writeFile(go, "");
				await metro.settled();
			}
		});
		assert.deepEqual([answer.stations.copy.kind, answer.says], ["reading", "reading"]);
		assert.equal(lineOf(await opened[0]!.settled(), slow)?.stations.commits.kind, "some");
	});

	it("25: the forge's word can't be read, or is a no: each says why, and git's facts stay", async () => {
		const at = await w.project("Refuses", { on: true });
		const a = await working(w, at, "refuses");
		git(w.at.shop, "remote", "set-url", "origin", "ssh://git@git.example.test:2222/acme/shop.git");
		try {
			await forge.set({ ...approved(a), logins: [LOGIN] });
			const metro = await open(at);
			const first = lineOf(await metro.settled(), a)!;
			assert.deepEqual([first.host, first.waits[0]?.kind], ["git.example.test", "merge"]);
			const others = Array.from({ length: 50 }, (_, i) => pullOf(i + 1, a.branch, a.head, { state: "closed" }));
			const full = { ...approved(a), logins: [LOGIN], pulls: others, ignoresHead: true };
			const cases = [
				["unclear", { fail: { pulls: "garbage" } }],
				["noSignIn", { fail: { pulls: 401 } }],
				["forgeRefused", { fail: { pulls: 404 } }],
				["manySignIns", { logins: [LOGIN, { ...LOGIN, name: "again" }] }],
				["otherHost", { logins: [] }],
				["unclear", full],
			] as const;
			for (const [reason, state] of cases) {
				await forge.set({ ...approved(a), logins: [LOGIN], ...state });
				await agentIs(w, a, "none");
				const is = (map: MetroRead) => {
					const { pull } = lineOf(map, a)!.stations;
					return pull.kind === "unknown" && pull.reason === reason;
				};
				const line = lineOf(await metro.until(is, reason), a)!;
				for (const station of ["checks", "review", "merged"] as const)
					assert.equal(line.stations[station].kind, "unknown", `${reason}: ${station}`);
				assert.deepEqual([line.stations.commits, line.waits], [{ kind: "some", count: 1 }, []]);
				// Known again in between, so that each is seen to come.
				await forge.set({ ...approved(a), logins: [LOGIN] });
				await agentIs(w, a, "none");
				await metro.until((map) => lineOf(map, a)!.stations.pull.kind === "open", "known again");
			}
			for (const [station, fail] of [
				["checks", { checks: "garbage" }],
				["review", { reviews: 403 }],
			] as const) {
				await forge.set({ ...approved(a), logins: [LOGIN], fail });
				await agentIs(w, a, "none");
				const map = await metro.until((now) => lineOf(now, a)!.stations[station].kind === "unknown", station);
				assert.deepEqual([lineOf(map, a)!.stations.pull.kind, lineOf(map, a)!.waits], ["open", []]);
			}
			await forge.installed("tea", false);
			await agentIs(w, a, "none");
			await metro.until((map) => {
				const { pull } = lineOf(map, a)!.stations;
				return pull.kind === "unknown" && pull.reason === "noTool";
			}, "no command");
		} finally {
			await forge.installed("tea", true);
			git(w.at.shop, "remote", "set-url", "origin", "git@github.com:acme/shop.git");
		}
	});

	it("26: a commit made between the pull request and the reviews: nothing is approved, and nothing ready", async () => {
		const at = await w.project("Moves", { on: true });
		const a = await working(w, at, "moves");
		await forge.set(approved(a));
		let next = "";
		let metro: Metro | undefined;
		await amid(
			w.at.dir,
			"before",
			"rev-parse --path-format=absolute",
			async () => {
				next = await commit(a.folder, "moved-on");
			},
			async () => {
				metro = await open(at);
				await metro.until((map) => {
					const { tree, stations } = lineOf(map, a)!;
					return tree.kind === "read" && tree.commit === next && stations.review.kind !== "reading";
				}, "the later commit");
				await metro.settled();
			},
			// Where its origin is was asked: from there on it is the forge's turn.
			"remote get-url",
		);
		const line = lineOf(await metro!.settled(), a)!;
		assert.deepEqual([line.stations.review.kind, line.stations.checks.kind], ["old", "old"]);
		assert.deepEqual(line.stations.commits, { kind: "some", count: 2 });
		for (const said of metro!.told()) {
			const map = JSON.parse(said) as MetroRead;
			const was = map.kind === "read" ? lineOf(map, a) : undefined;
			if (was === undefined) continue;
			assert.notEqual(was.stations.review.kind, "approved", said);
			// The later commit is not on the pull request: once all was read of it, that is what waits, and nothing else.
			const isPush = was.tree.kind === "read" && was.tree.commit === next && was.waits[0]?.kind === "push";
			assert.equal(was.waits.length, isPush ? 1 : 0, said);
		}
	});

	it("a reading under way is stopped when a person looks whether a worktree may go: it is no process in the way", async () => {
		const at = await w.project("Stops", { on: true });
		const a = await working(w, at);
		const reached = join(w.at.dir, "reached");
		// Metro's own look at the worktree, which would take long.
		const script = `case "$PWD $*" in "${a.folder} "*--branch*) : > '${reached}'; sleep 15;; esac`;
		await withGit(w.at.dir, script, async () => {
			const metro = await open(at);
			await until(() => existsSync(reached));
			const began = Date.now();
			const answer = await w.as(async (ctx) =>
				(await ctx.get(SessionLifecycle, { session: a.session })).inspect({ worktree: a.worktree }, ctx),
			);
			assert.equal(answer.kind, "removable", JSON.stringify(answer));
			assert.ok(Date.now() - began < 10_000);
			await metro.close();
			opened.splice(0);
		});
		assert.equal(lineOf(await (await open(at)).settled(30_000), a)?.stations.copy.kind, "stands");
	});

	it("27: while a worktree is removed no git is started there, and then its line is gone", async () => {
		const at = await w.project("Removes", { on: true });
		const [a, b] = [await working(w, at), await working(w, at, "removes")];
		const metro = await open(at);
		await metro.settled();
		let waits: boolean | undefined;
		const lifecycle = await w.as(async (ctx) => {
			const held = await ctx.get(SessionLifecycle, { session: a.session });
			const answer = await held.inspect({ worktree: a.worktree }, ctx);
			assert.ok(answer.kind === "removable", JSON.stringify(answer));
			const { seal } = answer;
			return amid(
				w.at.dir,
				"before",
				"worktree remove",
				async () => {
					git(w.at.dir, "version", "--build-options");
					await agentIs(w, a, "none");
					await metro.look(true);
					await wait(1000);
					waits = lineOf(metro.now() as MetroRead, a)?.busy;
					git(w.at.dir, "version", "--build-options");
				},
				async () => {
					const removed = await held.remove({ worktree: a.worktree, seal, ignoredToo: false }, ctx);
					await metro.until((now) => lineOf(now, a) === undefined, "removed");
					await metro.settled();
					return removed;
				},
			);
		});
		assert.equal(lifecycle.answer.kind, "removed");
		const { commands } = lifecycle;
		const marks = commands.flatMap((line, i) => (line === "version --build-options" ? [i] : []));
		assert.equal(marks.length, 2);
		assert.deepEqual(commands.slice(marks[0]! + 1, marks[1]), []);
		assert.equal(waits, true, "it was to be read again");
		assert.ok(lineOf(await metro.settled(), b) !== undefined);
	});
});

describe("a session that does not say where it works", () => {
	/** The sessions that never answer that, whoever asks. */
	const silent = new Set<string>();
	before(async () => {
		w = await world();
		// The plugin asks a session through one function: in the server's copy it does not answer for these.
		const file = join(COPY, "session.ts");
		const text = await readFile(file, "utf8");
		const real = "export function mainLocation(";
		assert.ok(text.includes(real));
		Object.assign(globalThis, { metroSilent: silent });
		const instead = `
export function mainLocation(host: Host, session: SessionId, context: Context): Promise<Location | null> {
	const { metroSilent } = globalThis as unknown as { metroSilent?: ReadonlySet<string> };
	if (metroSilent?.has(session) !== true) return whereItIs(host, session, context);
	return new Promise((_, reject) => context.abortSignal?.addEventListener("abort", () => reject(new Error("silent"))));
}
`;
		await writeFile(file, `${text.replace(real, "function whereItIs(")}${instead}`);
		await w.t.apply(context);
	});
	after(async () => {
		Reflect.deleteProperty(globalThis, "metroSilent");
		await w?.close();
	});

	it("stays a line, not known, holds up no other, and is read once it does", async () => {
		const at = await w.project("Silent", { on: true });
		const [near, far] = [await working(w, at, "near-silent"), await working(w, at, "far-silent")];
		silent.add(far.session);
		const began = Date.now();
		const metro = await open(at);
		await metro.until((map) => lineOf(map, near)?.forgeAt != null, "the other line");
		assert.ok(Date.now() - began < 5000, "told while the silent one is waited for");
		const map = await metro.until((now) => lineOf(now, far)?.says === "unreachable", "the silent one");
		const line = lineOf(map, far)!;
		assert.deepEqual([line.stations.copy.kind, line.waits, line.gitAt], ["unknown", [], null]);
		// Without a forge the other's pull request is not known, either.
		assert.deepEqual([map.lines.length, map.more, map.unsure, map.readAt], [2, 0, 2, null]);
		silent.clear();
		await metro.look();
		const after = await metro.until((now) => lineOf(now, far)?.stations.copy.kind === "stands", "it says so again");
		assert.equal(after.lines.length, 2);
	});

	it("shares nothing any more with one it was compared with: the other counts it as not read", async () => {
		const at = await w.project("Shared silent", { on: true });
		const [near, far] = [await working(w, at, "both-silent"), await working(w, at, "both-silent")];
		await commit(far.folder, "both-silent", "otherwise");
		const metro = await open(at);
		const map = await metro.settled();
		assert.deepEqual(lineOf(map, near)?.shared, {
			kind: "read",
			with: [{ session: far.session, files: ["both-silent"], more: 0 }],
			unread: 0,
		});
		silent.add(far.session);
		await metro.look();
		const later = await metro.until((now) => lineOf(now, far)?.says === "unreachable", "the silent one");
		assert.equal(lineOf(later, far)?.shared.kind, "unknown");
		assert.deepEqual(lineOf(later, near)?.shared, { kind: "read", with: [], unread: 1 });
		silent.clear();
		await metro.look();
		await metro.until((now) => {
			const shared = lineOf(now, near)?.shared;
			return shared?.kind === "read" && shared.with.length === 1;
		}, "told again");
	});
});

describe("over SSH", { skip: SSH_SKIP }, () => {
	let ssh: SshServer;
	before(async () => {
		w = await world();
		ssh = await sshServer(join(w.at.dir, "ssh"));
	});
	after(async () => {
		await ssh?.cut();
		await w?.close();
	});

	it("22: the lines of a lost host are out of reach, the others are read", async () => {
		const at = await w.project("Far", { on: true });
		const machine = await w.t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const input = {
				address: { host: "127.0.0.1", port: ssh.port, user: ssh.user },
				hostKeys: [ssh.hostKey],
				signIn: { kind: "system" },
			};
			const [workspace, by] = [await things.pi({}, ctx), { kind: "person", person: w.owner.person }];
			return (await makeThing(things, SshHost, { workspace, name: "Far", input, by } as never, ctx)).thing as never;
		}, context);
		const near = await working(w, at, "near");
		const h = await w.session(w.at.shop, machine);
		await w.moveTo(at, h);
		await commit(madeAt(await create(w, h.session)), "far");
		const far = { h };
		const metro = await open(at);
		const map = await metro.settled();
		for (const each of [near, far]) assert.deepEqual(lineOf(map, each)?.stations.commits, { kind: "some", count: 1 });
		await ssh.cut();
		for (const each of [near, far]) await agentIs(w, each, "none");
		const lost = await metro.until((now) => lineOf(now, far)?.says === "unreachable", "out of reach");
		const line = lineOf(lost, far)!;
		for (const [station, fact] of Object.entries(line.stations))
			assert.equal(fact.kind === "unknown" && fact.reason, "unreachable", station);
		const after = lineOf(await metro.settled(), near)!;
		assert.deepEqual([after.stations.copy.kind, after.stations.commits.kind], ["stands", "some"]);
		assert.ok(after.gitAt! > lineOf(map, near)!.gitAt!, "read again meanwhile");
	});
});

describe("the reader alone", () => {
	/** Eight worktrees of one repository, each with a commit, as the store has them. */
	async function eight() {
		const at = await repositories();
		const rows: WorktreeRecord[] = [];
		git(at.shop, "remote", "set-url", "origin", "git@github.com:acme/shop.git");
		for (let i = 0; i < 8; i++) {
			const worktree = `w${i}` as WorktreeId;
			const [path, branch] = [join(at.dir, `tree-${i}`), `pi/${i}`];
			git(at.shop, "worktree", "add", "--quiet", "--lock", "--reason", claimOf(worktree), "-b", branch, path);
			await commit(path, `file-${i}`);
			const session = `s${i}` as SessionId;
			const made = { repository: at.shop, path, branch, base: "origin/main", note: "", made: true, newBranch: true };
			rows.push({ worktree, session, machine: "m", place: "", ready: true, createdAt: i as EpochMs, ...made });
		}
		return { at, rows };
	}
	const wishes = (rows: readonly WorktreeRecord[]) =>
		rows.map((row) => ({ row, working: false, touchedAt: 1 as EpochMs }));

	it("reads again what is old, each in its time, and at once what someone wants to see now", async () => {
		const { at, rows } = await eight();
		const PATH = process.env.PATH;
		const ends = new AbortController();
		try {
			const forge = await forgeWorld(at);
			const [row] = rows as [WorktreeRecord];
			const head = git(row.path, "rev-parse", "HEAD");
			let [now, counted, working, touchedAt] = [1_000_000, 0, false, 1];
			let opening: Opening | null = null;
			const readings = new Readings({
				reach: async ({ path }) =>
					ending(
						path,
						(argv) => {
							if (argv.includes("rev-list")) counted += 1;
							return false;
						},
						async () => undefined,
					),
				openingOf: async () => opening,
				openings: () => ({ of: async () => opening }),
				busy: () => false,
				told: () => {},
				failed: (error) => assert.fail(String(error)),
				now: () => now as EpochMs,
			});
			const ctx = withAbortSignal(ends.signal, context);
			/** How often git and the forge were read for a wish `mode`, `later` ms after the last. */
			const read = async (mode: "new" | "tick" | "now", later: number) => {
				now += later;
				const [git, asked] = [counted, (await forge.calls()).length];
				readings.want([{ row, working, touchedAt: touchedAt as EpochMs }], mode, ctx);
				await readings.done();
				const calls = (await forge.calls()).slice(asked);
				// Each reading begins with a list; that of an open one ends with another, after its checks.
				const isList = calls.map((each) => each.at(-1)!.endsWith("/pulls"));
				return [counted - git, isList.filter((is, i) => is && (i === 0 || isList[i - 1])).length];
			};
			const MIN = 60_000;
			const set = (more: Record<string, unknown>) =>
				forge.set({ pulls: [pullOf(1, row.branch, head, more)], checks: ["success"] });
			const steps = async (
				what: string,
				...each: readonly (readonly ["new" | "tick" | "now", number, number, number])[]
			) => {
				for (const [mode, later, git, asked] of each)
					assert.deepEqual(await read(mode, later), [git, asked], `${what}: ${mode} after ${later}`);
			};
			await steps("no pull request", ["new", 0, 1, 1], ["new", 20 * MIN, 0, 0]);
			await steps(
				"no pull request",
				["now", 0, 1, 1],
				["now", 4000, 0, 0],
				["now", 2000, 1, 0],
				["now", 10_000, 1, 1],
			);
			// Git is read with the forge each time: what the forge says is held against that.
			await steps("at rest", ["tick", 9 * MIN, 0, 0], ["tick", 2 * MIN, 1, 0], ["tick", 5 * MIN, 1, 1]);
			opening = { id: "o1", last: 1, pending: false } as Opening;
			await set({ user: { login: "ann" } });
			await steps("sent since", ["tick", 0, 1, 1], ["tick", 0, 0, 0]);
			await steps("open", ["tick", 4 * MIN, 0, 0], ["tick", 2 * MIN, 1, 1]);
			working = true;
			touchedAt += 1;
			await steps("at work", ["new", 0, 0, 0], ["tick", 1 * MIN, 0, 0], ["tick", 2 * MIN, 1, 0]);
			working = false;
			touchedAt += 1;
			await set({ state: "closed", merged_at: "2026-12-27T10:00:00Z" });
			await steps("stopped", ["new", 0, 1, 1], ["new", 0, 0, 0]);
			await steps("merged at this commit", ["tick", 20 * MIN, 1, 0], ["tick", 9 * MIN, 0, 0], ["now", 0, 1, 1]);
			await commit(row.path, "since");
			await steps("a commit since", ["tick", 11 * MIN, 1, 1]);
			assert.equal(readings.known([row.worktree]).length, 1);
			now += 31 * MIN;
			readings.want([], "tick", ctx);
			assert.deepEqual(readings.known([row.worktree]), [], "nobody asked for it in half an hour");
		} finally {
			ends.abort();
			process.env.PATH = PATH;
			await at.remove();
		}
	});

	it("23: a forge that never answers is asked by two at once, and the others take their word", async () => {
		const { at, rows } = await eight();
		const ends = new AbortController();
		try {
			let [asked, most, there, now] = [0, 0, 0, 1_000_000];
			const silent = async () => {
				asked += 1;
				there += 1;
				most = Math.max(most, there);
				await wait(700);
				there -= 1;
				return { ok: false, error: { code: "timeout", message: "timeout" } };
			};
			const readings = new Readings({
				reach: async ({ path }) => ending(path, ([program]) => program === "gh", silent),
				openingOf: async () => null,
				openings: () => ({ of: async () => null }),
				busy: () => false,
				told: () => {},
				failed: (error) => assert.fail(String(error)),
				now: () => now as EpochMs,
			});
			const ctx = withAbortSignal(ends.signal, context);
			const ids = rows.map(({ worktree }) => worktree);
			readings.want(wishes(rows), "new", ctx);
			await readings.done();
			assert.deepEqual([asked, most], [2, 2]);
			const isSilent = (each: Known) =>
				each.forge.kind === "read" && "reason" in each.forge.pulls
					? [each.git.kind, each.forge.pulls.reason, each.forge.pulls.detail]
					: each;
			const word = ["read", "unclear", "gh took too long"];
			assert.deepEqual(
				readings.known(ids).map(isSilent),
				ids.map(() => word),
			);
			// Asked for again soon after, they still do; a minute later it is asked again.
			now += 30_000;
			readings.want(wishes(rows), "now", ctx);
			await readings.done();
			assert.equal(asked, 2);
			now += 61_000;
			readings.want(wishes(rows), "now", ctx);
			await readings.done();
			assert.deepEqual([asked, most], [4, 2]);
		} finally {
			ends.abort();
			await at.remove();
		}
	});
});
