// A session's conversations as Pi's own store keeps them, in memory: entries numbered through all of them, never changed,
// and the calls its agents made. What `told.ts` reads, for the tests that say what must come of it.

import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";

type Entry = {
	readonly id: number;
	readonly in: number;
	readonly kind: string;
	readonly data?: unknown;
	readonly model?: unknown;
};
type Part = { readonly type: string; readonly text?: string };

export const PERSON = { kind: "person", person: "p-1", name: "Anna Lee" } as const;
export const OURS = { kind: "plugin", plugin: "domko.worktrees", name: "Worktrees" } as const;
export const agent = (session: string) => ({ kind: "agent", session, name: "An agent" }) as const;

export class Talks {
	/** The main conversation first, then its subagents' and branches. */
	readonly conversations: number[] = [1];
	readonly #entries: Entry[] = [];
	readonly #tasks: { readonly id: number; readonly in: number; readonly input: unknown }[] = [];
	#last = 1;

	next = (): number => ++this.#last;
	add(entry: Omit<Entry, "id">): number {
		const id = this.next();
		this.#entries.push({ id, ...entry });
		return id;
	}
	open(): number {
		const id = this.next();
		this.conversations.push(id);
		return id;
	}
	/** Words of `author` to conversation `to`, below Pi's own on who sent them; `more` parts after them. */
	say(author: object, text: string, to = 1, more: readonly Part[] = [], data: object = {}): number {
		const content = [{ type: "text", text: "<sender/>" }, { type: "text", text }, ...more];
		return this.add({ in: to, kind: INPUT_ENTRY, data: { author, ...data }, model: [{ role: "user", content }] });
	}
	/** An answer of the agent itself. */
	answers(to = 1, text = "Done."): number {
		return this.add({
			in: to,
			kind: "pi.assistant",
			model: [{ role: "assistant", content: [{ type: "text", text }] }],
		});
	}
	/** Asks people `args` in conversation `from`, by a script or, `direct`, by the model's own call; answers which call. */
	asks(args: object, from = 1, direct = false): string {
		const call = `call_${this.next()}`;
		if (direct) {
			const content = [{ type: "toolCall", id: call, name: "ask", arguments: args }];
			const assistant = this.add({ in: from, kind: "pi.assistant", model: [{ role: "assistant", content }] });
			this.#tasks.push({ id: this.next(), in: from, input: { kind: "model", assistant, callId: call } });
			return call;
		}
		this.#tasks.push({ id: this.next(), in: from, input: { kind: "model", assistant: 0, callId: call } });
		const nested = { kind: "nested", call: { id: `${call}/c1`, name: "ask", arguments: args } };
		this.#tasks.push({ id: this.next(), in: from, input: nested });
		return `${call}/c1`;
	}
	/** Pi's word that question `call` ended; with `text`, a person's answer. */
	replies(call: string, text?: string, to = 1): number {
		const data = { request: "r", toolCall: call, ...(text === undefined ? {} : { answer: { text } }) };
		return this.add({ in: to, kind: "pi.things.reply", data, model: [{ role: "user", content: `Status: ${text}` }] });
	}

	/** This as Durable, `size` rows at most at once. */
	durable(size = 3): OpenHarness["durable"] {
		const paged = (all: readonly unknown[], cursor = 0) => ({
			items: all.slice(cursor, cursor + size),
			...(cursor + size < all.length ? { next: cursor + size } : {}),
		});
		const inOrder = (all: readonly { readonly id: number }[], order?: string) =>
			[...all].sort((one, two) => (order === "ascending" ? one.id - two.id : two.id - one.id));
		const tx = {
			scanConversations: async (_query: object, _limit: number, cursor?: number) =>
				paged(
					this.conversations.map((id) => ({ id })),
					cursor,
				),
			scanTasks: async ({ conversationId }: { conversationId: number }, _limit: number, cursor?: number) =>
				paged(inOrder(this.#tasks.filter((each) => each.in === conversationId)), cursor),
			entry: async (id: number) => this.#entries.find((each) => each.id === id),
		};
		const conversation = async (id: number) =>
			this.conversations.includes(id)
				? {
						id,
						entries: async (query: { order?: string; minEntryId?: number }, _limit: number, cursor?: number) =>
							paged(
								inOrder(
									this.#entries.filter((each) => each.in === id && each.id >= (query.minEntryId ?? 0)),
									query.order,
								),
								cursor,
							),
						commit: async (act: (tx: unknown) => unknown) => act(tx),
					}
				: undefined;
		return { conversation } as never;
	}
}
