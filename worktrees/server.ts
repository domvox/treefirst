// The Worktrees plugin on the server: the place switch (`place.ts`), the store, a session's worktree
// (`session-worktree.ts`) with the work in flight in this process (`Jobs`), its branch's pull request and its removal
// (`session-lifecycle.ts`, `drafts.ts`, `openings.ts`), the orchestrators and their workers (`session-workers.ts`,
// `workers-store.ts`), their Reviewer (`session-reviews.ts`, `reviews-store.ts`), a project's map for a person
// (`project-metro.ts`), which only reads, and the tools kinds' switches. Nothing here makes, sends or removes anything on
// its own.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { TOOL_SWITCHES, WorktreesToolsKind } from "./contract.ts";
import { serveDrafts } from "./drafts.ts";
import { DRAFT_SWITCHES, DraftToolsKind } from "./lifecycle-contract.ts";
import { ToldJobs } from "./metro-reads.ts";
import { serveOpenings } from "./openings.ts";
import { servePlace } from "./place.ts";
import { worktreesPlugin } from "./plugin.ts";
import { serveProjectMetro } from "./project-metro.ts";
import { ResumeStore, serveResumeStore } from "./resume.ts";
import { REVIEW_SWITCHES, ReviewToolsKind } from "./reviewer-contract.ts";
import { ReviewsStore, serveReviewsStore } from "./reviews-store.ts";
import { serveSessionLifecycle } from "./session-lifecycle.ts";
import { serveSessionOverlap } from "./session-overlap.ts";
import { serveSessionReadiness } from "./session-readiness.ts";
import { serveSessionReviews } from "./session-reviews.ts";
import { serveSessionWorkers } from "./session-workers.ts";
import { serveSessionWorktree } from "./session-worktree.ts";
import { serveStore } from "./store.ts";
import { WORKER_SWITCHES, WorkersToolsKind } from "./workers-contract.ts";
import { serveWorkersStore, WorkersStore } from "./workers-store.ts";

/** The Worktrees tools' switches, a value per thing (`switchesValue`). */
const ToolSwitches = worktreesPlugin.thingValue(WorktreesToolsKind, "switches", switchesValue(TOOL_SWITCHES));

/** The draft tool's switch. */
const DraftSwitches = worktreesPlugin.thingValue(DraftToolsKind, "draft-switches", switchesValue(DRAFT_SWITCHES));

/** The orchestrator's tools' switches. */
const WorkerSwitches = worktreesPlugin.thingValue(WorkersToolsKind, "worker-switches", switchesValue(WORKER_SWITCHES));

/** The review tools' switches. */
const ReviewSwitches = worktreesPlugin.thingValue(ReviewToolsKind, "review-switches", switchesValue(REVIEW_SWITCHES));

export default defineFacet((host, self) => {
	serveToolSwitches(host, WorktreesToolsKind, TOOL_SWITCHES, ToolSwitches);
	serveStore(host);
	servePlace(host);
	const jobs = new ToldJobs();
	serveSessionWorktree(host, jobs);
	serveToolSwitches(host, DraftToolsKind, DRAFT_SWITCHES, DraftSwitches);
	serveDrafts(host);
	serveOpenings(host);
	serveSessionLifecycle(host, jobs);
	serveSessionOverlap(host);
	serveResumeStore(host);
	serveSessionReadiness(host, jobs);
	serveToolSwitches(host, WorkersToolsKind, WORKER_SWITCHES, WorkerSwitches);
	serveWorkersStore(host);
	serveSessionWorkers(host, jobs);
	serveToolSwitches(host, ReviewToolsKind, REVIEW_SWITCHES, ReviewSwitches);
	serveReviewsStore(host);
	serveSessionReviews(host, jobs);
	serveProjectMetro(host, jobs);
	// A reviewer's session removed for good takes with it that it was one; an orchestrator its role and its lists; its
	// workers' and reviewers' sessions, their worktrees and checkouts stay.
	// Any session's records of how its worktrees stood go with it.
	self.contribute(SessionRemoved, async (session, ctx) => {
		try {
			await (await ctx.get(WorkersStore, {})).forget({ session }, ctx);
		} finally {
			try {
				await (await ctx.get(ReviewsStore, {})).forget({ session }, ctx);
			} finally {
				await (await ctx.get(ResumeStore, {})).forget({ session }, ctx);
			}
		}
	});
});
