// Stand-ins for models of several providers, over HTTP as real ones are reached, for sessions whose worker is a process
// of its own. Each answers by a function of the test's, which gets the whole request; every request is kept as it came,
// so a test says what a model was really asked: its prompt, its tools and all.

import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { CompatibleKind } from "@earendil-works/pi-roam/v1/providers";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { within } from "@earendil-works/pi-roam/v1/testing";
import type { World } from "./world.ts";

/** One request: the model's name, its whole body, and the words of its messages, each with who said them. */
export type Asked = {
	readonly model: string;
	readonly body: string;
	readonly said: readonly { readonly role: string; readonly text: string }[];
};

/** Tool calls, each its name and arguments; words, which end the run; or a refusal of the request, which fails it. */
export type Reply = string | { readonly refused: true } | readonly (readonly [string, Record<string, unknown>])[];
export type Model = (asked: Asked) => Reply | Promise<Reply>;

/** What the newest message of `asked` says. */
export const newest = ({ said }: Asked): string => said.at(-1)?.text ?? "";
/** How often the model answered since the newest input that is no tool's result. */
export const turn = ({ said }: Asked): number =>
	said.slice(said.findLastIndex(({ role }) => role === "user") + 1).filter(({ role }) => role === "assistant").length;

const textOf = (content: unknown): string =>
	typeof content === "string"
		? content
		: ((content ?? []) as { text?: string }[]).map((each) => each.text ?? "").join("\n");

/** Starts one server for `models`, by the model's name, each a provider of its own; `dataDir` offers them to a test's. */
export async function httpModels(
	models: Readonly<Record<string, Model>>,
	/** Providers that offer a model of `models` under its very id, too: by the provider's name. */
	more: Readonly<Record<string, string>> = {},
) {
	const asked: Asked[] = [];
	let calls = 0;
	const server = createServer(async (request, response) => {
		let body = "";
		for await (const part of request) body += part;
		const { messages, model } = JSON.parse(body);
		const said = messages.map((each: { role: string; content: unknown }) => ({
			role: each.role,
			text: textOf(each.content),
		}));
		const one: Asked = { model, body, said };
		asked.push(one);
		const reply = await models[model]!(one);
		if (typeof reply !== "string" && "refused" in reply) {
			response.writeHead(400, { "content-type": "application/json" });
			response.end(JSON.stringify({ error: { message: "No such luck", type: "invalid_request_error" } }));
			return;
		}
		const chunk = (delta: object, finish_reason: string | null = null) =>
			`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
		response.writeHead(200, { "content-type": "text/event-stream" });
		if (typeof reply === "string") response.write(chunk({ role: "assistant", content: reply }));
		else {
			const tool_calls = reply.map(([name, args], index) => ({
				index,
				id: `call_${++calls}`,
				type: "function",
				function: { name, arguments: JSON.stringify(args) },
			}));
			response.write(chunk({ role: "assistant", tool_calls }));
		}
		response.end(`${chunk({}, typeof reply === "string" ? "stop" : "tool_calls")}data: [DONE]\n\n`);
	});
	await new Promise<void>((next) => server.listen(0, "127.0.0.1", next));
	const dataDir = await realpath(await mkdtemp(join(tmpdir(), "worktrees-models-")));
	const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
	const providers = Object.fromEntries(
		[...Object.keys(models).map((id) => [id, id] as const), ...Object.entries(more)].map(([name, id]) => [
			name,
			{
				baseUrl,
				api: "openai-completions",
				apiKey: "none",
				models: [{ id, name: id, contextWindow: 200_000, maxTokens: 8_000, input: ["text"] }],
			},
		]),
	);
	await writeFile(join(dataDir, "models.json"), JSON.stringify({ providers }), { mode: 0o600 });
	/** Each model as a session chooses it, once the server of `w`, started on `dataDir`, offers it. */
	const choices = async (w: World): Promise<Readonly<Record<string, ModelChoice>>> => {
		const pi: WorkspaceId = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
		return w.as(async (ctx) => {
			const list = await ctx.get(ThingsList, {
				workspace: pi,
				kind: CompatibleKind.name,
				from: "",
			});
			const all = Object.keys(models).length + Object.keys(more).length;
			const { rows } = await until(list.list, (each) => each.rows.length === all, within("the stand-ins", ctx));
			return Object.fromEntries(
				rows.map((row) => [
					row.name,
					{
						provider: idOf(CompatibleKind, row)!,
						model: more[row.name] ?? row.name,
						thinking: "off",
					} as unknown as ModelChoice,
				]),
			);
		});
	};
	return { asked, dataDir, choices, close: () => server.close() };
}
