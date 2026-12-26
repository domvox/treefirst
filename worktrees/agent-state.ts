// What a session's agents do now, as every list of sessions says it (Pi's own `markOf`), and when the pane should read
// again because of it: how a worktree stands changes while its agent works.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";

const READ = ["activity"] as const;

/** How old what the pane read may be before a person who comes back to the page has it read again. */
const OLD_MS = 60_000;

export type AgentState = "working" | "failed" | "idle";

/** What session `session`'s agents do; `undefined`: not known. */
export function useAgentState(session: SessionId): AgentState | undefined {
	const hold = useWorkspace(session, READ);
	if (hold.kind !== "ready") return undefined;
	const { attention } = hold.held.data.activity;
	return attention === "working" || attention === "failed" ? attention : "idle";
}

/**
 * Counts up each time what was read may no longer hold: agents in `state` have just stopped working, or the person comes
 * back to the page a while after the last time.
 */
export function useReadAgain(state: AgentState | undefined): number {
	const [count, setCount] = useState(0);
	const was = useRef(state);
	const last = useRef(Date.now());
	useEffect(() => {
		// Not known for a moment, it is still what it was.
		if (state === undefined) return;
		const ended = was.current === "working" && state !== "working";
		was.current = state;
		if (!ended) return;
		last.current = Date.now();
		setCount((now) => now + 1);
	}, [state]);
	useEffect(() => {
		const back = () => {
			if (Date.now() - last.current < OLD_MS) return;
			last.current = Date.now();
			setCount((now) => now + 1);
		};
		window.addEventListener("focus", back);
		return () => window.removeEventListener("focus", back);
	}, []);
	return count;
}
