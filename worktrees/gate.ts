// The gate on every tool call of a session's agents (Durable's `beforeTool`, installed in every conversation: the main
// one, subagents, branches, and each call a code mode script makes). While the place switch in effect is on, or can't be
// read, a call that may change something runs only in a worktree git itself says is the session's own, on the machine
// the call runs on. Read at each call, never remembered: a restart, a move, a deleted tree or a lost machine shuts it.
//
// - Free: tools listed in `FREE`, which change nothing where the agents work (code mode's own calls come here each).
// - Pinned: `bash`, `write`, `edit`. The call passes with arguments that hold it to the folder just verified, since
//   Durable builds a call's environment after this hook and the session may move in between: `bash` first compares its
//   own `pwd` and stops, `write` and `edit` get the file's full path.
// - Everything else is blocked: terminals, MCP servers, plugin switches, and any tool this file has not heard of.
//
// A reviewer's session is held first, and whatever the switch says (`reviewing`): it reads, hands its verdict in, and runs
// `bash` in its checkout while git says that is still the very commit. Nothing else, subagents too.
//
// Whatever goes wrong here blocks (Durable blocks a call whose hook throws, too). It is no sandbox: a command that
// passed may still name any path (`README.md`, "What this does not protect from").

import {
	awaitWithContext,
	type Context,
	type JsonValue,
	type SessionId,
	sleep,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	inputAuthor,
	type Location,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import {
	CompactionTask,
	type ConversationId,
	chord,
	type EntryRecord,
	GenerationTask,
	type HookApi,
	type HookRegistration,
	hook,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { SessionWorktree, type Worktree } from "./contract.ts";
import { below, joinPath, parentOf } from "./names.ts";
import { worktreesPlugin } from "./plugin.ts";
import { quickLook } from "./review-checkout.ts";
import { digestOf } from "./review-subject.ts";
import { ASSIGNED } from "./review-task.ts";
import { type Held, type ReviewGateAnswer, SessionReviews } from "./reviewer-contract.ts";
import type { GateAnswer } from "./workers-contract.ts";
import { standing } from "./worktree-git.ts";

/** Tools that change nothing in the folder the agents work in, by their installed names. */
export const FREE: ReadonlySet<string> = new Set([
	"read",
	// A script reaches the machine only through tool calls, each gated by itself.
	"codemode",
	"domko__worktrees__tools__info",
	// Text on the server, for a person to send.
	"domko__worktrees__drafts__propose",
	// They write nothing here: the server starts or messages another session, which its own gate holds.
	"domko__worktrees__workers__start",
	"domko__worktrees__workers__message",
	"domko__worktrees__workers__read",
	"domko__worktrees__workers__list",
	// Nor do these: the server has another session look at a commit, or takes what it says.
	"domko__worktrees__reviews__ask",
	"domko__worktrees__reviews__submit",
	"pi__docs__tools__list",
	"pi__docs__tools__read",
	// A question to people of the session, its state, and taking it back: text in Pi. Not the rest of that namespace:
	// `ask_elevation` asks for rights, `request` for a thing. `withdraw` closes one of those, too, if still open.
	"pi__things__workspace__ask",
	"pi__things__workspace__requests",
	"pi__things__workspace__withdraw",
	// A subagent's own calls are gated as the main agent's are.
	"pi__subagents__tools__spawn",
	"pi__subagents__tools__send",
	"pi__subagents__tools__answer",
	"pi__subagents__tools__update",
	"pi__subagents__tools__list",
	"pi__subagents__tools__stop",
	"reply",
	"pi__terminals__tools__list",
	"pi__terminals__tools__read",
	"pi__terminals__tools__capture",
]);

/** Tools that run in the folder the agents work in and can be held to it. */
const PINNED: ReadonlySet<string> = new Set(["bash", "write", "edit"]);

/** Whether the switch in effect asks for a worktree; `undefined`: it can't be read now. */
export type Needed = (context: Context) => Promise<boolean | undefined>;

/** What the gate reads: the session, its open harness and the switch. */
export type Gated = {
	readonly session: SessionId;
	readonly harness: () => Pick<OpenHarness, "location" | "env" | "durable"> | undefined;
	readonly needed: Needed;
	readonly reviewer: Reviewer;
	/** What each conversation asked its model as, since this process began (`noting`). */
	readonly asked: Asked;
	/** Has the server write down why this reviewer's review is void; rejects when that is not known to be written. */
	strayed(why: string, context: Context): Promise<unknown>;
};
/** Where a conversation stood as it asked, and which model it asked: every one there was. */
export type Asked = Map<ConversationKey, { readonly places: Map<string, Location>; readonly models: Set<string> }>;

/** A model as one text: the provider someone set up here, its model, and how hard it thinks. */
const modelKey = (provider: string, model: string, thinking: string) => JSON.stringify([provider, model, thinking]);

/** What the session's reviewer role is: `null`, it has none. `anew`: asked of the server now, whatever was known. */
export type Reviewer = {
	(context: Context, anew?: boolean): Promise<Held | null>;
	/** What it was when it was last heard; `undefined`: never yet. */
	known(): Held | null | undefined;
};

/** How long a call waits to hear whether its session is a reviewer (a cold server, a reload) before it is blocked. */
const REVIEWER_MS = 15_000;

/** What the server says now of session `session` as a reviewer. */
export const askHeld =
	(session: SessionId) =>
	(context: Context): Promise<Held | null> =>
		chord(async (ctx) => (await ctx.get(SessionReviews, { session })).held({}, ctx), context);

/** Has the server write down why the review of session `session` is void (`Gated.strayed`). */
export const tellStrayed =
	(session: SessionId): Gated["strayed"] =>
	(why, context) => {
		const bound = withAbortSignal(AbortSignal.timeout(REVIEWER_MS), context);
		const telling = chord(
			async (ctx) => (await ctx.get(SessionReviews, { session })).strayed({ why: why.slice(0, 1000) }, ctx),
			bound,
		);
		return awaitWithContext(telling, bound);
	};

/**
 * Whether a session is a reviewer, asked with `ask`, `waitMs` at most: rejects when that isn't known by then, and asks anew
 * the next time. That it is none is kept, so any other session waits for it once, and not at all where it was asked as the
 * session opened (`worker.ts`): a reviewer is told nothing before the server had its gate ask anew (`reviewingNow`). That
 * it is one is asked each time, as its review ends. The store keeps which sessions were ever made as reviewers, so one whose
 * orchestrator was removed is one still, and over; should it be known no more, it is so here all the same.
 */
export function reviewerOf(ask: (context: Context) => Promise<Held | null>, waitMs = REVIEWER_MS): Reviewer {
	let known: Held | null | undefined;
	/** The question under way: whoever comes meanwhile waits for its answer, too. */
	let asking: { readonly answer: Promise<Held | null>; readonly by: Context } | undefined;
	const asked = async (context: Context): Promise<Held | null> => {
		const bound = withAbortSignal(AbortSignal.timeout(waitMs), context);
		// Bound here, too: whoever is asked may not heed it.
		const held = await awaitWithContext(ask(bound), bound);
		known = held ?? (known ? { ...known, over: true } : null);
		return known;
	};
	const reviewer = async (context: Context, anew = false) => {
		if (known === null && !anew) return null;
		while (asking !== undefined && !anew) {
			const under = asking;
			try {
				return await awaitWithContext(under.answer, context);
			} catch (error) {
				context.abortSignal?.throwIfAborted();
				if (under.by.abortSignal?.aborted !== true) throw error;
				// Who asked was stopped, which says nothing of the answer: the next one asks, for all who still wait.
			}
		}
		const mine = { answer: asked(context), by: context };
		asking = mine;
		try {
			return await mine.answer;
		} finally {
			if (asking === mine) asking = undefined;
		}
	};
	return Object.assign(reviewer, { known: () => known });
}

/** A tool call's arguments as a hook sees them. */
type Arguments = { readonly [name: string]: JsonValue };

/** How long a step waits before it is tried anew to write down that its reviewer is another one. */
const AGAIN_MS = 1_000;

/**
 * Looks at which model a conversation asks, and where it stands then: that is whose instruction files the model is sent. A
 * reviewer that is not what its review says is written down as such with the review, for good, before the request goes on:
 * one changed back later, or a process that knows nothing of it, changes nothing. While that can't be written, the
 * request waits; a stop ends it. No other session waits for anything here.
 */
export function noting(gated: Gated): readonly HookRegistration[] {
	const look = async (api: HookApi, context: Context): Promise<undefined> => {
		const key = conversationKey(api.conversationId);
		const at = await gated.harness()?.location(key, context);
		const { model, thinkingLevel } = await api.agent(context);
		const asks = model && modelKey(model.provider, model.modelId, thinkingLevel ?? "off");
		if (!gated.asked.has(key)) gated.asked.set(key, { places: new Map(), models: new Set() });
		const its = gated.asked.get(key)!;
		if (at !== undefined) its.places.set(`${at.machine}\n${at.folder}`, at);
		if (asks !== undefined) its.models.add(asks);
		while (!(await isWritten(gated, api, at, asks, context))) await sleep(AGAIN_MS, context);
		return undefined;
	};
	return [
		hook(GenerationTask, { beforeRequest: (_request, api, context) => look(api, context) }),
		// Its summary is what the model goes on from.
		hook(CompactionTask, { beforeCompact: (_compaction, api, context) => look(api, context) }),
	];
}

/** Whether a conversation that asks model `asks` at `at` is no reviewer, is as its review says, or is written down as not. */
async function isWritten(
	gated: Gated,
	api: HookApi,
	at: Location | undefined,
	asks: string | undefined,
	context: Context,
): Promise<boolean> {
	// Not heard yet: one that got no assignment goes on, and waits for no server.
	if (gated.reviewer.known() === undefined && !(await isAssigned(api, context))) return true;
	let held: Held | null;
	try {
		held = await gated.reviewer(context);
	} catch {
		context.abortSignal?.throwIfAborted();
		return false;
	}
	if (held === null || held.over) return true;
	const why =
		at !== undefined && !standsIn(held, at) ? elsewhere(held) : asks === modelOf(held) ? undefined : other(held);
	if (why === undefined) return true;
	try {
		await gated.strayed(why, context);
		return true;
	} catch {
		context.abortSignal?.throwIfAborted();
		return false;
	}
}

/** Whether a conversation's first entries have a reviewer's assignment. */
async function isAssigned(api: HookApi, context: Context): Promise<boolean> {
	const { items } = await api.entries({ order: "ascending" }, PAGE, undefined, context);
	return items.some(({ model }) =>
		model?.some((each) => each.role === "user" && JSON.stringify(each.content).includes(ASSIGNED)),
	);
}

const standsIn = (held: Held, at: Location): boolean => at.machine === held.machine && at.folder === held.folder;
const modelOf = ({ model }: Held): string | undefined =>
	model === null ? undefined : modelKey(model.provider, model.model, model.thinking);
const elsewhere = ({ folder }: Held): string => `it no longer stands in ${folder}, or stood elsewhere`;
const other = ({ model }: Held): string =>
	`another model than ${model?.model}, or the same of another provider, answers in it, or did`;

/** The gate's hook (see the file's head). */
export function gate(gated: Gated): HookRegistration {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			let held: Held | null;
			try {
				held = await gated.reviewer(context);
			} catch {
				context.abortSignal?.throwIfAborted();
				return {
					block:
						"worktrees: nothing was run: whether this session is a reviewer, which only reads, can't be told now. " +
						"Try it again in a moment.",
				};
			}
			if (held !== null) return reviewing(gated, held, call.name, call.arguments as Arguments, api, context);
			if (FREE.has(call.name)) return undefined;
			const needed = await gated.needed(context);
			if (needed === false) return undefined;
			if (needed === undefined) return blocked("the Worktrees switch of this place can't be read");
			if (!PINNED.has(call.name))
				return blocked(`${call.name} can't be held to a worktree, so it is off where one is needed`);
			const found = await verified(gated, api.conversationId, context);
			if (typeof found === "string") return blocked(found);
			const args = await pinned(call.name, call.arguments as Arguments, found, context);
			return typeof args === "string" ? blocked(args) : { arguments: args };
		},
	});
}

/**
 * What the gate says of conversation `key` now, by the checks a file change of its goes through: held to a worktree it
 * stands in, or why not. A place that asks for none holds nothing. `context`: one of the harness's (`withChordHost`).
 */
export async function heldNow(gated: Gated, key: ConversationKey, context: Context): Promise<GateAnswer> {
	const needed = await gated.needed(context);
	if (needed !== true)
		return { kind: "not", why: `the Worktrees switch there ${needed === false ? "is off" : "can't be read"}` };
	const found = await verified(gated, conversationId(key), context);
	return typeof found === "string"
		? { kind: "not", why: found.slice(0, 2000) }
		: { kind: "held", worktree: found.own.worktree };
}

/** The tools of a reviewer that pass as they are: a script's own calls come to the gate each. */
const REVIEWS: ReadonlySet<string> = new Set(["codemode", "domko__worktrees__reviews__submit"]);

/** What the gate does with a call of a reviewer's session (see the file's head). */
async function reviewing(
	gated: Gated,
	held: Held,
	name: string,
	args: Arguments,
	{ conversationId: conversation }: { readonly conversationId: ConversationId },
	context: Context,
): Promise<{ readonly block: string } | { readonly arguments: Arguments } | undefined> {
	const no = (why: string) => ({
		block:
			`worktrees: nothing was run. This session reviews one commit, and ${why}. Don't work around this: end with the ` +
			"tool domko__worktrees__reviews__submit.",
	});
	if (REVIEWS.has(name)) return undefined;
	if (name === "read") {
		if (typeof args.path !== "string") return no("the call has no path");
		// Over, it reads on wherever a person takes it.
		const stray = held.over ? undefined : await astray(gated, held, conversation, context);
		if (stray !== undefined) return no(stray);
		return /^(~|\/|file:)/.test(args.path)
			? undefined
			: { arguments: { ...args, path: joinPath(held.path, args.path) } };
	}
	if (name !== "bash") return no(`${name} is off in it: it reads, runs commands in its checkout, and submits`);
	if (typeof args.command !== "string") return no("the call has no command");
	const why = await loose(gated, held, conversation, context);
	return why === undefined ? { arguments: { ...args, command: within(args.command, held.path) } } : no(why);
}

/** Why `conversation` of reviewer `held` is not held to its checkout now; `undefined`: it is, and that is the commit. */
async function loose(
	gated: Gated,
	held: Held,
	conversation: ConversationId,
	context: Context,
): Promise<string | undefined> {
	if (held.over) return "its review is over";
	const stray = await astray(gated, held, conversation, context);
	if (stray !== undefined) return stray;
	const { harness } = gated;
	const open = harness();
	const at = await open?.location(conversationKey(conversation), context);
	const env = at && (await open?.env(at, context));
	if (env === undefined) return "its machine can't be used now";
	try {
		const look = await quickLook(env, held, context);
		if (look.kind === "intact") return undefined;
		return look.kind === "changed"
			? `its checkout is not the commit any more: ${look.detail}. That can't be put right`
			: `its checkout can't be read now: ${look.detail}`;
	} catch {
		context.abortSignal?.throwIfAborted();
		return "its checkout can't be read now";
	}
}

/** How many entries of a conversation are read at once. */
const PAGE = 200;

/**
 * How `conversation` of reviewer `held` is not what its review says: it stands elsewhere, or did as its model was asked, or
 * another model answered in it. `undefined`: it is, or its machine can't say now.
 */
async function astray(
	{ harness, asked }: Gated,
	held: Held,
	conversation: ConversationId,
	context: Context,
): Promise<string | undefined> {
	const open = harness();
	const key = conversationKey(conversation);
	const now = await open?.location(key, context);
	if (open === undefined || now === undefined) return undefined;
	const its = asked.get(key);
	for (const at of [now, ...(its?.places.values() ?? [])]) if (!standsIn(held, at)) return elsewhere(held);
	const own = modelOf(held);
	for (const each of its?.models ?? []) if (each !== own) return other(held);
	const said = await open.durable.conversation(conversation, context);
	const next = await said?.agent(context);
	if (
		next?.model !== undefined &&
		modelKey(next.model.provider, next.model.modelId, next.thinkingLevel ?? "off") !== own
	)
		return other(held);
	// Each request was looked at before it went (`noting`); this is what the answers say of it.
	type Cursor = Parameters<NonNullable<typeof said>["entries"]>[2];
	for (let cursor: Cursor, more = said !== undefined; more; more = cursor !== undefined) {
		const page = await said!.entries({}, PAGE, cursor, context);
		const messages = page.items.flatMap((entry) => entry.model ?? []);
		if (messages.some((each) => each.role === "assistant" && each.model !== held.model?.model)) return other(held);
		cursor = page.next;
	}
	return undefined;
}

/** What Pi or this plugin writes to an agent as a user's message, and nobody said: no words of a person or another agent. */
const NOBODYS: ReadonlySet<string> = new Set([
	// An agent's own notes for a fresh context, a summary, and a plugin's word that a run goes on.
	"pi.reset",
	"pi.compaction",
	"pi.user",
	// That a request was granted or an elevation ended. An answer to a question is somebody's word (`pi.things.reply`).
	"pi.things.request-status",
	"pi.things.elevation-ended",
]);

/** Whether an entry brought its agent the words of somebody else: of a person, another session's agent, or who knows. */
export function isTold(entry: Pick<EntryRecord, "kind" | "data" | "model">): boolean {
	if (entry.model?.[0]?.role !== "user") return false;
	const author = inputAuthor(entry);
	if (author === undefined) {
		if (entry.kind !== "pi.things.reply") return !NOBODYS.has(entry.kind);
		return (entry.data as { answer?: unknown } | undefined)?.answer !== undefined;
	}
	// Its own subagents work for it; and the findings of a review the reviewer knows.
	if (author.kind === "subagent" || author.kind === "conversation") return false;
	return author.kind !== "plugin" || author.plugin !== worktreesPlugin.name;
}

/**
 * What conversation `key` was told beside what session `by` is known to have told it (`ReviewGate.heard`): `texts` by their
 * digests, one for each time it was said, and `untold` more whose words nobody kept. By the words, which Pi keeps as they
 * were sent: the ids it keeps are its own.
 */
export async function heardBeside(
	open: Pick<OpenHarness, "durable">,
	key: ConversationKey,
	{ by, texts, untold }: { readonly by: SessionId; readonly texts: readonly string[]; readonly untold: number },
	context: Context,
): Promise<string[]> {
	const said = await open.durable.conversation(conversationId(key), context);
	if (said === undefined) throw new Error("worktrees: the conversation is not there");
	const left = new Map<string, number>();
	for (const text of texts) left.set(text, (left.get(text) ?? 0) + 1);
	const heard: string[] = [];
	const others: string[] = [];
	type Cursor = Parameters<typeof said.entries>[2];
	for (let cursor: Cursor, more = true; more; more = cursor !== undefined) {
		const page = await said.entries({ order: "ascending" }, PAGE, cursor, context);
		for (const entry of page.items) {
			if (!isTold(entry)) continue;
			const author = inputAuthor(entry);
			const isIts = author?.kind === "agent" && author.session === by;
			const text = isIts ? digestOf(wordsIn(entry)) : "";
			const times = left.get(text) ?? 0;
			if (times > 0) left.set(text, times - 1);
			else (isIts ? others : heard).push(String(entry.id));
		}
		cursor = page.next;
	}
	// Which of its own they were nobody can say: that there are more is what counts.
	return [...heard, ...others.slice(untold)].slice(0, HEARD_MAX);
}

/** More than are ever looked through one by one: one is enough. */
const HEARD_MAX = 100;

/** What the sender of input `entry` said, without what Pi puts around it. */
function wordsIn(entry: Pick<EntryRecord, "kind" | "data" | "model">): string {
	const [message] = entry.model ?? [];
	if (message?.role !== "user") return "";
	if (typeof message.content === "string") return message.content;
	return saidParts(message.content, entry)
		.map((part) => (part.type === "text" ? part.text : ""))
		.join("\n");
}

/** What a reviewer's gate says of its main conversation `key` now, by the checks a command of its goes through. */
export async function reviewingNow(gated: Gated, key: ConversationKey, context: Context): Promise<ReviewGateAnswer> {
	const held = await gated.reviewer(context, true);
	if (held === null) return { kind: "not", why: "it is no reviewer" };
	const stray = held.over ? undefined : await astray(gated, held, conversationId(key), context);
	if (stray !== undefined) return { kind: "changed", why: stray.slice(0, 2000) };
	const why = await loose(gated, held, conversationId(key), context);
	const { review, model, folder } = held;
	return why === undefined && model !== null
		? { kind: "held", review, model, folder }
		: { kind: "not", why: (why ?? "its run is gone").slice(0, 2000) };
}

/** `command` in checkout `path`, wherever its shell starts; then as in a worker's (`guarded`). */
const within = (command: string, path: string): string =>
	`cd ${quoted(path)} || { echo "worktrees: nothing was run: the checkout is gone" >&2; exit 97; }\n${guarded(command, path, path)}`;

/** A block, in words the agent passes on: nothing ran. */
function blocked(why: string): { readonly block: string } {
	return {
		block:
			`worktrees: nothing was run. Agents here change files only in their session's own git worktree, and ${why}. ` +
			"Don't work around this: ask a person to open this session's Worktree pane.",
	};
}

/** A folder git says is in the session's own worktree, by its real path, and the environment it was read through. */
export type Verified = { readonly env: ExecutionEnv; readonly folder: string; readonly own: Worktree };

/** Where `conversation` works now, verified on that machine; else why not. */
async function verified(
	{ session, harness }: Gated,
	conversation: ConversationId,
	context: Context,
): Promise<Verified | string> {
	const open = harness();
	const at: Location | undefined = await open?.location(conversationKey(conversation), context);
	if (open === undefined || at === undefined) return "this conversation works nowhere now";
	const env = await open.env(at, context);
	if (env === undefined) return `the machine of ${at.folder} can't be used now`;
	const own = await chord(async (ctx) => (await ctx.get(SessionWorktree, { session })).own({ at }, ctx), context);
	if (own === null) return `${at.folder} is not a worktree made for this session`;
	try {
		const real = await env.canonicalPath(env.cwd, context);
		if (!real.ok) return `${env.cwd} can't be read`;
		const why = await standing(env, real.value, own, context);
		return why ?? { env, folder: real.value, own };
	} catch {
		context.abortSignal?.throwIfAborted();
		return `${at.folder} can't be verified`;
	}
}

/** Tool `name`'s arguments held to the verified folder; else why the call can't be. */
async function pinned(
	name: string,
	args: Arguments,
	{ env, folder, own }: Verified,
	context: Context,
): Promise<Arguments | string> {
	if (name === "bash")
		return typeof args.command === "string"
			? { ...args, command: guarded(args.command, folder, own.path) }
			: "the call has no command";
	if (typeof args.path !== "string") return "the call has no path";
	const path = await placedIn(env, args.path, folder, own.path, context);
	return typeof path === "string" ? { ...args, path } : path.why;
}

/** `text` as one word of a shell. */
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * `command` after a check, in its own shell on its own machine, that it runs in `folder` and that worktree `top` is
 * still a linked one (its `.git` a file: a main checkout's is a folder). Then no git variable points elsewhere, and
 * git runs no hooks: a worktree shares them with the main checkout.
 */
export function guarded(command: string, folder: string, top: string): string {
	return [
		`if [ "$(pwd -P)" != ${quoted(folder)} ] || [ ! -f ${quoted(joinPath(top, ".git"))} ]; then ` +
			`echo "worktrees: nothing was run: this shell is in $(pwd -P), not in the session's worktree" >&2; exit 97; fi`,
		"unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR",
		"export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null",
		command,
	].join("\n");
}

/**
 * The full real path of the file `path` names from `folder`, when it lies in worktree `top` and not in its `.git`;
 * else why not. The part that is there is followed through its links; a link to nothing is refused, as a write would
 * make its target.
 */
export async function placedIn(
	env: ExecutionEnv,
	path: string,
	folder: string,
	top: string,
	context: Context,
): Promise<string | { readonly why: string }> {
	// Placed as the tool would, but from the verified folder: `~`, a `file://` URL and a full path stand for themselves.
	const full = /^(~|\/|file:)/.test(path) ? path : joinPath(folder, path);
	const placed = await env.absolutePath(full, context);
	if (!placed.ok) return { why: `${path} can't be placed` };
	let there = placed.value;
	let rest = "";
	for (;;) {
		const real = await env.canonicalPath(there, context);
		if (real.ok) {
			const target = joinPath(real.value, rest);
			const inside = below(top, target);
			if (inside === undefined) return { why: `${path} is outside ${top}` };
			if (inside === "" || inside === ".git" || inside.startsWith(".git/"))
				return { why: `${path} is git's own in ${top}` };
			return target;
		}
		if (real.error.code !== "not_found") return { why: `${path} can't be read` };
		const link = await env.fileInfo(there, context);
		if (link.ok) return { why: `${path} goes through a link to nothing` };
		if (link.error.code !== "not_found" || parentOf(there) === there) return { why: `${path} can't be read` };
		rest = joinPath(there.slice(there.lastIndexOf("/")), rest).slice(1);
		there = parentOf(there);
	}
}

/** How long a call waits for the switch to be read (a cold worker, a reload, a link coming back) before it is blocked. */
const SWITCH_MS = 15_000;

/** The nearest place switch the agents hold, as the harness gave it last. */
export type Nearest = {
	readonly state: Parameters<typeof until<{ readonly kind: string }>>[0];
	/** Its value while the agents may read it now. */
	on(): boolean | undefined;
};

/**
 * The switch nearest the session of those its agents hold, whatever order they come in: the least `depth`, which is how
 * far above the session's workspace a thing lives (an override kind: one per place, and the nearest applies).
 */
export function nearestOf<H extends { readonly depth: number }>(things: readonly H[]): H | undefined {
	return things.reduce<H | undefined>((near, each) => (near && near.depth <= each.depth ? near : each), undefined);
}

/** Reads the switch in effect: waits for one held and settled, `SWITCH_MS` at most; `undefined` when there is none. */
export function neededBy(nearest: Parameters<typeof until<Nearest | undefined>>[0], waitMs = SWITCH_MS): Needed {
	return async (context) => {
		const bound = withAbortSignal(AbortSignal.timeout(waitMs), context);
		try {
			for (;;) {
				const held = (await until(nearest, (now) => now !== undefined, bound))!;
				await until(held.state, ({ kind }) => kind !== "loading", bound);
				// Another one took effect while this one settled.
				if (nearest.value === held) return held.on();
			}
		} catch {
			context.abortSignal?.throwIfAborted();
			return undefined;
		}
	};
}
