// A small world for Metro's reader, all in memory: worktrees with their commits and files, origin's default branch, two
// repositories on a forge with several pull requests of a branch, checks, reviews, openings, and who says where they work.
// Its past is kept moment by moment, so what is told later can be held against what was so. git and `gh` answer from it
// (`World.exec`), and any event of a plan may happen between two commands, or inside `git status`, which reads the commit
// before the files.

import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { WorktreeId } from "../contract.ts";
import type { Opening } from "../openings.ts";
import type { WorktreeRecord } from "../store.ts";
import { claimOf } from "../worktree-git.ts";

/** A random number of `seed`'s, the same ones each time. */
export function random(seed: number): (below: number) => number {
	let state = seed >>> 0;
	return (below) => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) % below;
	};
}

export const PLACES = ["acme/shop", "fork/shop"] as const;
export const AUTHOR = "ann";
const REVIEWERS = ["bo", "cy", "di", AUTHOR];

/** A pull request of worktree `of`'s branch. */
export type Pull = {
	readonly number: number;
	readonly of: number;
	readonly commit: string;
	readonly state: "open" | "closed" | "merged";
	readonly draft: boolean;
	readonly base: string;
	readonly reviews: readonly { readonly by: string; readonly state: string; readonly commit: string }[];
};
export type Tree = {
	readonly commit: string;
	readonly files: number;
	/** git has it with its session's claim; its folder is there. */
	readonly held: boolean;
	readonly there: boolean;
	/** Its session says that it works there. */
	readonly placed: boolean;
	readonly working: boolean;
	readonly touchedAt: number;
	readonly stoppedAt: number;
	readonly draft: boolean;
};
/** All there is at one moment. */
export type Moment = {
	readonly at: number;
	readonly trees: readonly Tree[];
	readonly base: string;
	/** Which of `PLACES` origin is. */
	readonly origin: 0 | 1;
	readonly pulls: readonly [readonly Pull[], readonly Pull[]];
	/** Each commit's check-runs, and its statuses, which a forge keeps apart and answers one after the other. */
	readonly checks: Readonly<Record<string, readonly string[]>>;
	readonly statuses: Readonly<Record<string, readonly string[]>>;
	/** By place and worktree: `0-1`. */
	readonly openings: Readonly<Record<string, Opening>>;
};
type Commit = {
	readonly parents: readonly string[];
	readonly files: readonly string[];
	readonly depth: number;
	here: boolean;
};

/** What can happen: `kind` to worktree `of`, in a way `how` picks. `when`: right before that command, by its number. */
export type Event = { readonly when: number; readonly kind: string; readonly of: number; readonly how: number };
/** How a command fails instead of answering. */
const FAULTS = ["timeout", "garbage", "refused", "lost"] as const;
/** Which command it is that fails: the very next one, or the next of these. */
const FAILING = [
	"/pulls/",
	"",
	"",
	"--is-ancestor",
	"rev-list",
	"status",
	"symbolic-ref",
	"/pulls",
	"check-runs",
	"/reviews",
	"get-url",
];

/** Each kind, how often it is picked. */
export const KINDS: readonly (readonly [string, number])[] = [
	["commit", 6],
	["reset", 2],
	["dirty", 6],
	["clean", 5],
	["push", 5],
	["pushElsewhere", 4],
	["open", 4],
	["openElsewhere", 2],
	["openBeside", 2],
	["lag", 3],
	["lose", 3],
	["garble", 2],
	["retarget", 2],
	["reopen", 2],
	["contradict", 3],
	["bare", 2],
	["lapse", 2],
	["close", 5],
	["merge", 5],
	["draft", 4],
	["ready", 3],
	["check", 7],
	["status", 4],
	["swap", 2],
	["review", 10],
	["base", 4],
	["takeOver", 4],
	["origin", 3],
	["opening", 4],
	["settle", 2],
	["unsaid", 2],
	["said", 2],
	["unlock", 1],
	["lock", 1],
	["away", 1],
	["back", 1],
	["work", 3],
	["stop", 5],
	["title", 2],
	["fault", 9],
	["look", 3],
];

const sha = (n: number) => (n + 1).toString(16).padStart(4, "0").repeat(10);
const said = (exitCode: number, stdout = "", stderr = "") => ({ exitCode, stdout, stderr });

/** One answer of the forge about pull request `pull` of place `place`. */
export type Answer = {
	readonly at: number;
	readonly row: number;
	readonly place: 0 | 1;
	readonly pull: Pull;
	/** It is from a list, which may be behind; else of that very one. */
	readonly isListed: boolean;
};
/** A list that was behind, as it was given. */
export type Behind = {
	readonly at: number;
	readonly row: number;
	readonly place: 0 | 1;
	readonly pulls: readonly Pull[];
	/** Those it lacks, by number. */
	readonly lacks: readonly number[];
	/** Those it has closed that are not. */
	readonly doubts: readonly number[];
};

export class World {
	readonly commits = new Map<string, Commit>();
	readonly moments: Moment[] = [];
	readonly rows: WorktreeRecord[];
	/** What the forge said of each pull request, and when it answered for which worktree at all. */
	readonly answers: Answer[] = [];
	readonly forge: { readonly at: number; readonly row: number }[] = [];
	readonly behind: Behind[] = [];
	/** For how many more of its answers a forge leaves out the repository each pull request comes from. */
	#bare = 0;
	#blank: null | "" = null;
	/**
	 * What lists show while they are behind, and how many more of them do. `garbled`: the number of one that can't be read;
	 * `closed`: of one they have closed, whatever it is.
	 */
	#lag:
		| {
				readonly pulls: Moment["pulls"];
				readonly garbled?: number;
				readonly closed?: number;
				wait?: number;
				left: number;
		  }
		| undefined;
	/** When any command was asked. */
	readonly asked: number[] = [];
	/** What happened, in words, when asked for. */
	readonly story: string[] | undefined;
	/** The commands so far, and what is still to happen before one of them. */
	steps = 0;
	#left: Event[];
	/** Called when somebody looks in the middle of a reading. */
	onLook: () => void = () => {};
	onAgents: () => void = () => {};
	/** Called before each command: what is known may have been told by then. */
	onStep: () => void = () => {};

	constructor(count: number, events: readonly Event[], tells = false) {
		this.story = tells ? [] : undefined;
		this.#left = [...events].sort((a, b) => a.when - b.when);
		const root = this.#make([], ["readme"], true);
		const trees = Array.from({ length: count }, (_, i): Tree => {
			const commit = this.#make([root], [i % 2 === 0 ? "shared" : `file-${i}`], true);
			return {
				commit,
				files: 0,
				held: true,
				there: true,
				placed: true,
				working: false,
				touchedAt: 1,
				stoppedAt: 0,
				draft: true,
			};
		});
		this.moments.push({
			at: 1_000_000,
			trees,
			base: root,
			origin: 0,
			pulls: [[], []],
			checks: {},
			statuses: {},
			openings: {},
		});
		this.rows = trees.map((_, i) => ({
			worktree: `w${i}` as WorktreeId,
			session: `s${i}` as SessionId,
			machine: "m",
			repository: "/r/shop",
			path: `/r/tree-${i}`,
			branch: `pi/${i}`,
			base: "origin/main",
			note: "",
			made: true,
			newBranch: true,
			place: "",
			ready: true,
			createdAt: i as EpochMs,
		}));
	}

	get now(): Moment {
		return this.moments.at(-1)!;
	}
	/** Time goes on by `ms`, and nothing else. */
	pass(ms: number): void {
		this.#set({});
		this.moments.push({ ...this.now, at: this.now.at + ms });
	}
	#set(change: Partial<Moment>): void {
		this.moments.push({ ...this.now, ...change, at: this.now.at + 1 });
	}
	#tree(of: number, change: Partial<Tree>): void {
		this.#set({ trees: this.now.trees.map((tree, i) => (i === of ? { ...tree, ...change } : tree)) });
	}
	#pull(place: 0 | 1, number: number, change: Partial<Pull>): void {
		const pulls = this.now.pulls.map((all, i) =>
			i === place ? all.map((each) => (each.number === number ? { ...each, ...change } : each)) : all,
		);
		this.#set({ pulls: pulls as unknown as Moment["pulls"] });
	}
	#make(parents: readonly string[], files: readonly string[], here: boolean): string {
		const id = sha(this.commits.size);
		const depth = Math.max(0, ...parents.map((each) => this.commits.get(each)!.depth + 1));
		this.commits.set(id, { parents, files, depth, here });
		return id;
	}

	/** Every commit up to `commit`. */
	readonly #before = new Map<string, ReadonlySet<string>>();
	before(commit: string): ReadonlySet<string> {
		const known = this.#before.get(commit);
		if (known !== undefined) return known;
		const all = new Set([commit]);
		for (const parent of this.commits.get(commit)!.parents) for (const each of this.before(parent)) all.add(each);
		this.#before.set(commit, all);
		return all;
	}
	isBefore(one: string, other: string): boolean {
		return this.before(other).has(one);
	}
	/** How many commits `commit` has that `base` lacks. */
	countOf(commit: string, base: string): number {
		const theirs = this.before(base);
		return [...this.before(commit)].filter((each) => !theirs.has(each)).length;
	}
	#mergeBase(one: string, other: string): string {
		const common = [...this.before(one)].filter((each) => this.before(other).has(each));
		return common.sort((a, b) => this.commits.get(b)!.depth - this.commits.get(a)!.depth)[0]!;
	}
	/** Each file as it is in `commit`, by the last commit that wrote it. */
	#filesOf(commit: string): ReadonlyMap<string, string> {
		const all = [...this.before(commit)].sort((a, b) => this.commits.get(a)!.depth - this.commits.get(b)!.depth);
		return new Map(all.flatMap((each) => this.commits.get(each)!.files.map((file) => [file, each] as const)));
	}
	#apart(one: string, other: string): string[] {
		const [a, b] = [this.#filesOf(one), this.#filesOf(other)];
		return [...new Set([...a.keys(), ...b.keys()])].filter((file) => a.get(file) !== b.get(file)).sort();
	}
	/** The files both change since `base`, and have not alike. */
	shared(one: string, other: string, base: string): string[] {
		const [a, b] = [one, other].map((each) => this.#apart(this.#mergeBase(base, each), each));
		return this.#apart(one, other).filter((file) => a!.includes(file) && b!.includes(file));
	}

	/** What `event` does; nothing when there is nothing it could do that to. */
	happen({ kind, of: which, how }: Event): void {
		const of = which % this.rows.length;
		const { trees, origin, pulls, base } = this.now;
		const tree = trees[of]!;
		const mine = pulls[origin].filter((each) => each.of === of);
		const isOpen = mine.filter(({ state }) => state === "open");
		const open = isOpen[(how >> 6) % Math.max(1, isOpen.length)];
		const any = mine[how % Math.max(1, mine.length)];
		const files = [["shared"], [`file-${of}`], ["shared", "more"]][how % 3]!;
		const add = (commit: string, more: Partial<Pull> = {}) => {
			const number = pulls[origin].length + 1;
			const pull: Pull = { number, of, commit, state: "open", draft: false, base: "main", reviews: [], ...more };
			const next = pulls.map((all, i) => (i === origin ? [...all, pull] : all)) as unknown as Moment["pulls"];
			this.#set({ pulls: next });
		};
		const target = () => (how % 4 === 0 ? tree.commit : (open?.commit ?? any?.commit ?? tree.commit));
		const acts: Readonly<Record<string, () => void>> = {
			commit: () => this.#tree(of, { commit: this.#make([tree.commit], files, true), files: how % 2 }),
			reset: () => this.#tree(of, { commit: this.commits.get(tree.commit)!.parents[0] ?? tree.commit, files: 0 }),
			dirty: () => this.#tree(of, { files: tree.files + 1 + (how % 2) }),
			clean: () => this.#tree(of, { files: 0 }),
			push: () => open && this.#pull(origin, open.number, { commit: tree.commit }),
			pushElsewhere: () =>
				open && this.#pull(origin, open.number, { commit: this.#make([open.commit], ["theirs"], how % 3 === 0) }),
			open: () =>
				open === undefined && add(tree.commit, { draft: how % 5 === 0, base: how % 7 === 0 ? "release" : "main" }),
			openBeside: () => add(how % 3 === 0 ? tree.commit : (open?.commit ?? tree.commit), { base: "release" }),
			lag: () => {
				this.#lag = { pulls, left: 1 + (how % 5) };
			},
			// Lists lack one of the branch, or have it in a shape nobody can read: once, or in every retry.
			lose: () => {
				const rest = pulls.map((all, i) => (i === origin ? all.filter((each) => each !== any) : all));
				if (any !== undefined)
					this.#lag = { pulls: rest as unknown as Moment["pulls"], left: how % 3 === 0 ? 1 : 50 };
			},
			garble: () => {
				if (any !== undefined) this.#lag = { pulls, garbled: any.number, left: how % 3 === 0 ? 1 : 50 };
			},
			reopen: () => any?.state === "closed" && this.#pull(origin, any.number, { state: "open" }),
			// Lists have one closed that is not, or was merged; and what says whose it is is left out wherever it is told of.
			contradict: () => {
				if (any !== undefined) this.#lag = { pulls, closed: any.number, left: how % 3 === 0 ? 1 : 50 };
			},
			// Another one is opened in place of the open one; the forge fails when asked for one alone, and lists lack the new one.
			lapse: () => {
				if (open === undefined) return;
				this.#pull(origin, open.number, { state: "closed" });
				this.#lag = { pulls: this.now.pulls, wait: 1, left: 50 };
				add(tree.commit);
				this.#fault = { how: FAULTS[how % FAULTS.length]!, on: "/pulls/" };
			},
			bare: () => {
				[this.#bare, this.#blank] = [how % 3 === 0 ? 1 : 50, how % 2 === 0 ? null : ""];
			},
			retarget: () => open && this.#pull(origin, open.number, { base: open.base === "main" ? "release" : "main" }),
			openElsewhere: () => add(tree.commit, { state: "closed", base: "release" }),
			close: () => open && this.#pull(origin, open.number, { state: "closed" }),
			merge: () => {
				if (open === undefined) return;
				this.#pull(origin, open.number, { state: "merged" });
				if (how % 3 === 0) this.#set({ base: this.#make([base, open.commit], [], true) });
			},
			draft: () => open && this.#pull(origin, open.number, { draft: true }),
			ready: () => open && this.#pull(origin, open.number, { draft: false }),
			check: () => {
				const each = [
					["success"],
					["success"],
					["failure"],
					["success", "failure"],
					["queued"],
					["success", "success"],
					[],
					["skipped"],
					["success", "skipped"],
					["neutral", "skipped"],
					["skipped", "queued"],
				];
				this.#set({ checks: { ...this.now.checks, [target()]: each[how % each.length]! } });
			},
			status: () => {
				const each = [["success"], ["pending"], ["failure"], ["success", "pending"], []][how % 5]!;
				this.#set({ statuses: { ...this.now.statuses, [target()]: each } });
			},
			// Something runs all the while, but not the same: each part of it alone says that all is well at some moment.
			swap: () => {
				const commit = target();
				const [runs, states] = [this.now.checks[commit] ?? [], this.now.statuses[commit] ?? []];
				if (states.includes("pending")) {
					this.#set({ checks: { ...this.now.checks, [commit]: [...runs, "queued"] } });
					this.#set({ statuses: { ...this.now.statuses, [commit]: states.map(() => "success") } });
				} else this.#set({ statuses: { ...this.now.statuses, [commit]: [...states, "pending"] } });
			},
			review: () => {
				if (open === undefined) return;
				const state = ["APPROVED", "APPROVED", "APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED"][how % 6]!;
				const by = REVIEWERS[(how >> 3) % REVIEWERS.length]!;
				this.#pull(origin, open.number, { reviews: [...open.reviews, { by, state, commit: open.commit }] });
			},
			base: () => this.#set({ base: this.#make([base], ["theirs"], true) }),
			takeOver: () => this.#set({ base: this.#make([base, tree.commit], [], true) }),
			origin: () => this.#set({ origin: origin === 0 ? 1 : 0 }),
			opening: () => {
				const { worktree, session, branch } = this.rows[of]!;
				const last = Math.max(0, ...mine.map(({ number }) => number));
				const id = `o${this.moments.length}`;
				const at = this.now.at as EpochMs;
				const place = `github.com/${PLACES[origin]}`;
				const row = {
					place,
					branch,
					base: "main",
					commit: tree.commit,
					worktree,
					session,
					id,
					last,
					pending: true,
					at,
				};
				this.#set({ openings: { ...this.now.openings, [`${origin}-${of}`]: row } });
			},
			settle: () => {
				const key = `${origin}-${of}`;
				const row = this.now.openings[key];
				if (row !== undefined) this.#set({ openings: { ...this.now.openings, [key]: { ...row, pending: false } } });
			},
			unsaid: () => this.#tree(of, { placed: false }),
			said: () => this.#tree(of, { placed: true }),
			unlock: () => this.#tree(of, { held: false }),
			lock: () => this.#tree(of, { held: true }),
			away: () => this.#tree(of, { there: false }),
			back: () => this.#tree(of, { there: true }),
			work: () => {
				this.#tree(of, { working: true, touchedAt: this.now.at + 1 });
				this.onAgents();
			},
			stop: () => {
				this.#tree(of, { working: false, touchedAt: this.now.at + 1, stoppedAt: this.now.at + 1 });
				this.onAgents();
			},
			title: () => this.#tree(of, { draft: !tree.draft }),
			look: () => this.onLook(),
		};
		if (kind === "fault") {
			this.#fault = { how: FAULTS[how % FAULTS.length]!, on: FAILING[(how >> 3) % FAILING.length]! };
			return;
		}
		const was = this.moments.length;
		acts[kind]!();
		if (this.moments.length > was || ["look", "lag", "lose", "garble", "contradict", "bare"].includes(kind))
			this.story?.push(`  ${this.now.at}  * ${kind} of ${of} (${how}): ${this.#words(of)}`);
	}
	#fault: { readonly how: (typeof FAULTS)[number]; readonly on: string } | undefined;

	#words(of: number): string {
		const { trees, origin, pulls, base } = this.now;
		const { commit, files } = trees[of]!;
		const mine = pulls[origin].filter((each) => each.of === of);
		const said = mine.map(
			(p) =>
				`#${p.number} ${p.state}${p.draft ? " draft" : ""} ${p.commit.slice(0, 4)} [${p.reviews.map((r) => `${r.by} ${r.state} ${r.commit.slice(0, 4)}`)}] ${p.base} checks ${this.now.checks[p.commit] ?? "none"} statuses ${this.now.statuses[p.commit] ?? "none"}`,
		);
		return `at ${commit.slice(0, 4)} +${files}, base ${base.slice(0, 4)}, ${PLACES[origin]} ${said.join(" ")}`;
	}

	/** One more step: what was to happen before it does. */
	#step(): void {
		this.steps += 1;
		while (this.#left[0] !== undefined && this.#left[0].when <= this.steps) this.happen(this.#left.shift()!);
	}
	/** Nothing more happens by itself. */
	quiet(): void {
		this.#left = [];
		this.#lag = undefined;
		this.#bare = 0;
		this.#fault = undefined;
	}

	/** The machine of worktree `row`, as the reader reaches it. */
	envOf(row: number): ExecutionEnv {
		const env = {
			exists: async (path: string) => ({ ok: true, value: !path.startsWith("/r/tree-") || this.#at(path).there }),
			readTextFile: async (path: string) => {
				const [, of] = /worktrees\/(\d+)\/locked$/.exec(path) ?? [];
				if (of === undefined || !this.now.trees[Number(of)]!.held)
					return { ok: false, error: { code: "not_found", message: "no such file" } };
				return { ok: true, value: `${claimOf(this.rows[Number(of)]!.worktree)}\n` };
			},
			exec: async (argv: readonly string[], options: { cwd: string; onOutput?: (...each: unknown[]) => void }) => {
				this.onStep();
				this.#step();
				this.#set({});
				this.asked.push(this.now.at);
				const from = argv[0] === "env" ? argv.indexOf("git") : 0;
				const [program = "", ...rest] = argv.slice(from);
				const args = rest.filter((each) => each !== "--no-pager" && each !== "--no-optional-locks");
				const isFailing = this.#fault !== undefined && args.some((each) => each.includes(this.#fault!.on));
				const fault = isFailing ? this.#fault!.how : undefined;
				if (isFailing) this.#fault = undefined;
				const end = fault === undefined ? this.#run(row, program, args, options.cwd) : fault;
				this.story?.push(
					`  ${this.now.at}  ${program === "gh" ? "gh " : "git"} ${row} ${args
						.filter(
							(each) =>
								!/^(--json|--jq|--hostname|github.com|-f|state=all|per_page.*|\{.*|map.*|--no-renames|-z|--show.*|--git.*)$/.test(
									each,
								),
						)
						.join(" ")
						.slice(0, 90)} -> ${
						typeof end === "string"
							? end
							: `${end.exitCode} ${end.stdout
									.replaceAll(/[\0\n]/g, "|")
									.trim()
									.slice(0, 110)}`
					}`,
				);
				if (end === "lost") return { ok: false, error: { code: "unknown", message: "lost" } };
				if (end === "timeout") return { ok: false, error: { code: "timeout", message: "timeout" } };
				const out =
					end === "garbage"
						? said(program === "gh" ? 0 : 128, "<html>")
						: end === "refused"
							? said(program === "gh" ? 1 : 128, "{}", program === "gh" ? "gh: no (HTTP 500)" : "fatal")
							: end;
				options.onOutput?.(out.stdout, undefined, { stream: "stdout" });
				if (out.stderr !== "") options.onOutput?.(out.stderr, undefined, { stream: "stderr" });
				return { ok: true, value: { exitCode: out.exitCode } };
			},
		};
		return env as unknown as ExecutionEnv;
	}
	#at(path: string): Tree {
		return this.now.trees[Number(path.slice("/r/tree-".length))]!;
	}

	#run(row: number, program: string, args: readonly string[], cwd: string) {
		if (program === "gh") return this.#gh(row, args);
		const line = args.join(" ");
		const { base, origin } = this.now;
		const inTree = cwd.startsWith("/r/tree-");
		if (inTree && !this.#at(cwd).there) return said(128, "", "gone");
		const known = (id: string) => this.commits.get(id)?.here === true;
		const resolved = (ref: string): string | undefined => {
			const name = ref.replace(/\^\{commit\}$/, "");
			if (name === "HEAD") return inTree ? this.#at(cwd).commit : undefined;
			if (name.startsWith("refs/remotes/origin/")) return base;
			return known(name) ? name : undefined;
		};
		const of = cwd.slice("/r/tree-".length);
		if (line === "worktree list --porcelain") {
			const all = this.now.trees.map((tree, i) => {
				const { path, branch, worktree } = this.rows[i]!;
				return `worktree ${path}\nHEAD ${tree.commit}\nbranch refs/heads/${branch}\n${tree.held ? `locked ${claimOf(worktree)}\n` : ""}`;
			});
			return said(0, `worktree /r/shop\nHEAD ${base}\nbranch refs/heads/main\n\n${all.join("\n")}\n`);
		}
		if (line === "symbolic-ref --quiet refs/remotes/origin/HEAD") return said(0, "refs/remotes/origin/main\n");
		if (line === "symbolic-ref --quiet HEAD") return said(0, `refs/heads/pi/${of}\n`);
		if (line.startsWith("rev-parse --path-format=absolute --show-toplevel --git-dir"))
			return said(0, `${cwd}\n/r/shop/.git/worktrees/${of}\n/r/shop/.git\n`);
		if (args[0] === "rev-parse" && args[1] === "--verify") {
			const id = resolved(args.at(-1)!);
			return id === undefined ? said(args.includes("--quiet") ? 1 : 128) : said(0, `${id}\n`);
		}
		if (args[0] === "cat-file") return said(resolved(args.at(-1)!) === undefined ? 128 : 0);
		if (args[0] === "status") {
			const { commit } = this.#at(cwd);
			// It reads the one before the others.
			if (line.includes("--branch")) this.#step();
			const { files, there } = this.#at(cwd);
			if (!there) return said(128, "", "gone");
			const names = Array.from({ length: files }, (_, i) => `${line.includes("v2") ? "?" : "??"} new-${i}\0`).join(
				"",
			);
			return said(0, line.includes("--branch") ? `# branch.oid ${commit}\0# branch.head pi/${of}\0${names}` : names);
		}
		if (args[0] === "rev-list") {
			const [one, other] = [resolved(args[2]!), resolved(args[3]!.slice(1))];
			return one === undefined || other === undefined ? said(128) : said(0, `${this.countOf(one, other)}\n`);
		}
		if (args[0] === "remote") return said(0, `git@github.com:${PLACES[origin]}.git\n`);
		if (line.startsWith("merge-base --is-ancestor")) return said(this.isBefore(args[2]!, args[3]!) ? 0 : 1);
		if (args[0] === "merge-base") return said(0, `${this.#mergeBase(args[1]!, args[2]!)}\n`);
		if (args[0] === "diff-tree")
			return said(
				0,
				this.#apart(args.at(-3)!, args.at(-2)!)
					.map((file) => `${file}\0`)
					.join(""),
			);
		throw new Error(`the model knows no git ${line}`);
	}

	#gh(row: number, args: readonly string[]) {
		const [, owner, name, path = ""] = /^repos\/([^/]+)\/([^/?]+)(\/[^?]*)?/.exec(args.at(-1)!) ?? [];
		const place = PLACES.indexOf(`${owner}/${name}` as (typeof PLACES)[number]) as 0 | 1;
		const { at, pulls, checks, statuses } = this.now;
		this.forge.push({ at, row });
		const json = (value: unknown) => said(0, JSON.stringify(value));
		const full = { full_name: PLACES[place] };
		const isRight = path === "/pulls" && (this.#lag?.wait ?? 0) > 0;
		if (isRight) this.#lag!.wait! -= 1;
		const lag = isRight ? undefined : this.#lag;
		const isGarbledOne = ({ number, of }: Pull) => number === lag?.garbled && of === row;
		const isBare = this.#bare > 0;
		if (isBare && path.startsWith("/pulls")) this.#bare -= 1;
		const told = (pull: Pull, isListed = false) => {
			// A list one of which can't be read says nothing of the others, either.
			const isGarbled = isListed && lag?.garbled !== undefined && lag.pulls[place].some(isGarbledOne);
			const isDoubted = isListed && lag?.closed === pull.number;
			if (!isGarbled && !isBare && !isDoubted) this.answers.push({ at, row, place, pull, isListed });
			return {
				number: pull.number,
				title: `Pull ${pull.number}`,
				state: pull.state === "open" ? "open" : "closed",
				draft: pull.draft,
				html_url: `https://github.com/${PLACES[place]}/pull/${pull.number}`,
				merged_at: pull.state === "merged" ? "2026-12-27T10:00:00Z" : null,
				head: { sha: pull.commit, ref: `pi/${pull.of}`, repo: isBare ? { full_name: this.#blank } : full },
				base: { ref: pull.base, repo: full },
				user: { login: AUTHOR },
			};
		};
		if (path === "/pulls") {
			const [, branch] = /head=[^:]+:(\S+)/.exec(args.join(" ")) ?? [];
			if (lag !== undefined) {
				lag.left -= 1;
				if (lag.left <= 0) this.#lag = undefined;
				// Of a review it says nothing.
				const all = pulls[place].map((pull) => {
					const its = lag.pulls[place].find((each) => each.number === pull.number);
					return {
						pull,
						its: its !== undefined && its.number === lag.closed ? { ...its, state: "closed" as const } : its,
					};
				});
				const behind = all.flatMap(({ pull, its }) =>
					its === undefined ? [] : [{ ...its, reviews: pull.reviews }],
				);
				const lacks = all.flatMap(({ pull, its }) => (its === undefined ? [pull.number] : []));
				// One that is over is asked for by itself, if anything named it before or nothing is open.
				const doubts = all.flatMap(({ pull, its }) =>
					its?.state === "closed" && pull.state !== "closed" ? [pull.number] : [],
				);
				this.behind.push({ at, row, place, pulls: behind, lacks, doubts });
			}
			const listed = lag?.pulls[place] ?? pulls[place];
			const its = listed.filter((each) => `pi/${each.of}` === branch);
			return json(
				its.map((each) =>
					each.number === lag?.garbled
						? { number: each.number, state: "open", head: { sha: null } }
						: told(each.number === lag?.closed ? { ...each, state: "closed" } : each, true),
				),
			);
		}
		const [, number, reviews] = /^\/pulls\/(\d+)(\/reviews)?$/.exec(path) ?? [];
		if (number !== undefined) {
			const pull = pulls[place].find((each) => each.number === Number(number));
			if (pull === undefined) return said(1, "{}", "gh: Not Found (HTTP 404)");
			return reviews === undefined
				? json(told(pull))
				: json(pull.reviews.map(({ by, state, commit }) => ({ state, commit_id: commit, user: { login: by } })));
		}
		const [, commit, what] = /^\/commits\/([0-9a-f]+)\/(check-runs|status)$/.exec(path) ?? [];
		if (what === "status") {
			const all = statuses[commit!] ?? [];
			return json({ total_count: all.length, statuses: all.map((status) => ({ status })) });
		}
		const all = checks[commit!] ?? [];
		const runs = all.map((each) =>
			each === "queued" ? { status: each, conclusion: null } : { status: "completed", conclusion: each },
		);
		return json({ total_count: all.length, check_runs: runs });
	}
}
