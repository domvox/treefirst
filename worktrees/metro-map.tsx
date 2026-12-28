// Metro: every line of one place on one map, the whole of it at a glance beside a chat or on a page of its own. Above the
// map what waits for this person, or that this can't be told; then each session with a worktree as a line with six
// stations, on the disk, on the git server and in the main branch. `MetroMap` holds it (`use-metro.ts`), `MetroBoard`
// draws what it was told and nothing else: "nothing waits" only where the server is sure of it (`metro-contract.ts`).
// It reads only. Every button here opens or shows something, none of them sends, merges or stops anything.

import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, NotAvailable, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./metro.module.css";
import { type Line, type MetroRead, type MetroMap as MetroSaid, STATIONS } from "./metro-contract.ts";
import { Badge, Bang, Drawing, LineDetails, LineRow, Sign, timeOf, WaitText } from "./metro-line.tsx";
import { drawnOf, elsewhere, type Numbers, numbered, sharedWith, stretches, waitKey } from "./metro-look.ts";
import { quotable } from "./metro-quote.ts";
import { MARK_WORDS, type Rooms, STATION_NAMES } from "./metro-words.ts";
import { useMetro, useMoments, useStill } from "./use-metro.ts";

/** As much of a session's name as the contract takes. */
const NAME_HELD = 1000;

/** How many waits the band names before it is opened: it must not push the map away. */
const NAMED = 4;

export type MetroMapProps = {
	/** The place whose lines it shows; `undefined`: not known yet. */
	readonly project: WorkspaceId | undefined;
	/** The place's name, where nothing around the map says it. */
	readonly name?: string | undefined;
	/** The session the map stands beside. */
	readonly here?: SessionId | undefined;
	/** The address of the map on a page of its own. */
	readonly whole?: string | undefined;
};

/** Metro of `project`, held and asked to look while it shows. */
export function MetroMap({ project, name, here, whole }: MetroMapProps) {
	const { hold, refresh, pending, error } = useMetro(project);
	switch (hold.kind) {
		case "loading":
			return null;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			break;
	}
	return (
		<MetroBoard
			error={error}
			here={here}
			map={hold.held.data.map}
			name={name}
			onRefresh={refresh}
			pending={pending}
			whole={whole}
		/>
	);
}

export type MetroBoardProps = Omit<MetroMapProps, "project"> & {
	readonly map: MetroSaid;
	readonly onRefresh: () => void;
	readonly pending: boolean;
	readonly error?: string | undefined;
};

const NO_LINES: readonly Line[] = [];

/** The most signs of a branch's name above the map, and of what an agent wrote; the details have all of it. */
const ROOMS: Rooms = { branch: 18, quote: 90 };

/** The map `map` as it was told (see the file's head). */
export function MetroBoard({ map, name, here, whole, onRefresh, pending, error }: MetroBoardProps) {
	const { t, locale } = useMessages(messages);
	const read = map.kind === "read" ? map : undefined;
	const lines = read?.lines ?? NO_LINES;
	const playing = useMoments(map);
	const root = useRef<HTMLDivElement>(null);
	useStill(root, lines);
	// A line keeps its letter and colour while it shows, wherever the server moves it to.
	const [before, setNumbers] = useState<Numbers>(() => numbered(new Map(), lines));
	const numbers = numbered(before, lines);
	if (numbers !== before) setNumbers(numbers);
	const [chosen, setChosen] = useState<SessionId>();
	const wanted = useRef<SessionId>(undefined);
	const open = lines.some(({ session }) => session === chosen) ? chosen : undefined;
	const rowOf = (session: SessionId) =>
		root.current?.querySelector<HTMLElement>(`[data-metro-line="${CSS.escape(session)}"] [data-metro-open]`);
	const go = (session: SessionId) => {
		wanted.current = session;
		setChosen(session);
		if (session === open) arrive();
	};
	/** Brings the line asked for into view, its details first, and the focus to it. */
	const arrive = () => {
		const session = wanted.current;
		if (session === undefined) return;
		wanted.current = undefined;
		const row = rowOf(session);
		root.current
			?.querySelector(`[data-metro-details="${CSS.escape(session)}"]`)
			?.scrollIntoView({ block: "nearest" });
		row?.focus({ preventScroll: true });
		row?.parentElement?.scrollIntoView({ block: "nearest" });
	};
	useLayoutEffect(arrive);
	const close = () => {
		const session = open;
		setChosen(undefined);
		if (session !== undefined) rowOf(session)?.focus({ preventScroll: true });
	};
	return (
		<div className={styles.metro} data-metro={map.kind} ref={root}>
			<div className={styles.page}>
				<header className={styles.mast}>
					<div className={styles.brand}>
						<Mark />
						<h1>{t("metroTitle")}</h1>
						{name === undefined ? null : (
							<bdi className={styles.place} title={name}>
								{name}
							</bdi>
						)}
					</div>
					<div className={styles.tools}>
						{read === undefined || lines.length === 0 ? null : (
							<span className={styles.read} data-metro-read="">
								{read.readAt === null ? (
									t("metroReadPart")
								) : (
									<time dateTime={new Date(read.readAt).toISOString()}>
										{t("metroRead", timeOf(read.readAt, locale))}
									</time>
								)}
							</span>
						)}
						<button
							aria-busy={pending || lines.some(({ busy }) => busy)}
							aria-label={t("metroRefresh")}
							className={styles.round}
							data-metro-refresh=""
							onClick={onRefresh}
							title={t("metroRefresh")}
							type="button"
						>
							<Drawing of="refresh" />
						</button>
						{whole === undefined ? null : (
							<a
								aria-label={t("metroWhole")}
								className={styles.round}
								data-metro-whole=""
								href={whole}
								title={t("metroWhole")}
							>
								<Drawing of="whole" />
							</a>
						)}
					</div>
				</header>
				<ErrorLine text={error} />
				{read === undefined ? null : <Notice numbers={numbers} onGo={go} read={read} />}
				{read === undefined ? (
					<First />
				) : lines.length === 0 ? (
					<Nobody more={read.more} />
				) : (
					<Board
						here={here}
						numbers={numbers}
						onClose={close}
						onGo={go}
						onOpen={setChosen}
						open={open}
						playing={playing}
						read={read}
					/>
				)}
			</div>
		</div>
	);
}

/** Metro's own sign: an M of two lines. */
export function Mark() {
	return (
		<svg aria-hidden="true" className={styles.mark} viewBox="0 0 36 36">
			<rect height="36" rx="10" width="36" />
			<path d="M7.5 25V10.5L18 21l10.5-10.5V25" />
			<circle cx="7.5" cy="25" r="2.3" />
			<circle cx="28.5" cy="25" r="2.3" />
		</svg>
	);
}

/** What waits for this person, each thing with its line's letter; or that nothing does, or that this is not known. */
function Notice({
	read,
	numbers,
	onGo,
}: {
	readonly read: MetroRead;
	readonly numbers: Numbers;
	readonly onGo: (session: SessionId) => void;
}) {
	const { t } = useMessages(messages);
	const [all, setAll] = useState(false);
	const waits = read.lines.flatMap((line) => line.waits.map((wait) => ({ line, wait })));
	// Two things may not be known, and each is said: who asks, and of how many lines the rest.
	const asks = read.asks === "unknown" ? [t("metroAsksUnknown")] : [];
	const unsure = asks.length > 0 || read.unsure > 0;
	const total = waits.length + read.unplaced;
	if (total === 0) {
		// Nobody is there to wait: the map says so.
		if (read.lines.length === 0 && !unsure) return null;
		return (
			<section aria-label={t("metroForYou")} data-metro-notice={unsure ? "unsure" : "none"}>
				<h2 aria-live="polite" className={styles.quiet}>
					{unsure ? <Sign at="pull" under="unknown" /> : <Drawing of="all" />}
					<span>
						{(unsure
							? [...asks, ...(read.unsure > 0 ? [t("metroUnsure", read.unsure)] : [])]
							: [t("metroNone")]
						).map((said) => (
							<span key={said}>{said}</span>
						))}
					</span>
				</h2>
			</section>
		);
	}
	const named = all || waits.length <= NAMED ? waits : waits.slice(0, NAMED - 1);
	return (
		<section aria-label={t("metroForYou")} className={styles.notice} data-metro-notice="waits">
			<div className={styles.sum}>
				<Bang />
				<div>
					<h2 aria-live="polite">{t("metroWaits", total)}</h2>
					{[...asks, ...(read.unsure > 0 ? [t("metroUnsureMore", read.unsure)] : [])].map((said) => (
						<p data-metro-unsure="" key={said}>
							{said}
						</p>
					))}
				</div>
			</div>
			<ul className={styles.tickets}>
				{named.map(({ line, wait }) => (
					<li key={`${line.session} ${waitKey(wait)}`}>
						<button
							className={styles.ticket}
							data-metro-wait={wait.kind}
							onClick={() => onGo(line.session)}
							type="button"
						>
							<Badge number={numbers.get(line.session)!} />
							<span>
								<b>
									{t("metroNamed")} {t("metroQuoteOpens")}
									<bdi>{quotable(line.name, Number.POSITIVE_INFINITY, NAME_HELD)}</bdi>
									{t("metroQuoteEnds")}
								</b>
								<WaitText line={line} rooms={ROOMS} wait={wait} />
							</span>
							<Drawing of="arrow" />
						</button>
					</li>
				))}
				{waits.length <= NAMED ? null : (
					<li className={styles.rest}>
						<button className={styles.ticket} data-metro-all="" onClick={() => setAll(!all)} type="button">
							<b>{all ? t("metroShowLess") : t("metroShowAll", waits.length)}</b>
						</button>
					</li>
				)}
				{read.unplaced === 0 ? null : (
					<li className={styles.rest}>
						<div className={styles.ticket} data-metro-inbox={read.unplaced}>
							<b>{t("metroInbox", read.unplaced)}</b>
						</div>
					</li>
				)}
			</ul>
		</section>
	);
}

/** The name of the forge of `lines`, for the zone its stations are in: GitHub's, a host's, or no one's where they differ. */
function forgeOf(lines: readonly Line[]): string | undefined {
	const hosts = new Set(lines.map(({ host }) => host).filter((host) => host !== ""));
	const [host] = hosts;
	if (hosts.size !== 1) return undefined;
	return host === "github.com" ? "GitHub" : host;
}

/** The stations' names, under the zone each is in. The lines say them themselves to whoever hears the map. */
function Axis({ lines, children }: { readonly lines: readonly Line[]; readonly children?: ReactNode }) {
	const { t } = useMessages(messages);
	const forge = forgeOf(lines) ?? t("metroForge");
	return (
		<div className={styles.axis}>
			<div className={styles.counts}>{children}</div>
			<div aria-hidden="true" className={styles.zones}>
				<span>{t("metroDisk")}</span>
				<span title={forge}>{forge}</span>
				<span>{t("metroTarget")}</span>
				{STATIONS.map((at) => (
					<span className={styles.station} key={at}>
						{t(STATION_NAMES[at])}
					</span>
				))}
			</div>
		</div>
	);
}

type BoardProps = {
	readonly read: MetroRead;
	readonly numbers: Numbers;
	readonly here: SessionId | undefined;
	readonly open: SessionId | undefined;
	readonly playing: ReturnType<typeof useMoments>;
	readonly onOpen: (session: SessionId | undefined) => void;
	readonly onGo: (session: SessionId) => void;
	readonly onClose: () => void;
};

/** The map itself: its head, the lines in the server's order, and what the signs mean. */
function Board({ read, numbers, here, open, playing, onOpen, onGo, onClose }: BoardProps) {
	const { t } = useMessages(messages);
	const id = useId();
	const { lines, more } = read;
	const names = useMemo(() => new Map(lines.map(({ session, name }) => [session, name])), [lines]);
	const working = lines.filter(({ agent }) => agent === "working").length;
	const leave = (event: KeyboardEvent) => {
		if (event.key !== "Escape" || open === undefined) return;
		event.preventDefault();
		onClose();
	};
	const keys = (event: KeyboardEvent<HTMLElement>) => {
		if (!(event.target instanceof HTMLElement) || !event.target.hasAttribute("data-metro-open")) return;
		const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-metro-open]")];
		const at = rows.indexOf(event.target);
		const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
		if (to === undefined) return leave(event);
		event.preventDefault();
		rows[Math.min(rows.length - 1, Math.max(0, to))]?.focus();
	};
	const detailsOf = (line: Line) => (
		<LineDetails
			here={line.session === here}
			id={`${id}-${line.session}`}
			key={`details ${line.session}`}
			line={line}
			names={names}
			number={numbers.get(line.session)!}
			numbers={numbers}
			onClose={onClose}
			onGo={onGo}
			onKeyDown={leave}
		/>
	);
	return (
		<section aria-label={t("metroMap")} className={styles.board}>
			<Axis lines={lines}>
				<h2>{t("metroLines", lines.length + more)}</h2>
				{working === 0 ? null : <span className={styles.atWork}>{t("metroWorking", working)}</span>}
			</Axis>
			<ul className={styles.network} onKeyDown={keys}>
				{/* Flat, each line by its session: one that joins an interchange, or leaves it, stays the same element. */}
				{stretches(lines).flatMap((stretch) => [
					...stretch.map((line, at) => {
						const after = stretch[at + 1];
						const shared = after === undefined ? undefined : sharedWith(line, after);
						return (
							<LineRow
								details={`${id}-${line.session}`}
								far={elsewhere(line, stretch, numbers)}
								here={line.session === here}
								join={
									stretch.length === 1
										? undefined
										: at === 0
											? "first"
											: after === undefined
												? "last"
												: "middle"
								}
								key={line.session}
								line={line}
								long={stretch.length > 2}
								names={names}
								next={after === undefined || shared === undefined ? undefined : { line: after, shared }}
								number={numbers.get(line.session)!}
								numbers={numbers}
								onGo={onGo}
								onOpen={() => onOpen(line.session === open ? undefined : line.session)}
								open={line.session === open}
								playing={playing.get(line.session)}
							/>
						);
					}),
					...stretch.filter(({ session }) => session === open).map(detailsOf),
				])}
			</ul>
			{more === 0 ? null : (
				<p className={styles.more} data-metro-more="">
					{t("metroMore", more)}
				</p>
			)}
			<Key lines={lines} />
		</section>
	);
}

const SIGNS = ["done", "working", "going", "notYet", "failed", "old", "unknown"] as const;

/** What each sign means; the rare ones of checks that are not read, or not all of a verdict, only where a line has them. */
function Key({ lines }: { readonly lines: readonly Line[] }) {
	const { t } = useMessages(messages);
	const drawn = new Set(lines.flatMap((line) => [drawnOf(line, "checks"), drawnOf(line, "review")]));
	const signs = [...SIGNS, ...(["partly", "notRead"] as const).filter((each) => drawn.has(each))];
	return (
		<ul aria-label={t("metroKey")} className={styles.key}>
			<li>
				<span className={styles.sample}>
					<Bang />
				</span>
				{t(MARK_WORDS.you)}
			</li>
			{signs.map((under) => (
				<li data-under={under} key={under}>
					{/* A verdict has a tick, and says the same. */}
					<span className={styles.sample}>
						<Sign at="commits" under={under} />
						{under === "done" ? <Sign at="checks" under={under} /> : null}
					</span>
					{t(MARK_WORDS[under])}
				</li>
			))}
		</ul>
	);
}

/** The first reading is out: the map as it will be, with nothing on it, and no word on what waits. */
function First() {
	const { t } = useMessages(messages);
	return (
		<section aria-busy="true" aria-label={t("metroMap")} className={styles.board} data-metro-first="">
			<Axis lines={NO_LINES} />
			<div className={styles.first}>
				{[0, 1, 2].map((each) => (
					<span aria-hidden="true" className={styles.ghost} key={each}>
						{STATIONS.map((at) => (
							<i key={at} />
						))}
					</span>
				))}
				<div className={styles.words}>
					<h2>{t("metroFirst")}</h2>
					<p>{t("metroFirstText")}</p>
				</div>
			</div>
		</section>
	);
}

/** Nobody has a worktree here. */
function Nobody({ more }: { readonly more: number }) {
	const { t } = useMessages(messages);
	return (
		<section aria-label={t("metroMap")} className={styles.board} data-metro-empty="">
			<div className={styles.empty}>
				<svg aria-hidden="true" viewBox="0 0 176 80">
					<path d="M12 11h30q7 0 13 6l14 14q6 6 13 6h82" />
					<path d="M12 37h30q7 0 13 6l19 19q5 5 13 5h77" />
					<path d="M12 67h15q7 0 12-5l41-41q5-5 12-5h72" />
					<circle cx="164" cy="37" r="7" />
					<circle cx="164" cy="67" r="7" />
					<circle cx="164" cy="16" r="7" />
				</svg>
				<h2>{t("metroEmpty")}</h2>
				<p>{more === 0 ? t("metroEmptyText") : t("metroMore", more)}</p>
			</div>
		</section>
	);
}
