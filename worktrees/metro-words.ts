// What Metro says of a line, word for word from what the server told (`metro-contract.ts`): under a station, in the one
// sentence beside the name, in the details and of what waits. No page in it, so that its test holds each word against the
// server's own answers: what is worded here comes, and what comes is worded.

import type { Messages, Translator } from "@earendil-works/pi-roam/v1";
import type { messages } from "./messages.ts";
import type { Line, NotKnown, ReviewerAsks, Stands, StationName, Wait } from "./metro-contract.ts";
import { type Drawn, drawnOf, partlyOf } from "./metro-look.ts";
import { verbatim, written } from "./metro-quote.ts";

/** The plugin's words in the reader's language. */
export type T = typeof messages extends Messages<infer N, infer M> ? Translator<N, M> : never;

export const STATION_NAMES = {
	copy: "metroCopy",
	commits: "metroCommits",
	pull: "metroPull",
	checks: "metroChecks",
	review: "metroReview",
	merged: "metroMerged",
} as const satisfies Record<StationName, string>;

export const MARK_WORDS = {
	you: "metroMarkYou",
	done: "metroMarkDone",
	working: "metroMarkWorking",
	going: "metroMarkGoing",
	notYet: "metroMarkNotYet",
	failed: "metroMarkFailed",
	old: "metroMarkOld",
	unknown: "metroMarkUnknown",
	reading: "metroMarkReading",
	notRead: "metroMarkNotRead",
	partly: "metroMarkPartly",
} as const satisfies Record<Drawn, string>;

const SAYS = {
	asked: "metroSayAsked",
	reviewer: "metroSayReviewer",
	incomplete: "metroSayIncomplete",
	merge: "metroSayMerge",
	unchecked: "metroSayUnchecked",
	skipped: "metroSaySkipped",
	send: "metroSaySend",
	push: "metroSayPush",
	look: "metroSayLook",
	stopped: "metroSayStopped",
	broken: "metroSayBroken",
	reading: "metroSayReading",
	noRight: "metroSayNoRight",
	unreachable: "metroSayUnreachable",
	forgeUnknown: "metroSayForgeUnknown",
	unstarted: "metroSayUnstarted",
	changes: "metroSayChanges",
	checksFailed: "metroSayChecksFailed",
	reviewOld: "metroSayReviewOld",
	checksOld: "metroSayChecksOld",
	checksRunning: "metroSayChecksRunning",
	inReview: "metroSayInReview",
	approvedDraft: "metroSayApprovedDraft",
	merged: "metroSayMerged",
	closed: "metroSayClosed",
	working: "metroWorks",
	idle: "metroSayIdle",
} as const satisfies Record<Line["says"], string>;

export const WHY = {
	noRight: "metroWhyNoRight",
	unreachable: "metroWhyUnreachable",
	gitSilent: "metroWhyGit",
	noBase: "metroWhyNoBase",
	openingUnclear: "metroWhyUnclear",
	openingUnseen: "metroWhyUnseen",
	moved: "metroWhyMoved",
	severalPulls: "metroWhySeveral",
	noTool: "metroWhyNoTool",
	noSignIn: "metroWhyNoSignIn",
	manySignIns: "metroWhyManySignIns",
	otherHost: "metroWhyOtherHost",
	noAddress: "metroWhyNoAddress",
	forgeRefused: "metroWhyRefused",
	unclear: "metroWhySilent",
} as const satisfies Record<NotKnown["reason"], string>;

/**
 * The branch `into` where it is another one than origin's default branch, or that is not known; `""`: it is that one, which
 * goes without saying, or the forge does not say where it goes.
 */
const elsewhere = (into: string, { defaultBranch }: Line) => (into === defaultBranch ? "" : into);

/**
 * Where what is here went, or where its open pull request goes, if that is worth a word (`elsewhere`). What is merged says it
 * by itself: it may be another pull request than the one that is shown.
 */
function targetOf(line: Line): string {
	const { pull, merged } = line.stations;
	if ("into" in merged) return elsewhere(merged.into, line);
	return pull.kind === "open" ? elsewhere(pull.into, line) : "";
}

/** `name` in no more than `room` signs: what is left out is its middle, as branches begin alike and end in what they are. */
function shortened(name: string, room: number): string {
	const signs = [...name];
	if (signs.length <= room) return name;
	const end = Math.floor((room - 1) / 2);
	return `${signs.slice(0, room - 1 - end).join("")}…${signs.slice(-end).join("")}`;
}

/** What a wait is about: Metro's own words, and after them, as a quote alone, what someone else wrote; `rest`: and Metro's again. */
export type Waits = { readonly words: string; readonly quote?: string; readonly rest?: string };

const REVIEWER = {
	stalled: "metroWaitStalled",
	rounds: "metroWaitRounds",
	sameCommit: "metroWaitSameCommit",
	noVerdict: "metroWaitNoVerdict",
} as const satisfies Record<ReviewerAsks, string>;

/** The most signs of a branch's name, and of what an agent wrote. */
export type Rooms = { readonly branch: number; readonly quote: number };
const WHOLE: Rooms = { branch: Number.POSITIVE_INFINITY, quote: Number.POSITIVE_INFINITY };

/** As much of a question or request, and of a draft's title, as the contract takes: one this long was cut before. */
const [TEXT_HELD, TITLE_HELD] = [4000, 500];

/** `text` as it was written: with all its lines where there is room for it whole, else on one. */
const textOf = (text: string, { quote }: Rooms, held: number): string =>
	quote === Number.POSITIVE_INFINITY ? verbatim(text, held) : written(text, quote, held);

/**
 * What `wait` of `line` is about. No text of an agent's is ever a sentence of Metro: it is told as the agent's, as a
 * quote. So is a draft's title, but not whose it is: a person writes drafts as well, and who did is not told.
 */
export function waitWords(t: T, line: Line, wait: Wait, rooms: Rooms = WHOLE): Waits {
	const { checks } = line.stations;
	const into = "into" in wait ? shortened(elsewhere(wait.into, line), rooms.branch) : "";
	switch (wait.kind) {
		case "asked":
			return {
				words: t(wait.question ? "metroAgentAsks" : "metroAgentWants"),
				quote: textOf(wait.text, rooms, TEXT_HELD),
			};
		case "reviewer":
			return { words: t(REVIEWER[wait.why]) };
		case "incomplete":
			return { words: t("metroWaitIncomplete") };
		case "merge": {
			const partly = partlyOf(line);
			if (partly === undefined) return { words: t("metroWaitMerge", wait.number, into) };
			return { words: t("metroWaitPartly", wait.number, into, partly.passed, partly.all, partly.skipped) };
		}
		case "unchecked":
			return {
				words: t(checks.kind === "skipped" ? "metroWaitSkipped" : "metroWaitUnchecked", wait.number, into),
			};
		case "send":
			return {
				words: t("metroDraftIs"),
				quote: textOf(wait.title, rooms, TITLE_HELD),
				rest: t("metroDraftWaits"),
			};
		case "push":
			return { words: t("metroWaitPush", wait.number) };
		case "look":
			return { words: wait.expected === 0 ? t("metroWaitLook") : t("metroWaitLookFor", wait.expected) };
		case "stopped":
			return { words: t("metroWaitStopped") };
		case "broken":
			return { words: t("metroWaitBroken") };
	}
}

/** The most a station's caption counts up to. */
const count = (n: number) => (n > 999 ? "999+" : `${n}`);

/** What `captionOf` leaves for where there is room: how many checks have no verdict beside those that passed. */
export function besideOf(t: T, line: Line, at: StationName): string {
	const partly = at === "checks" ? partlyOf(line) : undefined;
	return partly === undefined ? "" : `, ${t("metroCapBeside", partly.skipped)}`;
}

/** The few letters under a station; `""`: its sign says it all. */
export function captionOf(t: T, line: Line, at: StationName): string {
	const { stations } = line;
	switch (at) {
		case "copy":
			return stations.copy.kind === "broken" ? t("metroCapBroken") : "";
		case "commits":
			return stations.commits.kind === "some" && stations.commits.count !== null
				? count(stations.commits.count)
				: "";
		case "pull": {
			const fact = stations.pull;
			if (fact.kind === "closed") return t("metroCapClosed");
			if (fact.kind === "open" && fact.draft) return t("metroCapDraft");
			return fact.kind === "open" || fact.kind === "merged" ? `#${fact.number}` : "";
		}
		case "checks": {
			const fact = stations.checks;
			if (fact.kind === "none") return t("metroCapNone");
			if (fact.kind === "skipped") return t("metroCapSkipped");
			if (fact.kind === "running") return t("metroCapRunning");
			if (fact.kind === "failed") return t("metroCapFailed", fact.failed);
			if (fact.kind === "old") return t("metroCapOld");
			return fact.kind === "passed" ? `${count(fact.passed)}/${count(fact.passed + fact.skipped)}` : "";
		}
		case "review": {
			const { kind } = stations.review;
			if (kind === "approved") return t("metroCapApproved");
			if (kind === "changes") return t("metroCapChanges");
			return kind === "old" ? t("metroCapOldReview") : "";
		}
		case "merged": {
			// Where it goes, or went, stands under the last station before anything does, where it is not the default branch.
			const target = targetOf(line);
			const { kind } = stations.merged;
			if (target !== "") return t("into" in stations.merged ? "metroCapInto" : "metroFactInto", target);
			return kind === "merged" ? t("metroCapYes") : kind === "old" ? t("metroCapOld") : "";
		}
	}
}

/**
 * A line's one sentence. The server's word is not the whole of it: with several pull requests the forge did say something,
 * and where one goes elsewhere than into the default branch, that is said with it, in at most `room` signs.
 */
export function sentenceOf(t: T, line: Line, room = Number.POSITIVE_INFINITY): string {
	const { says, stations } = line;
	const { pull } = stations;
	if (says === "forgeUnknown" && pull.kind === "unknown" && pull.reason === "severalPulls")
		return t("metroSaySeveral");
	const target = shortened(targetOf(line), room);
	if (target !== "" && says === "merged") return t("metroSayMergedInto", target);
	const partly = says === "merge" ? partlyOf(line) : undefined;
	const said = partly === undefined ? t(SAYS[says]) : t("metroSayPartly", partly.passed, partly.all, partly.skipped);
	return target !== "" && (says === "merge" || says === "unchecked" || says === "skipped")
		? t("metroSayInto", said, target)
		: said;
}

/** What is said of one station in the details: in words, and of which commit. */
export type Said = {
	readonly text: string;
	readonly more?: string | undefined;
	readonly commit?: string;
	readonly struck?: boolean;
};

export const together = (...parts: readonly string[]) => parts.filter((part) => part !== "").join(" · ");

const OLD = {
	commit: "metroOldCommit",
	uncommitted: "metroOldUncommitted",
	forge: "metroOldForge",
} as const;

const STANDS = { same: undefined, ahead: "metroFactAhead", other: "metroFactOther" } as const satisfies Record<
	Stands,
	string | undefined
>;

/** What is known of `line` at `at`, word for word from its facts. */
export function saidOf(t: T, line: Line, at: StationName): Said {
	const fact = line.stations[at];
	if (fact.kind === "reading") return { text: t("metroFactReading") };
	if (fact.kind === "unknown")
		return {
			text: `${t("metroFactUnknown")} ${t(WHY[fact.reason])}`,
			more: fact.detail === "" ? undefined : fact.detail,
		};
	const { pull: request } = line.stations;
	if (fact.kind === "notYet") {
		if (drawnOf(line, at) === "notRead") return { text: t("metroFactNotRead") };
		return { text: t(at === "review" && request.kind === "open" ? "metroFactNoReview" : "metroFactNotYet") };
	}
	const { stations, tree } = line;
	switch (at) {
		case "copy": {
			if (stations.copy.kind === "broken") return { text: t("metroFactBroken", stations.copy.detail) };
			if (tree.kind !== "read") return { text: t("metroFactCopy") };
			return {
				text: together(
					t("metroFactCopy"),
					tree.uncommitted === 0 ? t("metroFactClean") : t("metroOut", tree.uncommitted),
				),
			};
		}
		case "commits": {
			const commit = tree.kind === "read" ? { commit: tree.commit } : {};
			const some = stations.commits.kind === "some" ? stations.commits.count : null;
			return { text: some === null ? t("metroFactCommitsIn") : t("metroFactCommits", some), ...commit };
		}
		case "pull": {
			const pull = stations.pull;
			if (pull.kind !== "open" && pull.kind !== "merged" && pull.kind !== "closed") break;
			const stands = STANDS[pull.stands];
			const target = elsewhere(pull.into, line);
			const words = { open: "metroFactOpen", merged: "metroFactMergedPull", closed: "metroFactClosed" } as const;
			const said = t(pull.kind === "open" && pull.draft ? "metroFactDraft" : words[pull.kind], pull.number);
			const went = pull.kind === "merged" && target !== "";
			return {
				text: together(
					went ? `${said} ${t("metroCapInto", target)}` : said,
					went || target === "" ? "" : t("metroFactInto", target),
					stands === undefined ? "" : t(stands),
				),
				commit: pull.commit,
			};
		}
		case "checks": {
			const checks = stations.checks;
			if (checks.kind === "none") return { text: t("metroFactNoChecks"), commit: checks.commit };
			if (checks.kind === "skipped")
				return { text: t("metroFactAllSkipped", checks.skipped), commit: checks.commit };
			if (!("passed" in checks)) break;
			const { passed, skipped, failed, pending } = checks;
			return {
				text: together(
					t("metroFactChecks", passed, passed + skipped + failed + pending),
					failed === 0 ? "" : t("metroFactFailed", failed),
					pending === 0 ? "" : t("metroFactPending", pending),
					skipped === 0 ? "" : t("metroFactSkipped", skipped),
					checks.kind === "old" ? t(OLD[checks.why]) : "",
				),
				commit: checks.commit,
				struck: checks.kind === "old",
			};
		}
		case "review": {
			const review = stations.review;
			if (!("by" in review)) break;
			const by = `${review.by.join(", ")}${review.more === 0 ? "" : t("metroByMore", review.more)}`;
			if (review.kind === "approved") return { text: t("metroFactApproved", by) };
			// Who said it, how many more did, and the commit are of one another. Others said it of other commits.
			const more = review.others === 0 ? undefined : t("metroByOthers", review.others);
			if (review.kind === "changes") return { text: t("metroFactChanges", by), more, commit: review.commit };
			return {
				more,
				text: together(t("metroFactReviewOld", by), t(OLD[review.why])),
				commit: review.commit,
				struck: true,
			};
		}
		case "merged": {
			const merged = stations.merged;
			if (merged.kind !== "merged" && merged.kind !== "old") break;
			return {
				text: together(
					merged.into === "" ? t("metroSayMerged") : t("metroFactMerged", merged.into),
					merged.kind === "old" ? t("metroFactMergedMore") : "",
				),
			};
		}
	}
	return { text: t("metroFactNotYet") };
}
