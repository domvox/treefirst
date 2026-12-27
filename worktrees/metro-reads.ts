// The one reader behind every Metro (`MetroReads`): what git and the forge say of each worktree is read once for
// everybody, a few at a time, and kept in memory by worktree; after a restart it is read anew. Nothing runs by itself:
// a wish (`want`) starts what is due and answers at once, and each reading is told as soon as it is there (`revision`).
// One under way is joined, never doubled. The times: a reading is as old as its beginning.
//
// It checks no caller, as the stores: `ProjectMetro` asks for the rights before it wishes for a reading and before it
// tells of one. While Pi makes, moves or removes a worktree nothing is started there, and no lock is taken: "Go on
// later" would find it held. Once Pi is done there, what that may have changed is looked at (`ToldJobs`).

import {
	arr,
	bool,
	type Context,
	type Ctx,
	EpochMs,
	epochNow,
	type FacetHost,
	int,
	method,
	obj,
	oneOf,
	type PiRoamPrincipal,
	reportError,
	type Static,
	sleep,
	unknown,
	untilAborted,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { type ExecutionEnv, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { WorktreeId } from "./contract.ts";
import { isOpen } from "./forge.ts";
import { firstLine, MachineLost } from "./git-run.ts";
import { Jobs } from "./jobs.ts";
import type { NotKnown } from "./metro-contract.ts";
import { type Both, type ForgeFacts, type GitFacts, notKnown, READING } from "./metro-lines.ts";
import {
	bothOf,
	changesIn,
	forgeOf,
	gitOf,
	isHeld,
	type RepositoryNow,
	repositoryOf,
	type Said,
	type Start,
	saysNothing,
	stampOf,
	startOf,
	stillOf,
} from "./metro-read.ts";
import { Turns } from "./metro-turns.ts";
import { type Opening, OpeningStore, placeKey } from "./openings.ts";
import type { Changes } from "./overlap.ts";
import { worktreesPlugin } from "./plugin.ts";
import type { Openings } from "./pull-request.ts";
import { WorktreeRecord } from "./store.ts";

const [SECOND, MINUTE] = [1000, 60_000];
/** How many readings of git run at once on a machine, and of a forge from one. */
const GITS = 4;
const FORGES = 2;
/** How long one may take, once it is its turn. */
const GIT_MS = 30 * SECOND;
const FORGE_MS = 100 * SECOND;
/** How old what git said may be for a look at the forge to start from, or for one who wants to see it now. */
const FRESH_MS = 5 * SECOND;
/** How long the others take the word of one the forge kept waiting. */
const SILENT_MS = MINUTE;
/** A reading nobody asked for in so long goes. */
const FORGOTTEN_MS = 30 * MINUTE;
/** How often, and for how long, one waits for Pi to be done with a worktree. */
const QUIET_MS = 250;
const PATIENCE_MS = 5 * MINUTE;

/** How a wish is meant: `new`: only what was never read or no longer holds; `tick`: what is old as well; `now`: all. */
export const Mode = oneOf("new", "tick", "now");
export type Mode = Static<typeof Mode>;

/** What a session's agents do, as Pi lists it, and when it was last active: a turn may be over before anybody saw it. */
const AGENTS = { working: bool(), touchedAt: EpochMs };
/** One worktree someone looks at, and what its session's agents do now. */
const Wish = obj({ row: WorktreeRecord, ...AGENTS });
export type Wish = Static<typeof Wish>;
const Seen = obj({ worktree: WorktreeId, ...AGENTS });
type Seen = Static<typeof Seen>;

/** What is known of one worktree. `gone`: git has it no more. `busy`: what is there of it is being read again. */
export type Known = {
	readonly worktree: WorktreeId;
	readonly gone: boolean;
	readonly git: GitFacts;
	readonly forge: ForgeFacts;
	readonly settled: boolean;
	readonly busy: boolean;
	readonly changes: { readonly kind: "read" } | typeof READING | NotKnown;
	/** The worktrees it was compared with, at the commits both are at. `both`: `null`: they share no file. */
	readonly pairs: readonly { readonly worktree: WorktreeId; readonly both: NonNullable<Both> | null }[];
};

/** What the reader works with. */
export type Around = {
	/** The machine of a worktree, reached as the server; rejects, or `undefined`, when it can't be. */
	reach(row: WorktreeRecord, ctx: Context): Promise<ExecutionEnv | undefined>;
	openingOf(key: { readonly place: string; readonly branch: string }, ctx: Context): Promise<Opening | null>;
	openings(ctx: Context): Pick<Openings, "of">;
	/** Whether Pi changes something under `key` right now (`Jobs`). */
	busy(key: string): boolean;
	/** Something is known, or being read, that was not. */
	told(): void;
	failed(error: unknown, ctx: Context): void;
	now(): number;
};

type Kept<T> = {
	readonly facts: T;
	/** How often the agent had stopped when it began: with another stop since, it says nothing of how it was left. */
	readonly stops: number;
};
type Compared = Changes & { readonly base: string };
type Entry = {
	row: WorktreeRecord;
	working: boolean;
	touchedAt: number;
	stops: number;
	askedAt: number;
	/** Those it was wished for together with. */
	readonly peers: Set<WorktreeId>;
	gone: boolean;
	git?: Kept<GitFacts>;
	/** When its commit and files were last looked at. */
	treeAt: number;
	forge?: Kept<ForgeFacts> & Pick<Said, "place" | "opening">;
	changes?: Compared | NotKnown;
	readonly pairs: Map<WorktreeId, { readonly mine: string; readonly theirs: string; readonly both: Both }>;
	/**
	 * One under way, begun at `from`. `forge`: the forge is to be asked after it whatever it finds; `chained`: it followed a
	 * look at the forge, which is not asked again for another commit found by it.
	 */
	gitRun?: { forge: boolean; chained: boolean; from: number };
	forgeRun?: true;
};

const BUSY = Symbol("busy");

/** `Jobs` that say when a piece of work has ended: Pi made, moved, sent or removed something under that key. */
export class ToldJobs extends Jobs {
	readonly #listeners = new Set<(key: string) => void>();

	/** Tells `listener` the key of each that ends, until the answer is called. */
	onEnd(listener: (key: string) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	override lock<T>(key: string, work: () => Promise<T>): Promise<T> {
		const running = super.lock(key, work);
		const tell = () => {
			for (const listener of this.#listeners) listener(key);
		};
		running.then(tell, tell);
		return running;
	}
}

export class Readings {
	readonly #around: Around;
	readonly #entries = new Map<WorktreeId, Entry>();
	readonly #repositories = new Map<string, { readonly at: number; readonly said: Promise<RepositoryNow> }>();
	/** Until when a forge that kept one waiting is not asked, and what is said meanwhile. */
	readonly #silent = new Map<string, { readonly until: number; readonly why: NotKnown }>();
	/** What Pi was done with since it was looked at (`ended`). */
	readonly #changed = new Set<string>();
	readonly #git = new Turns(GITS);
	readonly #forge = new Turns(FORGES);
	/** All that runs. */
	readonly #under = new Set<Promise<void>>();

	constructor(around: Around) {
		this.#around = around;
	}

	/** What is known of `worktrees`; one nobody wished for is not in it. */
	known(worktrees: readonly WorktreeId[]): Known[] {
		return worktrees.flatMap((worktree) => {
			const entry = this.#entries.get(worktree);
			return entry === undefined ? [] : [this.#knownOf(worktree, entry)];
		});
	}

	#knownOf(worktree: WorktreeId, entry: Entry): Known {
		const { git, forge, gone, stops, working, changes } = entry;
		const commit = git?.facts.kind === "read" ? git.facts.commit : undefined;
		const isRead = changes !== undefined && "paths" in changes && changes.commit === commit;
		const pairs = [...entry.pairs].flatMap(([other, { mine, theirs, both }]) => {
			const its = this.#entries.get(other)?.git?.facts;
			const holds = mine === commit && its?.kind === "read" && its.commit === theirs;
			return holds && both !== undefined ? [{ worktree: other, both }] : [];
		});
		return {
			worktree,
			gone,
			git: git?.facts ?? READING,
			forge: forge?.facts ?? READING,
			settled: !working && git?.stops === stops && forge?.stops === stops,
			busy:
				(git !== undefined && entry.gitRun !== undefined) || (forge !== undefined && entry.forgeRun !== undefined),
			changes: isRead ? { kind: "read" } : changes !== undefined && "kind" in changes ? changes : READING,
			pairs,
		};
	}

	/** Takes note of what the agents of these worktrees' sessions do now: a reading from before one stopped is no good. */
	seen(agents: readonly Seen[]): void {
		for (const { worktree, working, touchedAt } of agents) {
			const entry = this.#entries.get(worktree);
			// Another person's list may be behind.
			if (entry === undefined || touchedAt < entry.touchedAt) continue;
			if (!working && (entry.working || touchedAt > entry.touchedAt)) entry.stops += 1;
			entry.working = working;
			entry.touchedAt = touchedAt;
		}
	}

	/** Starts reading what is due of `wishes`, all of them on one map; `ctx`: what it runs under. */
	want(wishes: readonly Wish[], mode: Mode, ctx: Context): void {
		const now = this.#around.now();
		for (const [worktree, { askedAt, gitRun, forgeRun }] of this.#entries)
			if (now - askedAt > FORGOTTEN_MS && gitRun === undefined && forgeRun === undefined)
				this.#entries.delete(worktree);
		this.seen(wishes.map(({ row, ...agents }) => ({ worktree: row.worktree, ...agents })));
		const all = wishes.map(({ row }) => row.worktree);
		let started = false;
		for (const { row, working, touchedAt } of wishes) {
			let entry = this.#entries.get(row.worktree);
			if (entry === undefined) {
				entry = {
					row,
					working,
					touchedAt,
					stops: 0,
					askedAt: now,
					peers: new Set(),
					gone: false,
					treeAt: 0,
					pairs: new Map(),
				};
				this.#entries.set(row.worktree, entry);
			}
			entry.askedAt = now;
			for (const other of all) if (other !== row.worktree) entry.peers.add(other);
			const forge = this.#isForgeDue(entry, mode, now);
			if (this.#isGitDue(entry, mode, now)) started = this.#readGit(entry, forge, ctx) || started;
			// Where git has nothing to say there is no branch to ask about.
			else if (entry.git?.facts.kind !== "read" || entry.gone) continue;
			else if (forge) started = this.#readForge(entry, ctx) || started;
			else if (mode !== "new") this.#track(this.#lookAtOpening(entry, ctx), ctx);
		}
		const wanted = all.flatMap((worktree) => this.#entries.get(worktree) ?? []);
		this.#lookAtChanged(wanted, ctx);
		// Only then: who is told wishes again.
		if (started) this.#around.told();
	}

	/**
	 * Something of Pi's has ended under `key` (`Jobs`): in a repository a worktree may have been removed, a session's branch
	 * may have been sent. Looked at with the next wish, which whoever looks now makes at once: with nobody, nothing is.
	 */
	ended(key: string): void {
		const known = [...this.#entries.values()].some(
			({ row }) => key === `repository\n${row.repository}` || key === `session\n${row.session}`,
		);
		if (!known) return;
		this.#changed.add(key);
		this.#around.told();
	}

	/** Looks at what has ended for `entries` since they were wished for last. */
	#lookAtChanged(entries: readonly Entry[], ctx: Context): void {
		for (const entry of entries)
			if (this.#changed.delete(`session\n${entry.row.session}`)) this.#track(this.#lookAtOpening(entry, ctx), ctx);
		for (const { row } of entries) {
			if (!this.#changed.delete(`repository\n${row.repository}`)) continue;
			const its = [...this.#entries.values()].filter((each) => each.row.repository === row.repository);
			for (const machine of new Set(its.map((each) => each.row.machine))) {
				const there = its.filter((each) => each.row.machine === machine);
				this.#track(
					this.#git.run(machine, () => this.#lookAtClaims(there, ctx)),
					ctx,
				);
			}
		}
	}

	/** Which of `entries`, all of one repository, git has. */
	async #lookAtClaims(entries: readonly Entry[], ctx: Context): Promise<void> {
		const { row } = entries[0]!;
		const now = this.#around.now();
		const read = async (bound: Context) => this.#repositoryNow(row, await this.#reached(row, bound), now, ctx);
		const { claims } = await this.#bounded(GIT_MS, read, () => ({ claims: undefined }), ctx);
		if (claims === undefined) return;
		for (const entry of entries) {
			const gone = !isHeld(entry.row, claims);
			if (entry.gone === gone) continue;
			entry.gone = gone;
			// There again: it is read anew.
			if (!gone) delete entry.git;
			this.#around.told();
		}
	}

	/** Ends once nothing runs any more. */
	async done(): Promise<void> {
		while (this.#under.size > 0) await Promise.all(this.#under);
	}

	#track(work: Promise<void>, ctx: Context): void {
		const tracked: Promise<void> = work
			.catch((error) => {
				if (ctx.abortSignal?.aborted !== true) this.#around.failed(error, ctx);
			})
			.finally(() => {
				this.#under.delete(tracked);
			});
		this.#under.add(tracked);
	}

	#isGitDue({ git, stops, working, gone }: Entry, mode: Mode, now: number): boolean {
		if (git === undefined || git.stops !== stops) return true;
		if (mode === "new" || git.facts.kind === "reading") return false;
		const age = now - git.facts.at;
		if (mode === "now") return age > FRESH_MS;
		return age > (!gone && (working || git.facts.kind === "unknown") ? 2 : 10) * MINUTE;
	}

	#isForgeDue({ git, forge, stops }: Entry, mode: Mode, now: number): boolean {
		if (forge === undefined || forge.stops !== stops) return true;
		const { facts } = forge;
		// Another commit found is a reason at a look, or right after git was read for its own sake (`#readGit`): asked for at
		// each word of another reading, an agent that commits all the time would have the forge asked all the time.
		if (mode === "new" || facts.kind === "reading") return false;
		const commit = git?.facts.kind === "read" ? git.facts.commit : undefined;
		if (commit !== undefined && facts.about !== commit) return true;
		const age = now - facts.at;
		if (mode === "now") return age > 15 * SECOND;
		const { pull } = facts;
		if (pull === null) return age > 15 * MINUTE;
		if ("kind" in pull || isOpen(pull)) return age > 5 * MINUTE;
		// Merged at this commit it stays so.
		return !(pull.state === "merged" && pull.commit === commit) && age > 15 * MINUTE;
	}

	/** Asks the forge again when an opening was asked for, or its end became known, since it was asked last. */
	async #lookAtOpening(entry: Entry, ctx: Context): Promise<void> {
		const { forge, row } = entry;
		if (forge === undefined || forge.place === "") return;
		const now = await this.#around.openingOf({ place: forge.place, branch: row.branch }, ctx);
		if (stampOf(now) !== forge.opening && entry.forge === forge) this.#readForge(entry, ctx);
	}

	/** Starts a reading of git; whether there was none under way. */
	#readGit(entry: Entry, forge: boolean, ctx: Context, chained = false): boolean {
		if (entry.gitRun !== undefined) {
			entry.gitRun.forge ||= forge;
			entry.gitRun.chained &&= chained;
			return false;
		}
		const run = { forge, chained, from: this.#around.now() };
		entry.gitRun = run;
		const { machine } = entry.row;
		const reading = async () => {
			try {
				while (await this.#inQuiet(entry, this.#git, machine, () => this.#gitTurn(entry, run.from, ctx), ctx)) {
					if (entry.git?.stops === entry.stops) break;
					// Its agent stopped while it was read: once more.
					run.from = this.#around.now();
				}
			} finally {
				delete entry.gitRun;
				const { git, forge: said, stops, gone } = entry;
				if (git?.facts.kind === "read" && !gone && ctx.abortSignal?.aborted !== true) {
					const isOther = said?.facts.kind === "read" && said.facts.about !== git.facts.commit;
					if (run.forge || said?.stops !== stops || (isOther && !run.chained)) this.#readForge(entry, ctx);
				}
				this.#around.told();
			}
		};
		this.#track(reading(), ctx);
		return true;
	}

	/** One reading of git, in its turn: the facts are told before the files are compared, which takes longer. */
	async #gitTurn(entry: Entry, from: number, ctx: Context): Promise<void> {
		const { row } = entry;
		const [at, stops] = [this.#around.now() as EpochMs, entry.stops];
		let base: string | undefined;
		const read = async (bound: Context): Promise<GitFacts | "gone"> => {
			const env = await this.#reached(row, bound);
			const repository = await this.#repositoryNow(row, env, from, ctx);
			if (repository.claims === undefined) return { ...notKnown("gitSilent"), at };
			if (!isHeld(row, repository.claims)) return "gone";
			base = repository.base;
			const facts = await gitOf(env, row, base, bound);
			if (facts.kind !== "broken") return { ...facts, at } as GitFacts;
			// Removed since the claims were read, it is none that is broken.
			const { claims } = await this.#repositoryNow(row, env, this.#around.now(), ctx);
			return claims !== undefined && !isHeld(row, claims) ? "gone" : ({ ...facts, at } as GitFacts);
		};
		const facts = await this.#bounded(GIT_MS, read, (why) => ({ ...why, at }), ctx);
		entry.gone = facts === "gone";
		if (facts === "gone") {
			entry.git = { facts: { ...notKnown("gitSilent"), at }, stops };
			return this.#around.told();
		}
		entry.git = { facts, stops };
		entry.treeAt = at;
		this.#around.told();
		if (facts.kind !== "read") return;
		await this.#compare(entry, facts.commit, facts.count === 0, base, ctx);
	}

	/** Which files its commits change, and which of them those of its peers do. */
	async #compare(
		entry: Entry,
		commit: string,
		isNone: boolean,
		base: string | undefined,
		ctx: Context,
	): Promise<void> {
		const { row } = entry;
		if (base === undefined) {
			entry.changes = notKnown("noBase");
			return;
		}
		const work = async (bound: Context) => {
			const before = entry.changes;
			const same = before !== undefined && "paths" in before && before.commit === commit && before.base === base;
			const env = await this.#reached(row, bound);
			const changes = same
				? before
				: isNone
					? { commit, paths: new Set<string>() }
					: await changesIn(env, row, base, bound);
			const mine: Entry["changes"] = changes === undefined ? notKnown("gitSilent") : { ...changes, base };
			entry.changes = mine;
			if (!("paths" in mine)) return undefined;
			for (const peer of entry.peers) {
				const other = this.#entries.get(peer);
				if (other === undefined || other.row.machine !== row.machine || other.row.repository !== row.repository)
					continue;
				const theirs = other.changes;
				if (theirs === undefined || !("paths" in theirs)) continue;
				const known = entry.pairs.get(peer);
				if (known?.mine === mine.commit && known.theirs === theirs.commit && known.both !== undefined) continue;
				const both = await bothOf(env, row, mine, theirs, bound);
				entry.pairs.set(peer, { mine: mine.commit, theirs: theirs.commit, both });
				other.pairs.set(row.worktree, { mine: theirs.commit, theirs: mine.commit, both });
			}
			return undefined;
		};
		const why = await this.#bounded(GIT_MS, work, (each) => each, ctx);
		if (
			why !== undefined &&
			!(entry.changes !== undefined && "paths" in entry.changes && entry.changes.commit === commit)
		)
			entry.changes = why;
	}

	/** Starts a look at the forge; whether there was none under way. */
	#readForge(entry: Entry, ctx: Context): boolean {
		// While git is read it is asked after that.
		if (entry.gitRun !== undefined) {
			entry.gitRun.forge = true;
			return false;
		}
		if (entry.forgeRun !== undefined) return false;
		entry.forgeRun = true;
		const reading = async () => {
			let isElsewhere: boolean | undefined;
			try {
				do isElsewhere = await this.#forgeTurns(entry, ctx);
				while (isElsewhere !== undefined && entry.forge?.stops !== entry.stops);
			} finally {
				delete entry.forgeRun;
				// Another commit is there by now: git counts anew.
				if (isElsewhere === true && ctx.abortSignal?.aborted !== true) this.#readGit(entry, false, ctx, true);
				this.#around.told();
			}
		};
		this.#track(reading(), ctx);
		return true;
	}

	/**
	 * One look at the forge: how it stands here, the forge, and how it stands here by then, each in its turn. Whether
	 * another commit is here then; `undefined`: Pi did not get done with the worktree.
	 */
	async #forgeTurns(entry: Entry, ctx: Context): Promise<boolean | undefined> {
		const { row } = entry;
		const { machine } = row;
		const [at, stops] = [this.#around.now() as EpochMs, entry.stops];
		const keep = ({ facts, ...more }: Said) => {
			entry.forge = { facts: { ...facts, at }, stops, ...more };
			this.#around.told();
		};
		/** All of it is not known, of the commit git has for it: it is asked again when that is old, not at once. */
		const lost = (why: NotKnown, host?: string) => {
			const git = entry.git?.facts;
			if (why.reason === "unreachable") entry.git = { facts: { ...why, at }, stops };
			keep(saysNothing(why, host, git?.kind === "read" ? git : undefined));
			return false;
		};
		const inGit = async <T>(work: (env: ExecutionEnv, bound: Context) => Promise<T>) => {
			let said: T | NotKnown | undefined;
			const turn = async () => {
				said = await this.#bounded(
					GIT_MS,
					async (bound) => work(await this.#reached(row, bound), bound),
					(why) => why,
					ctx,
				);
			};
			return (await this.#inQuiet(entry, this.#git, machine, turn, ctx))
				? { said: said as T | NotKnown }
				: undefined;
		};
		const before = await inGit((env, bound) => {
			const facts = entry.git?.facts;
			// Mostly git was read right before; how it stands once the forge answered is read in any case.
			const isFresh = this.#around.now() - entry.treeAt <= FRESH_MS;
			return startOf(env, row, isFresh && facts?.kind === "read" ? facts : undefined, bound);
		});
		if (before === undefined) return undefined;
		if ("reason" in before.said) return lost(before.said);
		const start: Start = before.said;
		const host = `${machine}\n${start.address.host}:${start.address.port}`;
		let said: Said | undefined;
		const ask = async () => {
			const silent = this.#silent.get(host);
			if (silent !== undefined && this.#around.now() < silent.until) {
				said = saysNothing(silent.why, start.address.host, start);
				return;
			}
			const read = async (bound: Context) =>
				forgeOf(await this.#reached(row, bound), row, start, this.#around.openings(bound), bound);
			said = await this.#bounded(
				FORGE_MS,
				read,
				(why) =>
					saysNothing(why.reason === "gitSilent" ? { ...why, reason: "unclear" } : why, start.address.host, start),
				ctx,
			);
			const { pull, checks, reviews } = said.facts;
			const why = [pull, checks, reviews].map(unknownIn).find((each) => each !== undefined && isSilence(each));
			if (why !== undefined) this.#silent.set(host, { until: this.#around.now() + SILENT_MS, why });
		};
		if (!(await this.#inQuiet(entry, this.#forge, host, ask, ctx)) || said === undefined) return undefined;
		// Nothing was said that could be held against anything.
		const nothing = unknownIn(said.facts.pull);
		if (nothing?.reason === "unreachable") return lost(nothing, said.facts.host);
		if (nothing !== undefined) {
			keep(said);
			return false;
		}
		const treeAt = this.#around.now();
		const after = await inGit((env, bound) => stillOf(env, row, bound));
		if (after === undefined) return undefined;
		const here = after.said;
		if (here === undefined || "reason" in here) return lost(here ?? notKnown("moved"), said.facts.host);
		const git = entry.git;
		if (git?.facts.kind === "read" && treeAt >= entry.treeAt) {
			entry.git = { ...git, facts: { ...git.facts, ...here } };
			entry.treeAt = treeAt;
		}
		keep(said);
		return here.commit !== start.commit;
	}

	/** Runs `work` in its turn while Pi changes nothing there; `false`: Pi did not get done with it. */
	async #inQuiet(
		{ row }: Entry,
		turns: Turns,
		key: string,
		work: () => Promise<void>,
		ctx: Context,
	): Promise<boolean> {
		const keys = [`session\n${row.session}`, `repository\n${row.repository}`, `path\n${row.path}`];
		const isBusy = () => keys.some((each) => this.#around.busy(each));
		for (let waited = 0; waited <= PATIENCE_MS; waited += QUIET_MS) {
			if (!isBusy()) {
				const done = await turns.run(key, async () => {
					ctx.abortSignal?.throwIfAborted();
					// It may have waited long for its turn.
					return isBusy() ? BUSY : work();
				});
				if (done !== BUSY) return true;
			}
			await sleep(QUIET_MS, ctx);
		}
		return false;
	}

	/** What `work` answers within `ms`; else what `otherwise` makes of why it did not. Rejects once `ctx` has ended. */
	async #bounded<T, O>(
		ms: number,
		work: (bound: Context) => Promise<T>,
		otherwise: (why: NotKnown) => O,
		ctx: Context,
	): Promise<T | O> {
		const limit = AbortSignal.timeout(ms);
		try {
			return await work(withAbortSignal(limit, ctx));
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			// The repository's own reading, which several wait for, has a limit of its own.
			if (limit.aborted || (error instanceof Error && error.name === "TimeoutError"))
				return otherwise(notKnown("gitSilent", TOO_LONG));
			if (error instanceof MachineLost) return otherwise(notKnown("unreachable", firstLine(error.message)));
			this.#around.failed(error, ctx);
			return otherwise(notKnown("gitSilent"));
		}
	}

	async #reached(row: WorktreeRecord, ctx: Context): Promise<ExecutionEnv> {
		let env: ExecutionEnv | undefined;
		try {
			env = await this.#around.reach(row, ctx);
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			throw new MachineLost(error instanceof Error ? error.message : String(error));
		}
		if (env === undefined) throw new MachineLost("it is not there");
		return env;
	}

	/** What git says of the repository of `row`, read at `since` or later: once for all that ask at one time. */
	#repositoryNow(row: WorktreeRecord, env: ExecutionEnv, since: number, ctx: Context): Promise<RepositoryNow> {
		const key = `${row.machine}\n${row.repository}`;
		const known = this.#repositories.get(key);
		if (known !== undefined && known.at >= since) return known.said;
		const said = repositoryOf(env, row.repository, withAbortSignal(AbortSignal.timeout(GIT_MS), ctx));
		const now = { at: this.#around.now(), said };
		this.#repositories.set(key, now);
		// One that failed is nobody else's.
		said.catch(() => {
			if (this.#repositories.get(key) === now) this.#repositories.delete(key);
		});
		return said;
	}
}

const TOO_LONG = "it took too long";
/** Why `fact` is not known; `undefined`: it is. */
const unknownIn = (fact: object | null): NotKnown | undefined =>
	fact !== null && "kind" in fact && fact.kind === "unknown" ? (fact as NotKnown) : undefined;
/** Whether the forge said nothing at all, rather than something: the next one would wait as long. */
const isSilence = ({ reason, detail }: NotKnown): boolean => reason === "unclear" && detail.endsWith("took too long");

/** The reader as an object of the server's: it lives as long as the server, or until the plugin is loaded again. */
export const MetroReads = worktreesPlugin.local("metro-reads", {
	version: 1,
	params: {},
	members: {
		/** Another one each time something is known, or being read, that was not. */
		revision: int({ min: 0 }),
		/** `Known` of each. */
		known: method(obj({ worktrees: arr(WorktreeId) }), unknown()),
		seen: method(obj({ agents: arr(Seen) })),
		want: method(obj({ wishes: arr(Wish), mode: Mode })),
	},
});

/** Serves `MetroReads` on `host`; it leaves alone what `jobs` has work under way for. */
export function serveMetroReads(host: FacetHost<PiRoamPrincipal>, jobs: ToldJobs): void {
	host.serve(MetroReads, (_params, self) => {
		const things = self.get(Things, {});
		const keep = self.registry(MachineConnections);
		const openings = self.get(OpeningStore, {});
		const count = self.writable(0);
		const readings = new Readings({
			reach: async (row, ctx) =>
				(await reachMachine(things, keep.value, row.session, row.machine as MachineId, ctx))?.env,
			openingOf: (key, ctx) => openings.of(key, ctx as Ctx),
			openings: (ctx) => ({
				of: ({ forge }, branch) => openings.of({ place: placeKey(forge), branch }, ctx as Ctx),
			}),
			busy: (key) => jobs.busy(key),
			told: () => count.set(count.value + 1),
			failed: (error, ctx) => reportError("worktrees: Metro could not read a worktree", error, ctx),
			now: epochNow,
		});
		/** What the readings run under: this object's life, not the call that wished for them. */
		let live: Ctx<PiRoamPrincipal> | undefined;
		self.onLive(async (ctx) => {
			live = ctx;
			const stop = jobs.onEnd((key) => readings.ended(key));
			try {
				await untilAborted(ctx);
			} finally {
				live = undefined;
				stop();
				await readings.done();
			}
		});
		return {
			revision: self.derive([count], ([now]) => now),
			known: async ({ worktrees }) => readings.known(worktrees),
			seen: async ({ agents }) => {
				readings.seen(agents);
				return null;
			},
			want: async ({ wishes, mode }) => {
				if (live !== undefined) readings.want(wishes, mode, live);
				return null;
			},
		};
	});
}
