// The one reader behind every Metro (`MetroReads`): what git and the forge say of each worktree is read once for
// everybody, a few at a time, and kept in memory by worktree; after a restart it is read anew. Nothing runs by itself:
// a wish (`want`) starts what is due and answers at once, and each reading is told as soon as it is there (`revision`).
// One under way is joined, never doubled. The times: a reading is as old as its beginning.
//
// What is kept of a worktree is of one commit and one base: with another commit, or once origin's default branch is known
// to be elsewhere, the count of commits, the changed files and what they share go together. What the forge said is bound to
// the look it began with: once any look at the worktree sees something else, that is over (`#hold`) until the forge is
// asked again, whatever the worktree looks like by then.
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
import type { Forge } from "./lifecycle-contract.ts";
import type { NotKnown } from "./metro-contract.ts";
import { asksForge, Interrupted, onlyReads } from "./metro-env.ts";
import { type Both, type ForgeFacts, type GitFacts, isCounted, notKnown, READING } from "./metro-lines.ts";
import {
	bothOf,
	changesIn,
	forgeOf,
	gitOf,
	isHeld,
	isSilence,
	type Look,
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
type Base = string | undefined;
/** What the commits up to `commit` change since `base`, or why that is not known. */
type Compared = { readonly commit: string; readonly base: string } & ({ readonly paths: Changes["paths"] } | NotKnown);
/** Two of them, each by its commit and base, and what they share. */
type Pair = { readonly mine: string; readonly theirs: string; readonly both: Both };
const keyOf = ({ commit, base }: Pick<Compared, "commit" | "base">) => `${commit} ${base}`;
type Entry = {
	row: WorktreeRecord;
	working: boolean;
	touchedAt: number;
	stops: number;
	askedAt: number;
	/** Those it was wished for together with. */
	readonly peers: Set<WorktreeId>;
	gone: boolean;
	git?: Kept<GitFacts> & { readonly base: Base };
	/** Which look its commit and files are from: a later one is never written over. */
	looked: number;
	forge?: Kept<ForgeFacts> & Pick<Said, "place" | "opening">;
	changes?: Compared;
	readonly pairs: Map<WorktreeId, Pair>;
	/**
	 * One under way, begun at `from`. `forge`: the forge is to be asked after it whatever it finds; `chained`: it followed a
	 * look at the forge, which is not asked again for what it finds.
	 */
	gitRun?: { forge: boolean; chained: boolean; from: number };
	forgeRun?: true;
	/** Whether the forge was asked once more by itself since anybody looked, or the agent stopped. */
	repeated: boolean;
	/** What stops each piece of work there. */
	readonly under: Set<AbortController>;
};
/** What a piece of work in its turn goes by: `ask` rejects once Pi changes something there, and `stop` says so. */
type Leave = { readonly stop: AbortSignal; ask(): void };

/** Why the forge's word is not bound to what is here, when that is because something changed. */
const isMoved = (forge: ForgeFacts | undefined): boolean =>
	forge?.kind === "read" && forge.bound !== true && forge.bound.reason === "moved";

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
	/** What git says of each repository, the newest reading, and the base of the newest one that has answered. */
	readonly #repositories = new Map<string, { readonly at: number; readonly said: Promise<RepositoryNow> }>();
	readonly #bases = new Map<string, Base>();
	/** Until when a forge that kept one waiting is not asked, and what is said meanwhile. */
	readonly #silent = new Map<string, { readonly until: number; readonly why: NotKnown }>();
	/** What Pi was done with since it was looked at (`ended`). */
	readonly #changed = new Set<string>();
	readonly #git = new Turns(GITS);
	readonly #forge = new Turns(FORGES);
	/** The commands of these, one by one: a reading may run several at once. */
	readonly #gitCommands = new Turns(GITS);
	readonly #forgeCommands = new Turns(FORGES);
	/** How many looks at a worktree were begun. */
	#looks = 0;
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

	/** Its git facts, and what its commits change, as far as both are of its commit and of the base there is now. */
	#currentOf({ row, git, changes }: Entry): { readonly facts: GitFacts; readonly changes: Compared | undefined } {
		const base = this.#bases.get(placeOf(row));
		if (git?.facts.kind !== "read") return { facts: git?.facts ?? READING, changes: undefined };
		if (git.base !== base) return { facts: { ...git.facts, count: READING }, changes: undefined };
		const isIts = changes?.commit === git.facts.commit && changes.base === base;
		return { facts: git.facts, changes: isIts ? changes : undefined };
	}

	#knownOf(worktree: WorktreeId, entry: Entry): Known {
		const { row, git, forge, gone, stops, working } = entry;
		const { facts, changes } = this.#currentOf(entry);
		const isRead = changes !== undefined && "paths" in changes;
		const pairs = [...entry.pairs].flatMap(([other, { mine, theirs, both }]) => {
			const its = this.#entries.get(other);
			const others = its === undefined ? undefined : this.#currentOf(its).changes;
			const holds = isRead && mine === keyOf(changes) && others !== undefined && theirs === keyOf(others);
			return holds && both !== undefined ? [{ worktree: other, both }] : [];
		});
		const isWithoutBase = facts.kind === "read" && git?.base === undefined && !this.#bases.get(placeOf(row));
		return {
			worktree,
			gone,
			git: facts,
			forge: forge?.facts ?? READING,
			settled: !working && git?.stops === stops && forge?.stops === stops,
			busy:
				(git !== undefined && entry.gitRun !== undefined) || (forge !== undefined && entry.forgeRun !== undefined),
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
				entry.repeated = false;
			}
			entry.working = working;
			entry.touchedAt = touchedAt;
		}
	}

	/** Starts reading what is due of `wishes`, all of them on one map; `ctx`: what it runs under. */
	want(wishes: readonly Wish[], mode: Mode, ctx: Context): void {
		const now = this.#around.now();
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
					looked: 0,
					pairs: new Map(),
					repeated: false,
					under: new Set(),
				};
				this.#entries.set(row.worktree, entry);
			}
			entry.askedAt = now;
			if (mode !== "new") entry.repeated = false;
			for (const other of all) if (other !== row.worktree) entry.peers.add(other);
			const forge = this.#isForgeDue(entry, mode, now);
			// What waits may hang on it whatever else is due, and it is one row of the store.
			this.#track(this.#lookAtOpening(entry, ctx), ctx);
			if (this.#isGitDue(entry, mode, now)) started = this.#readGit(entry, forge, ctx) || started;
			// Where git has nothing to say there is no branch to ask about.
			else if (forge && entry.git?.facts.kind === "read" && !entry.gone)
				started = this.#readForge(entry, ctx) || started;
		}
		const wanted = all.flatMap((worktree) => this.#entries.get(worktree) ?? []);
		this.#lookAtChanged(wanted, ctx);
		// Only then: who is told wishes again.
		if (started) this.#around.told();
	}

	/** Lets go of what nobody asked for in a while, and of all that was kept for it alone. */
	#forget(now: number): void {
		for (const [host, { until }] of this.#silent) if (now >= until) this.#silent.delete(host);
		const old = [...this.#entries].filter(
			([, { askedAt, gitRun, forgeRun }]) =>
				now - askedAt > FORGOTTEN_MS && gitRun === undefined && forgeRun === undefined,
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
		const read = () => this.#repositoryNow(row, now, ctx);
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

	#isGitDue(entry: Entry, mode: Mode, now: number): boolean {
		const { git, stops, working, gone } = entry;
		if (git === undefined || git.stops !== stops) return true;
		// What is not of its commit and of the base there is now does not wait for a look.
		const { facts } = this.#currentOf(entry);
		if (!isCounted(facts)) return true;
		if (mode === "new" || facts.kind === "reading" || facts.at === null) return false;
		const age = now - facts.at;
		if (mode === "now") return age > FRESH_MS;
		return age > (!gone && (working || facts.kind === "unknown") ? 2 : 10) * MINUTE;
	}

	#isForgeDue(entry: Entry, mode: Mode, now: number): boolean {
		const { forge, git, stops } = entry;
		if (forge === undefined || forge.stops !== stops) return true;
		const { facts } = forge;
		// That something else is here by now is a reason at a look, or right after git was read for its own sake
		// (`#readGit`): asked for at each word of another reading, an agent that commits all the time would have the forge
		// asked all the time.
		if (mode === "new" || facts.kind === "reading") return false;
		if (this.#isElsewhere(entry)) return true;
		const commit = git?.facts.kind === "read" ? git.facts.commit : undefined;
		const age = now - facts.at;
		if (mode === "now") return age > 15 * SECOND;
		const { pull } = facts;
		if (pull === null) return age > 15 * MINUTE;
		if ("kind" in pull || isOpen(pull)) return age > 5 * MINUTE;
		// Merged at this commit it stays so.
		return !(pull.state === "merged" && pull.commit === commit) && age > 15 * MINUTE;
	}

	/** Whether what the forge said is not of what is here, so that it is to be asked again. */
	#isElsewhere({ git, forge, working }: Entry): boolean {
		if (git?.facts.kind !== "read" || forge?.facts.kind !== "read") return false;
		// While its agent works files come and go: that alone is no reason, and nothing is said to be ready then.
		return forge.facts.about !== git.facts.commit || (!working && isMoved(forge.facts));
	}

	/** A look, begun as the `looked`th, saw `look` there: what is known of another commit is not of this one. */
	#sees(entry: Entry, look: Look, looked: number): void {
		const { git } = entry;
		if (git?.facts.kind !== "read" || looked < entry.looked) return;
		entry.looked = looked;
		const { commit, uncommitted } = look;
		entry.git = { ...git, facts: { ...git.facts, commit, uncommitted } };
		this.#hold(entry);
	}

	/** Holds what the forge said against what is here: once they differ, it is not gone by until it is asked again. */
	#hold(entry: Entry): void {
		const { git, forge } = entry;
		if (git?.facts.kind !== "read" || forge?.facts.kind !== "read") return;
		const { about, uncommitted } = forge.facts;
		if (about !== git.facts.commit || uncommitted !== git.facts.uncommitted) this.#unbind(entry);
	}

	/** What the forge said is of another moment: nothing is ready by it until it is asked again. */
	#unbind(entry: Entry): void {
		const { forge } = entry;
		if (forge?.facts.kind !== "read" || forge.facts.bound !== true) return;
		entry.forge = { ...forge, facts: { ...forge.facts, bound: notKnown("moved") } };
		this.#around.told();
	}

	/** Asks the forge again when an opening was asked for, or its end became known, since it was asked last. */
	async #lookAtOpening(entry: Entry, ctx: Context): Promise<void> {
		const { forge, row } = entry;
		if (forge === undefined || forge.place === "") return;
		const now = await this.#around.openingOf({ place: forge.place, branch: row.branch }, ctx);
		if (stampOf(now) === forge.opening || entry.forge?.opening !== forge.opening) return;
		// Until the forge is asked again nothing is ready to be sent: it may have been, whichever session did it.
		this.#unbind(entry);
		this.#readForge(entry, ctx);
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
		const reading = async () => {
			const mayGoOn = rounds();
			try {
				let isDone = false;
				const read = (leave: Leave) =>
					this.#inTurn(this.#git, entry.row.machine, leave, async () => {
						isDone = await this.#gitTurn(entry, run.from, leave, ctx);
					});
				while ((await this.#inQuiet(entry, read, ctx)) !== "never") {
					if (isDone && entry.git?.stops === entry.stops) break;
					// Its agent stopped, or another commit was made, while it was read: once more, but not for ever.
					run.from = this.#around.now();
					if (mayGoOn()) continue;
					const at = run.from as EpochMs;
					entry.git = { facts: { ...notKnown("moved"), at }, stops: entry.stops, base: undefined };
					break;
				}
			} finally {
				delete entry.gitRun;
				if (entry.git?.facts.kind === "read" && !entry.gone && ctx.abortSignal?.aborted !== true)
					if (run.forge || entry.forge?.stops !== entry.stops || (!run.chained && this.#isElsewhere(entry)))
						this.#readForge(entry, ctx);
				this.#around.told();
			}
		};
		this.#track(reading(), ctx);
		return true;
	}

	/**
	 * One reading of git, in its turn: the facts are told before the files are compared, which takes longer. Whether all of
	 * it is of one commit.
	 */
	async #gitTurn(entry: Entry, from: number, leave: Leave, ctx: Context): Promise<boolean> {
		const { row } = entry;
		const [at, stops] = [this.#around.now() as EpochMs, entry.stops];
		let [base, looked]: [Base, number] = [undefined, 0];
		const looks = () => {
			this.#looks += 1;
			looked = this.#looks;
		};
		const read = async (bound: Context): Promise<GitFacts | "gone"> => {
			const env = await this.#reached(row, bound, leave);
			const repository = await this.#repositoryNow(row, from, ctx);
			if (repository.claims === undefined) return { ...notKnown("gitSilent"), at };
			if (!isHeld(row, repository.claims)) return "gone";
			base = repository.base;
			const facts = await gitOf(env, row, base, looks, bound);
			if (facts.kind !== "broken") return { ...facts, at } as GitFacts;
			// Removed since the claims were read, it is none that is broken.
			const { claims } = await this.#repositoryNow(row, this.#around.now(), ctx);
			return claims !== undefined && !isHeld(row, claims) ? "gone" : ({ ...facts, at } as GitFacts);
		};
		let facts = await this.#bounded(GIT_MS, read, (why) => ({ ...why, at }), ctx, leave.stop);
		entry.gone = facts === "gone";
		if (facts === "gone") facts = { ...notKnown("gitSilent"), at };
		const later = entry.git?.facts;
		if (facts.kind === "read" && later?.kind === "read" && looked < entry.looked) {
			// A look begun after this one is known already.
			if (later.commit !== facts.commit) return false;
			facts = { ...facts, uncommitted: later.uncommitted };
		} else entry.looked = Math.max(entry.looked, looked);
		entry.git = { facts, stops, base };
		this.#hold(entry);
		this.#around.told();
		return facts.kind !== "read" || this.#compare(entry, facts, base, leave, ctx);
	}

	/**
	 * Which files its commits change, and which of them those of its peers do, all since `base`. Whether it is still at
	 * `commit`.
	 */
	async #compare(
		entry: Entry,
		{ commit, count }: Extract<GitFacts, { readonly kind: "read" }>,
		base: Base,
		leave: Leave,
		ctx: Context,
	): Promise<boolean> {
		if (base === undefined) return true;
		const { row } = entry;
		const isNone = "of" in count && count.of === commit && count.said === 0;
		const work = async (bound: Context): Promise<boolean> => {
			const env = await this.#reached(row, bound, leave);
			let mine = entry.changes;
			if (mine === undefined || !("paths" in mine) || keyOf(mine) !== keyOf({ commit, base })) {
				const read = isNone ? { commit, paths: new Set<string>() } : await changesIn(env, row, base, bound);
				if (read !== undefined && read.commit !== commit) return false;
				mine = { commit, base, ...(read === undefined ? notKnown("gitSilent") : { paths: read.paths }) };
				entry.changes = mine;
			}
			if (!("paths" in mine)) return true;
			for (const peer of entry.peers) {
				const other = this.#entries.get(peer);
				const theirs = other?.changes;
				if (other === undefined || placeOf(other.row) !== placeOf(row)) continue;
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
		const known = entry.changes;
		if (known === undefined || !("paths" in known) || keyOf(known) !== keyOf({ commit, base }))
			entry.changes = { commit, base, ...said };
		return true;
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
			const mayGoOn = rounds();
			let isDone = false;
			try {
				do isDone = await this.#forgeTurns(entry, ctx);
				while (isDone && entry.forge?.stops !== entry.stops && mayGoOn());
				if (isDone && entry.forge !== undefined && entry.forge.stops !== entry.stops) {
					// It stopped again each time: what was said last is of before, and asked for anew at the next look.
					this.#unbind(entry);
					entry.forge = { ...entry.forge, stops: entry.stops };
				}
			} finally {
				delete entry.forgeRun;
				if (isDone && ctx.abortSignal?.aborted !== true) {
					const { working, repeated, forge } = entry;
					// Something changed while it was asked: once more, and from then on when someone looks.
					const again = !working && !repeated && isMoved(forge?.facts);
					if (again) entry.repeated = true;
					const now = this.#around.now();
					if (again || this.#isGitDue(entry, "new", now)) this.#readGit(entry, again, ctx, !again);
				}
				this.#around.told();
			}
		};
		this.#track(reading(), ctx);
		return true;
	}

	/**
	 * One complete look at the forge: how it stands here, the forge, and how it stands here by then, each in its turn.
	 * `false`: Pi did not get done with the worktree.
	 */
	async #forgeTurns(entry: Entry, ctx: Context): Promise<boolean> {
		const { row } = entry;
		const { machine } = row;
		const [at, stops] = [this.#around.now() as EpochMs, entry.stops];
		const keep = ({ facts, ...more }: Said) => {
			entry.forge = { facts: { ...facts, at }, stops, ...more };
			this.#hold(entry);
			this.#around.told();
			return true;
		};
		/** All of it is not known, of the commit git has for it: it is asked again when that is old, not at once. */
		const lost = (why: NotKnown, from?: string) => {
			const git = entry.git?.facts;
			if (why.reason === "unreachable") entry.git = { facts: { ...why, at }, stops, base: undefined };
			return keep(saysNothing(why, from, git?.kind === "read" ? git : undefined));
		};
		/** `work` in a turn of git's: what it says, and whether Pi changed something there before it could. */
		const inGit = async <T>(work: (env: ExecutionEnv, bound: Context) => Promise<T>) => {
			let said: T | NotKnown | undefined;
			const turn = (leave: Leave) =>
				this.#inTurn(this.#git, machine, leave, async () => {
					const read = async (bound: Context) => work(await this.#reached(row, bound, leave), bound);
					said = await this.#bounded(GIT_MS, read, (why) => why, ctx, leave.stop);
				});
			const when = await this.#inQuiet(entry, turn, ctx);
			return when === "never" ? undefined : { said: said as T | NotKnown, isLate: when === "later" };
		};
		const looks = () => {
			this.#looks += 1;
			return this.#looks;
		};
		let looked = entry.looked;
		const before = await inGit((env, bound) => {
			const git = entry.git?.facts;
			// Mostly git was read right before; how it stands once the forge answered is read in any case.
			const isFresh = git?.kind === "read" && this.#around.now() - git.at <= FRESH_MS;
			looked = isFresh ? entry.looked : looks();
			return startOf(env, row, isFresh ? git : undefined, bound);
		});
		if (before === undefined) return false;
		if ("reason" in before.said) return lost(before.said);
		const start: Start = before.said;
		this.#sees(entry, start, looked);
		const { host } = start.address;
		let said: Said | undefined;
		const ask = async (leave: Leave) => {
			const nothing = (why: NotKnown) =>
				saysNothing(why.reason === "gitSilent" ? { ...why, reason: "unclear" } : why, host, start);
			// Which forge that is the machine knows by itself; only then is it known whose turn it is.
			const asking = { api: "" };
			const find = async (bound: Context) => {
				const env = await this.#reached(row, bound, leave, asking);
				return { env, reached: await forgeAt(env, row.repository, start.address, bound) };
			};
			const found = await this.#bounded(GIT_MS, find, nothing, ctx, leave.stop);
			if (!("env" in found)) said = found;
			else if ("reason" in found.reached) said = saysNothing(found.reached, host, start);
			if (!("env" in found) || "reason" in found.reached) return;
			const { env, reached } = found;
			asking.api = apiOf(machine, reached.forge);
			await this.#inTurn(this.#forge, asking.api, leave, async () => {
				const silent = this.#silent.get(asking.api);
				if (silent !== undefined && this.#around.now() < silent.until) {
					said = saysNothing(silent.why, host, start);
					return;
				}
				const read = (bound: Context) => forgeOf(env, row, reached, start, this.#around.openings(bound), bound);
				said = await this.#bounded(FORGE_MS, read, nothing, ctx, leave.stop);
				const { pull, checks, reviews } = said.facts;
				const why = [pull, checks?.said, reviews?.said].map(unknownIn).find((each) => each && isSilence(each));
				if (why !== undefined) this.#silent.set(asking.api, { until: this.#around.now() + SILENT_MS, why });
			});
		};
		if ((await this.#inQuiet(entry, ask, ctx)) === "never" || said === undefined) return false;
		// Nothing was said that could be held against anything.
		const nothing = unknownIn(said.facts.pull);
		if (nothing?.reason === "unreachable") return lost(nothing, said.facts.host);
		if (nothing !== undefined) return keep(said);
		const after = await inGit((env, bound) => {
			looked = looks();
			return stillOf(env, row, bound);
		});
		if (after === undefined) return false;
		const here = after.said;
		if ("reason" in here) return lost(here, said.facts.host);
		this.#sees(entry, here, looked);
		// What Pi did there meanwhile, it may have done to the pull request as well.
		const isStill = !after.isLate && here.commit === start.commit && here.uncommitted === start.uncommitted;
		const bound = said.facts.bound === true && !isStill ? notKnown("moved") : said.facts.bound;
		return keep({ ...said, facts: { ...said.facts, bound } });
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
		const limit = AbortSignal.timeout(ms);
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
	 * What git says of the repository of `row`, read at `since` or later: once for all that ask at one time, so it is none
	 * of the one's that asks, and is not stopped for it. It runs in the main folder.
	 */
	#repositoryNow(row: WorktreeRecord, since: number, ctx: Context): Promise<RepositoryNow> {
		const place = placeOf(row);
		const known = this.#repositories.get(place);
		if (known !== undefined && known.at >= since) return known.said;
		const bound = withAbortSignal(AbortSignal.timeout(GIT_MS), ctx);
		const said = this.#reached(row, bound).then((env) => repositoryOf(env, row.repository, bound));
		const now = { at: this.#around.now(), said };
		this.#repositories.set(place, now);
		said.then(
			({ base }) => {
				if (this.#repositories.get(place) !== now) return;
				const isOther = this.#bases.has(place) && this.#bases.get(place) !== base;
				this.#bases.set(place, base);
				// What was counted from another one is counted anew.
				if (isOther) this.#around.told();
			},
			// One that failed is nobody else's.
			() => {
				if (this.#repositories.get(place) === now) this.#repositories.delete(place);
			},
		);
		return said;
	}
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
			want: async ({ wishes, mode }) => {
				if (live !== undefined) readings.want(wishes, mode, live);
				return null;
			},
		};
	});
}
