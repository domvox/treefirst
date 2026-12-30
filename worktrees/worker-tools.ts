// The orchestrator's tools, behind code mode in the namespace `domko__worktrees__workers`, the main conversation's only:
// `start`, `message`, `read` and `list`, each a call of `SessionWorkers { session }` of the calling session. The server
// decides every call; a refusal comes back as the call's error, in its words.

import {
	agentTool,
	arr,
	bool,
	described,
	int,
	invalid,
	obj,
	opt,
	type SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	Key,
	MAX_NEEDS,
	MAX_WAIT_SECONDS,
	MAX_WORKERS,
	Need,
	SessionWorkers,
	type Worker,
	WorkerState,
	WorkersToolsKind,
} from "./workers-contract.ts";

/** The namespace's line in every request. */
export const WORKERS_DESCRIPTION =
	"For a project's orchestrator only: start worker sessions, each in its own git worktree and branch, message and read them.";

/** What every tool needs, on demand. */
export const WORKERS_INSTRUCTIONS =
	"Refused unless a person made this session the project's orchestrator in its Worktree pane. `key` names a task: asked " +
	"again with it, `start` answers the same worker. Turned off and on again it is a new role: earlier workers are out of " +
	"reach, and their keys taken. Start independent tasks only: workers don't see each other's files. Where one turns out " +
	"to need another's work, also in other files, name that in `needs` of `read` before you rely on both. " +
	"Nothing merges, pushes or removes their branches: a person decides that.";

/** A worker as the tools answer it. */
const SAID = { key: str(), name: str(), session: str(), branch: str(), path: str() };
const said = ({ key, name, session, branch, path }: Worker) => ({ key, name, session, branch, path });

/** `answer`, unless it is a refusal: then the call's error. */
function granted<T extends { readonly kind: string }>(answer: T): Exclude<T, { readonly kind: "refused" }> {
	if (answer.kind === "refused")
		throw invalid("args", `worktrees: ${(answer as unknown as { readonly why: string }).why}`);
	return answer as Exclude<T, { readonly kind: "refused" }>;
}

/** The tools for session `session`'s agents (see the file's head). */
export function workerTools(session: SessionId): readonly CodeModeTool[] {
	return [
		defineTool({
			name: agentTool(WorkersToolsKind.name, "start"),
			description:
				"Starts a worker: a new session of this project in a git worktree and on a branch of its own, made before it " +
				"gets `task`. It sees only `task`, so say all it needs, and ask it to commit " +
				"and to end with an answer that says what it did: `read` gives you its last one. Answers once the task was " +
				"sent, not once it is done: `{ key, name, session, branch, path, again }` (`again`: it was started before). " +
				`After an error call it again with the same key and task. At most ${MAX_WORKERS} at once; each costs its person ` +
				"what its model costs.",
			parameters: obj({
				key: described(Key, "Your short name for the task: letters, digits, `.`, `_`, `-`."),
				name: described(str({ min: 1, max: 200 }), "The session's title, for people."),
				task: str({ min: 1, max: 50_000 }),
			}),
			structuredOutputSchema: obj({ ...SAID, again: bool() }),
			scope: "main",
			replay: "safe",
			execute: async (args, _api, context) => {
				const { worker, again } = granted(
					await chord(async (ctx) => (await ctx.get(SessionWorkers, { session })).start(args, ctx), context),
				);
				return answered({ ...said(worker), again });
			},
		}),
		defineTool({
			name: agentTool(WorkersToolsKind.name, "message"),
			description: "Sends one of your workers, by its `key`, a message; it gets it after the run under way.",
			parameters: obj({ key: Key, message: str({ min: 1, max: 50_000 }) }),
			structuredOutputSchema: obj({ sent: bool() }),
			scope: "main",
			// Run again after a restart it is the same task, and placed once by its id.
			replay: "safe",
			execute: async (args, api, context) => {
				const call = String(api.taskId);
				granted(
					await chord(
						async (ctx) => (await ctx.get(SessionWorkers, { session })).message({ ...args, call }, ctx),
						context,
					),
				);
				return answered({ sent: true });
			},
		}),
		defineTool({
			name: agentTool(WorkersToolsKind.name, "read"),
			description:
				"Reads one of your workers, by its `key`: `{ key, name, session, branch, path, state, answer, uncommitted, " +
				'commits, amiss }`: `state` "working", "idle", "failed", "needs-you" (it waits for a person), "unstarted" or ' +
				'"gone"; its newest answer; how many files it left uncommitted; its newest commits; what is wrong with its ' +
				'worktree ("": nothing). Of a "gone" one (archived or moved by a person, or its worktree replaced) nothing is read, and while its worktree is not as it was made its answer is left out. With `waitSeconds` it waits that long for a working one to end its run, ' +
				`${MAX_WAIT_SECONDS} at most: call it again to wait on. With \`needs\` it also answers \`needs: [{ key, state, ` +
				'commit, within, why }]`, whether its commit `within` contains the `commit` each of those is at now: "included", ' +
				'"uncommitted" (it does, but that one has uncommitted files), "missing" (it lacks that commit: both need an ' +
				'authorized integration and acceptance tests of the combined commit), "empty" (that one has no commit) or ' +
				'"notKnown" (`why`). It holds nothing up and permits nothing. "included" is no test result, nor is a worker\'s ' +
				"word that its tests pass. Only the owner approves a merge: read again right before they decide.",
			parameters: obj({
				key: Key,
				waitSeconds: opt(int({ min: 0, max: MAX_WAIT_SECONDS })),
				needs: opt(
					described(arr(Key, { max: MAX_NEEDS }), "The keys of your other workers whose work this one needs."),
				),
			}),
			structuredOutputSchema: obj({
				...SAID,
				state: WorkerState,
				answer: str(),
				uncommitted: int(),
				commits: str(),
				amiss: str(),
				needs: opt(arr(Need)),
			}),
			scope: "main",
			replay: "safe",
			execute: async ({ key, waitSeconds = 0, needs }, _api, context) => {
				const args = { key, waitSeconds, ...(needs === undefined ? {} : { needs }) };
				const read = granted(
					await chord(async (ctx) => (await ctx.get(SessionWorkers, { session })).read(args, ctx), context),
				);
				const { worker, state, answer, uncommitted, commits, amiss } = read;
				// No key at all unless it was asked: `undefined` is no JSON.
				const compared: { needs?: Need[] } = read.needs === undefined ? {} : { needs: read.needs };
				return answered({ ...said(worker), state, answer, uncommitted, commits, amiss, ...compared });
			},
		}),
		defineTool({
			name: agentTool(WorkersToolsKind.name, "list"),
			description:
				"Lists your workers, oldest first, and whether this session is the project's orchestrator (`why` not): " +
				"`{ orchestrator, why, repository, workers: [{ key, name, session, branch, path, started }] }`.",
			parameters: obj({}),
			structuredOutputSchema: obj({
				orchestrator: bool(),
				why: str(),
				repository: str(),
				workers: arr(obj({ ...SAID, started: bool() })),
			}),
			scope: "main",
			replay: "safe",
			execute: async (_args, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const { role, why, workers } = await (await ctx.get(SessionWorkers, { session })).list({}, ctx);
						return {
							orchestrator: role !== null,
							why,
							repository: role?.repository ?? "",
							workers: workers.map((worker) => ({ ...said(worker), started: worker.started })),
						};
					}, context),
				),
		}),
	];
}
