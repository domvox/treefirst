// The reviewer's part on the page of the panel tests (`page-world.tsx`), its server answered by a stand-in that says what
// the case says and keeps what it was asked.

import { allow, constant, invalid, type Writable } from "@earendil-works/pi-roam/v1";
import type { ComponentPageOptions } from "@earendil-works/pi-roam/v1/testing/component";
import { SessionWorktree } from "../contract.ts";
import { SessionLifecycle } from "../lifecycle-contract.ts";
import { messages } from "../messages.ts";
import { SessionOverlap } from "../overlap-contract.ts";
import {
	type DiscardAnswer,
	type Review,
	type ReviewLine,
	type ReviewMark,
	SessionReviews,
	type Setting,
	type SettingAnswer,
} from "../reviewer-contract.ts";
import { ReviewerPart } from "../reviewer-part.tsx";
import { type Role, SessionWorkers, type Worker } from "../workers-contract.ts";
import { SessionWorktreePane } from "../worktree-pane.tsx";
import { pageWith, sessionIn } from "./page-world.tsx";
import { ROLE, SESSION } from "./reviewer-fixtures.ts";

export type Says = {
	readonly may?: boolean;
	readonly role?: Role | null;
	readonly setting?: Setting;
	readonly workers?: readonly Worker[];
	readonly marks?: readonly ReviewMark[] | "fails";
	readonly asked?: readonly ReviewLine[];
	readonly about?: readonly ReviewLine[];
	readonly does?: readonly ReviewLine[];
	/** The one report there is, or that of each review asked for. */
	readonly report?: Review | null;
	readonly reports?: readonly Review[];
	readonly answer?: SettingAnswer;
	readonly discard?: DiscardAnswer;
	/** Its repository has a sparse checkout: turning it on is refused as the server refuses it. */
	readonly sparse?: boolean;
	readonly workerModel?: Setting["model"];
	/** The whole Worktree pane of an orchestrator, not the part alone. */
	readonly pane?: boolean;
};

/** A review as lists have it: without its report. */
function lineOf(review: ReviewLine | Review): ReviewLine {
	const { summary: _s, unverified: _u, checks: _c, earlier: _e, findings: _f, ...line } = review as Review;
	return line;
}

/** The part over what `says` says; what the page asked its server to do. */
export async function open(says: Says = {}, options: ComponentPageOptions = {}) {
	const calls: unknown[] = [];
	/** The reviews whose report the page asked for: none before a person opened it. */
	const reads: string[] = [];
	/** How each worker's review stands now, and how many questions need an answer: live, as the server has it. */
	let marks = says.marks === "fails" ? undefined : says.marks;
	let count = marks?.filter(({ asks }) => asks !== null).length ?? 0;
	const told = new Set<Writable<number>>();
	/** A question was answered somewhere else: from now on the marks are `next`. */
	const answered = (next: readonly ReviewMark[]) => {
		marks = next;
		count = next.filter(({ asks }) => asks !== null).length;
		for (const each of told) each.set(count);
	};
	/** The page's own project, which its person may see: a role's models are asked for there. */
	let project = ROLE.project;
	const some = <T,>(row: T | undefined): T[] => (row === undefined ? [] : [row]);
	const list = <T,>(rows: readonly T[]) => ({ rows: [...rows], moreAfter: false });
	const standIns: Parameters<typeof pageWith>[0] = {
		// What comes after the work has tests of its own: nothing answers it, so it stays out.
		names: [
			SessionReviews,
			SessionWorkers,
			...(says.pane === true ? [SessionWorktree, SessionLifecycle, SessionOverlap] : []),
		],
		serve: (host) => {
			if (says.pane === true)
				host.serve(
					SessionWorktree,
					() => ({
						worktrees: constant(list([])),
						create: async () => ({ kind: "refused", reason: "badRef", detail: "" }),
						attach: async () => ({ kind: "refused", reason: "badRef", detail: "" }),
						own: async () => null,
						amiss: async () => "",
						where: async () => ({ kind: "notRepository" }),
					}),
					{ admit: () => constant(allow({})) },
				);
			host.serve(
				SessionReviews,
				(_params, _principal, _admitted, self) => {
					const asked = self.writable(count);
					told.add(asked);
					return {
						setting: constant(list(some(says.setting))),
						questions: self.derive([asked], ([now]) => now),
						asked: constant(list((says.asked ?? []).map(lineOf))),
						about: constant(list((says.about ?? []).map(lineOf))),
						does: constant(list((says.does ?? []).map(lineOf))),
						setReviewer: async ({ on }) => {
							if (says.sparse === true)
								throw invalid("args", "worktrees: sparse", { message: messages.message("sparseReviewer") });
							calls.push(on);
							return says.answer ?? { kind: "off" };
						},
						ask: async () => ({ kind: "refused", why: "" }),
						submit: async () => ({ kind: "refused", why: "" }),
						strayed: async () => null,
						held: async () => null,
						workerModel: async () => says.workerModel ?? null,
						report: async ({ review }) => {
							reads.push(review);
							if (says.report !== undefined) return says.report;
							// What is given whole has its report.
							const all = [
								...(says.reports ?? []),
								...(says.asked ?? []),
								...(says.about ?? []),
								...(says.does ?? []),
							];
							return (
								(all.find((each) => each.review === review && "checks" in each) as Review | undefined) ?? null
							);
						},
						marks: async () => {
							if (says.marks === "fails") throw invalid("args", "no");
							return [...(marks ?? [])];
						},
						discard: async ({ review }) => {
							calls.push(review);
							return says.discard ?? { kind: "removed" };
						},
					};
				},
				{ admit: () => constant(allow({})) },
			);
			const never = async () => ({ kind: "refused" as const, why: "" });
			host.serve(
				SessionWorkers,
				() => ({
					role: constant(list(says.role === null ? [] : [{ ...(says.role ?? ROLE), project }])),
					workers: constant(list(says.workers ?? [])),
					startedBy: constant(list<Worker>([])),
					setRole: async () => ({ kind: "off" }),
					stands: async () => ({ by: "", why: "" }),
					start: never,
					message: never,
					read: never,
					list: async () => ({ role: null, why: "", workers: [] }),
				}),
				{ admit: () => constant(allow({})) },
			);
		},
	};
	// The model picker beside what every page of this plugin's has.
	const builtIns = ["things", "transcript", "preferences", "mentions", "providers"];
	// Of Pi's own words some are in Polish nowhere: its model picker says so of each.
	const polish = options.language === "pl" ? { expectErrors: "Pi has no Polish of its own" } : {};
	const p = await pageWith(standIns, { builtIns, ...polish, ...options });
	project = p.team;
	if (says.pane === true) {
		const session = await sessionIn(p, "Koordynator sklepu");
		p.render(<SessionWorktreePane session={session} />);
		return { p, calls, reads, answered };
	}
	p.render(<ReviewerPart again={0} may={says.may ?? true} session={SESSION} />);
	return { p, calls, reads, answered };
}
