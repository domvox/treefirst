// Metro on the page of the panel tests (`page-world.tsx`), `ProjectMetro` answered by a stand-in that says what the case
// says, and later what it says next. What a browser does by itself is the case's as well: the clock of the minute's tick,
// whether the page shows, and the page's connection.

import {
	allow,
	type ConnectionState,
	constant,
	contribute,
	defineFacet,
	deny,
	type Writable,
} from "@earendil-works/pi-roam/v1";
import type { ComponentPage, ComponentPageOptions } from "@earendil-works/pi-roam/v1/testing/component";
import { PageConnection } from "@earendil-works/pi-roam/v1/web";
import { type MetroMap as MetroSaid, ProjectMetro } from "../metro-contract.ts";
import { MetroMap, type MetroMapProps } from "../metro-map.tsx";
import { pageWith } from "./page-world.tsx";

/** 1280 px wide, and as narrow as beside a chat. */
export const WIDE = { width: 1280, height: 900, phone: false } as const;
export const NARROW = { width: 380, height: 900, phone: false } as const;

export type MetroWorld = {
	readonly page: ComponentPage;
	/** What the page asked for: whether to read everything again, call by call. */
	readonly looks: boolean[];
	/** Tells the page `map`. */
	readonly tell: (map: MetroSaid) => void;
	/** The page's connection is `state` now. */
	readonly connect: (state: ConnectionState) => void;
};

/** The map over `map`, drawn; `denied`: the person may not hold it. */
export async function metro(
	map: MetroSaid,
	options: ComponentPageOptions &
		Pick<MetroMapProps, "here" | "name" | "whole"> & {
			readonly denied?: boolean;
			readonly look?: () => Promise<void>;
		} = {},
): Promise<MetroWorld> {
	const { denied, here, look, name, whole, ...rest } = options;
	const looks: boolean[] = [];
	// One for each place that is held.
	const said = new Set<Writable<MetroSaid>>();
	let newest = map;
	let connection: Writable<ConnectionState> | undefined;
	const page = await pageWith(
		{
			names: [ProjectMetro],
			serve: (host) =>
				host.serve(
					ProjectMetro,
					(_params, _principal, _admitted, self) => {
						const own = self.writable<MetroSaid>(newest);
						said.add(own);
						return {
							map: self.derive([own], ([now]) => now),
							look: async ({ now }) => {
								looks.push(now);
								await look?.();
								return null;
							},
						};
					},
					{ admit: () => constant(denied ? deny("worktrees: not here") : allow({})) },
				),
		},
		{
			viewport: WIDE,
			...rest,
			facets: [
				{
					// Before the page's own by its name: the first contribution counts.
					name: "aa.connection",
					facet: defineFacet((host) =>
						contribute(host, "aa.connection", (self) => {
							connection = self.writable<ConnectionState>("connected");
							self.contribute(PageConnection, connection);
						}),
					),
				},
			],
		},
	);
	page.render(<MetroMap here={here} name={name} project={page.team} whole={whole} />);
	return {
		page,
		looks,
		tell: (next) => {
			newest = next;
			for (const each of said) each.set(next);
		},
		connect: (state) => connection?.set(state),
	};
}

/** The one element `selector` finds within `root`. */
export function the(selector: string, root: ParentNode = document): HTMLElement {
	const found = root.querySelector<HTMLElement>(selector);
	if (found === null) throw new Error(`nothing is ${selector}`);
	return found;
}

/** Whether the page is hidden, from now on, told as a browser tells it. */
export function hide(hidden: boolean): void {
	Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
	document.dispatchEvent(new Event("visibilitychange"));
}

/**
 * The page's clock in the case's hands: every timer that comes back after a minute or more is only noted, and `pass`
 * lets time go by, calling them as it does.
 */
export function clock() {
	const { setInterval: start, clearInterval: stop } = window;
	const now = Date.now;
	const timers = new Map<number, { readonly run: () => void; readonly every: number; at: number }>();
	let [away, next] = [0, 1e9];
	Date.now = () => now() + away;
	Object.assign(window, {
		setInterval: (run: () => void, every?: number, ...rest: unknown[]) => {
			if (every === undefined || every < 60_000) return start(run, every, ...rest);
			timers.set(++next, { run, every, at: Date.now() + every });
			return next;
		},
		clearInterval: (id?: number) => {
			if (id === undefined || !timers.delete(id)) stop(id);
		},
	});
	return {
		timers,
		pass: (ms: number) => {
			const end = Date.now() + ms;
			for (;;) {
				const due = [...timers.values()].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
				if (due === undefined) break;
				away += Math.max(0, due.at - Date.now());
				due.at += due.every;
				due.run();
			}
			away += Math.max(0, end - Date.now());
		},
	};
}
