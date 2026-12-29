// What a session was told, read from its own conversations on its worker process: every word that reached it from outside,
// whoever said it and whichever version of this plugin ran then. That is a worker's task, and what a review of it is held
// to. Pi keeps every entry as it was written, also behind a compaction, so nothing has to be noted beside it.
//
// All conversations of the session count: a subagent that asked a person works on the answer as the main one does, and a
// branch a person talks to changes the same worktree. Entries are numbered through all of them in the order they came.

import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import { inputAuthor, inputChat } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationId, EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { worktreesPlugin } from "./plugin.ts";
import type { Told } from "./reviewer-contract.ts";

/** How many rows are read at once. */
const PAGE = 200;

/** A word as it is found; `whole`: nothing of it lacks. */
export type Word = Told & { readonly id: number; readonly whole: boolean };

/** What Pi or a plugin writes to an agent as a user's message and nobody said: notes, summaries, a request's end. */
const NOBODYS: ReadonlySet<string> = new Set([
	"pi.reset",
	"pi.compaction",
	"pi.user",
	"pi.things.request-status",
	"pi.things.elevation-ended",
]);

/** A person's answer to a question of the agent, as Pi hands it to the conversation that asked. */
const REPLY = "pi.things.reply";

type Durable = OpenHarness["durable"];
type Talk = NonNullable<Awaited<ReturnType<Durable["conversation"]>>>;
type Entry = Pick<EntryRecord, "id" | "kind" | "data" | "model">;

/** What the words of a session are once read: an entry never changes, so each is read once in a process. */
export class Words {
	readonly #words = new Map<number, Word & { readonly session: string }>();
	/** The newest entry read of each conversation. */
	readonly #read = new Map<ConversationId, EntryRecord["id"]>();

	/** Every word said to the session of `durable`, oldest first; `by`: whose agent is its orchestrator. */
	async of(durable: Durable, main: ConversationId, by: SessionId, context: Context): Promise<readonly Word[]> {
		const said = await durable.conversation(main, context);
		if (said === undefined) throw new Error("worktrees: the conversation is not there");
		type Cursor = Awaited<ReturnType<Talk["entries"]>>["next"];
		const all: ConversationId[] = [];
		await said.commit(async (tx) => {
			for (let cursor: Cursor, more = true; more; more = cursor !== undefined) {
				const page = await tx.scanConversations({}, PAGE, cursor);
				all.push(...page.items.map(({ id }) => id));
				cursor = page.next;
			}
		}, context);
		for (const id of all) {
			const talk = await durable.conversation(id, context);
			if (talk === undefined) throw new Error("worktrees: a conversation is not there");
			const from = this.#read.get(id);
			const query = { order: "ascending", ...(from === undefined ? {} : { minEntryId: from }) } as const;
			for (let cursor: Cursor, more = true; more; more = cursor !== undefined) {
				const page = await talk.entries(query, PAGE, cursor, context);
				for (const entry of page.items) {
					// A branch has its parent's, too.
					if (!this.#words.has(Number(entry.id))) await this.#take(talk, entry, context);
					this.#read.set(id, entry.id);
				}
				cursor = page.next;
			}
		}
		return [...this.#words.values()]
			.sort((one, two) => one.id - two.id)
			.map(({ session, ...word }) => (session !== "" && session === by ? { ...word, from: "orchestrator" } : word));
	}

	async #take(talk: Talk, entry: Entry, context: Context): Promise<void> {
		const word = wordIn(entry);
		if (word === undefined) return;
		const { toolCall } = (entry.data ?? {}) as { readonly toolCall?: unknown };
		const question = word.from === "answer" ? await questionOf(talk, toolCall, entry.id, context) : "";
		// An answer to nobody knows what says nothing.
		const whole = word.whole && (word.from !== "answer" || question !== "");
		this.#words.set(word.id, { ...word, question, whole });
	}
}

/** What entry `entry` brought its agent of somebody else; `undefined`: nothing. `session`: whose agent said it. */
export function wordIn(entry: Entry): (Word & { readonly session: string }) | undefined {
	const [message] = entry.model ?? [];
	if (message?.role !== "user" || NOBODYS.has(entry.kind)) return undefined;
	const word = { id: Number(entry.id), question: "", session: "" };
	if (entry.kind === REPLY) {
		const { answer } = (entry.data ?? {}) as { readonly answer?: { readonly text?: unknown } };
		return typeof answer?.text === "string" ? { ...word, from: "answer", text: answer.text, whole: true } : undefined;
	}
	const author = inputAuthor(entry);
	// Its own subagents work for it, and the findings of a review the reviewer knows.
	if (author?.kind === "subagent" || author?.kind === "conversation") return undefined;
	if (author?.kind === "plugin" && author.plugin === worktreesPlugin.name) return undefined;
	const { content } = message;
	// Pi's word on who sent it comes first, and what people said to each other next: that has their names.
	const isTalk = inputChat(entry) !== undefined;
	const parts =
		typeof content === "string"
			? [{ type: "text" as const, text: content }]
			: content.slice(author === undefined ? 0 : isTalk ? 2 : 1);
	return {
		...word,
		session: author?.kind === "agent" ? author.session : "",
		from: author === undefined ? "other" : author.kind,
		text: parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n"),
		whole: !isTalk && parts.every(({ type }) => type === "text"),
	};
}

/** The question that call `toolCall` of conversation `talk` asked before entry `before`, with what it offered; `""`: not known. */
async function questionOf(talk: Talk, toolCall: unknown, before: number, context: Context): Promise<string> {
	const args = await talk.commit(async (tx) => {
		type Cursor = Awaited<ReturnType<Talk["entries"]>>["next"];
		const query = { conversationId: talk.id, kind: "pi.tool", order: "descending" } as const;
		for (let cursor: Cursor, more = true; more; more = cursor !== undefined) {
			const page = await tx.scanTasks(query, PAGE, cursor);
			for (const { id, input } of page.items) {
				const its = input as {
					readonly callId?: string;
					readonly assistant?: EntryRecord["id"];
					readonly call?: { readonly id: string; readonly arguments: unknown };
				};
				if (Number(id) > Number(before)) continue;
				// A script's call has its arguments; a direct one's are in the message that made it.
				if (its.call?.id === toolCall) return its.call?.arguments;
				if (its.callId !== toolCall || its.assistant === undefined) continue;
				const message = (await tx.entry(its.assistant))?.model?.[0];
				if (message?.role !== "assistant") continue;
				for (const part of message.content)
					if (part.type === "toolCall" && part.id === toolCall) return part.arguments;
			}
			cursor = page.next;
		}
		return undefined;
	}, context);
	const { question, why, choices } = (args ?? {}) as Readonly<Record<string, unknown>>;
	if (typeof question !== "string") return "";
	const offered = Array.isArray(choices) ? `Choices: ${choices.join(" / ")}` : "";
	return [question, typeof why === "string" && why !== "" ? `Why: ${why}` : "", offered]
		.filter((each) => each !== "")
		.join("\n");
}

/** Whether the assignment that has `path` in it came to conversation `talk` before its newest answer: that one judges it. */
export async function isAssigned(talk: Talk, path: string, context: Context): Promise<boolean> {
	type Cursor = Awaited<ReturnType<Talk["entries"]>>["next"];
	let isAnswered = false;
	for (let cursor: Cursor, more = true; more; more = cursor !== undefined) {
		const page = await talk.entries({}, PAGE, cursor, context);
		for (const entry of page.items) {
			if (entry.model?.[0]?.role === "assistant") isAnswered = true;
			else if (isAssignment(entry, path)) return isAnswered;
		}
		cursor = page.next;
	}
	return false;
}

/** Whether `entry` is this plugin's assignment for the checkout at `path`, whatever anybody else wrote of it. */
export function isAssignment(entry: Entry, path: string): boolean {
	const author = inputAuthor(entry);
	if (author?.kind !== "plugin" || author.plugin !== worktreesPlugin.name) return false;
	return JSON.stringify(entry.model).includes(JSON.stringify(`Checkout: ${path} (`).slice(1, -1));
}
