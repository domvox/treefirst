// The records of how worktrees stood (`ResumeStore`), one per worktree at most, and the text an agent goes on from. A table
// of its own, so that an earlier version of the plugin reads the others as they are. It checks no caller:
// `SessionReadiness` does.

import {
	bool,
	type Context,
	EpochMs,
	eq,
	type FacetHost,
	gt,
	int,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	query,
	SessionId,
	str,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { WorktreeId } from "./contract.ts";
import type { Checks } from "./lifecycle-contract.ts";
import { worktreesPlugin } from "./plugin.ts";
import { NewRecord, ResumeRecord } from "./readiness-contract.ts";
import { forgetRemoved, type NextSession } from "./removed.ts";

/** Every record, and every write. */
export const ResumeStore = worktreesPlugin.local("resume-store", {
	version: 1,
	params: {},
	members: {
		of: method(obj({ worktree: WorktreeId }), union([obj({ record: ResumeRecord, contents: str() }), nul()])),
		/** Writes one in the place of the worktree's earlier one with the id `last` (`""`: there is none), else nothing. */
		write: method(obj({ worktree: WorktreeId, session: SessionId, last: str(), record: NewRecord }), bool()),
		/** Drops the one with the id `last`; `false`: that is not the worktree's any more. */
		drop: method(obj({ worktree: WorktreeId, last: str() }), bool()),
		/** Drops whichever there is: the worktree is gone. */
		clear: method(obj({ worktree: WorktreeId })),
		/** Drops those of session `session`, which is removed for good. */
		forget: method(obj({ session: SessionId })),
	},
});

/** One row per worktree with a record; `checksKnown`: whether the three counts are any. */
const Records = worktreesPlugin.table("resume-records", {
	version: 1,
	columns: {
		worktree: str<WorktreeId>(),
		session: SessionId,
		id: str(),
		commit: str(),
		uncommitted: int(),
		contents: str(),
		pull: int(),
		pullKnown: bool(),
		pullCommit: str(),
		checksKnown: bool(),
		passed: int(),
		failed: int(),
		pending: int(),
		note: str(),
		at: EpochMs,
	},
	key: ["worktree"],
	indexes: { by_session: ["session", "worktree"] },
});

/** Serves `ResumeStore` on `host`. */
export function serveResumeStore(host: FacetHost<PiRoamPrincipal>): void {
	let isSwept = false;
	host.serve(ResumeStore, (_params, self) => {
		const records = self.table(Records);
		const forget = (session: SessionId, ctx: Context) =>
			self.tx(async (tx) => {
				const its = query(Records).where((r) => eq(r.session, session));
				for await (const { worktree } of tx.rows(records, its)) tx.delete(records, { worktree });
				return null;
			}, ctx);
		const things = self.get(Things, {});
		self.open(
			async (ctx) => {
				if (isSwept) return;
				const find: NextSession = (last, own) =>
					self.tx(async (tx) => {
						const next = query(Records)
							.where((r) => gt(r.session, last as SessionId))
							.orderBy((r) => r.session, "asc");
						return (await tx.page(records, next, 1)).items[0]?.session;
					}, own);
				await forgetRemoved(things, [find], forget, ctx);
				isSwept = true;
			},
			() => undefined,
		);
		return {
			of: ({ worktree }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(records, { worktree });
					if (row === undefined) return null;
					const { session: _, worktree: _of, contents, checksKnown, passed, failed, pending, ...rest } = row;
					return { record: { ...rest, checks: checksKnown ? { passed, failed, pending } : null }, contents };
				}, ctx),
			write: ({ worktree, session, last, record }, ctx) =>
				self.tx(async (tx) => {
					if (((await tx.get(records, { worktree }))?.id ?? "") !== last) return false;
					const { checks, ...rest } = record;
					const counts = checks ?? { passed: 0, failed: 0, pending: 0 };
					tx.put(records, { ...rest, ...counts, checksKnown: checks !== null, worktree, session, id: uuidv7() });
					return true;
				}, ctx),
			drop: ({ worktree, last }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(records, { worktree }))?.id !== last) return false;
					tx.delete(records, { worktree });
					return true;
				}, ctx),
			clear: ({ worktree }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(records, { worktree })) !== undefined) tx.delete(records, { worktree });
					return null;
				}, ctx),
			forget: ({ session }, ctx) => forget(session, ctx),
		};
	});
}

/** True of a record of any version. */
const UNRECORDED = "Skipped ones are not recorded; version 0.4.0 counted them as passed.";

/** What is recorded of `checks`: not how many were skipped, which 0.4.0 has no place for and which are none that passed. */
export const countsOf = ({ passed, failed, pending }: Checks): Checks => ({ passed, failed, pending });

/** What an agent of the same session goes on from: `record` of the worktree on `branch`, which still stands so. */
export function resumeText(branch: string, record: ResumeRecord): string {
	const { commit, uncommitted, pull, pullKnown, pullCommit, checks, note, at } = record;
	const when = new Date(at).toISOString();
	const counts =
		checks === null
			? "not known"
			: `${checks.passed} passed, ${checks.failed} failed, ${checks.pending} not done. ${UNRECORDED}`;
	return [
		"Go on with the work in this session's own git worktree. Look at its state with git before you change anything.",
		"",
		`Recorded ${when}, and compared with the worktree just now:`,
		`- Branch: ${branch}`,
		`- Commit: ${commit}`,
		uncommitted === 0
			? "- Nothing uncommitted."
			: `- Uncommitted files: ${uncommitted}, the same ones with the same contents as then.`,
		"",
		"What the forge said then; ask it again before you rely on it:",
		...(pull === 0
			? [pullKnown ? "- No open pull request." : "- Pull request: not known."]
			: [
					`- Pull request: #${pull}, at commit ${pullCommit}${pullCommit === commit ? "" : ", which is not the commit above"}`,
					`- Checks of that commit: ${counts}`,
				]),
		"- Tests run in the worktree: not recorded. Run them again.",
		...(note.trim() === "" ? [] : ["", "Note a person wrote then, not checked by anything:", note.trim()]),
		"",
	].join("\n");
}
