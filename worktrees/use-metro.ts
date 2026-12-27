// Metro on the page: the hold of `ProjectMetro` (`metro-contract.ts`), when it is asked to look again, and what moves.
// The server decides what is old enough to be read: a page that shows asks once a minute, and once as the person comes
// back to it. A hidden page asks nothing and moves nothing.

import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Hold, PageConnection, useAction, useHeld, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { type MetroMap, type MetroRead, ProjectMetro } from "./metro-contract.ts";
import { type Moment, momentOf, type Seen, seenOf } from "./metro-look.ts";

const READ = ["map"] as const;

/** How often a page that shows asks for a look. */
const TICK_MS = 60_000;

/** How long a moment is played, at most (`metro.module.css`). */
const MOMENT_MS = 700;

/** How long after a reconnect the first news is what was missed meanwhile. */
const CATCH_UP_MS = 10_000;

export type Metro = {
	readonly hold: Hold<typeof ProjectMetro, typeof READ>;
	/** Reads all of it again; pressed again meanwhile, it asks again. */
	readonly refresh: () => void;
	readonly pending: boolean;
	readonly error: string | undefined;
};

/** Metro of the place `project`, held while the component shows (`undefined`: which one is not known yet). */
export function useMetro(project: WorkspaceId | undefined): Metro {
	const hold = useHeld(ProjectMetro, project === undefined ? undefined : { project }, READ);
	const calls = hold.kind === "ready" ? hold.held.plain : undefined;
	const refreshing = useAction();
	const ticking = useAction();
	const ready = calls !== undefined;
	// What a tick is refused is no news: the map says itself how old it is. Refresh says it.
	const tick = useEffectEvent(() => {
		if (calls !== undefined) void ticking.overlap((ctx) => calls.look({ now: false }, ctx));
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: another project is another look.
	useEffect(() => {
		if (!ready) return;
		let timer: ReturnType<typeof setInterval> | undefined;
		let last = 0;
		const look = () => {
			last = Date.now();
			tick();
		};
		const shown = () => {
			clearInterval(timer);
			if (document.hidden) return;
			look();
			timer = setInterval(look, TICK_MS);
		};
		// A window beside this one had the focus: the page showed on, and its timer went on.
		const back = () => {
			if (!document.hidden && Date.now() - last >= TICK_MS) shown();
		};
		shown();
		document.addEventListener("visibilitychange", shown);
		window.addEventListener("focus", back);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", shown);
			window.removeEventListener("focus", back);
		};
	}, [ready, project]);
	return {
		hold,
		refresh: () => {
			if (calls !== undefined) void refreshing.overlap((ctx) => calls.look({ now: true }, ctx));
		},
		pending: refreshing.pending,
		error: refreshing.error,
	};
}

/** A moment being played, and which one it is: a later one of the same station plays anew. */
export type Playing = Moment & { readonly turn: number };

const NONE: ReadonlyMap<SessionId, Playing> = new Map();

/**
 * The moments to play now, one at most of each line: of a change this page saw happen. Never of the first draw, of what
 * a reconnect brings, or of what changed while the page was hidden: that is drawn as it is.
 */
export function useMoments(map: MetroMap | undefined): ReadonlyMap<SessionId, Playing> {
	const connection = useRegistry(PageConnection);
	const [playing, setPlaying] = useState(NONE);
	const seen = useRef<ReadonlyMap<SessionId, Seen>>(undefined);
	const missed = useRef<"no" | "lost" | number>("no");
	const turn = useRef(0);
	const told = useEffectEvent((read: MetroRead) => {
		const before = seen.current;
		const now = new Map(
			read.lines.map((line) => [line.session, seenOf(line, read.asks === "known", before?.get(line.session))]),
		);
		seen.current = now;
		const away = missed.current;
		if (typeof away === "number") missed.current = "no";
		if (before === undefined || document.hidden) return;
		if (away === "lost" || (typeof away === "number" && Date.now() - away < CATCH_UP_MS)) return;
		const moments = new Map<SessionId, Playing>();
		for (const line of read.lines) {
			const was = before.get(line.session);
			const moment = was === undefined ? undefined : momentOf(was, now.get(line.session)!, line);
			if (moment !== undefined) moments.set(line.session, { ...moment, turn: ++turn.current });
		}
		if (moments.size > 0) setPlaying((others) => new Map([...others, ...moments]));
	});
	// Before the browser paints: a mark that changed is never seen to stand there first.
	useLayoutEffect(() => {
		if (connection === undefined) return;
		if (connection !== "connected") missed.current = "lost";
		else if (missed.current === "lost") missed.current = Date.now();
	}, [connection]);
	useLayoutEffect(() => {
		if (map?.kind === "read") told(map);
		else seen.current = undefined;
	}, [map]);
	// Played once: what is drawn again later (a pane that shows again) must not start over.
	useEffect(() => {
		if (playing.size === 0) return;
		const timer = setTimeout(() => setPlaying(NONE), MOMENT_MS);
		return () => clearTimeout(timer);
	}, [playing]);
	return playing;
}

/**
 * Stills what moves inside `root` while nobody can see it: all of it on a hidden page (`data-hidden`), and each line
 * `[data-live]` out of view (`data-still`). Written to the elements alone, so nothing renders for it. `of`: the lines.
 */
export function useStill(root: RefObject<HTMLElement | null>, of: unknown): void {
	useEffect(() => {
		const element = root.current;
		if (element === null) return;
		const shown = () => element.toggleAttribute("data-hidden", document.hidden);
		shown();
		document.addEventListener("visibilitychange", shown);
		return () => document.removeEventListener("visibilitychange", shown);
	}, [root]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: other lines, others to watch.
	useEffect(() => {
		const element = root.current;
		if (element === null) return;
		const watch = new IntersectionObserver((entries) => {
			for (const { target, isIntersecting } of entries) target.toggleAttribute("data-still", !isIntersecting);
		});
		for (const line of element.querySelectorAll("[data-live]")) watch.observe(line);
		return () => watch.disconnect();
	}, [root, of]);
}
