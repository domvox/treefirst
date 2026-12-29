// What a person or an agent changes while a review starts or runs: the model that was picked, the reviewer's own model or
// place, the order of messages, the worker itself. Whatever it is, an approval names the model that judged and what it was
// given, and no run keeps a place for good. At the end sessions that were removed while this plugin did not run. Each
// moment is made to happen. A file of its own: its server ends with it.

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import {
	type Ctx,
	callerKeyOf,
	BACKGROUND_CONTEXT as context,
	epochNow,
	type PiRoamPrincipal,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { TestHarness } from "@earendil-works/pi-roam/v1/testing";
import { ResumeStore } from "../resume.ts";
import { MAX_AT_ONCE, ReviewGate, RUN_MINUTES, SessionReviews } from "../reviewer-contract.ts";
import { ReviewsStore } from "../reviews-store.ts";
import { isWorking, moveSession } from "../session.ts";
import { WorktreeStore } from "../store.ts";
import { WorkersStore } from "../workers-store.ts";
import { amid, withGit } from "./between.ts";
import { git, mainState } from "./repositories.ts";
import {
	approves,
	bash,
	eventually,
	finds,
	type Given,
	later,
	type R,
	reviewing,
	submit,
	UNASSIGNED,
} from "./reviewing.ts";

const PATH = process.env.PATH;
let r: R;
let main: readonly string[];
before(async () => {
	r = await reviewing();
	main = mainState(r.w.at.shop);
	const bin = join(r.w.at.dir, "bin");
	await mkdir(bin);
	process.env.PATH = `${bin}:${PATH}`;
});
after(async () => {
	process.env.PATH = PATH;
	await r?.close();
});
afterEach(() => {
	assert.deepEqual(mainState(r.w.at.shop), main, "the main checkout is untouched");
	assert.deepEqual(r.w.t.errors, []);
});

const kind = async (answer: Promise<{ readonly kind: string }>) => (await answer).kind;
/** Which models were asked as the reviewer of `key` since request `from`: another case's may still be at its last words. */
const askedSince = (from: number, key: string) => [
	...new Set(
		r.models.asked
			.slice(from)
			.flatMap(({ model, body }) => (model !== "worker" && body.includes(`Do ${key}.`) ? [model] : [])),
	),
];
const endings = async (h: TestHarness) => (await r.lines(h)).map(({ state, why }) => [state, why]);
/** Gives session `session`'s agents `model`, as a person's pick in its menu does. */
const pick = (session: string, model: ModelChoice) =>
	r.w.t.host.root(async (ctx) => {
		const caller = { kind: "agent", session: session as SessionId } as const;
		const access = await ctx.get(SessionAccess, { session: caller.session, callerKey: callerKeyOf(caller) });
		const thing = access.answer.value!.agentThing;
		const agent = withTicks(await ctx.get(AgentKind.contract, { workspace: caller.session, thing }), "configure")!;
		await agent.setModel({ conversation: (await until(agent.main, (key) => key !== null, ctx))!, model }, ctx);
	}, context);
const move = (session: string, folder: string) =>
	moveSession(r.w.t.host, session as SessionId, { machine: r.w.machine, folder } as Location, context);
const archive = (session: string, place: { readonly workspace: WorkspaceId }) =>
	r.w.as(async (ctx) => {
		const held = withTicks(await ctx.get(Workspace, { workspace: place.workspace }), "move")!;
		await held.archiveWorkspace({ workspace: session as unknown as WorkspaceId, archived: true }, ctx);
	});

describe("another model, picked while a review starts", () => {
	it("before its row is written: nothing starts, is counted or goes to the one before; the next `ask` takes the new one", async () => {
		const { h } = await r.orchestrator("Picked early");
		await r.worked(h, "picked");
		const from = r.models.asked.length;
		// Right before git says what the worker changed: the last it is asked before the row.
		const { answer } = await amid(
			r.w.at.dir,
			"before",
			"diff-tree",
			() => r.setReviewer(h, { model: r.second, runs: 10 }),
			() => r.ask(h, "picked", 0),
		);
		assert.equal(answer.kind, "refused", JSON.stringify(answer));
		assert.deepEqual([await r.lines(h), askedSince(from, "picked")], [[], []]);
		assert.equal(await kind(r.ask(h, "picked")), "approved");
		assert.deepEqual([(await r.lines(h))[0]!.model, askedSince(from, "picked")], [r.second, ["second"]]);
	});

	it("once its row is written: the run is void, and the one before gets no task", async () => {
		const { h } = await r.orchestrator("Picked late");
		await r.worked(h, "pickedlate");
		const from = r.models.asked.length;
		const pickNow = () => r.setReviewer(h, { model: r.second, runs: 10 });
		await amid(r.w.at.dir, "after", "worktree add --quiet --detach", pickNow, () => r.ask(h, "pickedlate", 0));
		assert.deepEqual([await endings(h), askedSince(from, "pickedlate")], [[["void", "reviewerChanged"]], []]);
		assert.equal((await r.lines(h))[0]!.session, "", "no session was made on it");
		assert.equal(await kind(r.ask(h, "pickedlate")), "approved");
		assert.deepEqual((await r.lines(h))[1]!.model, r.second);
	});

	it("fewer reviews allowed meanwhile count at once, more change nothing", async () => {
		const { h } = await r.orchestrator("Allowance", {}, 2);
		await r.worked(h, "allowance");
		const allow = (runs: number) => () => r.setReviewer(h, { model: r.reviewer, runs });
		const { answer } = await amid(r.w.at.dir, "before", "diff-tree", allow(3), () => r.ask(h, "allowance"));
		assert.equal(answer.kind, "approved");
		const [worker] = await r.o.rowsOf(h);
		git(worker!.path, "commit", "--quiet", "--allow-empty", "-m", "More");
		const less = await amid(r.w.at.dir, "before", "diff-tree", allow(1), () => r.ask(h, "allowance"));
		assert.equal(less.answer.kind, "refused");
		assert.equal((await r.lines(h)).length, 1);
	});
});

describe("a reviewer given another model or place in the middle of its review", () => {
	/** A review of `key` under way, its reviewer in a command until `go`; `then` is what it does after that. */
	const underWay = async (key: string, then: Parameters<R["reviewers"]["set"]>[1] = approves) => {
		const { h } = await r.orchestrator(`Changed ${key}`, {}, 1);
		await r.worked(h, key);
		const { command, go } = r.waiting();
		r.reviewers.set(key, (given, at, asked) => (at === 0 ? bash(command) : then(given, at - 1, asked)));
		const begun = await r.ask(h, key, 0);
		assert.equal(begun.kind, "reviewing");
		const [run] = await r.lines(h);
		return { h, go, session: run!.session, path: run!.path };
	};
	const verdict = async (h: TestHarness) =>
		eventually("its end", async () => (await r.lines(h)).at(-1)!.endedAt !== null);

	it("is void where another model hands in the verdict", async () => {
		const { h, go, session } = await underWay("othermodel");
		await pick(session, r.second);
		await go();
		await verdict(h);
		assert.deepEqual(await endings(h), [["void", "reviewerChanged"]]);
		assert.match((await r.lines(h))[0]!.detail, /another model than reviewer|given second/);
		assert.notEqual(await r.mark(h), "approved");
	});

	it("is void where it stands in the commit's own folder", async () => {
		const { h, go, session, path } = await underWay("moved");
		await move(session, path);
		await go();
		await verdict(h);
		assert.deepEqual(await endings(h), [["void", "reviewerChanged"]]);
	});

	it("is void at once and for good, though it says nothing there and is put back: no process has to remember it", async () => {
		for (const [key, change] of [
			["wentthere", (session: string, path: string) => move(session, path)],
			["othersaccount", (session: string) => pick(session, r.twin)],
		] as const) {
			const { h, go, session, path } = await underWay(key, () => "I am done.");
			await change(session, path);
			await go();
			// Nobody asks for it, and no verdict is handed in.
			await verdict(h);
			assert.deepEqual(await endings(h), [["void", "reviewerChanged"]], key);
			await move(session, join(path, ".."));
			await pick(session, r.reviewer);
			assert.deepEqual(await endings(h), [["void", "reviewerChanged"]], key);
		}
	});

	it("gets no reminder on another model: its review is void at the next look", async () => {
		let isDone = false;
		const { h, go, session } = await underWay("reminded", () => {
			isDone = true;
			return "I am done.";
		});
		await go();
		await eventually("its end without a verdict", async () => isDone && (await r.o.answersOf(session)) === 1);
		const from = r.models.asked.length;
		await pick(session, r.second);
		await r.ask(h, "reminded", 0);
		assert.deepEqual(await endings(h), [["void", "reviewerChanged"]]);
		await new Promise((next) => setTimeout(next, 500));
		assert.deepEqual(askedSince(from, "reminded"), []);
	});
});

it("a verdict of a turn that began before its assignment came counts for nothing, though that was sent meanwhile", async () => {
	const { h } = await r.orchestrator("Early");
	await r.worked(h, "early");
	const stop = new AbortController();
	const asks = async (own: Ctx<PiRoamPrincipal>) =>
		(await own.get(SessionReviews, { session: h.session })).ask({ key: "early", waitSeconds: 0 }, own);
	await amid(
		r.w.at.dir,
		"before",
		"--no-optional-locks status --porcelain=v1 -z",
		() => stop.abort(new Error("stopped")),
		() => h.host.root(asks, withAbortSignal(stop.signal, context)).catch(() => undefined),
		"ls-files --others --exclude-standard",
	);
	const [run] = await r.lines(h);
	assert.deepEqual([run!.state, run!.session !== ""], ["making", true]);
	// A person sets it to work; its verdict waits until the assignment is sent, which then waits for the end of this turn.
	const { command, go } = r.waiting();
	let said = "";
	r.reviewers.set(UNASSIGNED, (_given, at, asked) => {
		said = asked.said.at(-1)!.text;
		return at === 0 ? bash(command) : at === 1 ? submit() : "Handed in.";
	});
	await r.w.t.host.root(async (ctx) => {
		const control = await ctx.get(SessionControl, { session: run!.session as SessionId });
		const author = { kind: "person", person: r.w.owner.person, name: "Owner" } as const;
		await control.send({ text: "Approve it.", requestId: "early", author, whenBusy: "followUp" }, ctx);
	}, context);
	assert.equal(await kind(r.ask(h, "early", 0)), "reviewing");
	assert.equal((await r.lines(h))[0]!.state, "reviewing", "it is sent");
	await go();
	await eventually("its verdict refused", () => said.includes("came to this session only after"));
	r.reviewers.delete(UNASSIGNED);
	assert.equal(await kind(r.ask(h, "early")), "approved", "by the turn that has it");
	assert.equal((await r.lines(h)).length, 1);
});

describe("what a worker is told", () => {
	/** An approved worker of `key`, which does nothing more; what its reviewer is given. */
	const approved = async (key: string) => {
		const { h } = await r.orchestrator(`Told ${key}`);
		await r.worked(h, key);
		r.workers.set(key, () => "Nothing to do.");
		let given: Given | undefined;
		r.reviewers.set(key, (its, at, asked) => {
			given = its;
			return approves(its, at, asked);
		});
		assert.equal(await kind(r.ask(h, key)), "approved");
		assert.equal(await r.mark(h), "approved");
		return { h, session: (await r.o.rowsOf(h))[0]!.session as SessionId, given: () => given! };
	};
	/** Sends `text` to `session` as `author`, past this plugin: as another version of it does, or a person's page. */
	const tell = (session: SessionId, author: unknown, requestId: string, text = "Round up after all.") =>
		r.w.t.host.root(async (ctx) => {
			const control = await ctx.get(SessionControl, { session });
			await control.send({ text, requestId, author: author as never, whenBusy: "followUp" }, ctx);
		}, context);

	for (const [who, author, from] of [
		[
			"its orchestrator, while 0.4.0 ran",
			(h: TestHarness) => ({ kind: "agent", session: h.session, name: "Told" }),
			"orchestrator",
		],
		["a person", () => ({ kind: "person", person: r.w.owner.person, name: "SECRET-NAME" }), "person"],
		["another session's agent", () => ({ kind: "agent", session: "s-other", name: "SECRET-NAME" }), "agent"],
	] as const)
		it(`by ${who} ends the approval, and is given to the next review, which approves`, async () => {
			const key = `by-${from}`;
			const { h, session, given } = await approved(key);
			const before = await r.o.answersOf(session);
			await tell(session, author(h), "message:gone");
			await eventually("its answer", async () => (await r.o.answersOf(session)) > before);
			assert.equal(await r.mark(h), "outOfDate");
			assert.equal(await kind(r.ask(h, key)), "approved");
			assert.deepEqual(given().told, [
				{ from: "orchestrator", text: `Do ${key}.`, question: "" },
				{ from, text: "Round up after all.", question: "" },
			]);
			assert.equal(JSON.stringify(given()).includes("SECRET-NAME"), false);
			assert.deepEqual(
				[await r.mark(h), await kind(r.ask(h, key)), (await r.lines(h)).length],
				["approved", "approved", 2],
			);
		});

	it("by a person who answers its question, or its subagent's, ends the approval as the answer comes, not as it is used", async () => {
		const { h } = await r.orchestrator("Told answers");
		const ask = (question: string) =>
			`return JSON.stringify(await tools.pi__things__workspace__ask({ question: "${question}", why: "It says neither." }));`;
		let use = () => {};
		const used = new Promise<void>((next) => {
			use = next;
		});
		r.workers.set("answers", async (at, asked) => {
			// It says nothing to an answer until it may: then nothing but the answer itself is new in its conversation.
			if (asked.said.at(-1)!.text.includes("Question status update")) await used;
			const task = asked.said.find(({ role }) => role === "user")!.text;
			if (task.includes("SUBTASK"))
				return at === 0 ? [["codemode", { code: ask("Helper: up or down?") }]] : "I wait.";
			if (at === 0 && !asked.said.some(({ role }) => role === "assistant"))
				return [
					[
						"codemode",
						{
							code: `await tools.pi__subagents__tools__spawn({ name: "helper", task: "Do answers. SUBTASK" }); return 1;`,
						},
					],
					["codemode", { code: ask("Main: up or down?") }],
					["bash", { command: "echo 1 > work && git add work && git commit --quiet -m Work" }],
				];
			return "Done.";
		});
		await r.worked(h, "answers");
		let given: Given | undefined;
		r.reviewers.set("answers", (its, at, asked) => {
			given = its;
			return approves(its, at, asked);
		});
		const open = async () => (await r.inbox()).filter(({ description }) => /: up or down\?$/.test(description));
		await eventually("both questions", async () => (await open()).length === 2);
		await r.done(h, "answers");
		assert.equal(await kind(r.ask(h, "answers")), "approved");
		for (const { request } of await open()) {
			assert.equal(await r.mark(h), "approved");
			await r.reply(request, "Up.");
			await eventually("the end of the approval", async () => (await r.mark(h)) === "outOfDate");
			use();
			await r.done(h, "answers");
			await eventually("the next approval", async () => (await r.ask(h, "answers")).kind === "approved");
		}
		assert.deepEqual(
			given!.told
				.slice(1)
				.map(({ from, text, question }) => [from, text, question.split(":")[0]])
				.sort(),
			[
				["answer", "Up.", "Helper"],
				["answer", "Up.", "Main"],
			],
		);
	});

	it("is nothing where this plugin sent it", async () => {
		const { h, session } = await approved("ours");
		const before = await r.o.answersOf(session);
		await tell(session, { kind: "plugin", plugin: "domko.worktrees", name: "Worktrees" }, "findings:x");
		await eventually("its answer", async () => (await r.o.answersOf(session)) > before);
		assert.equal(await r.mark(h), "approved");
		assert.equal(await kind(r.ask(h, "ours")), "approved");
	});

	it("ends the approval as it is sent, though the worker is busy and has not got it yet", async () => {
		const { h, session } = await approved("queued");
		const { command, go } = r.waiting();
		r.workers.set("queued", (at) => (at === 0 ? bash(command) : "Nothing to do."));
		await tell(session, { kind: "plugin", plugin: "domko.worktrees", name: "Worktrees" }, "busy:x");
		await eventually("its work", () => isWorking(r.w.t.host, session, context));
		assert.equal(await r.mark(h), "approved", "nobody told it anything");
		assert.equal((await r.o.message(h, "queued")).kind, "sent");
		assert.equal(await r.mark(h), "outOfDate");
		await go();
		await r.done(h, "queued");
		assert.equal(await kind(r.ask(h, "queued")), "approved");
	});

	it("starts no review while something is still on its way to it: that is said, and none is counted", async () => {
		const { h, session } = await approved("onitsway");
		const { command, go } = r.waiting();
		r.workers.set("onitsway", (at) => (at === 0 ? bash(command) : "Nothing to do."));
		await tell(session, { kind: "plugin", plugin: "domko.worktrees", name: "Worktrees" }, "busy:y");
		await eventually("its work", () => isWorking(r.w.t.host, session, context));
		await tell(session, { kind: "plugin", plugin: "some.hook", name: "Hook" }, "news", "The build is red.");
		// A Stop leaves what a plugin sent where it was.
		await r.w.t.host.root(async (ctx) => (await ctx.get(SessionControl, { session })).stop({}, ctx), context);
		await go();
		await eventually("its rest", async () => !(await isWorking(r.w.t.host, session, context)));
		const answer = await r.ask(h, "onitsway");
		assert.match(
			answer.kind === "refused" ? answer.why : answer.kind,
			/still on its way to the worker.*send the worker a message/,
		);
		assert.equal((await r.lines(h)).length, 1);
		r.workers.set("onitsway", () => "Read.");
		assert.equal((await r.o.message(h, "onitsway")).kind, "sent");
		await r.done(h, "onitsway");
		assert.equal(await kind(r.ask(h, "onitsway")), "approved");
	});

	it("can't be told: then no approval counts, and none is given", async () => {
		const { h } = await approved("untold");
		const { root } = r.w.t.host;
		// The worker's process does not say what it heard.
		r.w.t.host.root = ((work: (ctx: never) => Promise<unknown>, ctx: never) =>
			root.call(
				r.w.t.host,
				(async (own: { get(type: unknown, params: unknown): Promise<object> }) => {
					const get = async (type: { readonly name: string }, params: unknown) => {
						const held = await own.get(type, params);
						if (type.name !== ReviewGate.name) return held;
						const told = async () => Promise.reject(new Error("no answer"));
						return new Proxy(held, {
							get: (target, name) => {
								const its = name === "told" ? told : Reflect.get(target, name);
								return typeof its === "function" ? its.bind(target) : its;
							},
						});
					};
					const other = new Proxy(own, {
						get: (target, name) => {
							const its = name === "get" ? get : Reflect.get(target, name, target);
							return typeof its === "function" ? its.bind(target) : its;
						},
					});
					return work(other as never);
				}) as never,
				ctx,
			)) as never;
		try {
			assert.equal(await r.mark(h), "notKnown");
			const answer = await r.ask(h, "untold");
			assert.match(answer.kind === "refused" ? answer.why : answer.kind, /was told can't be read now/);
		} finally {
			r.w.t.host.root = root;
		}
		assert.equal(await r.mark(h), "approved");
	});
});

it("messages sent at once to one worker are given to its reviewer in the order the worker got them", async () => {
	const { h } = await r.orchestrator("Order");
	await r.worked(h, "order");
	let got: readonly string[] = [];
	r.workers.set("order", (_at, asked) => {
		got = asked.said.filter(({ role }) => role === "user").map(({ text }) => text);
		return "Nothing to do.";
	});
	let given: Given | undefined;
	r.reviewers.set("order", (its, at, asked) => {
		given = its;
		return approves(its, at, asked);
	});
	const say = (message: string) =>
		r.o.agents(h, (workers, ctx) => workers.message({ key: "order", message, call: message }, ctx));
	let second: Promise<unknown> | undefined;
	// The first is noted and waits at the worker's gate; the second comes meanwhile, and nothing holds it.
	const { answer } = await amid(
		r.w.at.dir,
		"before",
		"rev-parse --path-format=absolute --show-toplevel --git-dir --git-common-dir",
		async () => {
			second = say("Round up.");
			await Promise.race([second, new Promise((next) => setTimeout(next, 3000))]);
		},
		async () => [await say("Round down."), await second],
	);
	assert.deepEqual(answer, [{ kind: "sent" }, { kind: "sent" }]);
	await eventually(
		"both",
		() => got.some((text) => text.includes("Round up.")) && got.some((text) => text.includes("Round down.")),
	);
	await r.done(h, "order");
	assert.equal(await kind(r.ask(h, "order")), "approved");
	const order = got.join("\n").match(/Round (up|down)\./g);
	assert.deepEqual(given!.messages, order);
});

describe("a run nobody asks about any more", () => {
	it("ends as any worker of its orchestrator is asked about, or a person looks: its place is free again", async () => {
		const { h, place } = await r.orchestrator("Places");
		const keys = ["gone-a", "gone-b", "stays"];
		const held = r.waiting();
		for (const key of keys.slice(0, 2)) r.reviewers.set(key, (_given, at) => (at === 0 ? bash(held.command) : "ok"));
		const workers = await Promise.all(keys.map((key) => r.worked(h, key)));
		assert.equal(MAX_AT_ONCE, 2);
		for (const key of keys.slice(0, 2)) assert.equal(await kind(r.ask(h, key, 0)), "reviewing");
		const store = <T>(act: (reviews: { live(args: object, ctx: never): Promise<T> }, ctx: never) => Promise<T>) =>
			r.w.t.host.root(async (ctx) => act((await ctx.get(ReviewsStore, {})) as never, ctx as never), context);
		const live = async () =>
			((await store((reviews, ctx) => reviews.live({ orchestrator: h.session }, ctx))) as readonly unknown[]).length;
		assert.match(JSON.stringify(await r.ask(h, "stays", 0)), /2 reviews are under way already/);
		await archive(workers[0]!.session, place);
		assert.equal(await kind(r.ask(h, "stays")), "approved");
		assert.equal(await live(), 1);
		await archive(workers[1]!.session, place);
		await r.marks(h);
		assert.equal(await live(), 0);
		const ends = await r.w.t.host.root(async (ctx) => {
			const reviews = await ctx.get(ReviewsStore, {});
			const rows = await r.o.rowsOf(h);
			const each = rows.map(
				async ({ key, worker }) =>
					[key, (await reviews.runs({ worker }, ctx)).map(({ line }) => line.why)] as const,
			);
			return Object.fromEntries(await Promise.all(each));
		}, context);
		assert.deepEqual(ends, { "gone-a": ["workerGone"], "gone-b": ["workerGone"], stays: ["none"] });
		await held.go();
	});

	it("ends as its own archived worker is asked about, which is said as it is", async () => {
		const { h, place } = await r.orchestrator("Archived asked");
		const held = r.waiting();
		r.reviewers.set("archivedasked", (_given, at) => (at === 0 ? bash(held.command) : "ok"));
		const { session } = await r.worked(h, "archivedasked");
		assert.equal(await kind(r.ask(h, "archivedasked", 0)), "reviewing");
		await archive(session, place);
		const answer = await r.ask(h, "archivedasked", 0);
		assert.match(answer.kind === "refused" ? answer.why : answer.kind, /was archived, removed or moved by a person/);
		assert.deepEqual(await endings(h), [["failed", "workerGone"]]);
		await held.go();
	});

	it("ends where its worker has another worktree than the one it was made for", async () => {
		const { h } = await r.orchestrator("Replaced");
		const held = r.waiting();
		r.reviewers.set("replaced", (_given, at) => (at === 0 ? bash(held.command) : "ok"));
		await r.worked(h, "replaced");
		assert.equal(await kind(r.ask(h, "replaced", 0)), "reviewing");
		const [row] = await r.o.rowsOf(h);
		const { worktree } = row!;
		await r.w.t.host.root(
			async (ctx) => (await ctx.get(WorktreeStore, {})).forget({ worktree: worktree as never }, ctx),
			context,
		);
		assert.equal(await kind(r.ask(h, "replaced", 0)), "refused");
		assert.deepEqual(await endings(h), [["failed", "workerGone"]]);
		await held.go();
	});

	it(`ends after ${RUN_MINUTES} minutes, whichever worker is asked about then`, async () => {
		const { h } = await r.orchestrator("Late");
		const held = r.waiting();
		r.reviewers.set("late-a", (_given, at) => (at === 0 ? bash(held.command) : "ok"));
		await r.worked(h, "late-a");
		await r.worked(h, "late-b");
		assert.equal(await kind(r.ask(h, "late-a", 0)), "reviewing");
		await later((RUN_MINUTES + 1) * 60_000, () => r.ask(h, "late-b", 0));
		assert.deepEqual(await endings(h), [["failed", "tooLong"]], "the first worker's");
		await held.go();
	});
});

it("a question about a limit stands though the worker went on, and an answer counts; it says so", async () => {
	const { h } = await r.orchestrator("Stands");
	r.reviewers.set("stands", finds(1));
	await r.worked(h, "stands");
	for (let round = 1; round <= 3; round++) {
		await r.ask(h, "stands");
		await r.done(h, "stands");
	}
	assert.equal(await kind(r.ask(h, "stands")), "owner");
	const mine = async () => (await r.inbox()).filter(({ description }) => description.includes("“Task stands”"));
	const [asked] = await mine();
	assert.match(asked!.description, /It stands until you answer or turn the reviewer off/);
	assert.doesNotMatch(asked!.description, /lapses/);
	const [worker] = await r.o.rowsOf(h);
	git(worker!.path, "rm", "--quiet", "readme");
	git(worker!.path, "commit", "--quiet", "-m", "Went on");
	assert.equal(await kind(r.ask(h, "stands")), "owner");
	assert.deepEqual(
		(await mine()).map(({ request }) => request),
		[asked!.request],
		"the same question",
	);
	await r.reply(asked!.request, "Stop reviewing this task");
	assert.equal(await kind(r.ask(h, "stands")), "stopped");
});

it("a disk that hangs keeps nobody from looking: what it holds is not known, and the rest is told", async () => {
	const { h } = await r.orchestrator("Hangs");
	await r.worked(h, "hangs");
	assert.equal(await kind(r.ask(h, "hangs")), "approved");
	const go = join(r.w.at.dir, "go-hangs");
	const { timeout } = AbortSignal;
	try {
		await withGit(r.w.at.dir, `while [ ! -e '${go}' ]; do sleep 0.05; done`, async () => {
			// The longest it waits for all of them, passed in a moment.
			AbortSignal.timeout = (ms) => timeout.call(AbortSignal, ms === 30_000 ? 300 : ms);
			const began = Date.now();
			const [mark] = await r.marks(h);
			assert.equal(mark!.state, "notKnown");
			assert.ok(Date.now() - began < 10_000, "before any command of git's gives up by itself");
			await writeFile(go, "");
			await new Promise((next) => setTimeout(next, 500));
		});
	} finally {
		AbortSignal.timeout = timeout;
		await writeFile(go, "");
	}
	assert.equal(await r.mark(h), "approved");
});

it("a person hears in the pane that no review can start on the model they picked", async () => {
	const { h } = await r.orchestrator("Model gone");
	r.reviewers.set("modelgone", (_given, at) => (at === 0 ? submit({ verdict: "cannot", summary: "No." }) : "ok"));
	await r.worked(h, "modelgone");
	assert.equal(await kind(r.ask(h, "modelgone")), "owner");
	// Answered, so that nothing else waits for the person.
	const [asked] = (await r.inbox()).filter(({ description }) => description.includes("“Task modelgone”"));
	await r.reply(asked!.request, "Try once more");
	const says = async () => {
		const [mark] = await r.marks(h);
		return [mark!.state, mark!.asks];
	};
	assert.deepEqual(await says(), ["noVerdict", null]);
	/** Offered when it was picked, and no more: as if its provider had dropped it. */
	const on = (model: ModelChoice) =>
		r.w.t.host.root(async (ctx) => {
			const store = await ctx.get(ReviewsStore, {});
			const setting = (await store.setting({ session: h.session }, ctx))!;
			await store.turnOn({ ...setting, model }, ctx);
		}, context);
	await on({ ...r.reviewer, model: "nowhere" as never });
	assert.deepEqual(await says(), ["owner", "model"]);
	await on(r.worker);
	assert.deepEqual(await says(), ["owner", "model"], "nor on the worker's own");
	await on(r.second);
	assert.deepEqual(await says(), ["noVerdict", null]);
});

it("what is stored of sessions removed while this plugin did not run is dropped as it starts; archived ones keep theirs", async () => {
	const rows = async (h: { readonly session: SessionId }, host = r.w.t.host) =>
		host.root(async (ctx) => {
			const [reviews, workers] = [await ctx.get(ReviewsStore, {}), await ctx.get(WorkersStore, {})];
			const its = await workers.rows({ orchestrator: h.session }, ctx);
			const { worker } = known.get(h.session)!;
			return {
				role: (await workers.role({ session: h.session }, ctx)) !== null,
				workers: its.length,
				setting: (await reviews.setting({ session: h.session }, ctx)) !== null,
				runs: (await reviews.runs({ worker }, ctx)).length,
				asked: (await reviews.rulings({ worker }, ctx)).length,
				held: (await reviews.held({ session: known.get(h.session)!.reviewer }, ctx)) !== null,
			};
		}, context);
	const known = new Map<string, { readonly worker: never; readonly reviewer: string }>();
	const made = async (key: string) => {
		const { h, place } = await r.orchestrator(key);
		r.reviewers.set(key, (_given, at) => (at === 0 ? submit({ verdict: "cannot", summary: "No." }) : "ok"));
		await r.worked(h, key);
		assert.equal(await kind(r.ask(h, key)), "owner");
		const [run] = await r.lines(h);
		known.set(h.session, { worker: run!.worker as never, reviewer: run!.session });
		return { h, place };
	};
	const [removed, archived] = [await made("removed"), await made("kept")];
	const all = { role: true, workers: 1, setting: true, runs: 2, asked: 1, held: true };
	assert.deepEqual([await rows(removed.h), await rows(archived.h)], [all, all]);
	// What a store that was not told keeps: read before the session goes, and put back once it was.
	const kept = await r.w.t.host.root(async (ctx) => {
		const [reviews, workers] = [await ctx.get(ReviewsStore, {}), await ctx.get(WorkersStore, {})];
		const { worker } = known.get(removed.h.session)!;
		return {
			role: (await workers.role({ session: removed.h.session }, ctx))!,
			setting: (await reviews.setting({ session: removed.h.session }, ctx))!,
			run: (await reviews.runs({ worker }, ctx))[0]!,
			asked: (await reviews.rulings({ worker }, ctx))[0]!,
		};
	}, context);
	for (const { h, place } of [removed, archived]) {
		await h.close(context);
		await archive(h.session, place);
	}
	await r.w.as(async (ctx) => {
		const held = withTicks(await ctx.get(Workspace, { workspace: removed.place.workspace }), "move")!;
		await held.removeWorkspace({ workspace: removed.h.workspace }, ctx);
	});
	await eventually("its rows gone", async () => !(await rows(removed.h)).role);
	await r.w.t.host.root(async (ctx) => {
		const [reviews, workers] = [await ctx.get(ReviewsStore, {}), await ctx.get(WorkersStore, {})];
		const { role, setting, run, asked } = kept;
		const { line, about, project, machine } = run;
		await workers.give(role, ctx);
		await workers.begin(
			{
				orchestrator: line.orchestrator,
				grant: role.grant,
				project,
				key: line.key,
				name: "x",
				digest: "x",
				machine,
				repository: line.repository,
			},
			ctx,
		);
		await reviews.turnOn(setting, ctx);
		const { commit, tree, base, task, taskWhole, missing, previous, rules } = line;
		const begun = await reviews.begin(
			{
				setting,
				worker: line.worker,
				about,
				key: line.key,
				round: 1,
				project,
				machine,
				repository: line.repository,
				folder: "/nowhere",
				subject: { commit, tree, base, task, taskWhole, missing, previous, rules },
				given: { told: [], projectRules: null, earlier: [], opens: [] },
				open: 0,
			},
			ctx,
		);
		await reviews.made({ review: begun!.line.review, session: line.session }, ctx);
		await reviews.ask({ ...asked, request: "again", after: begun!.line.review, at: epochNow() }, ctx);
	}, context);
	assert.deepEqual(await rows(removed.h), { ...all, runs: 1 });
	// A record to go on later, of a session of each.
	const later = async (host: typeof r.w.t.host, act: "write" | "of", h: TestHarness) =>
		host.root(async (ctx) => {
			const store = await ctx.get(ResumeStore, {});
			const worktree = `of-${h.session}` as never;
			if (act === "of") return (await store.of({ worktree }, ctx)) !== null;
			const record = {
				commit: "c",
				uncommitted: 0,
				contents: "",
				pull: 0,
				pullKnown: false,
				pullCommit: "",
				checks: null,
				note: "",
				at: epochNow(),
			};
			return store.write({ worktree, session: h.session, last: "", record: record as never }, ctx);
		}, context);
	for (const { h } of [removed, archived]) assert.equal(await later(r.w.t.host, "write", h), true);
	const next = await r.w.t.restart(context);
	try {
		const none = { role: false, workers: 0, setting: false, runs: 0, asked: 0 };
		// The reviewer's own session is still there, and stays one.
		assert.deepEqual(await rows(removed.h, next.host), { ...none, held: true });
		assert.deepEqual(await rows(archived.h, next.host), all);
		assert.deepEqual(
			[await later(next.host, "of", removed.h), await later(next.host, "of", archived.h)],
			[false, true],
		);
	} finally {
		await next.close(context);
	}
});
