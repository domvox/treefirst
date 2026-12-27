// What Metro says of a line, word for word from what the server told (`metro-contract.ts`): under a station, in the one
// sentence beside the name, in the details and of what waits. No page in it, so that its test holds each word against the
// server's own answers: what is worded here comes, and what comes is worded.

import type { Messages, Translator } from "@earendil-works/pi-roam/v1";
import type { messages } from "./messages.ts";
import type { Line, Mark, NotKnown, Stands, StationName, Wait } from "./metro-contract.ts";
import { drawnOf } from "./metro-look.ts";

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
} as const satisfies Record<Mark | "notRead", string>;

const SAYS = {
	asked: "metroSayAsked",
	merge: "metroSayMerge",
	unchecked: "metroSayUnchecked",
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

/** What `wait` is about, in one sentence: an agent's question in its own words. */
export function waitWords(t: T, wait: Wait): string {
	switch (wait.kind) {
		case "asked":
			return wait.question ? wait.text : t("metroWaitAsks", wait.text);
		case "merge":
			return t("metroWaitMerge", wait.number);
		case "unchecked":
			return t("metroWaitUnchecked", wait.number);
		case "send":
			return t("metroWaitSend", wait.title);
		case "push":
			return t("metroWaitPush", wait.number);
		case "look":
			return wait.expected === 0 ? t("metroWaitLook") : t("metroWaitLookFor", wait.expected);
		case "stopped":
			return t("metroWaitStopped");
		case "broken":
			return t("metroWaitBroken");
	}
}

/** The most a station's caption counts up to. */
const count = (n: number) => (n > 999 ? "999+" : `${n}`);

/** The few letters under a station; `""`: its sign says it all. */
export function captionOf(t: T, { stations }: Line, at: StationName): string {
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
			if (fact.kind === "running") return t("metroCapRunning");
			if (fact.kind === "failed") return t("metroCapFailed", fact.failed);
			if (fact.kind === "old") return t("metroCapOld");
			return fact.kind === "passed" ? `${count(fact.passed)}/${count(fact.passed)}` : "";
		}
		case "review": {
			const { kind } = stations.review;
			if (kind === "approved") return t("metroCapApproved");
			if (kind === "changes") return t("metroCapChanges");
			return kind === "old" ? t("metroCapOldReview") : "";
		}
		case "merged": {
			const { kind } = stations.merged;
			return kind === "merged" ? t("metroCapYes") : kind === "old" ? t("metroCapOld") : "";
		}
	}
}

/**
 * The key of a line's one sentence. The server's word is not the whole of it: an open pull request that waits for a review
 * may have its approval already, and with several of them the forge did say something.
 */
export function wordOf({ says, stations: { pull, review } }: Line) {
	if (says === "forgeUnknown" && pull.kind === "unknown" && pull.reason === "severalPulls") return "metroSaySeveral";
	if (says !== "inReview" || review.kind !== "approved") return SAYS[says];
	return pull.kind === "open" && pull.draft ? "metroSayApprovedDraft" : "metroSayApproved";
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
			const text =
				pull.kind === "open"
					? t(pull.draft ? "metroFactDraft" : "metroFactOpen", pull.number)
					: pull.kind === "merged"
						? t("metroFactMergedPull", pull.number, pull.into)
						: t("metroFactClosed", pull.number);
			return { text: together(text, stands === undefined ? "" : t(stands)), commit: pull.commit };
		}
		case "checks": {
			const checks = stations.checks;
			if (checks.kind === "none") return { text: t("metroFactNoChecks"), commit: checks.commit };
			if (!("passed" in checks)) break;
			const { passed, failed, pending } = checks;
			return {
				text: together(
					t("metroFactChecks", passed, passed + failed + pending),
					failed === 0 ? "" : t("metroFactFailed", failed),
					pending === 0 ? "" : t("metroFactPending", pending),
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
			if (merged.kind === "merged") return { text: t("metroFactMerged", merged.into) };
			if (merged.kind === "old") return { text: t("metroFactMergedOld", merged.into) };
		}
	}
	return { text: t("metroFactNotYet") };
}
