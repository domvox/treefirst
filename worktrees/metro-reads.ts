// The one reader behind every Metro (`MetroReads`): what git and the forge say of each worktree is read once for
// everybody, a few at a time, and kept in memory by worktree; after a restart it is read anew. Nothing runs by itself:
// a wish (`want`) starts what is due and answers at once, and each reading is told as soon as it is there (`revision`).
// One under way is joined, never doubled. The times: a reading is as old as its beginning.
//
// What is kept of a worktree is its newest reading of git and its newest one of the forge, each as it was made; none is
// changed, and a part of one never goes into another. One pass (`#pass`) makes them, git's first, which is told at once,
// and the forge's of that very one. Once git reads something else than the forge was asked about, or an opening it does
// not know of is there, the two have `parted`: whatever is here by then, nothing is ready until the forge is asked again.
//
// It checks no caller, as the stores: `ProjectMetro` asks for the rights before it wishes for a reading and before it
// tells of one. While Pi makes, moves or removes a worktree nothing is started there: each command asks first, and one
// that runs is stopped when Pi begins (`ToldJobs`). No lock is taken: "Go on later" would find it held. Once Pi is done
// there, what that may have changed is looked at.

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
import { forgeAt, isOpen } from "./forge.ts";
import { firstLine, MachineLost } from "./git-run.ts";
import { Jobs } from "./jobs.ts";
import type { Forge, PullRequest } from "./lifecycle-contract.ts";
import type { NotKnown } from "./metro-contract.ts";
import { asksForge, Interrupted, onlyReads } from "./metro-env.ts";
import {
	type Both,
	type ForgeReading,
	type GitRead,
	type GitReading,
	isKnown,
	isStill,
	notKnown,
	READING,
} from "./metro-lines.ts";
import {
	bothOf,
	changesIn,
	forgeOf,
	gitOf,
	type Had,
	isHeld,
	isSilence,
	type RepositoryNow,
	repositoryOf,
	type Said,
	saysNothing,
	stampOf,
	stillAs,
} from "./metro-read.ts";
import { Turns } from "./metro-turns.ts";
import { type Opening, OpeningStore, placeKey } from "./openings.ts";
import type { Changes } from "./overlap.ts";
import { worktreesPlugin } from "./plugin.ts";
import type { Openings } from "./pull-request.ts";
import { WorktreeRecord } from "./store.ts";

const [SECOND, MINUTE] = [1000, 60_000];
/** How many readings of git run at once on a machine, and of a forge from one; and how many of their commands. */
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
/** How often, and for how long, a reading begins again because something changed under it. */
const ROUNDS = 5;
const WHOLE_MS = 2 * MINUTE;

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
	readonly git: GitReading;
	readonly forge: ForgeReading;
	readonly parted: boolean;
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

/** A reading, and how often the agent had stopped when it was begun: with another stop since, it is of before that. */
type Kept<T> = { readonly reading: T; readonly stops: number };
/** What the commits up to `commit` change since `base`, or why that is not known. */
type Compared = { readonly commit: string; readonly base: string } & ({ readonly paths: Changes["paths"] } | NotKnown);
/** Two of them, each by its commit and base, and what they share. */
type Pair = { readonly mine: string; readonly theirs: string; readonly both: Both };
const keyOf = ({ commit, base }: Pick<GitRead, "commit" | "base">) => `${commit} ${base}`;
type Entry = {
	row: WorktreeRecord;
	working: boolean;
	touchedAt: number;
	stops: number;
	askedAt: number;
	/** Those it was wished for together with. */
	readonly peers: Set<WorktreeId>;
	gone: boolean;
	/** When that was asked last; 0: its agent was at work since, and may have it again. */
	goneAt: number;
	git?: Kept<GitReading>;
	forge?: Said & { readonly stops: number };
	/** What pull requests the forge named, whatever became of a reading. */
	readonly had: Had;
	parted: boolean;
	/** An opening is there, or an end of one, that the forge's reading does not know of. */
	isBehind: boolean;
	changes?: Compared;
	readonly pairs: Map<WorktreeId, Pair>;
	/** The pass under way. `again`: the forge is to be asked once more after it. */
	run?: { again: boolean };
	/** Whether the forge was asked once more by itself since anybody looked, or the agent stopped. */
	repeated: boolean;
	/** What stops each piece of work there. */
	readonly under: Set<AbortController>;
};
/** What a piece of work in its turn goes by: `ask` rejects once Pi changes something there, and `stop` says so. */
type Leave = { readonly stop: AbortSignal; ask(): void };

/** `Jobs` that say when a piece of work begins and when it has ended: Pi makes, moves, sends or removes something. */
export class ToldJobs extends Jobs {
	readonly #begins = new Set<(key: string) => void>();
	readonly #ends = new Set<(key: string) => void>();

	/** Tells `begins` the key of each as it is asked for, and `ends` once it is over, until the answer is called. */
	follow(begins: (key: string) => void, ends: (key: string) => void): () => void {
		this.#begins.add(begins);
		this.#ends.add(ends);
		return () => {
			this.#begins.delete(begins);
			this.#ends.delete(ends);
		};
	}

	override lock<T>(key: string, work: () => Promise<T>): Promise<T> {
		// It is busy from here on, and does nothing before this has returned.
		const running = super.lock(key, work);
		for (const begins of this.#begins) begins(key);
		const over = () => {
			for (const ends of this.#ends) ends(key);
		};
		running.then(over, over);
		return running;
	}
}

/** The keys under which Pi changes worktree `row`, or looks whether it may go (`Jobs`). */
const keysOf = ({ session, machine, repository, path }: WorktreeRecord) => [
	`session\n${session}`,
	`repository\n${repository}`,
	`path\n${path}`,
	`inspect\n${machine}\n${path}`,
];
const placeOf = ({ machine, repository }: WorktreeRecord) => `${machine}\n${repository}`;
/**
 * The one name of a forge's API as `machine` asks it: its page's host, however git's address is written and whatever port
 * that names. Each machine asks with a sign-in and a network of its own.
 */
const apiOf = (machine: string, { page }: Forge) => `${machine}\n${new URL(page).host}`;

export class Readings {
	readonly #around: Around;
	readonly #entries = new Map<WorktreeId, Entry>();
	/** What git says of each repository, the newest reading by its number, and the base any reading saw last. */
	readonly #repositories = new Map<string, { readonly number: number; readonly said: Promise<RepositoryNow> }>();
	readonly #bases = new Map<string, string | undefined>();
	/** Until when a forge that kept one waiting is not asked, and what is said meanwhile. */
	readonly #silent = new Map<string, { readonly until: number; readonly why: NotKnown }>();
	/** What Pi was done with since it was looked at (`ended`). */
	readonly #changed = new Set<string>();
	readonly #git = new Turns(GITS);
	readonly #forge = new Turns(FORGES);
	/** The commands of these, one by one: a reading may run several at once. */
	readonly #gitCommands = new Turns(GITS);
	readonly #forgeCommands = new Turns(FORGES);
	/** The number of the last thing asked: which of two came first, also within one moment of the clock. */
	#asked = 0;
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

	/** What its commits change, while that is of the commit and the base git read last. */
	#changesOf({ git, changes }: Entry): Compared | undefined {
		if (git?.reading.kind !== "read" || changes === undefined) return undefined;
		return keyOf(changes) === keyOf(git.reading) ? changes : undefined;
	}

	#knownOf(worktree: WorktreeId, entry: Entry): Known {
		const { git, forge, gone, stops, working, parted } = entry;
		const changes = this.#changesOf(entry);
		const isRead = changes !== undefined && "paths" in changes;
		const pairs = [...entry.pairs].flatMap(([other, { mine, theirs, both }]) => {
			const its = this.#entries.get(other);
			const others = its === undefined ? undefined : this.#changesOf(its);
			const holds = isRead && mine === keyOf(changes) && others !== undefined && theirs === keyOf(others);
			return holds && both !== undefined ? [{ worktree: other, both }] : [];
		});
		const isWithoutBase = git?.reading.kind === "read" && git.reading.base === undefined;
		return {
			worktree,
			gone,
			git: git?.reading ?? READING,
			forge: forge?.reading ?? READING,
			parted,
			settled: !working && git?.stops === stops && forge?.stops === stops,
			busy: entry.run !== undefined && git !== undefined,
			changes: isRead
				? { kind: "read" }
				: isWithoutBase
					? notKnown("noBase")
					: changes === undefined || "paths" in changes
						? READING
						: notKnown(changes.reason, changes.detail),
			pairs,
		};
	}

	/** Takes note of what the agents of these worktrees' sessions do now: a reading from before one stopped is no good. */
	seen(agents: readonly Seen[]): void {
		for (const { worktree, working, touchedAt } of agents) {
			const entry = this.#entries.get(worktree);
			// Another person's list may be behind.
			if (entry === undefined || touchedAt < entry.touchedAt) continue;
			if (!working && (entry.working || touchedAt > entry.touchedAt)) {
				entry.stops += 1;
				entry.goneAt = 0;
				entry.repeated = false;
			}
			entry.working = working;
			entry.touchedAt = touchedAt;
		}
	}

	/**
	 * Starts reading what is due of `wishes`, all of them on one map; `ctx`: what it runs under. `gone`: worktrees of that map
	 * git had no more: whether it has them again is asked once for each repository, and nothing else is done or kept for them.
	 */
	want(wishes: readonly Wish[], mode: Mode, ctx: Context, gone: readonly WorktreeId[] = []): void {
		const now = this.#around.now();
		for (const worktree of gone) {
			const entry = this.#entries.get(worktree);
			if (entry !== undefined) entry.askedAt = now;
		}
		this.#lookForGone(gone, mode, now, ctx);
		this.#forget(now);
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
					goneAt: 0,
					had: new Map(),
					parted: false,
					isBehind: false,
					pairs: new Map(),
					repeated: false,
					under: new Set(),
				};
				this.#entries.set(row.worktree, entry);
			}
			entry.askedAt = now;
			if (mode !== "new") entry.repeated = false;
			for (const other of all)
				if (other !== row.worktree && this.#entries.get(other)?.gone !== true) entry.peers.add(other);
			// What waits may hang on it whatever else is due, and it is one row of the store.
			this.#track(this.#lookAtOpening(entry, ctx), ctx);
			if (entry.run !== undefined) continue;
			if (!this.#isForgeDue(entry, mode, now) && !this.#isGitDue(entry, mode, now)) continue;
			this.#pass(entry, mode, ctx);
			started = true;
		}
		const wanted = [...all, ...gone].flatMap((worktree) => this.#entries.get(worktree) ?? []);
		this.#lookAtChanged(wanted, ctx);
		// Only then: who is told wishes again.
		if (started) this.#around.told();
	}

	/** Lets go of what nobody asked for in a while, and of all that was kept for it alone. */
	#forget(now: number): void {
		for (const [host, { until }] of this.#silent) if (now >= until) this.#silent.delete(host);
		const old = [...this.#entries].filter(
			([, { askedAt, run }]) => now - askedAt > FORGOTTEN_MS && run === undefined,
		);
		if (old.length === 0) return;
		for (const [worktree] of old) this.#entries.delete(worktree);
		const [keys, places] = [new Set<string>(), new Set<string>()];
		for (const { row, peers, pairs } of this.#entries.values()) {
			for (const [worktree] of old) {
				peers.delete(worktree);
				pairs.delete(worktree);
			}
			for (const key of keysOf(row)) keys.add(key);
			places.add(placeOf(row));
		}
		for (const key of this.#changed) if (!keys.has(key)) this.#changed.delete(key);
		for (const place of [...this.#repositories.keys(), ...this.#bases.keys()])
			if (!places.has(place)) {
				this.#repositories.delete(place);
				this.#bases.delete(place);
			}
	}

	/** How much is kept, by what it is. */
	get kept(): Readonly<Record<string, number>> {
		const entries = [...this.#entries.values()];
		return {
			worktrees: entries.length,
			peers: entries.reduce((sum, { peers }) => sum + peers.size, 0),
			pairs: entries.reduce((sum, { pairs }) => sum + pairs.size, 0),
			repositories: this.#repositories.size + this.#bases.size,
			forges: this.#silent.size,
			changed: this.#changed.size,
		};
	}

	/** Pi begins to change something under `key` (`Jobs`): what is being read there stops, and begins again after it. */
	begun(key: string): void {
		for (const { row, under } of this.#entries.values())
			if (keysOf(row).includes(key)) for (const stop of under) stop.abort(new Interrupted());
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

	/** Asks once for each repository whether git has any of the `gone` again, when that was asked long enough ago. */
	#lookForGone(gone: readonly WorktreeId[], mode: Mode, now: number, ctx: Context): void {
		const entries = gone.flatMap((worktree) => this.#entries.get(worktree) ?? []).filter((entry) => entry.gone);
		const byPlace = new Map<string, Entry[]>();
		for (const entry of entries) {
			const place = placeOf(entry.row);
			byPlace.set(place, [...(byPlace.get(place) ?? []), entry]);
		}
		for (const its of byPlace.values()) {
			const old = now - Math.min(...its.map(({ goneAt }) => goneAt));
			const isDue =
				its.some(({ goneAt }) => goneAt === 0) ||
				(mode !== "new" && old > (mode === "now" ? FRESH_MS : 10 * MINUTE));
			if (!isDue) continue;
			for (const entry of its) entry.goneAt = now;
			this.#track(
				this.#git.run(its[0]!.row.machine, () => this.#lookAtClaims(its, ctx)),
				ctx,
			);
		}
	}

	/** Git has worktree `entry` no more: all that was kept for it, and of it for others, goes. */
	#isGone(entry: Entry): void {
		[entry.gone, entry.goneAt] = [true, this.#around.now()];
		for (const other of entry.peers) {
			const its = this.#entries.get(other);
			its?.peers.delete(entry.row.worktree);
			its?.pairs.delete(entry.row.worktree);
		}
		entry.peers.clear();
		entry.pairs.clear();
		for (const part of ["git", "forge", "changes"] as const) delete entry[part];
		[entry.parted, entry.isBehind] = [false, false];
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
		const read = () => this.#repositoryNow(row, this.#next(), ctx);
		const { claims } = await this.#bounded(GIT_MS, read, () => ({ claims: undefined }), ctx);
		if (claims === undefined) return;
		for (const entry of entries) {
			const gone = !isHeld(entry.row, claims);
			if (entry.gone === gone) continue;
			if (gone) this.#isGone(entry);
			// There again: it is read anew, with the next wish.
			else entry.gone = false;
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

	#next(): number {
		this.#asked += 1;
		return this.#asked;
	}

	#isGitDue({ row, git, stops, working, gone }: Entry, mode: Mode, now: number): boolean {
		if (git === undefined || git.stops !== stops) return true;
		const { reading } = git;
		// Once another one of the repository saw origin's default branch elsewhere, this one's count is of before that.
		if (reading.kind === "read" && reading.base !== this.#bases.get(placeOf(row))) return true;
		if (mode === "new" || reading.kind === "reading" || reading.at === null) return false;
		const age = now - reading.at;
		if (mode === "now") return age > FRESH_MS;
		return age > (!gone && (working || reading.kind === "unknown") ? 2 : 10) * MINUTE;
	}

	#isForgeDue(entry: Entry, mode: Mode, now: number): boolean {
		const { forge, git, gone, stops, isBehind } = entry;
		// Where git had nothing to say there is no branch to ask about until it is asked again.
		if (git?.reading.kind !== "read" || gone) return false;
		if (forge === undefined || forge.stops !== stops || isBehind) return true;
		// That something else is here by now is a reason at a look: at each word of another reading, an agent that commits
		// all the time would have the forge asked all the time.
		if (mode === "new") return false;
		if (this.#isElsewhere(entry)) return true;
		const age = now - forge.reading.at;
		if (mode === "now") return age > 15 * SECOND;
		const { pulls } = forge.reading;
		if ("kind" in pulls) return age > 5 * MINUTE;
		// What waits to be pushed may be there by now, which nothing here says.
		const isBefore = ({ commit }: PullRequest) =>
			forge.reading.stands.some(({ of, said }) => of === commit && said === "ahead");
		if (pulls.some(isOpen))
			return age > (pulls.some((each) => isOpen(each) && isBefore(each)) ? 45 * SECOND : 5 * MINUTE);
		// Merged at this commit it stays so.
		return (
			!pulls.some((pull) => pull.state === "merged" && pull.commit === forge.reading.of.commit) && age > 15 * MINUTE
		);
	}

	/** Whether what the forge said is not of what is here, so that it is to be asked again. */
	#isElsewhere({ git, forge, parted, working }: Entry): boolean {
		if (git?.reading.kind !== "read" || forge === undefined) return false;
		if (git.reading.commit !== forge.reading.of.commit) return true;
		// While its agent works files come and go: that alone is no reason, and nothing is said to be ready then.
		const { whole } = forge.reading;
		return !working && (parted || (whole !== true && whole.reason === "moved"));
	}

	/** Whether there is another opening by now than the one the forge's word was held against, or another end of it. */
	async #isBehind({ branch }: WorktreeRecord, { place, opening }: Said, ctx: Context): Promise<boolean> {
		return place !== "" && stampOf(await this.#around.openingOf({ place, branch }, ctx)) !== opening;
	}

	/** Asks the forge again when an opening was asked for, or its end became known, since it was asked last. */
	async #lookAtOpening(entry: Entry, ctx: Context): Promise<void> {
		const { forge, row } = entry;
		if (forge === undefined || !(await this.#isBehind(row, forge, ctx)) || entry.forge !== forge) return;
		// Until then nothing is ready to be sent: it may have been, whichever session did it.
		if (entry.isBehind) return;
		[entry.isBehind, entry.parted] = [true, true];
		this.#around.told();
		if (entry.run !== undefined) entry.run.again = true;
		else if (this.#isForgeDue(entry, "new", this.#around.now())) this.#pass(entry, "new", ctx);
	}

	/** Starts one pass over `entry`: git, and then the forge when that is due by `mode`, now that git was read. */
	#pass(entry: Entry, mode: Mode, ctx: Context): void {
		const run = { again: false };
		entry.run = run;
		const { row } = entry;
		const pass = async () => {
			const mayGoOn = rounds();
			let asks = false;
			/** Only how it is here is still to be read: the forge changed while it was asked, and is asked when someone looks. */
			let isLast = false;
			// Those begun together share what is asked of their repository: that it still is so after it each asks itself.
			let since = this.#next();
			for (;;) {
				const { stops } = entry;
				const git = await this.#readGit(entry, stops, since, ctx);
				since = this.#next();
				if (git === undefined) return;
				if (git === "changed" || entry.stops !== stops) {
					if (mayGoOn()) continue;
					this.#keepGit(entry, { ...notKnown("moved"), at: this.#around.now() as EpochMs }, entry.stops);
					return;
				}
				if (git.kind !== "read" || entry.gone || isLast) return;
				// Something else is here than it was asked about: that is reason enough right after git was read.
				const isDue = this.#isForgeDue(entry, mode, this.#around.now()) || this.#isElsewhere(entry);
				if (!asks && !run.again && !isDue) return;
				[asks, run.again] = [false, false];
				const said = await this.#readForge(entry, git, ctx);
				if (said === undefined) return;
				// One may have been asked for while the forge answered.
				const isBehind = await this.#isBehind(row, said, ctx);
				entry.forge = { ...said, stops };
				[entry.parted, entry.isBehind] = [isBehind, isBehind];
				run.again ||= isBehind;
				this.#around.told();
				if (!mayGoOn()) return;
				if (entry.stops !== stops || run.again) {
					asks = true;
					continue;
				}
				if (!this.#isElsewhere(entry) && (said.reading.whole === true || said.reading.whole.reason !== "moved"))
					return;
				// Something changed while it was asked: once more, and from then on when someone looks.
				if (entry.working || entry.repeated) isLast = true;
				else [entry.repeated, asks] = [true, true];
			}
		};
		const passed = pass().finally(() => {
			delete entry.run;
			this.#around.told();
		});
		this.#track(passed, ctx);
	}

	/** A new reading of git takes the place of the one before. */
	#keepGit(entry: Entry, reading: GitReading, stops: number): void {
		entry.git = { reading, stops };
		if (reading.kind === "read") {
			this.#sawBase(placeOf(entry.row), reading.base);
			if (entry.forge !== undefined && !isStill(reading, entry.forge.reading.of)) entry.parted = true;
		}
		this.#around.told();
	}

	#sawBase(place: string, base: string | undefined): void {
		const isOther = this.#bases.has(place) && this.#bases.get(place) !== base;
		this.#bases.set(place, base);
		// What was counted from another one is counted anew.
		if (isOther) this.#around.told();
	}

	/**
	 * One reading of git, in its turn: it is told before the files are compared, which takes longer. `changed`: something
	 * did under it; `undefined`: Pi did not get done with the worktree.
	 */
	async #readGit(
		entry: Entry,
		stops: number,
		since: number,
		ctx: Context,
	): Promise<GitReading | "changed" | undefined> {
		const { row } = entry;
		let said: GitReading | "changed" = "changed";
		const turn = async (leave: Leave) => {
			const read = async (bound: Context): Promise<GitReading | "changed" | "gone"> => {
				const env = await this.#reached(row, bound, leave);
				const { claims, ...main } = await this.#repositoryNow(row, since, ctx);
				const at = this.#around.now() as EpochMs;
				if (claims === undefined) return { ...notKnown("gitSilent"), at };
				if (!isHeld(row, claims)) return "gone";
				const reading = await gitOf(env, row, main, at, bound);
				if (reading === "changed" || reading.kind === "read") return reading;
				// Stopped, it says nothing, and nothing more is asked for it: Pi is at work there.
				leave.ask();
				// Removed since the claims were read, it is none that is broken, or that git is silent about.
				const now = await this.#repositoryNow(row, this.#next(), ctx);
				if (now.claims !== undefined && !isHeld(row, now.claims)) return "gone";
				return reading.kind === "broken" ? reading : { ...reading, at };
			};
			const lost = (why: NotKnown): GitReading => ({ ...why, at: this.#around.now() as EpochMs });
			const reading = await this.#bounded(GIT_MS, read, lost, ctx, leave.stop);
			said = reading === "gone" ? lost(notKnown("gitSilent")) : reading;
			if (said === "changed") return;
			if (reading === "gone") {
				this.#isGone(entry);
				this.#around.told();
				return;
			}
			entry.gone = false;
			this.#keepGit(entry, said, stops);
			if (said.kind === "read" && !(await this.#compare(entry, said, leave, ctx))) said = "changed";
		};
		const inTurn = (leave: Leave) => this.#inTurn(this.#git, row.machine, leave, () => turn(leave));
		return (await this.#inQuiet(entry, inTurn, ctx)) === "never" ? undefined : said;
	}

	/**
	 * Which files the commits of `git` change, and which of them those of its peers do, all since its base. Whether the
	 * worktree is still at that commit.
	 */
	async #compare(entry: Entry, git: GitRead, leave: Leave, ctx: Context): Promise<boolean> {
		const { commit, base, count } = git;
		if (base === undefined) return true;
		const { row } = entry;
		const work = async (bound: Context): Promise<boolean> => {
			const env = await this.#reached(row, bound, leave);
			let mine = this.#changesOf(entry);
			if (mine === undefined || !("paths" in mine)) {
				const read = count === 0 ? { commit, paths: new Set<string>() } : await changesIn(env, row, base, bound);
				if (read !== undefined && read.commit !== commit) return false;
				mine = { commit, base, ...(read === undefined ? notKnown("gitSilent") : { paths: read.paths }) };
				entry.changes = mine;
			}
			if (!("paths" in mine)) return true;
			for (const peer of entry.peers) {
				const other = this.#entries.get(peer);
				if (other === undefined || placeOf(other.row) !== placeOf(row)) continue;
				const theirs = this.#changesOf(other);
				// One that is still of another base is compared once it is read anew.
				if (theirs === undefined || !("paths" in theirs) || theirs.base !== base) continue;
				const [one, two] = [keyOf(mine), keyOf(theirs)];
				const known = entry.pairs.get(peer);
				if (known?.mine === one && known.theirs === two && known.both !== undefined) continue;
				const both = await bothOf(env, row, mine, theirs, bound);
				entry.pairs.set(peer, { mine: one, theirs: two, both });
				other.pairs.set(row.worktree, { mine: two, theirs: one, both });
			}
			return true;
		};
		const said = await this.#bounded(GIT_MS, work, (why) => why, ctx, leave.stop);
		if (typeof said === "boolean") return said;
		if (this.#changesOf(entry) === undefined) entry.changes = { commit, base, ...said };
		return true;
	}

	/**
	 * One reading of the forge, of `of`: what it says, and whether the worktree is still so after it, each in its turn.
	 * `undefined`: Pi did not get done with the worktree.
	 */
	async #readForge(entry: Entry, of: GitRead, ctx: Context): Promise<Said | undefined> {
		const { row } = entry;
		const { machine } = row;
		const now = () => this.#around.now() as EpochMs;
		const { origin } = of;
		if (!isKnown(origin)) return saysNothing(origin, of, now());
		const { host } = origin;
		const nothing = (why: NotKnown) =>
			saysNothing(why.reason === "gitSilent" ? { ...why, reason: "unclear" } : why, of, now(), host);
		let said: Said | undefined;
		const ask = async (leave: Leave) => {
			// Which forge that is the machine knows by itself; only then is it known whose turn it is.
			const asking = { api: "" };
			const find = async (bound: Context) => {
				const env = await this.#reached(row, bound, leave, asking);
				return { env, reached: await forgeAt(env, row.repository, origin, bound) };
			};
			const found = await this.#bounded(GIT_MS, find, nothing, ctx, leave.stop);
			if (!("env" in found)) said = found;
			else if ("reason" in found.reached) said = saysNothing(found.reached, of, now(), host);
			if (!("env" in found) || "reason" in found.reached) return;
			const { env, reached } = found;
			asking.api = apiOf(machine, reached.forge);
			await this.#inTurn(this.#forge, asking.api, leave, async () => {
				const silent = this.#silent.get(asking.api);
				if (silent !== undefined && this.#around.now() < silent.until) {
					said = saysNothing(silent.why, of, now(), host);
					return;
				}
				const at = now();
				const read = (bound: Context) =>
					forgeOf(env, row, reached, of, at, this.#around.openings(bound), entry.had, bound);
				said = await this.#bounded(FORGE_MS, read, nothing, ctx, leave.stop);
				const { pulls, checks, reviews } = said.reading;
				const why = [pulls, checks?.said, reviews?.said].map(unknownIn).find((each) => each && isSilence(each));
				if (why !== undefined) this.#silent.set(asking.api, { until: this.#around.now() + SILENT_MS, why });
			});
		};
		if ((await this.#inQuiet(entry, ask, ctx)) === "never" || said === undefined) return undefined;
		const { reading } = said;
		const lost = unknownIn(reading.pulls);
		// The machine, not the forge: what git said is of before it was lost.
		if (lost?.reason === "unreachable") this.#keepGit(entry, { ...lost, at: now() }, entry.git?.stops ?? 0);
		// Nothing was said that could be held against anything.
		if (lost !== undefined) return said;
		let still = notKnown("moved") as Awaited<ReturnType<typeof stillAs>>;
		const turn = (leave: Leave) =>
			this.#inTurn(this.#git, machine, leave, async () => {
				const read = async (bound: Context) => stillAs(await this.#reached(row, bound, leave), row, of, bound);
				still = await this.#bounded(GIT_MS, read, (why) => ({ nothing: why }), ctx, leave.stop);
			});
		const when = await this.#inQuiet(entry, turn, ctx);
		if (when === "never") return undefined;
		if (still !== true && "nothing" in still) return saysNothing(still.nothing, of, reading.at, host);
		// What Pi did there meanwhile, it may have done to the pull request as well.
		const isStillSo = when === "at once" ? still : notKnown("moved");
		return { ...said, reading: { ...reading, whole: reading.whole === true ? isStillSo : reading.whole } };
	}

	/** Runs `work` once it is its turn under `key`, unless Pi has begun to change something there by then. */
	#inTurn(turns: Turns, key: string, leave: Leave, work: () => Promise<void>): Promise<void> {
		return turns.run(key, () => {
			leave.ask();
			return work();
		});
	}

	/**
	 * Runs `work` while Pi changes nothing there, and from its beginning again once Pi has. `later`: it had to wait for Pi;
	 * `never`: Pi did not get done with it.
	 */
	async #inQuiet(
		entry: Entry,
		work: (leave: Leave) => Promise<void>,
		ctx: Context,
	): Promise<"at once" | "later" | "never"> {
		const isBusy = () => keysOf(entry.row).some((each) => this.#around.busy(each));
		const began = performance.now();
		for (let isLate = false; performance.now() - began <= PATIENCE_MS; isLate = true) {
			const stop = new AbortController();
			const ask = () => {
				ctx.abortSignal?.throwIfAborted();
				if (stop.signal.aborted || isBusy()) throw new Interrupted();
			};
			entry.under.add(stop);
			try {
				ask();
				await work({ stop: stop.signal, ask });
				return isLate ? "later" : "at once";
			} catch (error) {
				if (!(error instanceof Interrupted)) throw error;
			} finally {
				entry.under.delete(stop);
			}
			await sleep(QUIET_MS, ctx);
		}
		return "never";
	}

	/**
	 * What `work` answers within `ms`; else what `otherwise` makes of why it did not. Rejects once `ctx` has ended, and with
	 * `Interrupted` once `stop` says so.
	 */
	async #bounded<T, O>(
		ms: number,
		work: (bound: Context) => Promise<T>,
		otherwise: (why: NotKnown) => O,
		ctx: Context,
		stop?: AbortSignal,
	): Promise<T | O> {
		const { limit, end } = within(ms);
		try {
			const said = await work(withAbortSignal(limit, stop === undefined ? ctx : withAbortSignal(stop, ctx)));
			// A command that was stopped may still have ended by itself, with nothing to go by.
			if (stop?.aborted === true) throw new Interrupted();
			return said;
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			if (stop?.aborted === true || error instanceof Interrupted) throw new Interrupted();
			// The repository's own reading, which several wait for, has a limit of its own.
			if (limit.aborted || (error instanceof Error && error.name === "TimeoutError"))
				return otherwise(notKnown("gitSilent", TOO_LONG));
			if (error instanceof MachineLost) return otherwise(notKnown("unreachable", firstLine(error.message)));
			this.#around.failed(error, ctx);
			return otherwise(notKnown("gitSilent"));
		} finally {
			end();
		}
	}

	/**
	 * The machine of `row`, for reading alone: each of its commands waits for its turn, those that ask a forge under
	 * `asking.api` as it is then, and asks `leave` right before it starts.
	 */
	async #reached(
		row: WorktreeRecord,
		ctx: Context,
		leave?: Leave,
		asking: { readonly api: string } = { api: "" },
	): Promise<ExecutionEnv> {
		let env: ExecutionEnv | undefined;
		try {
			env = await this.#around.reach(row, ctx);
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			throw new MachineLost(error instanceof Error ? error.message : String(error));
		}
		if (env === undefined) throw new MachineLost("it is not there");
		return onlyReads(env, (argv, context, run) => {
			const [turns, key] = asksForge(argv)
				? ([this.#forgeCommands, asking.api] as const)
				: ([this.#gitCommands, row.machine] as const);
			return turns.run(key, async () => {
				context.abortSignal?.throwIfAborted();
				leave?.ask();
				return run();
			});
		});
	}

	/**
	 * What git says of the repository of `row`, asked for after thing `since`: once for all that ask at one time, so it is none
	 * of the one's that asks, and is not stopped for it. It runs in the main folder.
	 */
	#repositoryNow(row: WorktreeRecord, since: number, ctx: Context): Promise<RepositoryNow> {
		const place = placeOf(row);
		const known = this.#repositories.get(place);
		if (known !== undefined && known.number >= since) return known.said;
		const { limit, end } = within(GIT_MS);
		const bound = withAbortSignal(limit, ctx);
		const read = async () => repositoryOf(await this.#reached(row, bound), row.repository, bound);
		const said = read().finally(end);
		const now = { number: this.#next(), said };
		this.#repositories.set(place, now);
		said.catch(() => {
			// One that failed is nobody else's.
			if (this.#repositories.get(place) === now) this.#repositories.delete(place);
		});
		return said;
	}
}

/** A signal that comes after `ms`, unless `end` was called by then: nothing waits for it, or is kept for it, after that. */
function within(ms: number): { readonly limit: AbortSignal; end(): void } {
	const stop = new AbortController();
	const timer = setTimeout(() => stop.abort(new DOMException("it took too long", "TimeoutError")), ms);
	return { limit: stop.signal, end: () => clearTimeout(timer) };
}

/** Whether a reading that has to begin again still may: `false` once it did so often, or for long. */
const rounds = (): (() => boolean) => {
	const began = performance.now();
	let left = ROUNDS;
	return () => {
		left -= 1;
		return left > 0 && performance.now() - began <= WHOLE_MS;
	};
};

const TOO_LONG = "it took too long";
/** Why `fact` is not known; `undefined`: it is. */
const unknownIn = (fact: object | null | undefined): NotKnown | undefined =>
	fact != null && "kind" in fact && fact.kind === "unknown" ? (fact as NotKnown) : undefined;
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
		want: method(obj({ wishes: arr(Wish), gone: arr(WorktreeId), mode: Mode })),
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
			const stop = jobs.follow(
				(key) => readings.begun(key),
				(key) => readings.ended(key),
			);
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
			want: async ({ wishes, gone, mode }) => {
				if (live !== undefined) readings.want(wishes, mode, live, gone);
				return null;
			},
		};
	});
}
