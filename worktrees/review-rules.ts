// What comes next for one worker's review, and whether a verdict holds together, from data alone: no server, no git, no
// clock. `next` decides by stored runs, what the owner ruled and git's facts of now; never by what a model claims about
// progress. A round made progress only when fewer blockers are open after it than after every round before it, so it can't
// go on for ever. `judged` holds a verdict to the blockers known before it: the reviewer says what became of each, the
// server counts, and names what is new.

import { plain } from "./metro-quote.ts";
import {
	type Finding,
	type FindingId,
	MAX_FAILED,
	MAX_ROUNDS,
	MAX_STALLED,
	type Missing,
	type OwnerReason,
	type Review,
	type ReviewLine,
	type ReviewMark,
	type ReviewState,
	type Ruling,
	type Verdict,
} from "./reviewer-contract.ts";

export type Run = {
	readonly review: string;
	readonly state: ReviewState;
	readonly commit: string;
	readonly tree: string;
	readonly base: string;
	readonly task: string;
	/** Blockers open after it. */
	readonly open: number;
	/** How often its findings went to the worker. */
	readonly sent: number;
};
export type Ruled = Pick<Ruling, "reason" | "say"> & { readonly after: string };
/** The worker's work now; `ended`: it ended a run after the newest findings were sent. */
export type Now = Pick<Run, "commit" | "tree" | "base" | "task"> & { readonly ended: boolean };
export type Next =
	| { readonly kind: "running" | "approved" | "incomplete" | "send" | "fixing" | "stopped" }
	| { readonly kind: "start"; readonly round: number }
	| { readonly kind: "owner"; readonly reason: OwnerReason };

/** How many of the newest rounds left no fewer blockers open than every round before them. */
export function stalledIn(open: readonly number[]): number {
	let least = Number.POSITIVE_INFINITY;
	let stalled = 0;
	for (const each of open) {
		stalled = each < least ? 0 : stalled + 1;
		least = Math.min(least, each);
	}
	return stalled;
}

/** What comes next for one worker: `runs` of it and what the owner `ruled`, oldest first. */
export function next(runs: readonly Run[], ruled: readonly Ruled[], now: Now): Next {
	const last = runs.at(-1);
	if (last === undefined) return { kind: "start", round: 1 };
	if (last.state === "making" || last.state === "reviewing") return { kind: "running" };
	if (ruled.at(-1)?.say === "stop") return { kind: "stopped" };
	const same = (["commit", "base", "task"] as const).every((name) => last[name] === now[name]);
	if ((last.state === "approved" || last.state === "incomplete") && same) return { kind: last.state };
	/** How often the owner said to go on after `review`, asked for one of `reasons`. */
	const yes = (review: string, ...reasons: readonly OwnerReason[]) =>
		ruled.filter((each) => each.after === review && each.say === "goOn" && reasons.includes(each.reason)).length;
	const judged = runs.findLastIndex(({ state }) => isJudged(state));
	if (runs.length - 1 - judged >= MAX_FAILED && yes(last.review, "noVerdict") === 0)
		return { kind: "owner", reason: "noVerdict" };
	// An approval ends a piece of work: what comes after it is counted anew.
	const rounds = since(runs).filter(({ state }) => state === "changes");
	const newest = rounds.at(-1);
	if (newest === undefined) return { kind: "start", round: 1 };
	if (yes(newest.review, "stalled", "rounds") === 0) {
		if (stalledIn(rounds.map(({ open }) => open)) >= MAX_STALLED) return { kind: "owner", reason: "stalled" };
		if (rounds.length >= MAX_ROUNDS) return { kind: "owner", reason: "rounds" };
	}
	// It went on by itself, whatever the owner says of that it did not.
	const moved = newest.sent > 0 && now.ended && newest.tree !== now.tree;
	if (!moved && newest.sent < 1 + yes(newest.review, "sameCommit")) return { kind: "send" };
	if (!now.ended) return { kind: "fixing" };
	if (!moved) return { kind: "owner", reason: "sameCommit" };
	return { kind: "start", round: rounds.length + 1 };
}

/** Whether a run in `state` left nothing open: approved, or incomplete, which is none but ends its rounds as well. */
export const isClear = (state: ReviewState): boolean => state === "approved" || state === "incomplete";
/** Whether a run in `state` has a verdict. */
export const isJudged = (state: ReviewState): boolean => isClear(state) || state === "changes";

/** What a verdict that says `state` comes to where the reviewer did not get what is `missing`: never an approval. */
export const heldTo = <S extends ReviewState>(state: S, missing: readonly Missing[]): S | "incomplete" =>
	state === "approved" && missing.length > 0 ? "incomplete" : state;

/** The runs since the last that left nothing open: one piece of work. */
export function since<R extends { readonly state: ReviewState }>(runs: readonly R[]): readonly R[] {
	return runs.slice(runs.findLastIndex(({ state }) => isClear(state)) + 1);
}

/** What a judged round found and said of what was found before it. */
export type Round = Pick<Review, "commit" | "state" | "findings" | "earlier">;

/** A blocker of an earlier round: the commit it was found in, and whether it is open after the newest round. */
export type Known = { readonly finding: Finding; readonly commit: string; readonly open: boolean };

/** Every blocker of the rounds since the last approval, oldest first; only `fixed`, said last, closes one. */
export function knownOf(runs: readonly Round[]): readonly Known[] {
	const known = new Map<string, Known>();
	for (const { commit, state, findings, earlier } of since(runs)) {
		if (state !== "changes") continue;
		for (const { finding, now } of earlier) {
			const one = known.get(finding);
			if (one !== undefined) known.set(finding, { ...one, open: now !== "fixed" });
		}
		for (const finding of findings) if (finding.blocking) known.set(finding.finding, { finding, commit, open: true });
	}
	return [...known.values()];
}

/** What a verdict comes to; `earlier` without git's word on the files. */
export type Judged = {
	readonly state: "approved" | "changes" | "failed";
	readonly open: number;
	readonly fewer: ReviewLine["fewer"];
	readonly findings: readonly Finding[];
};

/**
 * What `verdict`, given in round `round` after the blockers `known` and `before` open after each round before it, comes
 * to; or, in words for the reviewer, why it does not hold together. Whether files and lines are there is git's to say.
 */
export function judged(
	verdict: Verdict,
	round: number,
	known: readonly Known[],
	before: readonly number[],
): Judged | string {
	const findings = verdict.findings.map((each, at) => ({
		finding: `R${round}.${at + 1}` as FindingId,
		blocking: each.kind !== "advice",
		...each,
	}));
	for (const { finding, kind, file, line } of findings) {
		if (file === "" && (kind !== "proof" || line !== 0))
			return `${finding} names no file: only missing proof may do so, with line 0`;
		if (file !== "" && line < 1 && kind !== "proof") return `${finding} names no line of ${file}`;
	}
	const said = new Map<string, Verdict["earlier"][number]["now"]>();
	for (const { finding, now } of verdict.earlier) {
		if (!known.some((each) => each.finding.finding === finding)) return `there is no earlier problem ${finding}`;
		if (said.has(finding)) return `${finding} is in \`earlier\` twice`;
		said.set(finding, now);
	}
	const blocking = findings.filter((each) => each.blocking).length;
	if (verdict.verdict === "cannot") {
		if (blocking > 0) return "you found problems that block, so the verdict is `changes`";
		return { state: "failed", open: known.filter((each) => each.open).length, fewer: "notKnown", findings: [] };
	}
	const left = known.find((each) => each.open && !said.has(each.finding.finding));
	if (left !== undefined)
		return `${left.finding.finding} is still open: say in \`earlier\` what became of it in this commit`;
	const still = known.filter((each) => {
		const now = said.get(each.finding.finding);
		return now === undefined ? each.open : now !== "fixed";
	}).length;
	const open = still + blocking;
	if (verdict.verdict === "approve" && open > 0)
		return `${open} problems that block are open, so the verdict can't be \`approve\``;
	// Whether that holds is for a person to say, who finds it in the report: that it is said is what can be asked for.
	const failed = verdict.checks.find(({ result, note }) => result === "failed" && !isSeen(note));
	if (verdict.verdict === "approve" && failed !== undefined)
		return `\`${failed.command.slice(0, 200)}\` failed: say in its \`note\` why that does not concern this commit, or don't approve`;
	if (verdict.verdict === "changes" && open === 0)
		return "no problem that blocks is open, so the verdict can't be `changes`: advice never blocks";
	const fewer = before.length === 0 ? "first" : open < Math.min(...before) ? "yes" : "no";
	return { state: verdict.verdict === "approve" ? "approved" : "changes", open, fewer, findings };
}

/** Whether anything of `text` can be seen: `plain` keeps the joiners and what picks an emoji's look, which show nothing. */
const isSeen = (text: string): boolean =>
	plain(text)
		.replace(/\u200c|\u200d|\ufe0e|\ufe0f/gu, "")
		.trim() !== "";

/** How many of `checks` the reviewer called failed. */
export const failedIn = (checks: Verdict["checks"]): number =>
	checks.filter(({ result }) => result === "failed").length;

/** The worker's work as git has it now; `clean`: it stands as it was made, with nothing uncommitted. */
export type Stands = Pick<Run, "commit" | "base" | "task"> & { readonly clean: boolean };

/**
 * One worker's review in short, but for whose it is. `waits`: why the owner is asked now, if a question is open, or what
 * of their setting is used up. `now` undefined: how the worktree is can't be read. Approved is said only of what is read.
 * `isAsking`: with the reviewer off, or the worker gone, nothing waits for the owner.
 */
export function markOf(
	runs: readonly (Run & Pick<ReviewLine, "round" | "startedAt" | "endedAt" | "missing" | "failedChecks">)[],
	ruled: readonly Ruled[],
	waits: OwnerReason | undefined,
	now: Stands | undefined,
	isAsking = true,
): Pick<ReviewMark, "state" | "missing" | "failedChecks" | "commit" | "round" | "open" | "asks" | "at"> {
	const last = runs.at(-1);
	const none = { state: "none", commit: "", round: 0, open: 0, asks: null, at: null } as const;
	if (last === undefined) return { ...none, missing: [], failedChecks: 0 };
	const { commit, round, open, startedAt, endedAt } = last;
	const mark = (state: ReviewMark["state"], asks: OwnerReason | null = null) => ({
		state,
		missing: [...last.missing],
		failedChecks: last.failedChecks,
		commit: commit as ReviewMark["commit"],
		round,
		open,
		asks,
		at: endedAt ?? startedAt,
	});
	if (last.state === "making" || last.state === "reviewing") return mark("reviewing");
	if (ruled.at(-1)?.say === "stop") return mark("stopped");
	if (isClear(last.state)) {
		if (now === undefined) return mark("notKnown");
		const same = last.commit === now.commit && last.base === now.base && last.task === now.task;
		return mark(same && now.clean ? heldTo("approved", last.missing) : "outOfDate");
	}
	// Whether the worker is done with what it was sent only its own process can say: without that nothing else is asked.
	const asks = next(runs, ruled, { commit, tree: last.tree, base: last.base, task: last.task, ended: false });
	if (isAsking && asks.kind === "owner") return mark("owner", asks.reason);
	if (isAsking && waits !== undefined) return mark("owner", waits);
	return mark(last.state === "changes" ? "changes" : "noVerdict");
}
