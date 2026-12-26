// The contract of what a person goes by before they pass work on: who reviewed the pull request, each with the commit it
// was given on, and the record of how the worktree stood, to go on from in the same session. Data only, as `contract.ts`.
// A remote of its own, so that what earlier versions of the plugin have stored and serve stays as it is.

import {
	arr,
	bool,
	EpochMs,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { WorktreeId } from "./contract.ts";
import { Checks, Forge, PlanBlocker, RemovalBlocker, Unknown } from "./lifecycle-contract.ts";
import { worktreesPlugin } from "./plugin.ts";

const Commit = str({ max: 100 });

/**
 * What one account last said of a pull request, and the commit the forge has it for (`""`: none any more). A comment
 * takes no approval back. `whose`: of the account that opened the pull request, of another one, or not known, which it is
 * unless the forge names both. `stale`: the forge itself holds it for out of date, or does not say though it could.
 * Whether a person or an agent used the account, no forge says. `by`: `""` for a deleted one.
 */
export const Review = obj({
	by: str({ max: 200 }),
	said: oneOf("approved", "changes", "commented", "dismissed"),
	commit: Commit,
	whose: oneOf("author", "other", "unknown"),
	stale: bool(),
});
export type Review = Static<typeof Review>;

/**
 * The reviews of the branch's pull request, all of them or `unknown`, the commit the pull request is at, and how the
 * worktree stood once they were read (`here`). `none`: the session's worktree, or where its origin is, is not the one
 * asked about any more.
 */
export const ReviewsLook = union([
	obj({ kind: lit("none") }),
	obj({
		kind: lit("read"),
		commit: Commit,
		here: obj({ commit: Commit, uncommitted: int({ min: 0 }) }),
		reviews: arr(Review),
	}),
	Unknown,
]);
export type ReviewsLook = Static<typeof ReviewsLook>;

/** The most a note holds. */
export const NOTE_MAX = 2000;

/**
 * How a worktree stood when a person recorded it. `pull`: its open pull request then, at `pullCommit`, with the checks the
 * forge had for that commit (`null`: not known); 0: none was open, or not known (`pullKnown`). `note` is the person's own.
 * No file's name or content, no conversation, no folder and no address is in it. `id`: a new one each time it is recorded.
 */
const RECORDED = {
	commit: Commit,
	uncommitted: int({ min: 0 }),
	pull: int({ min: 0 }),
	pullKnown: bool(),
	pullCommit: Commit,
	checks: union([Checks, nul()]),
	note: str({ max: NOTE_MAX }),
	at: EpochMs,
};
export const ResumeRecord = obj({ ...RECORDED, id: str({ max: 100 }) });
export type ResumeRecord = Static<typeof ResumeRecord>;

/** One as it is handed to the store, which makes its id. `contents` stands for what the files not committed hold. */
export const NewRecord = obj({ ...RECORDED, contents: str({ max: 100 }) });

/** The record of `worktree`, and whether that is still at that commit, with the same files not committed, holding the same. */
export const ResumeLook = union([
	obj({ kind: lit("none") }),
	obj({ kind: lit("read"), worktree: WorktreeId, record: union([ResumeRecord, nul()]), same: bool() }),
]);
export type ResumeLook = Static<typeof ResumeLook>;

/** Why nothing is recorded or given now: someone may be writing there, or that can't be told. */
export const Busy = obj({ kind: lit("blocked"), blockers: arr(union([RemovalBlocker, PlanBlocker])) });
export type Busy = Static<typeof Busy>;

/** The record a person saw when they began: of `worktree`, with the id `last`; `""`: there was none. */
const Seen = { worktree: WorktreeId, last: str({ max: 100 }) };

/**
 * What `record` did. `none`: the session is in no worktree of its own that stands. `changed`: nothing, as the record, or
 * the session's worktree, is not the one the person saw.
 */
export const RecordAnswer = union([
	obj({ kind: lit("recorded") }),
	obj({ kind: lit("none") }),
	obj({ kind: lit("changed") }),
	Busy,
]);

/** What `forget` did; `changed`: nothing, as for `record`. */
export const ForgetAnswer = union([obj({ kind: lit("forgotten") }), obj({ kind: lit("changed") })]);

/** What to go on from, as text for the agent. `changed`: the worktree is not as recorded any more, or there is no record. */
export const ResumeAnswer = union([
	obj({ kind: lit("ready"), text: str({ max: 10_000 }) }),
	obj({ kind: lit("changed") }),
	Busy,
]);

/**
 * For a person with Configure on session `session`'s agents and Use on the machine. `reviews` asks the forge about pull
 * request `pull` of `worktree`'s branch at `forge`, as the branch was looked at. `record` keeps how the session's worktree
 * stands, one record per worktree, `forget` drops it: each only in the place of the record the person saw. `resume`
 * gives it back for this same session, once more only while nobody is seen writing there. That is seen at one moment: it
 * locks nothing. Nothing here is sent to an agent, moves a worktree to another session or changes a file.
 */
export const SessionReadiness = worktreesPlugin.remote("session-readiness", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		reviews: method(
			obj({
				pull: int({ min: 1 }),
				worktree: WorktreeId,
				forge: Forge,
			}),
			ReviewsLook,
		),
		look: method(obj({}), ResumeLook),
		record: method(obj({ ...Seen, note: str({ max: NOTE_MAX }) }), RecordAnswer),
		resume: method(obj({}), ResumeAnswer),
		forget: method(obj(Seen), ForgetAnswer),
	},
});
