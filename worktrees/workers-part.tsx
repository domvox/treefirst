// The Worktree pane's part on orchestration: in a session a person started nothing with, the switch that lets its agent
// start workers (for a person who may configure the session's agents; others see it only once it is on). In a worker's
// session, who started it. The workers it started stand by themselves, further up (`WorkersList`): each a link to its
// session with its branch and whether its agent works. Nothing while it loads.

import { type Context, type SessionId, type WorkspaceId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	ValueRow,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useAgentState } from "./agent-state.ts";
import { messages } from "./messages.ts";
import { type RoleAnswer, SessionWorkers, type Worker } from "./workers-contract.ts";

const READ = ["role", "startedBy"] as const;
const READ_ROLE = ["role"] as const;
const READ_WORKERS = ["role", "workers"] as const;

/** Whether session `session` may start workers now. */
export function useLeads(session: SessionId): boolean {
	const hold = useHeld(SessionWorkers, { session }, READ_ROLE);
	return hold.kind === "ready" && hold.held.data.role.rows.length > 0;
}

/** The workers session `session` started; nothing while there is none. */
export function WorkersList({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const hold = useHeld(SessionWorkers, { session }, READ_WORKERS);
	if (hold.kind !== "ready") return null;
	const { role, workers } = hold.held.data;
	if (workers.rows.length === 0) return null;
	return (
		<div>
			<RowHeading>{t("workersHeading")}</RowHeading>
			<RowList data={{ "data-worktrees-workers": "" }}>
				{workers.rows.map((worker) => (
					<WorkerRow
						grant={role.rows[0]?.grant}
						key={worker.worker}
						to={(workspace) => links.href({ kind: "workspace", workspace: workspace as WorkspaceId })}
						worker={worker}
					/>
				))}
			</RowList>
		</div>
	);
}

/** The part for session `session`; `may`: the person may configure its agents (see the file's head). */
export function WorkersPart({ session, may }: { readonly session: SessionId; readonly may: boolean }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const hold = useHeld(SessionWorkers, { session }, READ);
	const action = useAction();
	const [answer, setAnswer] = useState<RoleAnswer>();
	const given = hold.kind === "ready" ? hold.held.data.role.rows[0] : undefined;
	const { by: giver, why: idle } = useStands(
		hold.kind === "ready" ? hold.held.plain.stands : undefined,
		given?.grant ?? "",
	);
	if (hold.kind !== "ready") return null;
	const { startedBy } = hold.held.data;
	const { setRole } = hold.held.plain;
	const to = (workspace: string) => links.href({ kind: "workspace", workspace: workspace as WorkspaceId });
	const by = startedBy.rows[0];
	if (by !== undefined)
		return (
			<div data-worktrees-worker={by.key}>
				<RowNote>{t("startedBy", by.key)}</RowNote>
				<RowList>
					<ValueRow href={to(by.orchestrator)} label={t("openOrchestrator")} />
				</RowList>
			</div>
		);
	const on = given !== undefined;
	if (!on && !may) return null;
	const flip = async (next: boolean) => {
		setAnswer(undefined);
		const done = await action.run((ctx) => setRole({ on: next }, ctx));
		if (done.kind === "done") setAnswer(done.value as RoleAnswer);
	};
	return (
		<div data-worktrees-orchestrator={on ? "on" : "off"}>
			<RowHeading>{t("roleHeading")}</RowHeading>
			<RowList>
				<SwitchRow
					checked={on}
					data={{ "data-worktrees-role": "" }}
					description={t("roleLine")}
					disabled={action.pending}
					label={t("roleLabel")}
					{...(may ? { onChange: (next: boolean) => void flip(next) } : {})}
				/>
			</RowList>
			{giver === "" ? null : <RowNote data={{ "data-worktrees-role-by": "" }}>{t("roleBy", giver)}</RowNote>}
			{idle === "" ? null : (
				<RowNote data={{ "data-worktrees-role-idle": "" }} Icon={WarningIcon}>
					{t("roleIdle", idle)}
				</RowNote>
			)}
			{answer?.kind === "refused" ? (
				<RowNote data={{ "data-worktrees-role-refused": answer.reason }} Icon={WarningIcon}>
					{t(answer.reason, answer.detail).trim()}
				</RowNote>
			) : null}
			<ErrorLine text={action.error} />
		</div>
	);
}

/** Who gave the role, in whose name and at whose cost the workers are made, and why it does nothing now. */
type Stands = { readonly by: string; readonly why: string };
const UNSAID: Stands = { by: "", why: "" };

/**
 * What `ask` says of the role given as `grant` (`""`: there is none), nothing until it did. Asked as the pane opens, for
 * each other giving of it, and when the person comes back to the page.
 */
function useStands(
	ask: ((args: Record<string, never>, ctx: Context) => Promise<Stands>) | undefined,
	grant: string,
): Stands {
	const action = useAction();
	const [said, setSaid] = useState({ of: "", stands: UNSAID });
	const [turn, setTurn] = useState(0);
	const asking = useRef<Promise<unknown>>(Promise.resolve());
	const of = ask === undefined ? "" : grant;
	const read = useEffectEvent(async (signal: AbortSignal) => {
		// One at a time: the one before, just ended, first lets go of the action.
		const answering = asking.current.then(() =>
			signal.aborted || ask === undefined ? undefined : action.run((ctx) => ask({}, withAbortSignal(signal, ctx))),
		);
		asking.current = answering;
		const answer = await answering;
		if (!signal.aborted && answer?.kind === "done") setSaid({ of, stands: answer.value });
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: `turn` asks the same anew.
	useEffect(() => {
		if (of === "") return;
		const ended = new AbortController();
		void read(ended.signal);
		return () => ended.abort();
	}, [of, turn]);
	useEffect(() => {
		const askAgain = () => setTurn((now) => now + 1);
		window.addEventListener("focus", askAgain);
		return () => window.removeEventListener("focus", askAgain);
	}, []);
	return said.of === of ? said.stands : UNSAID;
}

/**
 * One worker: its name, its branch and where its start stands, or that it is of another role than `grant`, the one now;
 * a link once it has a session.
 */
function WorkerRow({
	worker,
	grant,
	to,
}: {
	readonly worker: Worker;
	readonly grant: string | undefined;
	readonly to: (session: string) => string;
}) {
	const { t } = useMessages(messages);
	const { name, branch, session, started } = worker;
	const earlier = grant !== undefined && worker.grant !== grant;
	const waits = started ? undefined : t("workerWaiting");
	const stands =
		session === ""
			? t("workerUnmade")
			: earlier
				? t("workerEarlier")
				: (waits ?? <Doing session={session as SessionId} />);
	return (
		<ValueRow label={name} value={branch} description={stands} {...(session === "" ? {} : { href: to(session) })} />
	);
}

const DOING = { working: "workerWorking", idle: "workerIdle", failed: "workerFailed" } as const;

/** Whether the agents of worker session `session` work; nothing while that is not known. */
function Doing({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const state = useAgentState(session);
	return state === undefined ? null : <span data-worktrees-doing={state}>{t(DOING[state])}</span>;
}
