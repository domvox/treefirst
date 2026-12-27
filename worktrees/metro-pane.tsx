// Metro's two doors, both to one map (`metro-map.tsx`): a side entry of a session view, for the place the session is in,
// and a view of a project on a page of its own.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	ErrorLine,
	NotAvailable,
	useLinks,
	useWorkspace,
	type WorkspaceViewProps,
} from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import styles from "./metro.module.css";
import { MetroMap } from "./metro-map.tsx";
import { worktreesPlugin } from "./plugin.ts";

/** The view of a project that is Metro alone. */
export const MetroView = worktreesPlugin.view("metro");

/** What both read of a workspace: where it is, and its name. */
export const METRO_INFO = ["info"] as const;

/** The side entry's sign, of the size its place gives it: two lines that meet. */
export function MetroIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			height="1em"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="2"
			viewBox="0 0 24 24"
			width="1em"
		>
			<path d="M4.5 15V6.5L12 14l7.5-7.5V15" />
			<circle cx="4.5" cy="17.5" r="2.5" />
			<circle cx="19.5" cy="17.5" r="2.5" />
		</svg>
	);
}

/** Metro beside the chat of `session`: every line of the place it is in, its own marked. */
export function MetroPaneView({ session }: SidePartProps<undefined>) {
	return (
		<div className={styles.pane} data-metro-pane="">
			<Beside session={session} />
		</div>
	);
}

function Beside({ session }: { readonly session: SessionId }) {
	const hold = useWorkspace(session, METRO_INFO);
	const links = useLinks();
	const parent = hold.kind === "ready" ? (hold.held.data.info.parent ?? undefined) : undefined;
	const above = useWorkspace(parent, METRO_INFO);
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	// Only a project has the view: a session right below Pi, say, shows its map here alone.
	const whole =
		parent !== undefined && above.kind === "ready" && above.held.data.info.kind === Project.name
			? links.href({ kind: "workspace", workspace: parent }, { kind: "view", view: MetroView })
			: undefined;
	return <MetroMap here={session} key={parent} project={parent} whole={whole} />;
}

/** Metro of a project, on the whole page. */
export function MetroWhole({ workspace, held }: WorkspaceViewProps<typeof METRO_INFO>) {
	return (
		<div className={styles.whole} data-metro-view="">
			<MetroMap key={workspace} name={held.data.info.name} project={workspace} />
		</div>
	);
}
