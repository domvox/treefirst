// What may be said of the model's world, by the design alone (METRO-DESIGN.md, 2.3 and 5) and by nothing of how Metro does
// it. A fact is dated by the beginning of the reading it is from and was first told at its end: in between there has to be
// a moment at which it was true of the very thing it names. What is good (passed, approved, and all that is ready) needs
// one moment for all of it together, has to be so still once the forge has answered, and may not be contradicted by the
// forge's own last word in that reading. And what can't be told is never "not yet", nor "nothing waits".

import type { Line, MetroRead, Wait } from "../metro-contract.ts";
import { type Answer, AUTHOR, type Moment, PLACES, type Pull, type World } from "./metro-model.ts";

/** What may wait; `several`: more than one pull request matters, so that this can't be told. */
type Kind = Wait["kind"] | "several";
/** Told once more than it can be held against: a value left and came back between two looks, which nobody can see. */
export type Tally = { tellings: number; facts: number; good: number; excused: number };

/** The longest there is between a reading's date and its next command, others having theirs in between. */
const SOON = 50;

export class Oracle {
	readonly #world: World;
	/** When each reading of a line was first told: by line, git's or the forge's, and its date. */
	readonly #first = new Map<string, number>();
	/** The trees that were told since a forge's reading was: by line and that one's date. */
	readonly #seen = new Map<string, Set<string>>();
	/** When a forge's reading began, git's look before it with it. */
	readonly #began = new Map<string, number>();
	/** When someone looked last. */
	looked = 0;
	readonly tally: Tally = { tellings: 0, facts: 0, good: 0, excused: 0 };

	constructor(world: World) {
		this.#world = world;
	}

	#at(time: number): number {
		const { moments } = this.#world;
		let [low, high] = [0, moments.length - 1];
		while (low < high) {
			const middle = (low + high + 1) >> 1;
			if (moments[middle]!.at <= time) low = middle;
			else high = middle - 1;
		}
		return low;
	}
	/** Every moment from `from` until `until`, both with it. */
	#between(from: number, until: number): readonly Moment[] {
		return this.#world.moments.slice(this.#at(from), this.#at(until) + 1);
	}

	/**
	 * That, as the forge let one see it: a list that was behind showed the pull requests as they had been. More nobody can
	 * know from a list; what is said of one alone is held against its own answers (`#lastOf`).
	 */
	#shownTo(i: number, from: number, until: number): readonly Moment[] {
		const behind = this.#world.behind.filter((each) => each.row === i && each.at >= from && each.at <= until);
		const moments = this.#between(from, until);
		if (behind.length === 0) return moments;
		return [
			...moments,
			// It is all one knows of them from then on.
			...behind.flatMap(({ at, place, pulls, lacks, doubts }) =>
				this.#between(at, until).map((moment) => {
					// One it lacks nobody can miss who was not told of it otherwise; else it is as it is.
					const isTold = (number: number) =>
						this.#world.answers.some(
							(each) =>
								each.row === i && each.place === place && each.pull.number === number && each.at <= until,
						);
					// What was asked for by itself since is as it is, too, whatever the list had.
					const alone = this.#world.answers.flatMap((each) =>
						each.row === i && each.place === place && !each.isListed && each.at >= at && each.at <= until
							? [each.pull.number]
							: [],
					);
					const missed = [...[...lacks, ...doubts].filter(isTold), ...alone];
					const left = pulls.filter(({ number }) => !missed.includes(number));
					const shown = [...left, ...moment.pulls[place].filter(({ number }) => missed.includes(number))];
					const all = moment.pulls.map((each, j) => (j === place ? shown : each)) as unknown as Moment["pulls"];
					return { ...moment, pulls: all };
				}),
			),
		];
	}

	/** What each account last said of `pull`: a comment takes nothing back. */
	#words(pull: Pull): readonly { readonly by: string; readonly state: string; readonly commit: string }[] {
		const last = new Map<string, Pull["reviews"][number]>();
		for (const each of pull.reviews) if (each.state !== "COMMENTED" || !last.has(each.by)) last.set(each.by, each);
		return [...last.values()];
	}
	#mine = (moment: Moment, i: number): readonly Pull[] => moment.pulls[moment.origin].filter(({ of }) => of === i);

	/** All that checks commit `commit`, whichever way: the forge's own word for each. */
	#checksOf = (moment: Moment, commit: string): readonly string[] => [
		...(moment.checks[commit] ?? []),
		...(moment.statuses[commit] ?? []),
	];
	/** Whether more than one of `pulls` matters where `commit` is. */
	#isSeveral(pulls: readonly Pull[], commit: string): boolean {
		const isOpen = pulls.some(({ state }) => state === "open");
		return isOpen && pulls.filter((pull) => pull.state === "open" || pull.commit === commit).length > 1;
	}
	/** The forge's last word on a pull request in one reading: that it is over, said of itself, a list takes back no more. */
	#lastOf(i: number, place: 0 | 1, number: number, from: number, until: number): Answer | undefined {
		let last: Answer | undefined;
		for (const each of this.#world.answers) {
			if (each.row !== i || each.place !== place || each.pull.number !== number) continue;
			if (each.at < from || each.at > until) continue;
			const isOver = last !== undefined && !last.isListed && last.pull.state !== "open";
			if (!(isOver && each.isListed)) last = each;
		}
		return last;
	}

	/** What waits for a person at `moment`, the agent at rest and a draft written or not. */
	waitsAt(moment: Moment, i: number, drafted: boolean): Kind[] {
		const { commit, files, there } = moment.trees[i]!;
		if (!there) return ["broken"];
		const pulls = this.#mine(moment, i);
		const open = pulls.find(({ state }) => state === "open");
		if (this.#isSeveral(pulls, commit)) return ["several"];
		const asked = moment.openings[`${moment.origin}-${i}`];
		if (asked?.pending && open === undefined)
			if (!pulls.some((p) => p.number > asked.last && p.base === asked.base && p.commit === asked.commit))
				return ["look"];
		if (open === undefined) {
			const isMerged = pulls.some((pull) => pull.state === "merged" && pull.commit === commit);
			return drafted && !isMerged && this.#world.countOf(commit, moment.base) > 0 ? ["send"] : [];
		}
		if (files > 0) return [];
		if (open.commit !== commit) return this.#world.isBefore(open.commit, commit) ? ["push"] : [];
		if (open.draft || !this.#isApproved(open, commit)) return [];
		const checks = this.#checksOf(moment, commit);
		if (!checks.every((each) => ["success", "skipped", "neutral"].includes(each))) return [];
		return checks.includes("success") ? ["merge"] : ["unchecked"];
	}
	#isApproved(pull: Pull, commit: string): boolean {
		const words = this.#words(pull);
		if (words.some(({ state }) => state === "CHANGES_REQUESTED")) return false;
		return words.some((each) => each.state === "APPROVED" && each.by !== AUTHOR && each.commit === commit);
	}

	/** Whether something came back between `moments` to what it was: two looks at it can't tell. */
	#cameBack(moments: readonly Moment[], i: number): boolean {
		const signals: ((moment: Moment) => unknown)[] = [
			(m) => `${m.trees[i]!.commit} ${m.trees[i]!.files}`,
			(m) => m.origin,
			(m) => m.base,
			(m) => m.trees[i]!.held && m.trees[i]!.there,
			(m) => JSON.stringify(this.#mine(m, i).map(({ reviews: _, ...pull }) => pull)),
			(m) => JSON.stringify(m.checks),
			(m) => JSON.stringify(m.statuses),
		];
		return signals.some((signal) => {
			const [seen, all] = [new Set<unknown>(), moments.map(signal)];
			return all.some((value, at) => {
				if (at > 0 && value === all[at - 1]) return false;
				if (seen.has(value)) return true;
				seen.add(value);
				return false;
			});
		});
	}

	/** Why `map`, told now, is not to be believed; `undefined`: nothing speaks against it. */
	against(map: MetroRead, isDone: boolean): string | undefined {
		this.tally.tellings += 1;
		for (const [i] of this.#world.rows.entries()) {
			const line = map.lines.find(({ session }) => session === `s${i}`);
			if (line === undefined) {
				if (!this.#world.moments.some(({ trees }) => !trees[i]!.held)) return `line ${i} is not there`;
				continue;
			}
			const why = this.#line(line, i, map, isDone);
			if (why !== undefined) return `line ${i}: ${why}`;
		}
		return undefined;
	}

	#line(line: Line, i: number, map: MetroRead, isDone: boolean): string | undefined {
		const world = this.#world;
		const { now } = world;
		const { stations, tree, gitAt, forgeAt, waits } = line;
		const mine = now.trees[i]!;
		if (!mine.placed) {
			if (!["unknown", "reading"].includes(stations.copy.kind)) return "placed: it does not say where it works";
			if (map.unsure === 0) return "placed: nothing waits is said of one nobody can read";
			return undefined;
		}
		const first = (what: string, date: number) => {
			const key = `${i} ${what} ${date}`;
			if (!this.#first.has(key)) this.#first.set(key, now.at);
			return this.#first.get(key)!;
		};
		const gitEnd = gitAt === null ? now.at : first("git", gitAt);
		const forgeEnd = forgeAt === null ? now.at : first("forge", forgeAt);
		if (tree.kind === "read") {
			this.tally.facts += 4;
			// Its name is not known when git could not say it, and then nothing is counted from it, either.
			const isNamed = line.defaultBranch !== "" || stations.commits.kind !== "unknown";
			if (isNamed && line.defaultBranch !== "main") return `default branch: ${line.defaultBranch}`;
			for (const wait of waits)
				if ("into" in wait && !(stations.pull.kind === "open" && stations.pull.into === wait.into))
					return `waits: into ${wait.into}, unlike the pull request`;
			if (gitAt === null) return "git: said without a date";
			// A reading is as old as its beginning: something was asked right then.
			const next = world.asked.find((each) => each >= gitAt);
			if (next === undefined || next > gitAt + SOON) return "git: nothing was asked at its date";
			const window = this.#between(gitAt, gitEnd);
			const here = window.filter(
				(m) => m.trees[i]!.commit === tree.commit && m.trees[i]!.files === tree.uncommitted,
			);
			// A commit that came and went within one look at the files nobody can tell from none.
			const isBack = here.length === 0 && this.#cameBack(window, i);
			if (isBack) this.tally.excused += 1;
			if (here.length === 0 && !isBack)
				return `git: never at ${tree.commit.slice(0, 4)} +${tree.uncommitted} as of its date`;
			if (!window.some((m) => m.trees[i]!.held && m.trees[i]!.there)) return "copy: it did not stand";
			const { commits } = stations;
			const counts = here.map((m) => world.countOf(tree.commit, m.base));
			if (!isBack && commits.kind === "some" && !counts.includes(commits.count ?? 0))
				return `commits: ${commits.count}, not ${counts}`;
			if (!isBack && commits.kind === "notYet" && !counts.includes(0)) return `commits: not yet, but ${counts}`;
		}
		if (
			stations.copy.kind === "broken" &&
			!this.#between(gitAt!, gitEnd).some((m) => !m.trees[i]!.there || !m.trees[i]!.held)
		)
			return "copy: it was never broken";
		const shared = this.#shared(line, i, map);
		if (shared !== undefined) return shared;
		if (forgeAt !== null && tree.kind === "read") {
			const why = this.#forge(line, tree, i, forgeAt, forgeEnd);
			if (why !== undefined) return why;
			// That origin is elsewhere by now nobody can know who did not look again; of an opening there Pi does.
			const isThere = this.#between(forgeAt, now.at).every(({ origin }) => origin === now.origin);
			if (isDone && isThere && waits.some(({ kind }) => kind === "send")) {
				const key = `${now.origin}-${i}`;
				const isAsked = this.#between(this.looked, now.at).every((m) => {
					const asked = m.openings[key];
					return asked?.pending === true && this.waitsAt(m, i, true).includes("look");
				});
				if (isAsked) return "send: one was asked for before anybody looked";
			}
		}
		// What is said when nothing is said.
		if (waits.length === 0 && map.unsure === 0 && !mine.working) {
			if (gitAt === null || forgeAt === null) return "nothing waits: said of what was not read";
			const from = Math.max(mine.stoppedAt, Math.min(gitAt, forgeAt));
			const until = Math.max(gitEnd, forgeEnd);
			const window = from > until ? [] : this.#shownTo(i, from, until);
			if (!window.some((m) => this.waitsAt(m, i, mine.draft).length === 0))
				return `nothing waits: but ${window[0] === undefined ? "it is of before the agent stopped" : this.waitsAt(window[0], i, mine.draft)}`;
		}
		return undefined;
	}

	#shared({ shared, tree, gitAt }: Line, i: number, map: MetroRead): string | undefined {
		if (shared.kind !== "read" || tree.kind !== "read") return undefined;
		const world = this.#world;
		let unknown = 0;
		for (const [j, other] of world.now.trees.entries()) {
			const its = map.lines.find(({ session }) => session === `s${j}`);
			if (j === i || its === undefined) continue;
			const told = shared.with.find(({ session }) => session === `s${j}`)?.files;
			if (!other.placed || its.tree.kind !== "read") {
				if (told !== undefined) return `shared: files with ${j}, which can't be read`;
				unknown += 1;
				continue;
			}
			const { commit } = its.tree;
			const from = Math.min(gitAt!, its.gitAt!);
			const all = this.#between(from, world.now.at).map((m) => world.shared(tree.commit, commit, m.base).join());
			if (told !== undefined && !all.includes(told.join())) return `shared: ${told} with ${j}, not ${all[0]}`;
			if (told === undefined && shared.unread === 0 && !all.includes(""))
				return `shared: nothing with ${j}, but ${all[0]}`;
		}
		return shared.unread < unknown ? `shared: ${unknown} can't be read, ${shared.unread} said` : undefined;
	}

	#forge(
		line: Line,
		tree: Extract<Line["tree"], { readonly kind: "read" }>,
		i: number,
		from: number,
		until: number,
	): string | undefined {
		const world = this.#world;
		const { pull, checks, review, merged } = line.stations;
		const window = this.#shownTo(i, from, until);
		const { tally } = this;
		if (pull.kind === "notYet" && !window.some((m) => this.#mine(m, i).length === 0))
			return "pull: not yet, but there was one";
		const isSeveral = (m: Moment) => this.#isSeveral(this.#mine(m, i), tree.commit);
		if (pull.kind === "unknown" && pull.reason === "severalPulls")
			return window.some(isSeveral) ? undefined : "pull: there were not several";
		if (pull.kind === "unknown" || pull.kind === "reading") return undefined;
		if (!window.some((m) => !isSeveral(m))) return "pull: one is told of several";
		const next = world.forge.find((each) => each.row === i && each.at >= from);
		if (next === undefined || next.at > from + SOON) return "forge: it was not asked at its date";
		tally.facts += 4;
		const numberOf = pull.kind === "notYet" ? 0 : pull.number;
		const its = (m: Moment) => this.#mine(m, i).find(({ number }) => number === numberOf);
		if (pull.kind !== "notYet") {
			const place = PLACES.findIndex((each) => pull.url.includes(`/${each}/`)) as 0 | 1;
			const draft = pull.kind === "open" && pull.draft;
			const isIt = (p: Pull | undefined) =>
				p !== undefined &&
				p.commit === pull.commit &&
				p.state === pull.kind &&
				p.draft === draft &&
				pull.title === `Pull ${p.number}` &&
				pull.into === p.base;
			if (
				!window.some(
					(m) => m.origin === place && isIt({ ...its(m), ...(pull.kind === "open" ? {} : { draft }) } as Pull),
				)
			)
				return `pull: #${numberOf} was never ${pull.kind}${draft ? ", a draft," : ""} at ${pull.commit.slice(0, 4)}`;
			const last = this.#lastOf(i, place, numberOf, from, until);
			if (
				last !== undefined &&
				(last.pull.state !== pull.kind ||
					last.pull.commit !== pull.commit ||
					(pull.kind === "open" && last.pull.draft !== draft))
			)
				return `pull: ${pull.kind}, but the forge's last word on it was ${last.pull.state}${last.pull.draft ? " draft" : ""} at ${last.pull.commit.slice(0, 4)}`;
			const isOther = (p: Pull) => p.state === "open" && p.number !== numberOf;
			if (pull.kind !== "open" && !window.some((m) => !this.#mine(m, i).some(isOther)))
				return `pull: ${pull.kind}, but another one was open`;
			const isAhead = pull.commit !== tree.commit && world.isBefore(pull.commit, tree.commit);
			const stands = pull.commit === tree.commit ? "same" : isAhead ? "ahead" : "other";
			// One that can't be told is said as neither, and then what waits is not known.
			if (pull.stands !== stands && pull.stands !== "other") return `pull: stands ${pull.stands}, not ${stands}`;
		}
		if ("commit" in checks) {
			if (pull.kind !== "open" || checks.commit !== pull.commit)
				return "checks: of another commit than the pull request's";
			const { commit } = checks;
			const wanted =
				checks.kind === "none"
					? [0, 0, 0, 0]
					: checks.kind === "skipped"
						? [0, 0, 0, checks.skipped]
						: [checks.failed, checks.pending, checks.passed, checks.skipped];
			const sumOf = (all: readonly string[]) => {
				const pending = all.filter((each) => each === "queued" || each === "pending").length;
				const passed = all.filter((each) => each === "success").length;
				const skipped = all.filter((each) => each === "skipped" || each === "neutral").length;
				return [all.length - pending - passed - skipped, pending, passed, skipped];
			};
			const isIt = (sum: readonly number[]) => sum.join() === wanted.join();
			// That all passed was so at one moment. What failed or runs is seen in two parts, each of a moment of its own.
			const together = window.some((m) => isIt(sumOf(this.#checksOf(m, commit))));
			const [runs, statuses] = (["checks", "statuses"] as const).map((part) =>
				window.map((m) => sumOf(m[part][commit] ?? [])),
			);
			const isApart = runs!.some((a) => statuses!.some((b) => isIt(a.map((each, at) => each + b[at]!))));
			const isGood = !["failed", "running"].includes(checks.kind);
			if (checks.kind === "passed" && checks.passed === 0) return "checks: passed, but none did";
			if (isGood ? !together && !this.#cameBack(window, i) : !isApart)
				return `checks: ${JSON.stringify(checks)} was never so`;
		}
		if ("commit" in review || review.kind === "approved") {
			const commit = "commit" in review ? review.commit : tree.commit;
			const state = review.kind === "changes" ? "CHANGES_REQUESTED" : "APPROVED";
			const isIt = (m: Moment) => {
				const pullNow = its(m);
				if (pullNow === undefined) return false;
				const all = this.#words(pullNow).filter(
					(e) => e.state === state && (state !== "APPROVED" || e.by !== AUTHOR),
				);
				const on = all.filter((each) => each.commit === commit);
				const isNamed = review.by.every((name) => on.some(({ by }) => by === name));
				const others = "others" in review ? review.others : undefined;
				const isAll = others === undefined || others === all.length - on.length;
				return isNamed && isAll && review.by.length + review.more === on.length;
			};
			if (!window.some(isIt)) return `review: ${JSON.stringify(review)} was never so`;
		}
		if (review.kind === "notYet" && pull.kind === "open") {
			const isNone = (m: Moment) => {
				const pullNow = its(m);
				if (pullNow === undefined) return false;
				const words = this.#words(pullNow);
				return !words.some(
					({ by, state }) => state === "CHANGES_REQUESTED" || (state === "APPROVED" && by !== AUTHOR),
				);
			};
			if (!window.some(isNone)) return "review: not yet, but there was one";
		}
		const merges = (m: Moment) => this.#mine(m, i).filter(({ state }) => state === "merged");
		// Only one that was at this very commit merged it, and only what is committed.
		const isHere = (p: Pull) => p.commit === tree.commit;
		const isOf = (into: string, which: (p: Pull) => boolean) =>
			window.some((m) => merges(m).some((p) => p.base === into && which(p)));
		if (merged.kind === "merged" && !(tree.uncommitted === 0 && isOf(merged.into, isHere)))
			return `merged: into ${merged.into} it was not`;
		const isMore = (p: Pull) => (isHere(p) ? tree.uncommitted > 0 : world.isBefore(p.commit, tree.commit));
		if (merged.kind === "old" && !isOf(merged.into, isMore))
			return `merged: nothing is here since, into ${merged.into}`;
		if (merged.kind === "notYet" && pull.kind !== "open") {
			const isNot = (m: Moment) => !merges(m).some((p) => world.isBefore(p.commit, tree.commit));
			if (!window.some(isNot)) return "merged: not yet, but it was";
		}
		return this.#good(line, tree, i, from, until);
	}

	/** What is good, and what is ready: all of it at one moment, still so at the end, and not back by itself. */
	#good(
		line: Line,
		tree: Extract<Line["tree"], { readonly kind: "read" }>,
		i: number,
		from: number,
		until: number,
	): string | undefined {
		const world = this.#world;
		const { checks, review, pull } = line.stations;
		const ready = line.waits
			.map(({ kind }) => kind)
			.filter((kind) => ["merge", "unchecked", "send", "push"].includes(kind));
		const good: string[] = [...ready];
		if (checks.kind === "passed") good.push("passed");
		if (review.kind === "approved") good.push("approved");
		const key = `${i} ${from}`;
		const seen = this.#seen.get(key) ?? new Set();
		this.#seen.set(key, seen);
		// The reading begins with git's look right before it, whatever git reads later.
		const { gitAt } = line;
		const began = this.#began.get(key) ?? (gitAt !== null && gitAt < from && from - gitAt < 5000 ? gitAt : from);
		this.#began.set(key, began);
		const look = `${tree.commit} ${tree.uncommitted}`;
		const isBack = seen.size > 0 && ![...seen].every((each) => each === look);
		seen.add(look);
		if (good.length === 0) return undefined;
		if (isBack && good.some((each) => each !== "send")) return `${good}: back, though the forge was not asked again`;
		this.tally.good += 1;
		const window = this.#shownTo(i, from, until);
		const here = (m: Moment) => {
			const { commit, files } = m.trees[i]!;
			return commit === tree.commit && files === tree.uncommitted;
		};
		const drafted = world.now.trees[i]!.draft;
		const place = pull.kind === "open" ? PLACES.findIndex((each) => pull.url.includes(`/${each}/`)) : undefined;
		const stopped = world.now.trees[i]!.stoppedAt;
		const isSo = (m: Moment) => {
			if (!here(m) || (place !== undefined && m.origin !== place)) return false;
			const its = pull.kind === "open" ? this.#mine(m, i).find(({ number }) => number === pull.number) : undefined;
			const isIts = its?.state === "open" && its.commit === tree.commit && tree.uncommitted === 0;
			const all = this.#checksOf(m, tree.commit);
			if (place !== undefined && this.#isSeveral(this.#mine(m, i), tree.commit)) return false;
			if (
				good.includes("passed") &&
				!(isIts && all.includes("success") && all.every((each) => ["success", "skipped", "neutral"].includes(each)))
			)
				return false;
			if (good.includes("approved") && !(isIts && this.#isApproved(its, tree.commit))) return false;
			return ready.every((kind) => m.at >= stopped && this.waitsAt(m, i, drafted).includes(kind));
		};
		const whole = this.#between(began, until);
		const isExcused = this.#cameBack(whole, i);
		if (!window.some(isSo)) {
			if (!isExcused) return `${good}: never all at one moment`;
			this.tally.excused += 1;
		}
		const answered = world.forge.findLast((each) => each.row === i && each.at <= until)?.at ?? from;
		const after = this.#between(answered, until);
		if (!isExcused && !after.some((m) => here(m) && (place === undefined || m.origin === place)))
			return after.some(here)
				? `${good}: origin was elsewhere once the forge had answered`
				: `${good}: something else was here once the forge had answered`;
		return undefined;
	}

	/** Why `map` is not all there is to say, now that nothing changes and all was read again. */
	incomplete(map: MetroRead): string | undefined {
		const { now } = this.#world;
		let unsure = 0;
		for (const [i, tree] of now.trees.entries()) {
			const line = map.lines.find(({ session }) => session === `s${i}`);
			if (line === undefined) {
				if (tree.held) return `line ${i} is missing at the end`;
				continue;
			}
			if (!tree.held) return `line ${i} is there at the end, though git has it no more`;
			const expected = this.waitsAt(now, i, tree.draft);
			const told = line.waits.map(({ kind }) => kind);
			if (expected[0] === "several") {
				if (told.length > 0 || map.unsure === 0)
					return `line ${i}: at the end there are several, and ${told.join() || "nothing"} waits`;
				unsure += 1;
				continue;
			}
			if (told.join() !== expected.join())
				return `line ${i}: at the end ${told.join() || "nothing"} waits, not ${expected.join() || "nothing"}`;
			if (
				tree.there &&
				expected[0] !== "look" &&
				Object.values(line.stations).some(({ kind }, at) => kind === "reading" || (kind === "unknown" && at < 5))
			)
				return `line ${i}: at the end something is not known: ${JSON.stringify(line.stations)}`;
		}
		return map.unsure > unsure ? `at the end ${map.unsure} are unsure` : undefined;
	}
}
