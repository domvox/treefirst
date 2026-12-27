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
// Whatever goes wrong here blocks (Durable blocks a call whose hook throws, too). It is no sandbox: a command that
// passed may still name any path (`README.md`, "What this does not protect from").

import { type Context, type JsonValue, type SessionId, until, withAbortSignal } from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	type Location,
} from "@earendil-works/pi-roam/v1/harness";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { type ConversationId, chord, type HookRegistration, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { SessionWorktree, type Worktree } from "./contract.ts";
import { below, joinPath, parentOf } from "./names.ts";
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
	readonly harness: () => Pick<OpenHarness, "location" | "env"> | undefined;
	readonly needed: Needed;
};

/** A tool call's arguments as a hook sees them. */
type Arguments = { readonly [name: string]: JsonValue };

/** The gate's hook (see the file's head). */
export function gate(gated: Gated): HookRegistration {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			if (FREE.has(call.name)) return undefined;
			const needed = await gated.needed(context);
			if (needed === false) return undefined;
			if (needed === undefined) return blocked("the Worktrees switch of this place can't be read");
			if (!PINNED.has(call.name))
				return blocked(`${call.name} can't be held to a worktree, so it is off where one is needed`);
			const found = await verified(gated, api.conversationId, context);
			if (typeof found === "string") return blocked(found);
			const held = await pinned(call.name, call.arguments as Arguments, found, context);
			return typeof held === "string" ? blocked(held) : { arguments: held };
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
