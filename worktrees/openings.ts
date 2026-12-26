// What is known here of the pull requests this plugin asked a forge to open (`OpeningStore`), one row per repository on
// its forge and branch there. A forge's list may take a while to show a new one, and an answer may get lost: neither may
// lead to a second one. So a row is written before the forge is asked (`pending`), and as long as it is, nothing else is
// asked for that branch, whichever session, page or server run it is. After that the row keeps the newest number known,
// so a list without it is known to be behind, and its id: a person's yes is given after that one (`after`), so it is good
// for one asking and no other. A table of its own, so that an earlier version of the plugin reads the others as they are.
// It checks no caller: `SessionLifecycle` does.

import {
	bool,
	EpochMs,
	type FacetHost,
	int,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	SessionId,
	type Static,
	str,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { WorktreeId } from "./contract.ts";
import type { Forge } from "./lifecycle-contract.ts";
import { worktreesPlugin } from "./plugin.ts";

/** A repository on its forge (`placeKey`) and a branch there. */
const KEY = { place: str(), branch: str() };
/** What was asked for, from which worktree of which session, and when. */
const ASKED = { base: str(), commit: str(), worktree: WorktreeId, session: SessionId, at: EpochMs };

/**
 * An opening. `last`: the newest number known of the branch's pull requests, 0 for none. `pending`: one more was asked
 * for, and it is not known what became of it.
 */
export const Opening = obj({ ...KEY, ...ASKED, id: str(), last: int({ min: 0 }), pending: bool() });
export type Opening = Static<typeof Opening>;

export const OpeningStore = worktreesPlugin.local("opening-store", {
	version: 1,
	params: {},
	members: {
		of: method(obj(KEY), union([Opening, nul()])),
		/**
		 * Right before a forge is asked to open one: writes it down, and answers its id. `null`, and it must not be asked: one
		 * was asked for since opening `after` ("": none ever was), which is what the yes was given to, or that one is pending, or
		 * a newer one is known than `seen`, the newest on the list the asking goes by.
		 */
		begin: method(obj({ ...KEY, ...ASKED, after: str(), seen: int({ min: 0 }) }), union([str(), nul()])),
		/** What became of opening `id` is known: it is pull request `number`, or none (0). */
		settle: method(obj({ ...KEY, id: str(), number: int({ min: 0 }) })),
		/** Forgets the number `last` of opening `id`: a person looked, and the forge has no such one. Its id stays. */
		forget: method(obj({ ...KEY, id: str(), last: int({ min: 1 }) })),
	},
});

const Openings = worktreesPlugin.table("openings", {
	version: 1,
	columns: {
		place: str(),
		branch: str(),
		id: str(),
		base: str(),
		commit: str(),
		worktree: str<WorktreeId>(),
		session: SessionId,
		at: EpochMs,
		last: int(),
		pending: bool(),
	},
	key: ["place", "branch"],
});

/** The one name of `forge`'s repository: its page, however git's address is written. */
export function placeKey({ page }: Forge): string {
	const { host, pathname } = new URL(page);
	return `${host}${pathname}`.toLowerCase();
}

/** Serves `OpeningStore` on `host`. */
export function serveOpenings(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(OpeningStore, (_params, self) => {
		const openings = self.table(Openings);
		return {
			of: (key, ctx) => self.tx(async (tx) => (await tx.get(openings, key)) ?? null, ctx),
			begin: ({ after, seen, ...asked }, ctx) =>
				self.tx(async (tx) => {
					const { place, branch } = asked;
					const before = await tx.get(openings, { place, branch });
					if ((before?.id ?? "") !== after) return null;
					if (before !== undefined && (before.pending || before.last > seen)) return null;
					const id: string = uuidv7();
					tx.put(openings, { ...asked, id, last: seen, pending: true });
					return id;
				}, ctx),
			settle: ({ place, branch, id, number }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(openings, { place, branch });
					if (row?.id !== id) return null;
					tx.put(openings, { ...row, last: Math.max(row.last, number), pending: false });
					return null;
				}, ctx),
			forget: ({ place, branch, id, last }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(openings, { place, branch });
					if (row?.id === id && row.last === last && !row.pending) tx.put(openings, { ...row, last: 0 });
					return null;
				}, ctx),
		};
	});
}
