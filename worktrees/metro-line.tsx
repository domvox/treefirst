// One line of Metro's map (`metro-map.tsx`): its letter and name, what its agent does, and its six stations, each a shape
// and a word of its own, never a colour alone. A wait has a branch of its own that ends in a yellow sign, so the station
// it is about still says what is known of it. Lines that meet in one interchange draw a part of it each. Under a line
// that was opened, all that was read of it (`LineDetails`). It only shows: the links lead to the session and the forge.

import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { messages } from "./messages.ts";
import styles from "./metro.module.css";
import {
	type Line,
	type Mark,
	type NotKnown,
	type Shared,
	STATIONS,
	type Stands,
	type StationName,
	type Wait,
} from "./metro-contract.ts";
import { branches, COLORS, type Drawn, drawnOf, filesOf, letterOf, type Numbers, waitKey } from "./metro-look.ts";
import type { Playing } from "./use-metro.ts";

const useTexts = () => useMessages(messages);
export type T = ReturnType<typeof useTexts>["t"];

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

const WHY = {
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

/** A time of day, with its day where that is another one. */
export function timeOf(at: number, locale: string | undefined): string {
	const when = new Date(at);
	const time = { hour: "2-digit", minute: "2-digit" } as const;
	const today = when.toDateString() === new Date().toDateString();
	return when.toLocaleString(locale, today ? time : { ...time, day: "numeric", month: "short" });
}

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

/** The custom properties of line `number`: its colour, and whether it is drawn in two rails. */
export const colorOf = (number: number) =>
	({ "--route": `var(--metro-line-${(number % COLORS) + 1})` }) as CSSProperties;
export const railsOf = (number: number) => (number >= COLORS ? "double" : undefined);

/** A line's letter on its colour. */
export function Badge({ number, small = false }: { readonly number: number; readonly small?: boolean }) {
	return (
		<span
			aria-hidden="true"
			className={small ? `${styles.badge} ${styles.badgeSmall}` : styles.badge}
			data-rails={railsOf(number)}
			style={colorOf(number)}
		>
			{letterOf(number)}
		</span>
	);
}

const DRAWN = {
	check: "m5 12.5 4.6 4.6L19 7.4",
	cross: "m6.8 6.8 10.4 10.4m-10.4 0L17.2 6.8",
	clock: "M12 6v6.4l4 2.4",
	back: "M3.5 4v5.5H9M3.7 9a9 9 0 1 1 1.1 8.5M12 7.5V12l3.25 2.25",
	files: "M9.5 7.5h9.5a2 2 0 0 1 2 2V19.5a2 2 0 0 1-2 2H9.5a2 2 0 0 1-2-2V9.5a2 2 0 0 1 2-2ZM4 16.5h-.25A1.75 1.75 0 0 1 2 14.75V4a2 2 0 0 1 2-2h10.75a1.75 1.75 0 0 1 1.75 1.75V4",
	arrow: "M4 12h16m-7-7 7 7-7 7",
	chevron: "m9 6 6 6-6 6",
	refresh: "M20 5v5h-5M20 10a8.3 8.3 0 1 0 .3 4",
	whole: "M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7",
	close: "m6 6 12 12M6 18 18 6",
	all: "M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19ZM7.5 12.2l3 3 6-6.2",
} as const;

/** One of Metro's own drawings, in the weight of its rails. */
export function Drawing({ of, className }: { readonly of: keyof typeof DRAWN; readonly className?: string }) {
	return (
		<svg aria-hidden="true" className={className} viewBox="0 0 24 24">
			<path d={DRAWN[of]} />
		</svg>
	);
}

/** The inside of a station's sign, by how it is drawn. */
function glyphOf(under: Drawn, at: StationName): ReactNode {
	switch (under) {
		case "failed":
			return <Drawing of="cross" />;
		case "old":
			return <Drawing of="back" />;
		case "going":
			return <Drawing of="clock" />;
		case "unknown":
			return "?";
		case "done":
			// A verdict has its tick. That something is there needs none.
			return at === "checks" || at === "review" || at === "merged" ? <Drawing of="check" /> : null;
		default:
			return null;
	}
}

/** A station's sign: the same on the map, in the key under it and in a line's details. */
export function Sign({ under, at }: { readonly under: Drawn; readonly at: StationName }) {
	const ticked = under === "done" && (at === "checks" || at === "review" || at === "merged");
	return (
		<span className={styles.node} data-sign={at === "copy" && under === "done" ? "start" : ticked ? "ticked" : under}>
			{glyphOf(under, at)}
		</span>
	);
}

/** The yellow sign of what waits: how many, where there are more than one. */
export function Bang({ count: many = 1 }: { readonly count?: number }) {
	return (
		<span aria-hidden="true" className={styles.bang} data-many={many > 1 ? "" : undefined}>
			!{many > 1 ? <b>{many}</b> : null}
		</span>
	);
}

/** The most a station's caption counts up to. */
const count = (n: number) => (n > 999 ? "999+" : `${n}`);

/** The few letters under a station; `""`: its sign says it all. */
function captionOf(t: T, { stations }: Line, at: StationName): string {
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

/** The line's place in its interchange: at an end of it, or between two others. */
export type Join = "first" | "middle" | "last" | undefined;

/** The rail that leads into a station, by how the station is drawn. A station passed by without a stop breaks no rail. */
type Rail = "whole" | "dashed" | "doubt" | "bare";
function railTo(line: Line, index: number, under: Drawn): Rail {
	if (under === "going") return "dashed";
	if (under === "old" || under === "unknown") return "doubt";
	if (under === "notYet" || under === "reading" || under === "notRead")
		return index <= STATIONS.indexOf(line.here) ? "whole" : "bare";
	return "whole";
}

/** The rail of a line that turns towards the interchange (`in`), or from it. */
function Turn({ way }: { readonly way: "in" | "out" }) {
	const path = "M0 0H29Q35 0 39 5L50 17Q54 22 60 22H100";
	return (
		<svg aria-hidden="true" className={styles.turn} data-way={way} preserveAspectRatio="none" viewBox="0 0 100 22">
			<path d={path} vectorEffect="non-scaling-stroke" />
			<path className={styles.core} d={path} vectorEffect="non-scaling-stroke" />
		</svg>
	);
}

/**
 * The branch of the `count` waits at station `at`, and one yellow sign at its end. It leaves upwards, but the last line of
 * an interchange has its room below: each of the outer two sends its own away from what is between them.
 */
function Branch({ count: many, at, join }: { readonly count: number; readonly at: StationName; readonly join: Join }) {
	const path = "M0 20H17Q21 20 25 16L37 4Q41 0 46 0H62";
	return (
		<span
			className={styles.branch}
			data-back={at === "merged" ? "" : undefined}
			data-far={at === "commits" && (join === "first" || join === "last") ? "" : undefined}
			data-way={join === "last" ? "down" : "up"}
		>
			<svg aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 62 20">
				<path d={path} vectorEffect="non-scaling-stroke" />
				<path className={styles.core} d={path} vectorEffect="non-scaling-stroke" />
			</svg>
			<span className={styles.signs}>
				<Bang count={many} />
			</span>
		</span>
	);
}

/**
 * The key of a line's one sentence. The server's word is not the whole of it: an open pull request that waits for a review
 * may have its approval already, and with several of them the forge did say something.
 */
function wordOf({ says, stations: { pull, review } }: Line) {
	if (says === "forgeUnknown" && pull.kind === "unknown" && pull.reason === "severalPulls") return "metroSaySeveral";
	if (says !== "inReview" || review.kind !== "approved") return SAYS[says];
	return pull.kind === "open" && pull.draft ? "metroSayApprovedDraft" : "metroSayApproved";
}

/** What a line's agents do now, and beside it what else is worth a word. */
export function State({ line, whole = false }: { readonly line: Line; readonly whole?: boolean }) {
	const { t } = useTexts();
	const says = t(wordOf(line));
	const out = line.tree.kind === "read" && line.tree.uncommitted > 0 ? t("metroOut", line.tree.uncommitted) : "";
	if (line.agent !== "working") return <span className={styles.state}>{says}</span>;
	const more = whole || line.says === "noRight" ? (line.says === "working" ? "" : says) : out;
	return (
		<span className={styles.state}>
			{/* Said again in the details, it stands still there: one thing moves for each line. */}
			<span aria-hidden="true" className={styles.pulse} data-metro-pulse={whole ? undefined : ""} />
			<b>{t("metroWorks")}</b>
			{/* The dot between the two keeps to the first: no line begins with it. */}
			{more === "" ? null : (
				<span className={whole ? undefined : styles.aside}>
					{"\u00a0· "}
					{more}
				</span>
			)}
		</span>
	);
}

export type LineRowProps = {
	readonly line: Line;
	readonly number: number;
	readonly join: Join;
	/** Whether three or more meet there: where names stand above their rails, a thin bridge passes behind them. */
	readonly long: boolean;
	/** What it shares with the next line of its interchange; `undefined`: it is the last there. */
	readonly next: { readonly line: Line; readonly shared: Shared } | undefined;
	/** What it shares with lines that are not beside it. */
	readonly far: readonly Shared[];
	readonly names: ReadonlyMap<SessionId, string>;
	readonly numbers: Numbers;
	readonly playing: Playing | undefined;
	/** Whether the reader is in this very session. */
	readonly here: boolean;
	readonly open: boolean;
	readonly details: string;
	readonly onOpen: () => void;
	readonly onGo: (session: SessionId) => void;
};

/** The line `line` on the map (see the file's head). All of it is one button; what it shares with others are more. */
export function LineRow(props: LineRowProps) {
	const { line, number, join, long, next, far, names, numbers, playing, here, open, details, onOpen, onGo } = props;
	const { t } = useTexts();
	const letter = letterOf(number);
	const from = branches(line);
	const spoken = STATIONS.map((at) => {
		const caption = captionOf(t, line, at);
		const drawn = drawnOf(line, at);
		return `${t(STATION_NAMES[at])}: ${t(MARK_WORDS[drawn === "notRead" ? drawn : line.marks[at]])}${caption === "" ? "" : `, ${caption}`}`;
	});
	const said = [line.agent === "working" ? t("metroWorks") : "", line.says === "working" ? "" : t(wordOf(line))];
	return (
		<li
			className={styles.row}
			data-far={far.length > 0 ? "" : undefined}
			data-join={join}
			data-long={long ? "" : undefined}
			data-live={line.agent === "working" ? "" : undefined}
			data-metro-line={line.session}
			data-open={open ? "" : undefined}
			data-rails={railsOf(number)}
			data-turn={line.turn}
			data-waits={line.waits.length > 0 ? "" : undefined}
			style={colorOf(number)}
		>
			<button
				aria-controls={open ? details : undefined}
				aria-expanded={open}
				aria-label={[
					t("metroLine", letter, line.name),
					...(here ? [t("metroHere")] : []),
					...said.filter((each) => each !== ""),
					...spoken,
				].join(". ")}
				className={styles.press}
				data-metro-open=""
				onClick={onOpen}
				type="button"
			/>
			{join === undefined ? null : (
				<span aria-hidden="true" className={styles.hall}>
					<span className={styles.socket} />
				</span>
			)}
			<span className={styles.identity}>
				<Badge number={number} />
				<span className={styles.name}>
					<span className={styles.title}>
						<bdi>{line.name}</bdi>
						{here ? <span className={styles.here}>{t("metroHere")}</span> : null}
					</span>
					<State line={line} />
					{far.length === 0 ? null : (
						<span className={styles.meets}>
							{far.map((shared) => {
								const other = numbers.get(shared.session)!;
								const label = t(
									"metroSharedGo",
									filesOf(shared),
									letterOf(other),
									names.get(shared.session) ?? "",
								);
								return (
									<button
										aria-label={label}
										className={styles.meet}
										data-metro-meets={shared.session}
										key={shared.session}
										onClick={() => onGo(shared.session)}
										title={label}
										type="button"
									>
										<Drawing of="files" />
										<Badge number={other} small />
									</button>
								);
							})}
						</span>
					)}
				</span>
			</span>
			<span aria-hidden="true" className={styles.route}>
				{STATIONS.map((at, index) => {
					const under = drawnOf(line, at);
					const caption = captionOf(t, line, at);
					const waits = from.get(at);
					const moment = playing?.at === at ? playing : undefined;
					const met = join !== undefined && at === "commits";
					const turns = join === "first" || join === "last" ? { commits: "in", pull: "out" } : {};
					const way = (turns as { readonly [K in StationName]?: "in" | "out" })[at];
					return (
						<span
							className={styles.stop}
							data-at={at}
							data-met={met ? "" : undefined}
							data-metro-moment={moment?.kind}
							data-rail={index === 0 ? undefined : railTo(line, index, under)}
							data-under={under}
							key={moment === undefined ? at : `${at} ${moment.turn}`}
						>
							{index === 0 ? null : (
								<span className={styles.rail}>{way === undefined ? null : <Turn way={way} />}</span>
							)}
							{waits === undefined ? null : <Branch at={at} count={waits.length} join={join} />}
							<span className={styles.pin}>
								<Sign at={at} under={under} />
								{caption === "" ? null : (
									<span className={styles.caption} data-long={caption.length > 10 ? "" : undefined}>
										{caption}
									</span>
								)}
							</span>
						</span>
					);
				})}
			</span>
			<Drawing className={styles.chevron} of="chevron" />
			{next === undefined ? null : (
				<span className={styles.hall}>
					<button
						aria-label={t(
							"metroSharedGo",
							filesOf(next.shared),
							letterOf(numbers.get(next.line.session)!),
							next.line.name,
						)}
						className={styles.shared}
						data-metro-shared={next.line.session}
						onClick={() => onGo(next.line.session)}
						type="button"
					>
						<Drawing of="files" />
						{t("metroShared", filesOf(next.shared))}
					</button>
				</span>
			)}
		</li>
	);
}

/** What is said of one station in the details: in words, and of which commit. */
type Said = {
	readonly text: string;
	readonly more?: string | undefined;
	readonly commit?: string;
	readonly struck?: boolean;
};

const together = (...parts: readonly string[]) => parts.filter((part) => part !== "").join(" · ");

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
function saidOf(t: T, line: Line, at: StationName): Said {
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

/** The address of `line`'s pull request on the forge's own page, and its number; `undefined`: none to go to. */
function pullOf({ stations: { pull } }: Line): { readonly number: number; readonly url: string } | undefined {
	return "url" in pull && pull.url !== "" ? pull : undefined;
}

export type LineDetailsProps = {
	readonly line: Line;
	readonly number: number;
	readonly names: ReadonlyMap<SessionId, string>;
	readonly numbers: Numbers;
	readonly here: boolean;
	readonly id: string;
	readonly onClose: () => void;
	readonly onGo: (session: SessionId) => void;
	readonly onKeyDown: (event: KeyboardEvent) => void;
};

/** All that was read of `line`: what waits, the files it shares, each station with its commit, and when it was read. */
export function LineDetails(props: LineDetailsProps) {
	const { line, number, names, numbers, here, id, onClose, onGo, onKeyDown } = props;
	const { t, locale } = useTexts();
	const links = useLinks();
	const pull = pullOf(line);
	const shared = line.shared.kind === "read" ? line.shared.with.filter(({ session }) => numbers.has(session)) : [];
	const unread = line.shared.kind === "read" ? line.shared.unread : 0;
	// What could not be compared is said, never left out: without a word it would pass for "nothing shared".
	const overlap =
		line.shared.kind === "unknown"
			? t("metroSharedUnknown", t(WHY[line.shared.reason]))
			: line.shared.kind === "reading"
				? t("metroSharedReading")
				: unread === 0
					? ""
					: t("metroSharedUnread", unread);
	const said = STATIONS.map((at) => saidOf(t, line, at));
	const read = [
		line.gitAt === null ? "" : t("metroDiskAt", timeOf(line.gitAt, locale)),
		line.forgeAt === null ? "" : t("metroForgeAt", timeOf(line.forgeAt, locale)),
		line.busy ? t("metroAgain") : "",
	];
	return (
		<li className={styles.details} data-metro-details={line.session} id={id} style={colorOf(number)}>
			<section aria-label={t("metroDetails", line.name)} className={styles.sheet} onKeyDown={onKeyDown}>
				<div className={styles.about}>
					<div className={styles.aboutHead}>
						<Badge number={number} />
						<h3>
							<bdi>{line.name}</bdi>
						</h3>
						<button aria-label={t("metroClose")} className={styles.round} onClick={onClose} type="button">
							<Drawing of="close" />
						</button>
					</div>
					<State line={line} whole />
					<code className={styles.code} data-branch="">
						{line.branch}
					</code>
					{line.worker ? <p>{t("metroWorker")}</p> : null}
					<p className={styles.links}>
						{here ? null : (
							<a
								className={styles.link}
								data-metro-session=""
								href={links.href({ kind: "workspace", workspace: line.session as unknown as WorkspaceId })}
							>
								{t("metroOpenSession")}
								<Drawing of="arrow" />
							</a>
						)}
						{pull === undefined ? null : (
							<a
								className={styles.link}
								data-metro-pull=""
								href={pull.url}
								rel="noreferrer noopener"
								target="_blank"
							>
								{t("metroOpenPull", pull.number)}
								<Drawing of="whole" />
							</a>
						)}
					</p>
					<p className={styles.times}>{together(...read)}</p>
				</div>
				<div className={styles.facts}>
					{line.waits.map((wait) => (
						<p className={styles.ask} key={waitKey(wait)}>
							<Bang />
							<span>{waitWords(t, wait)}</span>
						</p>
					))}
					{shared.map((each) => {
						const other = numbers.get(each.session)!;
						return (
							<div className={styles.both} key={each.session}>
								<p>
									<b>{t("metroShared", filesOf(each))}.</b>{" "}
									{t("metroSharedWith", letterOf(other), names.get(each.session) ?? "")}
								</p>
								<p className={styles.files}>
									{each.files.map((file) => (
										<code className={styles.code} key={file}>
											{file}
										</code>
									))}
									{each.more === 0 ? null : <span>{t("metroSharedMore", each.more)}</span>}
								</p>
								<button className={styles.link} onClick={() => onGo(each.session)} type="button">
									{t("metroGo", letterOf(other))}
									<Drawing of="arrow" />
								</button>
							</div>
						);
					})}
					<dl className={styles.table}>
						{STATIONS.map((at, index) => {
							const { text, more, commit, struck } = said[index]!;
							const before = said[index - 1];
							// The same silence is explained once.
							const again =
								line.stations[at].kind === "unknown" && before?.text === text && before.more === more;
							const under = drawnOf(line, at);
							const next = STATIONS[index + 1];
							return (
								<div
									className={styles.fact}
									data-metro-fact={at}
									data-rail={next === undefined ? undefined : railTo(line, index + 1, drawnOf(line, next))}
									data-under={under}
									key={at}
								>
									<dt>
										<Sign at={at} under={under} />
										{t(STATION_NAMES[at])}
									</dt>
									<dd>
										<span>
											{again ? t("metroFactUnknown") : text}
											{more === undefined || again ? null : <small>{more}</small>}
										</span>
										{commit === undefined || commit === "" ? null : (
											<code className={styles.code} data-struck={struck ? "" : undefined} title={commit}>
												{commit.slice(0, 7)}
											</code>
										)}
									</dd>
								</div>
							);
						})}
					</dl>
					{overlap === "" ? null : (
						<p className={styles.times} data-metro-overlap={line.shared.kind}>
							{overlap}
						</p>
					)}
				</div>
			</section>
		</li>
	);
}
