// A stand-in for a model, over HTTP as a real one is reached, for sessions whose worker is a process of its own: its
// first answer to a task commits a marker, the next ends the turn. It keeps which instruction files each request
// carried, by path and a hash of their text, so a test compares what sessions really got.

import { createHash } from "node:crypto";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** What one request carried: its instruction files in order, each `[path, hash of its text]`, and all its text. */
export type Asked = { readonly files: readonly (readonly [string, string])[]; readonly text: string };

const FILE = /<project_instructions path="([^"]+)">\n([\s\S]*?)\n<\/project_instructions>/g;

/** What `text`, a request's whole text, carries. */
export function askedIn(text: string): Asked {
	const hash = (each: string) => createHash("sha256").update(each).digest("hex");
	return { files: [...text.matchAll(FILE)].map((found) => [found[1]!, hash(found[2]!)] as const), text };
}

/**
 * Starts one, its first answer `command`, or a call of tool `name` with `args`; `dataDir` is a data directory whose `models.json` offers it to a test's server.
 */
export async function standIn(
	command = "pwd -P > marker && git add marker && git commit --quiet -m Marker",
	[name, args]: readonly [string, object] = ["bash", { command }],
) {
	const asked: Asked[] = [];
	const server = createServer(async (request, response) => {
		let body = "";
		for await (const part of request) body += part;
		const { messages, model } = JSON.parse(body);
		const textOf = (content: unknown): string =>
			typeof content === "string"
				? content
				: ((content ?? []) as { text?: string }[]).map((each) => each.text).join("\n");
		asked.push(askedIn(messages.map((each: { content: unknown }) => textOf(each.content)).join("\n")));
		const call = {
			index: 0,
			id: "call_1",
			type: "function",
			function: { name, arguments: JSON.stringify(args) },
		};
		const done = messages.at(-1).role === "tool";
		const chunk = (delta: object, finish_reason: string | null = null) =>
			`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
		response.writeHead(200, { "content-type": "text/event-stream" });
		response.write(chunk(done ? { role: "assistant", content: "Done." } : { role: "assistant", tool_calls: [call] }));
		response.end(`${chunk({}, done ? "stop" : "tool_calls")}data: [DONE]\n\n`);
	});
	await new Promise<void>((next) => server.listen(0, "127.0.0.1", next));
	const dataDir = await realpath(await mkdtemp(join(tmpdir(), "worktrees-stand-in-")));
	const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
	const models = [{ id: "stand-in", name: "Stand-in", contextWindow: 32_000, maxTokens: 2_000, input: ["text"] }];
	const providers = { standin: { baseUrl, api: "openai-completions", apiKey: "none", models } };
	await writeFile(join(dataDir, "models.json"), JSON.stringify({ providers }), { mode: 0o600 });
	return { asked, dataDir, close: () => server.close() };
}
