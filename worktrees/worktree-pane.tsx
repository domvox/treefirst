// The Worktree pane, a side entry of a session view: at its very top what of the reviews waits for a person, while
// something does; the worktree the session works in (branch, what it was made from,
// folder, and why the base is a local branch when origin could not be read), or that it has none; and then, for a person
// who may configure the session's agents, making one or attaching an existing branch. Of a worktree git no longer has as
// it was made (gone from disk, say) it says what is wrong, and offers both again. Under them the branch's pull request
// (`pull-request-part.tsx`), the other open worktrees that change the same files (`overlap-part.tsx`), the record to
// go on from (`resume-part.tsx`), the session as its project's orchestrator, or as a worker (`workers-part.tsx`), its reviews (`reviewer-part.tsx`), and the
// repository's worktrees, to remove one (`removal-part.tsx`).

import { Button } from "@earendil-works/elanor-react";
import { type Context, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	ErrorLine,
	InputRow,
	NotAvailable,
	RowHeading,
	RowList,
	RowNote,
	useAction,
	useMessages,
	ValueRow,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type AgentState, useAgentState, useReadAgain } from "./agent-state.ts";
import type { MakeAnswer, Worktree } from "./contract.ts";
import { messages, refusalWords } from "./messages.ts";
import { OverlapPart } from "./overlap-part.tsx";
import { PullRequestPart, useUnsent } from "./pull-request-part.tsx";
import { RemovalPart } from "./removal-part.tsx";
import { ResumePart } from "./resume-part.tsx";
import { ReviewerPart } from "./reviewer-part.tsx";
import { useSessionWorktree } from "./use-session-worktree.ts";
import { useLeads, WorkersList, WorkersPart } from "./workers-part.tsx";
import styles from "./worktrees.module.css";

/** The pane of session `session` (its worktree is the main conversation's, whichever the view is bound to). */
export function WorktreePaneView({ session }: SidePartProps<undefined>) {
	return <SessionWorktreePane key={session} session={session} />;
}

/** The forms read nothing of the session's agent thing: only whether the person may configure it. */
const NOTHING = [] as const;

/** Session `session`'s worktree, or the ways to one (see the file's head). */
export function SessionWorktreePane({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const { hold, placed, at, current } = useSessionWorktree(session);
	const agent = useSessionAgent(session, NOTHING);
	const state = useAgentState(session);
	const again = useReadAgain(state);
	const leads = useLeads(session);
	const unsent = useUnsent();
	const [top, setTop] = useState<HTMLElement | null>(null);
	const [amiss, askAgain] = useAmiss(hold.kind === "ready" ? hold.held.plain.amiss : undefined, current, at);
	switch (hold.kind) {
		case "loading":
			return <RowNote>{t("loading")}</RowNote>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			break;
	}
	if (!placed) return <RowNote>{t("loading")}</RowNote>;
	const { create, attach } = hold.held.plain;
	const may = agent.kind === "ready" && agent.held.can.configure !== undefined;
	return (
		<div className={styles.pane} data-worktrees-pane="">
			<div className={styles.top} data-worktrees-top="" ref={setTop} />
			{current === undefined ? (
				<RowNote data={{ "data-worktrees-none": "" }} Icon={WarningIcon}>
					{t(leads ? "noneLeads" : "none")}
				</RowNote>
			) : (
				<Current state={state} worktree={current} />
			)}
			<WorkersList session={session} />
			{current !== undefined && amiss !== "" ? (
				<RowNote data={{ "data-worktrees-amiss": "" }} Icon={WarningIcon}>
					{t("amiss", amiss)}
				</RowNote>
			) : null}
			{may && (current === undefined || amiss !== "") ? (
				<Ways answered={askAgain} attach={attach} create={create} quiet={leads} />
			) : null}
			{may && current !== undefined && amiss === "" ? (
				<PullRequestPart
					again={again}
					key={current.worktree}
					session={session}
					unsent={unsent}
					worktree={current.worktree}
				/>
			) : null}
			{may && current !== undefined && amiss === "" ? (
				<OverlapPart again={again} key={`overlap ${current.worktree}`} session={session} />
			) : null}
			{may && current !== undefined ? (
				<ResumePart again={again} amiss={amiss !== ""} key={`resume ${current.worktree}`} session={session} />
			) : null}
			<WorkersPart may={may} session={session} />
			<ReviewerPart again={again} may={may} session={session} top={top} />
			{may ? <RemovalPart onRemoved={askAgain} session={session} /> : null}
			<RowNote>{t("keepNote")}</RowNote>
		</div>
	);
}

/**
 * What `ask` says is wrong with `worktree` at `at` (`""`: nothing, or not said yet), and a way to ask again. Asked as the
 * pane opens, for each other worktree or folder, and when the person comes back to the page: they may have put it right.
 */
function useAmiss(
	ask: ((args: { readonly at: Location }, ctx: Context) => Promise<string>) | undefined,
	worktree: Worktree | undefined,
	at: Location | null,
): readonly [string, () => void] {
	const action = useAction();
	const [said, setSaid] = useState({ of: "", amiss: "" });
	const [turn, setTurn] = useState(0);
	const asking = useRef<Promise<unknown>>(Promise.resolve());
	const askAgain = () => setTurn((now) => now + 1);
	const of = ask === undefined || worktree === undefined || at === null ? "" : `${worktree.worktree}\n${at.folder}`;
	const read = useEffectEvent(async (signal: AbortSignal) => {
		if (ask === undefined || at === null) return;
		// One at a time: the one before, just ended, first lets go of the action.
		const before = asking.current;
		const answering = before.then(() =>
			signal.aborted ? undefined : action.run((ctx) => ask({ at }, withAbortSignal(signal, ctx))),
		);
		asking.current = answering;
		const answer = await answering;
		if (signal.aborted || answer === undefined || answer.kind === "busy") return;
		setSaid({ of, amiss: answer.kind === "done" ? answer.value : answer.error });
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: `of` is what is asked about, `turn` each time anew.
	useEffect(() => {
		if (of === "") return;
		const ended = new AbortController();
		void read(ended.signal);
		return () => ended.abort();
	}, [of, turn]);
	useEffect(() => {
		window.addEventListener("focus", askAgain);
		return () => window.removeEventListener("focus", askAgain);
	});
	return [said.of === of ? said.amiss : "", askAgain];
}

const STATES = { working: "agentWorking", idle: "agentIdle", failed: "agentFailed" } as const;

/** The worktree the session works in, and whether its agents work (`state`). */
function Current({ worktree, state }: { readonly worktree: Worktree; readonly state: AgentState | undefined }) {
	const { t } = useMessages(messages);
	const { branch, base, path, note } = worktree;
	return (
		<>
			<RowList data={{ "data-worktrees-current": worktree.worktree }}>
				{state === undefined ? null : (
					<ValueRow data={{ "data-worktrees-agent": state }} label={t("agent")} value={t(STATES[state])} />
				)}
				<ValueRow
					label={t("branch")}
					value={<span className={styles.whole}>{base === "" ? branch : `${branch} ${t("from", base)}`}</span>}
				/>
				{/* Its last two parts say which one it is; all of it is in the list to clean up, too. */}
				<ValueRow
					label={t("folder")}
					value={
						<span className={`${styles.path} ${styles.whole}`} title={path}>
							{path.split("/").slice(-2).join("/")}
						</span>
					}
				/>
			</RowList>
			{note === "" ? null : (
				<RowNote data={{ "data-worktrees-note": "" }} Icon={WarningIcon}>
					{t("localBase", base, note)}
				</RowNote>
			)}
		</>
	);
}

/** Making a worktree, or attaching an existing branch: one at a time, what was refused under both; then `answered`. */
function Ways({
	answered,
	create,
	attach,
	quiet,
}: {
	readonly answered: () => void;
	/** Whether the session does without one: neither way is what is asked for next. */
	readonly quiet: boolean;
	readonly create: (args: Record<string, never>, ctx: Context) => Promise<MakeAnswer>;
	readonly attach: (args: { readonly ref: string }, ctx: Context) => Promise<MakeAnswer>;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [ref, setRef] = useState("");
	const [answer, setAnswer] = useState<MakeAnswer>();
	const go = async (make: (ctx: Context) => Promise<MakeAnswer>) => {
		setAnswer(undefined);
		const result = await action.run(make);
		if (result.kind === "done") setAnswer(result.value as MakeAnswer);
		answered();
	};
	const named = ref.trim();
	const goAttach = () => {
		if (named !== "") void go((ctx) => attach({ ref: named }, ctx));
	};
	return (
		<div>
			<RowHeading>{t("createHeading")}</RowHeading>
			<RowNote>{t("createNote")}</RowNote>
			<Button
				data-worktrees-create=""
				density="compact"
				hierarchy={quiet ? "secondary" : "primary"}
				onClick={() => void go((ctx) => create({}, ctx))}
				pending={action.pending}
			>
				{t("create")}
			</Button>
			<RowHeading>{t("attachHeading")}</RowHeading>
			<RowNote>{t("attachNote")}</RowNote>
			<RowList>
				<InputRow
					data={{ "data-worktrees-ref": "" }}
					end={
						<Button
							data-worktrees-attach=""
							density="compact"
							disabled={named === ""}
							hierarchy="secondary"
							onClick={goAttach}
							pending={action.pending}
						>
							{t("attach")}
						</Button>
					}
					label={t("branch")}
					onChange={setRef}
					onSubmit={goAttach}
					placeholder={t("attachPlaceholder")}
					value={ref}
				/>
			</RowList>
			{answer?.kind === "refused" ? (
				<RowNote data={{ "data-worktrees-refused": answer.reason }} Icon={WarningIcon}>
					{refusalWords(t, answer)}
				</RowNote>
			) : null}
			<ErrorLine text={action.error} />
		</div>
	);
}
