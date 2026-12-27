// The reader of Metro alone, on real worktrees with real git: every command it runs passes a test first, which may act
// right before one, or answer it. The forge is the test's own, in this process, so what happens between any two commands
// happens there every time.

import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { WorktreeId } from "../contract.ts";
import type { Line, MetroRead } from "../metro-contract.ts";
import { type End, type LineFacts, mapOf, READING, sharedOf } from "../metro-lines.ts";
import { type Mode, Readings } from "../metro-reads.ts";
import type { Opening } from "../openings.ts";
import type { WorktreeRecord } from "../store.ts";
import { claimOf } from "../worktree-git.ts";
import { pullOf } from "./forge-world.ts";
import { commit, git, repositories } from "./repositories.ts";

/** A command as a test names it: the program and its arguments, without what every git command of the reader has. */
export type Command = { readonly program: string; readonly args: string; readonly cwd: string };
/** What a command ends with instead of running. */
export type Ended = { readonly exitCode: number; readonly stdout?: string; readonly stderr?: string } | "timeout";
const NOT_FOUND: Ended = { exitCode: 1, stdout: "{}", stderr: "gh: Not Found (HTTP 404)" };

const PLAIN = ["--no-pager", "--no-optional-locks"];
function named(argv: readonly string[], cwd: string): Command {
	const at = argv[0] === "env" ? argv.indexOf("git") : 0;
	const [program = "", ...args] = argv.slice(at);
	return { program, args: args.filter((each) => !PLAIN.includes(each)).join(" "), cwd };
}

/** Waits until `holds`, for ten seconds at most: a test whose command never comes ends, and so does its process. */
export async function until(holds: () => boolean): Promise<void> {
	const end = performance.now() + 10_000;
	while (!holds()) {
		if (performance.now() > end) throw new Error(`it never came to that: ${holds}`);
		await wait(5);
	}
}

/** `count` worktrees of one repository, each with one commit adding a file of its own, or the one `shared`. */
export async function desk(count = 1, shared = false) {
	const at = await repositories();
	git(at.shop, "remote", "set-url", "origin", "git@github.com:acme/shop.git");
	const rows: WorktreeRecord[] = [];
	const heads: string[] = [];
	for (let i = 0; i < count; i++) {
		const worktree = `w${i}` as WorktreeId;
		const [path, branch] = [join(at.dir, `tree-${i}`), `pi/${i}`];
		git(at.shop, "worktree", "add", "--quiet", "--lock", "--reason", claimOf(worktree), "-b", branch, path);
		heads.push(await commit(path, shared ? "shared" : `file-${i}`, `${i}`));
		const made = { repository: at.shop, path, branch, base: "origin/main", note: "", made: true, newBranch: true };
		const session = `s${i}` as SessionId;
		rows.push({ worktree, session, machine: "m", place: "", ready: true, createdAt: i as EpochMs, ...made });
	}
	/** What the forge has: of each branch its pull request, open at its commit, checked and approved, unless changed. */
	const forge = {
		pulls: rows.map(({ branch }, i) => pullOf(i + 1, branch, heads[i]!, { user: { login: "ann" } })),
		checks: ["success"],
		/** The states of its statuses, which it keeps apart from its check-runs. */
		statuses: [] as string[],
		/** Whether its lists have one more that can't be read. */
		garbled: false,
		/** What its lists show while they are behind, not what is so. */
		listed: undefined as undefined | ReturnType<typeof pullOf>[],
		/** A repository that has none. */
		unknown: "",
		reviews: (number: number): unknown[] => [
			{ state: "APPROVED", commit_id: forge.pulls[number - 1]!.head.sha, user: { login: "bo" } },
		],
	};
	const answered = (args: string): unknown => {
		if (forge.unknown !== "" && args.includes(`repos/${forge.unknown}`)) return [];
		const path = args.split(" ").at(-1)!.replace("repos/acme/shop", "").replace(/\?.*$/, "");
		const [, number = "", reviews] = /^\/pulls\/(\d+)(\/reviews)?$/.exec(path) ?? [];
		if (path === "/pulls" && forge.garbled) {
			const [first] = forge.pulls;
			return [first, { ...first, number: 9, head: { ...first!.head, sha: null } }];
		}
		if (path === "/pulls")
			return (forge.listed ?? forge.pulls).filter(({ head }) => args.includes(`head=acme:${head.ref} `));
		if (reviews !== undefined) return forge.reviews(Number(number));
		if (number !== "") return forge.pulls[Number(number) - 1];
		if (path.endsWith("/check-runs"))
			return {
				total_count: forge.checks.length,
				check_runs: forge.checks.map((each) =>
					each === "queued" ? { status: each, conclusion: null } : { status: "completed", conclusion: each },
				),
			};
		return { total_count: forge.statuses.length, statuses: forge.statuses.map((status) => ({ status })) };
	};
	const ran: Command[] = [];
	const errors: unknown[] = [];
	const ends = new AbortController();
	const its = {
		at,
		rows,
		heads,
		forge,
		/** Every command so far. */
		ran,
		errors,
		now: 1_000_000,
		drafts: rows.map(() => ""),
		working: false,
		touchedAt: 1,
		busy: (_key: string) => false,
		/** What was asked for from any of the branches. */
		opening: null as Opening | null,
		/** Where its git says origin is: each worktree's own, or the one of all. */
		origins: [] as string[],
		/** Called when something is known that was not. */
		told: () => {},
		/** Called before each command; what it answers (`Ended`) is how that ends, without having run. */
		before: (_command: Command, _stop: AbortSignal | undefined): unknown => undefined,
	};
	const reach = async ({ path }: WorktreeRecord) => {
		const node = new NodeExecutionEnv({ cwd: path }) as unknown as ExecutionEnv;
		return new Proxy(node, {
			get: (target, name) => {
				const value = Reflect.get(target, name);
				if (name !== "exec") return typeof value === "function" ? value.bind(target) : value;
				const exec: ExecutionEnv["exec"] = async (argv, options, ctx) => {
					const command = named(argv as readonly string[], options?.cwd ?? path);
					ran.push(command);
					const origin = command.args.startsWith("remote get-url")
						? its.origins[rows.findIndex((row) => row.path === command.cwd)]
						: undefined;
					const told = origin === undefined ? undefined : { exitCode: 0, stdout: `${origin}\n` };
					const own = ((await its.before(command, ctx.abortSignal)) ?? told) as Ended | undefined;
					const asked =
						command.program === "gh" && own === undefined ? { answer: answered(command.args) } : undefined;
					const end =
						own ??
						(asked === undefined
							? undefined
							: asked.answer === undefined
								? NOT_FOUND
								: { exitCode: 0, stdout: JSON.stringify(asked.answer) });
					if (end === undefined) return target.exec(argv, options, ctx);
					if (end === "timeout") return { ok: false, error: { code: "timeout", message: "timeout" } } as never;
					options?.onOutput?.(end.stdout ?? "", ctx, { stream: "stdout" } as never);
					if (end.stderr !== undefined) options?.onOutput?.(end.stderr, ctx, { stream: "stderr" } as never);
					return { ok: true, value: { exitCode: end.exitCode } } as never;
				};
				return exec;
			},
		});
	};
	const readings = new Readings({
		reach,
		openingOf: async () => its.opening,
		openings: () => ({ of: async () => its.opening }),
		busy: (key) => its.busy(key),
		told: () => its.told(),
		failed: (error) => errors.push(error),
		now: () => its.now as EpochMs,
	});
	const ids = rows.map(({ worktree }) => worktree);
	/** The map a person with every right gets of all that is known now. */
	const map = (): MetroRead => {
		const known = new Map(readings.known(ids).map((each) => [each.worktree, each]));
		const endOf = ({ session, worktree }: WorktreeRecord): End => {
			const said = known.get(worktree);
			const { changes = READING, pairs = [], gone = true } = said ?? {};
			return { session, worktree: gone ? null : worktree, place: "shop", isReadable: !gone, changes, pairs };
		};
		const facts = rows.flatMap((row, i): LineFacts[] => {
			const said = known.get(row.worktree);
			if (said === undefined || said.gone) return [];
			return [
				{
					session: row.session,
					name: row.session,
					worktree: row.worktree,
					branch: row.branch,
					worker: false,
					createdAt: i,
					agent: its.working ? "working" : "idle",
					may: true,
					git: said.git,
					forge: said.forge,
					parted: said.parted,
					settled: said.settled,
					draft: its.drafts[i]!,
					asks: [],
					busy: said.busy,
					shared: sharedOf(endOf(row), rows.map(endOf)),
				},
			];
		});
		return mapOf(facts, "known");
	};
	const want = (mode: Mode): void => {
		const { working } = its;
		const wishes = rows.map((row) => ({ row, working, touchedAt: its.touchedAt as EpochMs }));
		readings.want(wishes, mode, withAbortSignal(ends.signal, context));
	};
	return Object.assign(its, {
		readings,
		map,
		line: (i = 0): Line => map().lines.find(({ session }) => session === `s${i}`)!,
		waits: (i = 0): readonly string[] =>
			map()
				.lines.find(({ session }) => session === `s${i}`)!
				.waits.map(({ kind }) => kind),
		want,
		ctx: withAbortSignal(ends.signal, context),
		/** Wishes, and waits until all of it is read; a map told on the way wishes for what does not hold any more. */
		read: async (mode: Mode = "new", later = 0): Promise<void> => {
			its.now += later;
			want(mode);
			await readings.done();
			want("new");
			await readings.done();
		},
		/** The commands since the first `from`, of `program` alone if there is one. */
		since: (from: number, program?: string) =>
			ran.slice(from).filter((each) => program === undefined || each.program === program),
		close: async () => {
			ends.abort();
			await readings.done();
			await at.remove();
		},
	});
}
export type Desk = Awaited<ReturnType<typeof desk>>;
