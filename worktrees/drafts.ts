// The drafts of the worktrees' pull requests on the server (`DraftStore`), one per worktree at most: text a person or an
// agent wrote, sent nowhere from here. A table of its own, so that an earlier version of the plugin reads the others as
// they are. It checks no caller: `SessionLifecycle` does.

import {
	bool,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	method,
	nul,
	obj,
	oneOf,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { WorktreeId } from "./contract.ts";
import { DRAFT_FIELDS, Draft } from "./lifecycle-contract.ts";
import { worktreesPlugin } from "./plugin.ts";

const Written = obj({ ...DRAFT_FIELDS, worktree: WorktreeId, session: SessionId, by: oneOf("agent", "person") });

/** Every draft; their named queries and every write. */
export const DraftStore = worktreesPlugin.local("draft-store", {
	version: 1,
	params: {},
	members: {
		/** The drafts of session `session`'s worktrees, the newest worktree's first. */
		drafts: queries(Draft, { ofSession: obj({ session: SessionId }) }),
		of: method(obj({ worktree: WorktreeId }), union([Draft, nul()])),
		/** Writes one, unless an agent's would replace a person's (`personsStays`). An empty one goes. */
		write: method(Written, oneOf("written", "personsStays")),
	},
});

/** One row per worktree with a draft. */
const Drafts = worktreesPlugin.table("drafts", {
	version: 1,
	columns: {
		worktree: str<WorktreeId>(),
		session: SessionId,
		title: str(),
		body: str(),
		base: str(),
		byPerson: bool(),
		at: EpochMs,
	},
	key: ["worktree"],
	indexes: { by_session: ["session", "worktree"] },
});

/** Serves `DraftStore` on `host`. */
export function serveDrafts(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(DraftStore, (_params, self) => {
		const drafts = self.table(Drafts);
		type Row = Omit<Draft, "by"> & { readonly byPerson: boolean };
		const publicOf = ({ worktree, title, body, base, byPerson, at }: Row): Draft => ({
			worktree,
			title,
			body,
			base,
			by: byPerson ? "person" : "agent",
			at,
		});
		return {
			drafts: self.queries(
				drafts,
				{ map: publicOf, reads: ["worktree", "title", "body", "base", "byPerson", "at"] },
				{
					ofSession: ({ session }: { session: SessionId }) =>
						query(Drafts)
							.where((d) => eq(d.session, session))
							.orderBy((d) => d.worktree, "desc"),
				},
			),
			of: ({ worktree }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(drafts, { worktree });
					return row === undefined ? null : publicOf(row);
				}, ctx),
			write: ({ by, ...draft }, ctx) =>
				self.tx(async (tx) => {
					const { worktree, title, body, base } = draft;
					const before = await tx.get(drafts, { worktree });
					if (by === "agent" && before?.byPerson === true) return "personsStays";
					if (`${title}${body}${base}`.trim() === "") {
						if (before !== undefined) tx.delete(drafts, { worktree });
					} else tx.put(drafts, { ...draft, byPerson: by === "person", at: epochNow() });
					return "written";
				}, ctx),
		};
	});
}
