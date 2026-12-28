// The map a person with every right gets of what the reader knows, put together as the server does (`metro-told.ts`).

import type { SelectionRow, SessionId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import type { MetroRead } from "../metro-contract.ts";
import type { Readings } from "../metro-reads.ts";
import { doingOf, mapTold, ownIn, toldLine } from "../metro-told.ts";
import type { World } from "./metro-model.ts";

export function mapIn(world: World, readings: Readings): MetroRead {
	const { trees } = world.now;
	const known = new Map(
		readings.known(world.rows.map(({ worktree }) => worktree)).map((each) => [each.worktree, each]),
	);
	const live = new Map<SessionId, Pick<SelectionRow, "name" | "attention" | "touchedAt">>();
	const lines = world.rows.flatMap((row, i) => {
		const { placed, working, touchedAt, draft } = trees[i]!;
		const at = { machine: row.machine, folder: row.path } as unknown as Location;
		const found = { made: [row], worker: false, unstarted: false, workerAt: 0, orchestrator: null, left: null };
		const own = ownIn(found, placed ? { at } : "unsaid");
		const listed = { name: row.session, attention: working ? "working" : "none", touchedAt } as const;
		live.set(row.session, listed as unknown as SelectionRow);
		const its = known.get(row.worktree);
		if (own === null || (own.place === "there" && its?.gone === true)) return [];
		const doing = doingOf(listed as unknown as SelectionRow);
		return [
			toldLine({
				session: row.session,
				own,
				...doing,
				known: its,
				may: true,
				draft: draft ? "Drafted" : "",
				asks: [],
			}),
		];
	});
	return mapTold({ lines, rest: [], asks: "known", unplaced: [] }, live);
}
