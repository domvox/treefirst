// The Worktrees plugin's web facet: the place switch's Settings part, the Worktree pane as a side entry of a session view, its chip in a session's header and in a session's composer footer
// (the coding app's own session screen draws no header items), Metro as a side entry and as a view of a project, the tools kinds' Settings parts and make forms, and the
// plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { CallSplitIcon, CheckRow, thingPage, workspaceView } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { composerPart, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { PlaceKind, TOOL_SWITCHES, WorktreesToolsKind } from "./contract.ts";
import { MetroPane, WorktreePane } from "./contract.web.ts";
import { DRAFT_SWITCHES, DraftToolsKind } from "./lifecycle-contract.ts";
import { messages } from "./messages.ts";
import { metroPl } from "./metro-messages.ts";
import { METRO_INFO, MetroIcon, MetroPaneView, MetroView, MetroWhole } from "./metro-pane.tsx";
import { PlaceSettings } from "./place-settings.tsx";
import { worktreesPlugin } from "./plugin.ts";
import { REVIEW_SWITCHES, ReviewToolsKind } from "./reviewer-contract.ts";
import { WORKER_SWITCHES, WorkersToolsKind } from "./workers-contract.ts";
import { ComposerChip, HeaderChip } from "./worktree-chip.tsx";
import { WorktreePaneView } from "./worktree-pane.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, PlaceKind, {
		title: messages.message("kindTitle"),
		icon: CallSplitIcon,
		views: [],
		configuration: true,
		settings: { component: PlaceSettings },
		hiddenLine: messages.message("hiddenLine"),
	});
	self.contribute(SessionParts, [
		sidePart({
			token: WorktreePane,
			title: messages.message("paneTitle"),
			icon: CallSplitIcon,
			component: WorktreePaneView,
		}),
		{ slot: "header", part: worktreesPlugin.id("chip"), component: HeaderChip },
		sidePart({
			token: MetroPane,
			title: messages.message("metroTitle"),
			icon: MetroIcon,
			component: MetroPaneView,
		}),
	]);
	workspaceView(self, {
		id: MetroView,
		title: messages.message("metroTitle"),
		component: MetroWhole,
		read: METRO_INFO,
		kinds: [Project],
	});
	composerPart(self, { slot: "footer", part: worktreesPlugin.id("composer-chip"), component: ComposerChip });
	switchesPage(self, WorktreesToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: CallSplitIcon,
		switches: TOOL_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			info: { label: messages.message("toolInfo") },
		},
	});
	switchesPage(self, DraftToolsKind, {
		makeRow: CheckRow,
		title: messages.message("draftsTitle"),
		icon: CallSplitIcon,
		switches: DRAFT_SWITCHES,
		note: messages.message("draftsNote"),
		hiddenLine: messages.message("draftsHidden"),
		labels: { propose: { label: messages.message("toolPropose") } },
	});
	switchesPage(self, WorkersToolsKind, {
		makeRow: CheckRow,
		title: messages.message("workersTitle"),
		icon: CallSplitIcon,
		switches: WORKER_SWITCHES,
		note: messages.message("workersNote"),
		hiddenLine: messages.message("workersHidden"),
		labels: {
			start: { label: messages.message("toolStart") },
			message: { label: messages.message("toolMessage") },
			read: { label: messages.message("toolRead") },
			list: { label: messages.message("toolList") },
		},
	});
	switchesPage(self, ReviewToolsKind, {
		makeRow: CheckRow,
		title: messages.message("reviewsTitle"),
		icon: CallSplitIcon,
		switches: REVIEW_SWITCHES,
		note: messages.message("reviewsNote"),
		hiddenLine: messages.message("reviewsHidden"),
		labels: {
			ask: { label: messages.message("toolAsk") },
			submit: { label: messages.message("toolSubmit") },
		},
	});
	self.contribute(Translations, [...messages.translations, metroPl]);
});
