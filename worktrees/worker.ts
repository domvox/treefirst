// The Worktrees plugin on a session's worker: the gate on the agents' tool calls (`gate.ts`), installed always and
// reading the nearest place switch the agents hold; and the agents' tool in the namespace `domko__worktrees__tools`,
// given through the Worktrees tools thing in effect while its switch is on (`switchedTools`), beside the orchestrator's
// (`worker-tools.ts`), the main conversation's only, and the Reviewer's (`review-tools.ts`). `SessionGate` and
// `ReviewGate` tell the server what the gate says now.

import { allow, constant, contribute, defineFacet, deny, invalid, until, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineExtension, WorkerRuntime, withChordHost } from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type HeldThing,
	SessionHarness,
	SessionSettings,
	switchedTools,
	switchesTools,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { PlaceKind, TOOL_SWITCHES, WorktreesToolsKind } from "./contract.ts";
import { draftTool } from "./draft-tool.ts";
import {
	askHeld,
	type Gated,
	gate,
	heldNow,
	type Nearest,
	nearestOf,
	neededBy,
	noting,
	reviewerOf,
	reviewingNow,
	tellStrayed,
} from "./gate.ts";
import { DRAFT_SWITCHES, DraftToolsKind } from "./lifecycle-contract.ts";
import { worktreesPlugin } from "./plugin.ts";
import { taskFrom } from "./review-subject.ts";
import { REVIEWS_DESCRIPTION, REVIEWS_INSTRUCTIONS, reviewTools } from "./review-tools.ts";
import { REVIEW_SWITCHES, ReviewGate, ReviewToolsKind } from "./reviewer-contract.ts";
import { Words } from "./told.ts";
import { type LocationOf, worktreeTools } from "./tools.ts";
import { WORKERS_DESCRIPTION, WORKERS_INSTRUCTIONS, workerTools } from "./worker-tools.ts";
import { SessionGate, WORKER_SWITCHES, WorkersToolsKind } from "./workers-contract.ts";

export default defineFacet((host, self) => {
	switchesTools(self, WorktreesToolsKind, {
		description: "Where this conversation works in git.",
		names: TOOL_SWITCHES,
		seed: "Worktree tools",
	});
	switchesTools(self, DraftToolsKind, {
		description: "Draft the pull request of this session's worktree for a person to send.",
		names: DRAFT_SWITCHES,
		seed: "Worktree pull request drafts",
	});
	switchesTools(self, WorkersToolsKind, {
		description: WORKERS_DESCRIPTION,
		instructions: WORKERS_INSTRUCTIONS,
		names: WORKER_SWITCHES,
		seed: "Worktree worker tools",
		scope: "main",
	});
	switchesTools(self, ReviewToolsKind, {
		description: REVIEWS_DESCRIPTION,
		instructions: REVIEWS_INSTRUCTIONS,
		names: REVIEW_SWITCHES,
		seed: "Worktree review tools",
		scope: "main",
	});
	const words = new Words();
	/** The gate as installed below, for `SessionGate` and `ReviewGate`; none until then. */
	let installed: Gated | undefined;
	host.serve(
		SessionGate,
		(_params, _principal, _admitted, own) => {
			const worker = own.registry(WorkerRuntime);
			const harness = own.registry(SessionHarness);
			const settings = own.registry(SessionSettings);
			return {
				now: async (_args, ctx) => {
					await until(harness, (open) => open !== undefined, ctx);
					const known = await until(settings, (value) => value !== undefined && value !== null, ctx);
					if (!known?.known || known.ended) return { kind: "not", why: "the session's work ended" };
					if (installed === undefined) return { kind: "not", why: "its gate is not installed" };
					return heldNow(installed, known.main, withChordHost(worker.value.host, ctx));
				},
			};
		},
		{ admit: (_params, principal) => constant(principal.kind === "server" ? allow({}) : SERVER_ONLY) },
	);
	host.serve(
		ReviewGate,
		(_params, _principal, _admitted, own) => {
			const worker = own.registry(WorkerRuntime);
			const harness = own.registry(SessionHarness);
			const settings = own.registry(SessionSettings);
			return {
				now: async (_args, ctx) => {
					await until(harness, (open) => open !== undefined, ctx);
					const known = await until(settings, (value) => value !== undefined && value !== null, ctx);
					if (!known?.known || known.ended) return { kind: "not", why: "the session's work ended" };
					if (installed === undefined) return { kind: "not", why: "its gate is not installed" };
					return reviewingNow(installed, known.main, withChordHost(worker.value.host, ctx));
				},
				told: async ({ by }, ctx) => {
					const open = await until(harness, (now) => now !== undefined, ctx);
					const known = await until(settings, (value) => value !== undefined && value !== null, ctx);
					if (open === undefined || !known?.known) throw invalid("args", "worktrees: the session's work ended");
					const context = withChordHost(worker.value.host, ctx);
					// What is on its way first: once it came it is among the words.
					const { submissions } = await open.durable.inspect(context);
					const waiting = submissions.filter(({ type, status }) => type === "input" && status === "queued").length;
					return taskFrom(await words.of(open.durable, conversationId(known.main), by, context), waiting);
				},
			};
		},
		{ admit: (_params, principal) => constant(principal.kind === "server" ? allow({}) : SERVER_ONLY) },
	);
	// The gate and the tools read registries (the session, the open harness): a facet's setup only contributes, so they
	// come from a host-lifetime object of its own.
	contribute(host, worktreesPlugin.id("agent"), (own) => {
		const { session, host } = own.registry(WorkerRuntime).value;
		const harness = own.registry(SessionHarness);
		const nearest = own.writable<Nearest | undefined>(undefined);
		const reviewer = reviewerOf(askHeld(session));
		// Asked as the session opens, so that its first call waits for nothing; what fails is asked again by that call.
		own.onLive(async (ctx) => {
			await reviewer(withChordHost(host, ctx)).catch(() => undefined);
		});
		const gated: Gated = {
			session,
			harness: () => harness.value,
			needed: neededBy(nearest),
			reviewer,
			asked: new Map(),
			strayed: tellStrayed(session),
		};
		installed = gated;
		const hooks = [gate(gated), ...noting(gated)];
		// Always installed: a part's own hooks go when its last thing does.
		own.contribute(HarnessPlugins, [defineExtension({ name: worktreesPlugin.id("gate"), hooks })]);
		thingHarness(own, PlaceKind, (things) => {
			const held = nearestOf(things);
			nearest.set(held && { state: held.ref.state, on: () => readNow(held.ref) });
			return {};
		});
		const locationOf: LocationOf = async (conversation, context) => harness.value?.location(conversation, context);
		switchedTools(own, WorktreesToolsKind, worktreeTools(session, locationOf, conversationKey));
		switchedTools(own, DraftToolsKind, [draftTool(session, locationOf, conversationKey)]);
		switchedTools(own, WorkersToolsKind, workerTools(session));
		switchedTools(own, ReviewToolsKind, reviewTools(session));
	});
});

const SERVER_ONLY = deny("worktrees: a session's gate answers the server only");

/** Switch `ref`'s value while the agents may read it now; `undefined`: they can't. */
function readNow(ref: HeldThing<typeof PlaceKind>["ref"]): boolean | undefined {
	return ref.state.value.kind === "live" ? withTicks(ref, "read")?.on.value : undefined;
}
