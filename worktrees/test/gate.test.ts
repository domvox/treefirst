// The gate's parts by themselves: the check a pinned `bash` makes in its own shell (run by a real one), where a `write`
// or `edit` may go, and how the switch is read; and, on a real server, the questions agents may ask people through it.
// The rest of the gate whole, on a real server: `server.test.ts`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import {
	constant,
	BACKGROUND_CONTEXT as context,
	idOf,
	Request,
	RequestInbox,
	ThingsList,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, type ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { CompatibleKind } from "@earendil-works/pi-roam/v1/providers";
import { type ExecutionEnv, Things } from "@earendil-works/pi-roam/v1/server";
import { type TestHarness, within } from "@earendil-works/pi-roam/v1/testing";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import {
	FREE,
	type Gated,
	gate,
	guarded,
	heardBeside,
	isTold,
	nearestOf,
	neededBy,
	noting,
	placedIn,
	reviewerOf,
} from "../gate.ts";
import { digestOf } from "../review-subject.ts";
import type { Held } from "../reviewer-contract.ts";
import { orchestration, started } from "./orchestration.ts";
import { git, mainState, type Repositories, repositories } from "./repositories.ts";
import { standIn } from "./stand-in.ts";
import { assertBlocked, call, calls, type World, world } from "./world.ts";

let at: Repositories;
let env: ExecutionEnv;
/** A linked worktree whose name needs quoting. */
let tree: string;
beforeEach(async () => {
	at = await repositories();
	env = new NodeExecutionEnv({ cwd: at.shop }) as unknown as ExecutionEnv;
	tree = join(at.dir, "it's $HOME `x`");
	git(at.shop, "worktree", "add", "--quiet", "-b", "own", tree);
});
afterEach(() => at.remove());

describe("whether the session is a reviewer", () => {
	const HELD = {
		review: "r1",
		repository: "/r",
		folder: "/f",
		path: "/f/p",
		commit: "c",
		over: false,
	} as unknown as Held;
	/** Answers in turn; one that is `undefined` never comes, and heeds no bound. */
	const server = (...answers: readonly (Held | null | undefined)[]) => {
		let asked = 0;
		const ask = () => {
			const answer = answers[Math.min(asked, answers.length - 1)];
			asked += 1;
			return answer === undefined ? new Promise<never>(() => {}) : Promise.resolve(answer);
		};
		return { ask, asked: () => asked };
	};

	it("holds up a call for a bounded time, and is no `no` when it isn't known by then", async () => {
		const { ask } = server(undefined, null);
		const reviewer = reviewerOf(ask, 100);
		const from = Date.now();
		await assert.rejects(reviewer(context));
		assert.ok(Date.now() - from < 5000, "it waited no longer than told");
		assert.equal(await reviewer(context), null, "asked again, it is known");
	});

	it("is asked once of a session that is none, and each time of one that is", async () => {
		const none = server(null);
		const plain = reviewerOf(none.ask);
		for (let each = 0; each < 3; each++) assert.equal(await plain(context), null);
		assert.equal(none.asked(), 1);
		const one = server(HELD, { ...HELD, over: true });
		const reviewer = reviewerOf(one.ask);
		assert.deepEqual([(await reviewer(context))?.over, (await reviewer(context))?.over], [false, true]);
	});

	it("stays so once it was: neither silence nor a server that knows it no more lets it go", async () => {
		const { ask } = server(HELD, undefined, null);
		const reviewer = reviewerOf(ask, 100);
		await reviewer(context);
		await assert.rejects(reviewer(context));
		assert.equal((await reviewer(context))?.over, true);
		assert.equal((await reviewer(context))?.review, HELD.review);
	});

	it("is one question for all who come while it is out; one whose asker was stopped is asked by the next", async () => {
		let asked = 0;
		const answers: ((held: Held | null) => void)[] = [];
		const reviewer = reviewerOf(() => {
			asked += 1;
			return new Promise((answer) => answers.push(answer));
		}, 5000);
		const stop = new AbortController();
		const first = reviewer(withAbortSignal(stop.signal, context));
		const [second, third] = [reviewer(context), reviewer(context)];
		assert.equal(asked, 1);
		stop.abort(new Error("stopped"));
		await assert.rejects(first);
		for (let turn = 0; turn < 20 && asked < 2; turn++) await new Promise((next) => setImmediate(next));
		assert.equal(asked, 2, "one of the others asks, for both");
		answers[1]!(HELD);
		assert.deepEqual([(await second)?.review, (await third)?.review], [HELD.review, HELD.review]);
	});

	it("is heard when the server asks anew, whatever was known", async () => {
		const reviewer = reviewerOf(server(null, HELD).ask);
		assert.equal(await reviewer(context), null);
		assert.equal((await reviewer(context, true))?.review, HELD.review);
	});
});

describe("a request of a reviewer", () => {
	const model = { provider: "p", model: "m", thinking: "off" };
	const HELD = { review: "r1", machine: "here", folder: "/f", path: "/f/p", model, over: false } as unknown as Held;
	type Asks = { folder?: string; machine?: string; provider?: string; modelId?: string; thinking?: string };
	/** Asks a model as `asks`, in a process that heard `held` of the server; `tells`: whether each writing succeeds. */
	const asking = async (
		held: Held | null | undefined,
		asks: Asks,
		tells: readonly boolean[] = [true],
		first = "Hello.",
	) => {
		const reviewer = reviewerOf(async () => {
			if (held === undefined) throw new Error("no server");
			return held;
		}, 100);
		await reviewer(context).catch(() => undefined);
		const told: string[] = [];
		const { folder = "/f", machine = "here", provider = "p", modelId = "m", thinking = "off" } = asks;
		const gated = {
			harness: () => ({ location: async () => ({ machine, folder }) }),
			reviewer,
			asked: new Map(),
			strayed: async (why: string) => {
				told.push(why);
				if (tells[Math.min(told.length, tells.length) - 1] !== true) throw new Error("not written");
			},
		} as unknown as Gated;
		const api = {
			conversationId: "c",
			agent: async () => ({ model: { provider, modelId }, thinkingLevel: thinking }),
			entries: async () => ({ items: [{ model: [{ role: "user", content: first }] }] }),
		};
		const stop = new AbortController();
		const { beforeRequest } = noting(gated)[0]!.handlers as unknown as {
			beforeRequest(request: object, api: object, ctx: unknown): Promise<unknown>;
		};
		let went = false;
		const going = beforeRequest({}, api, withAbortSignal(stop.signal, context)).then(
			() => {
				went = true;
			},
			() => undefined,
		);
		return { going, told, stop, went: () => went };
	};

	it("goes on at once where all is as its review says, and in any session that is none", async () => {
		for (const [held, asks] of [
			[HELD, {}],
			[null, { folder: "/elsewhere" }],
			[{ ...HELD, over: true }, { folder: "/elsewhere" }],
			[undefined, { folder: "/elsewhere" }],
		] as const) {
			const { going, told, went } = await asking(held, asks);
			await going;
			assert.deepEqual([went(), told], [true, []]);
		}
	});

	it("goes on only once it is written down that it is another model or place, whoever's account it is", async () => {
		const others: readonly Asks[] = [
			{ folder: "/f/p" },
			{ machine: "there" },
			{ provider: "q" },
			{ modelId: "n" },
			{ thinking: "high" },
		];
		for (const asks of others) {
			const { going, told, went } = await asking(HELD, asks, [false, true]);
			await new Promise((next) => setTimeout(next, 300));
			assert.deepEqual([went(), told.length], [false, 1], JSON.stringify(asks));
			await going;
			assert.deepEqual([went(), told.length], [true, 2], JSON.stringify(asks));
		}
	});

	it("moved between its request and the call, it reads nothing from there; over, it reads on", async () => {
		const gated = (over: boolean) =>
			({
				harness: () => ({ location: async () => ({ machine: "here", folder: "/f/p" }) }),
				reviewer: reviewerOf(async () => ({ ...HELD, over })),
				asked: new Map(),
			}) as unknown as Gated;
		const read = async (over: boolean) => {
			const { beforeTool } = gate(gated(over)).handlers as unknown as {
				beforeTool(call: object, api: object, ctx: unknown): Promise<{ readonly block?: string } | undefined>;
			};
			return beforeTool({ name: "read", arguments: { path: "/f/p/readme" } }, { conversationId: "c" }, context);
		};
		assert.match((await read(false))?.block ?? "", /it no longer stands in \/f/);
		assert.equal(await read(true), undefined);
	});

	it("waits while the server can't be asked, where the conversation has an assignment; a stop ends it", async () => {
		const { going, stop, went } = await asking(undefined, {}, [true], "<sender/>\nYou review one commit. Judge it.");
		await new Promise((next) => setTimeout(next, 1500));
		assert.equal(went(), false);
		stop.abort(new Error("stopped"));
		await going;
		assert.equal(went(), false);
	});
});

describe("what an agent was told", () => {
	const AT = "s1" as SessionId;
	const input = (author: object, text = "Go on.") => ({
		kind: INPUT_ENTRY,
		data: { author },
		model: [
			{
				role: "user",
				content: [
					{ type: "text", text: "<sender/>" },
					{ type: "text", text },
				],
			},
		],
	});
	const other = (kind: string, data: object = {}) => ({ kind, data, model: [{ role: "user", content: "Words." }] });
	const its = { kind: "agent", session: AT, name: "O" };

	it("is a person's, another agent's and a plugin's word, and an answer; never its own, this plugin's or Pi's", () => {
		const told = [
			input({ kind: "person", person: "p", name: "P" }),
			input(its),
			input({ kind: "plugin", plugin: "some.hook", name: "H" }),
			other("pi.things.reply", { status: "resolved", answer: { text: "Round up." } }),
			other("somebody.elses", {}),
		];
		const not = [
			input({ kind: "plugin", plugin: "domko.worktrees", name: "W" }),
			input({ kind: "subagent", conversation: "2", name: "S", outcome: "answered" }),
			input({ kind: "conversation", conversation: "2", name: "S" }),
			other("pi.things.reply", { status: "expired" }),
			other("pi.things.request-status"),
			other("pi.user"),
			other("pi.reset"),
			other("pi.compaction"),
			{ kind: "pi.assistant", model: [{ role: "assistant", content: [] }] },
		];
		for (const [all, is] of [
			[told, true],
			[not, false],
		] as const)
			for (const each of all) assert.equal(isTold(each as never), is, JSON.stringify(each));
	});

	it("is held against what is noted by its words, as often as they were said", async () => {
		const says = (...texts: readonly string[]) => texts.map((text, at) => ({ id: at + 1, ...input(its, text) }));
		const heard = (items: readonly object[], texts: readonly string[], untold = 0) => {
			const conversation = async () => ({ entries: async () => ({ items }) });
			const what = { by: AT, texts: texts.map(digestOf), untold };
			return heardBeside({ durable: { conversation } } as never, "1" as never, what, context);
		};
		assert.deepEqual(await heard(says("Do it.", "Go on."), ["Go on.", "Do it.", "Not there yet."]), []);
		assert.deepEqual(await heard(says("Do it.", "Go on.", "Go on."), ["Do it.", "Go on."]), ["3"]);
		assert.deepEqual(await heard(says("Do it.", "While it was off."), ["Do it."], 1), []);
		assert.deepEqual(await heard(says("Do it.", "While it was off.", "And at 0.4.0."), ["Do it."], 1), ["3"]);
		const person = { id: 9, ...input({ kind: "person", person: "p", name: "P" }, "Do it.") };
		assert.deepEqual(await heard([person], ["Do it."], 1), ["9"], "the same words of another");
	});
});

describe("a pinned command", () => {
	/** Runs `command`, guarded for `folder` of `tree`, in a shell started in `cwd`. */
	const shell = (command: string, cwd: string, folder = tree, vars = {}) =>
		spawnSync("bash", ["-c", guarded(command, folder, tree)], {
			cwd,
			encoding: "utf8",
			env: { ...process.env, ...vars },
		});

	it("runs in the verified folder, with its exit code, a here-document and an open comment as written", () => {
		assert.equal(shell("pwd -P", tree).stdout.trim(), tree);
		assert.equal(shell("pwd -P", join(tree, "app"), join(tree, "app")).stdout.trim(), join(tree, "app"));
		assert.equal(shell("cat <<'X'\na $b\nX\nexit 3 # done", tree).stdout, "a $b\n");
		assert.equal(shell("exit 3", tree).status, 3);
	});

	it("runs nothing when its shell is elsewhere, or the worktree is no linked one any more", async () => {
		const moved = shell("touch marker", at.shop);
		assert.equal(moved.status, 97);
		assert.match(moved.stderr, /nothing was run: this shell is in .*shop/);
		assert.equal(existsSync(join(at.shop, "marker")), false);
		await rename(join(tree, ".git"), join(tree, "git-was"));
		assert.equal(shell("touch marker", tree).status, 97);
		await mkdir(join(tree, ".git"));
		assert.equal(shell("touch marker", tree).status, 97);
		assert.equal(existsSync(join(tree, "marker")), false);
	});

	it("runs git on the worktree whatever GIT_DIR says, and none of the shared hooks", async () => {
		const ran = join(at.dir, "hook-ran");
		const hook = join(at.shop, ".git", "hooks", "pre-commit");
		await mkdir(join(at.shop, ".git", "hooks"), { recursive: true });
		await writeFile(hook, `#!/bin/sh\ntouch '${ran}'\n`);
		await chmod(hook, 0o755);
		const done = shell("echo x > x && git add x && git commit -qm x && git branch --show-current", tree, tree, {
			GIT_DIR: join(at.shop, ".git"),
			GIT_WORK_TREE: at.shop,
		});
		assert.equal(done.stdout.trim(), "own", done.stderr);
		assert.equal(existsSync(ran), false);
		assert.equal(git(at.shop, "log", "-1", "--format=%s", "main"), "Add app/index", "main has no new commit");
	});
});

describe("where a file may be written", () => {
	const placed = (path: string, folder = tree) => placedIn(env, path, folder, tree, context);
	const why = async (path: string, folder?: string) => {
		const got = await placed(path, folder);
		return typeof got === "string" ? `allowed: ${got}` : got.why;
	};

	it("is the worktree, by the file's full real path, from the verified folder", async () => {
		assert.equal(await placed("new"), join(tree, "new"));
		assert.equal(await placed("a/b/c", join(tree, "app")), join(tree, "app", "a/b/c"));
		assert.equal(await placed("../readme", join(tree, "app")), join(tree, "readme"));
		assert.equal(await placed(join(tree, "readme")), join(tree, "readme"));
	});

	it("is not the main checkout, a home, a parent, or git's own", async () => {
		for (const path of [join(at.shop, "readme"), "../shop/readme", "../shop/new/file", "~/x", "/etc/hosts"])
			assert.match(await why(path), /is outside/, path);
		assert.match(await why(`file://${at.shop}/readme`), /is outside/);
		assert.match(await why(".git"), /git's own/);
		assert.match(await why("."), /git's own/);
		assert.match(await why(`${tree}-beside/x`), /is outside/);
	});

	it("is not behind a link that leads out, there or not", async () => {
		await symlink(at.shop, join(tree, "out"));
		await symlink(join(at.shop, "later"), join(tree, "dangling"));
		assert.match(await why("out/readme"), /is outside/);
		assert.match(await why("out/new/file"), /is outside/);
		assert.match(await why("dangling"), /link to nothing/);
		await symlink(join(tree, "app"), join(tree, "in"));
		assert.equal(await placed("in/index2"), join(tree, "app", "index2"));
	});
});

describe("the switch", () => {
	const still = (value: unknown) => constant(value as never) as never;
	const held = (on: boolean | undefined, kind = "live") => still({ state: still({ kind }), on: () => on });

	it("is what the nearest one says now; unreadable or missing is neither on nor off", async () => {
		assert.equal(await neededBy(held(true), 50)(context), true);
		assert.equal(await neededBy(held(false), 50)(context), false);
		assert.equal(await neededBy(held(undefined), 50)(context), undefined);
		assert.equal(await neededBy(held(false, "loading"), 50)(context), undefined, "never settled");
		assert.equal(await neededBy(still(undefined), 50)(context), undefined, "none held");
	});
});

it("takes the switch nearest the session, whatever order they come in", () => {
	// As Pi Roam counts: 0 in the session itself, one more for each place above it (`topology.test.ts` has it whole).
	const [pi, outer, inner] = [{ depth: 3 }, { depth: 2 }, { depth: 1 }];
	for (const things of [
		[pi, outer, inner],
		[inner, outer, pi],
		[outer, inner, pi],
	])
		assert.equal(nearestOf(things), inner);
	assert.equal(nearestOf([]), undefined);
});

it("frees no tool that runs or changes something where the agents work", () => {
	const names = [...FREE].filter((name) => /bash|write|edit|open|exec|install|switch|mcp|apply/.test(name));
	assert.deepEqual(names, []);
});

/** The namespace of Pi's tools for places and things, and the three of it that are free. */
const PLACES = "pi__things__workspace__";
const [ASK, REQUESTS, WITHDRAW] = [`${PLACES}ask`, `${PLACES}requests`, `${PLACES}withdraw`];

it("frees three tools for places and things: ask a question, read one's own, withdraw one", () => {
	assert.deepEqual([...FREE].filter((name) => name.startsWith(PLACES)).sort(), [ASK, REQUESTS, WITHDRAW]);
});

describe("a question to a person", () => {
	const QUESTION = "Which currency do prices use?";
	let w: World;
	let model: ModelChoice;
	let models: Awaited<ReturnType<typeof standIn>>;
	let main: readonly string[];
	before(async () => {
		models = await standIn("", [
			"codemode",
			{ code: `return await tools.${ASK}({ question: "${QUESTION}", why: "The task names none." });` },
		]);
		w = await world({ dataDir: models.dataDir });
		main = mainState(w.at.shop);
		const pi = await w.t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
		const provider = await w.as(async (ctx) => {
			const list = await ctx.get(ThingsList, { workspace: pi, kind: CompatibleKind.name, from: "" });
			const { rows } = await until(list.list, (each) => each.rows.length > 0, within("the stand-in", ctx));
			return idOf(CompatibleKind, rows[0]!)!;
		});
		model = { provider, model: "stand-in", thinking: "off" } as unknown as ModelChoice;
	});
	after(async () => {
		await w?.close();
		models?.close();
	});
	afterEach(() => {
		assert.deepEqual(mainState(w.at.shop), main, "the main checkout is untouched");
		assert.deepEqual(w.t.errors, []);
	});

	/** What the owner may answer now in their Inbox of session `session`'s, whatever its type. */
	const waiting = (session: string) =>
		w.as(async (ctx) => {
			const { rows } = await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 100 }, ctx);
			return rows.filter((row) => row.conversation?.session === session);
		});
	const questions = async (session: string) => (await waiting(session)).map((row) => row.description);
	/** What the script `code` of `h`'s agent returned: agents reach these tools by code mode only. */
	const script = async (h: TestHarness, code: string) => {
		const { text } = await call(h, "codemode", { code: `return JSON.stringify(await (async () => { ${code} })());` });
		assert.match(text, /\{.*\}/, text);
		return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
	};
	/** That `h`'s agents can change nothing, for `why`. */
	const held = async (h: TestHarness, why: RegExp) => {
		for (const result of await calls(h, [
			["bash", { command: "echo x > marker" }],
			["write", { path: "marker", content: "x" }],
			["edit", { path: "readme", edits: [{ oldText: "readme", newText: "x" }] }],
		]))
			assertBlocked(result, why);
	};

	it("of an orchestrator's worker reaches the one who may answer, and the answer the worker", async () => {
		const o = orchestration(() => w);
		const h = await o.orchestrator(await o.project("Asks", model));
		const { session } = started(await o.start(h, "a"));
		await o.read(h, "a");
		const [asked] = await waiting(session);
		assert.deepEqual([asked?.description, asked?.why], [QUESTION, "The task names none."]);
		const answer = "Zloty, in grosze";
		assert.equal(
			models.asked.some(({ text }) => text.includes(answer)),
			false,
		);
		await w.as(async (ctx) =>
			(await ctx.get(Request, { request: asked!.request })).answer!({ answer: { text: answer } }, ctx),
		);
		const told = () => models.asked.some(({ text }) => text.includes(answer) && text.includes(asked!.request));
		for (let tries = 0; tries < 400 && !told(); tries++) await new Promise((next) => setTimeout(next, 50));
		assert.ok(told(), "the worker's model got the answer to that question");
	});

	it("is asked, read and withdrawn without a worktree, where still nothing can be written", async () => {
		const h = await w.session();
		const { request } = await script(h, `return await tools.${ASK}({ question: "${QUESTION}" });`);
		assert.deepEqual(await questions(h.session), [QUESTION]);
		const { rows } = await script(h, `return await tools.${REQUESTS}({});`);
		assert.deepEqual(
			rows.map((row: { request: string; status: string }) => [row.request, row.status]),
			[[request, "open"]],
		);
		const withdrawn = await script(h, `return await tools.${WITHDRAW}({ request: "${request}" });`);
		assert.deepEqual(withdrawn, { request, status: "closed" });
		assert.deepEqual(await questions(h.session), []);
		await held(h, /is not a worktree made for this session/);
	});

	/** That other tools of the namespace, called as they would work, are blocked for `why` (`NAME`: the tool's). */
	const othersBlocked = async (h: TestHarness, why: string) => {
		const at = { workspace: h.session };
		const args: Record<string, object> = {
			ask_elevation: { ...at, why: "To change more." },
			drop_elevation: at,
			request: { kind: CompatibleKind.name, why: "To use another model." },
			request_schema: { kind: CompatibleKind.name },
			set_role: { ...at, party: { kind: "person", person: w.owner.person }, role: "viewer" },
			make_group: { name: "Ours" },
			rename: { name: "Renamed" },
			move: { ...at, to: h.session },
			archive: at,
			remove: at,
			things: {},
			workspaces: {},
		};
		const said = await script(
			h,
			`const said = ([name, args]) => tools["${PLACES}" + name](args).then(() => "RAN", (error) => String(error));
return Object.fromEntries(await Promise.all(Object.entries(${JSON.stringify(args)}).map(async (each) => [each[0], await said(each)])));`,
		);
		for (const name of Object.keys(args))
			assert.match(said[name], new RegExp(`nothing was run.*${why.replace("NAME", PLACES + name)}`), name);
	};

	it("is all that is free of its namespace: asking for rights or a thing, making and changing are blocked", async () => {
		const h = await w.session();
		await othersBlocked(h, "NAME can't be held to a worktree");
		assert.deepEqual(await waiting(h.session), [], "no one was asked for anything");
	});

	it("is asked where the switch is disabled too, and all else that was blocked there stays blocked", async () => {
		const h = await w.session();
		await w.moveTo(await w.project("Disabled", { on: undefined }), h);
		await script(h, `return await tools.${ASK}({ question: "${QUESTION}" });`);
		assert.deepEqual(await questions(h.session), [QUESTION]);
		await held(h, /switch of this place can't be read/);
		await othersBlocked(h, "switch of this place can't be read");
	});
});
