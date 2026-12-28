// What an earlier state may not decide of a review: an approval for a task that is no longer all known, a message that
// was never sent, the answer or the runs of a person whose reviewer it is no more, the time of a sending whose answer was
// lost, and a checkout whose session was never made. On a real server, each moment made to happen and not by chance.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	Workspace,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { TestHarness } from "@earendil-works/pi-roam/v1/testing";
import { SessionWorktree } from "../contract.ts";
import { SessionReviews } from "../reviewer-contract.ts";
import { ReviewsStore } from "../reviews-store.ts";
import { isWorking } from "../session.ts";
import { SessionWorkers } from "../workers-contract.ts";
import { amid } from "./between.ts";
import { git, mainState } from "./repositories.ts";
import {
	approves,
	bash,
	commitsOnce,
	eventually,
	finds,
	type Given,
	later,
	type R,
	reviewing,
	submit,
} from "./reviewing.ts";
import { helper } from "./rights.ts";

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
/** What is noted of what the only worker of `h` was asked. */
const noted = (h: TestHarness) =>
	r.w.t.host.root(async (ctx) => {
		const [row] = await r.o.rowsOf(h);
		return (await ctx.get(ReviewsStore, {})).task({ worker: row!.worker }, ctx);
	}, context);

describe("an approval", () => {
	/** An orchestrator whose worker `key` is approved, and does nothing more whatever it is told. */
	const approved = async (key: string) => {
		const { h, place } = await r.orchestrator(`Stale ${key}`);
		await r.worked(h, key);
		r.workers.set(key, () => "Nothing to do.");
		assert.equal(await kind(r.ask(h, key)), "approved");
		assert.equal(await r.mark(h), "approved");
		return { h, place };
	};

	it("ends with a message sent while the reviewer is off: at once, and after it is on again", async () => {
		const { h } = await approved("off");
		await r.setReviewer(h, null);
		assert.equal((await r.o.message(h, "off")).kind, "sent");
		await r.done(h, "off");
		assert.equal(await r.mark(h), "outOfDate", "while it is off");
		await r.setReviewer(h);
		assert.equal(await r.mark(h), "outOfDate", "on again");
		assert.equal(await kind(r.ask(h, "off")), "incomplete");
		const lines = await r.lines(h);
		assert.deepEqual(
			lines.map(({ taskWhole }) => taskWhole),
			[true, false],
			"it was looked at anew, and the reviewer knew that something is missing",
		);
		assert.equal(await r.mark(h), "incomplete", "nobody but a person knows what that said");
		assert.equal(JSON.stringify(await noted(h)).includes("Go on."), false, "what it said is not kept");
		// And once more: that something is missing already does not hide that more is.
		await r.setReviewer(h, null);
		await r.o.message(h, "off", "again");
		await r.done(h, "off");
		assert.equal(await r.mark(h), "outOfDate");
	});

	it("stays while the reviewer is only turned off and on: nothing was asked", async () => {
		const { h } = await approved("toggled");
		await r.setReviewer(h, null);
		assert.equal(await r.mark(h), "approved");
		await r.setReviewer(h);
		assert.equal(await kind(r.ask(h, "toggled")), "approved");
		assert.equal((await r.lines(h)).length, 1);
	});

	it("stays when a message was stopped, or refused, before it was sent: the worker never got it", async () => {
		const { h } = await approved("stopped");
		const stop = new AbortController();
		const before = await r.o.answersOf((await r.o.rowsOf(h))[0]!.session);
		await amid(
			r.w.at.dir,
			"before",
			// The worker's own gate, asked right before the sending.
			"rev-parse --path-format=absolute --show-toplevel --git-dir --git-common-dir",
			async () => {
				assert.equal((await noted(h)).length, 2, "noted before it is sent");
				stop.abort(new Error("stopped"));
				await new Promise((next) => setTimeout(next, 300));
			},
			() =>
				h.host
					.root(
						async (ctx) =>
							(await ctx.get(SessionWorkers, { session: h.session })).message(
								{ key: "stopped", message: "Never sent.", call: "gone" },
								ctx,
							),
						withAbortSignal(stop.signal, context),
					)
					.catch(() => undefined),
		);
		await eventually("the note gone", async () => (await noted(h)).length === 1);
		assert.equal(await r.o.answersOf((await r.o.rowsOf(h))[0]!.session), before);
		assert.equal(await r.mark(h), "approved");
	});
});

describe("what is judged", () => {
	it("is what the reviewer was given: a message taken back while its review is made, and sent again after, is another task", async () => {
		const { h } = await r.orchestrator("Snapshot");
		await r.worked(h, "snapshot");
		r.workers.set("snapshot", () => "Nothing to do.");
		const MESSAGE = "Round down, never up.";
		const stop = new AbortController();
		const say = (call: string, signal?: AbortSignal) =>
			h.host.root(
				async (ctx) =>
					(await ctx.get(SessionWorkers, { session: h.session })).message(
						{ key: "snapshot", message: MESSAGE, call },
						ctx,
					),
				signal === undefined ? context : withAbortSignal(signal, context),
			);
		let given: Given | undefined;
		r.reviewers.set("snapshot", (its, at, asked) => {
			given = its;
			return approves(its, at, asked);
		});
		// The message is noted and waits at the worker's gate; a review starts meanwhile, and while its checkout is made the
		// message is stopped. Git holds both, each at its moment.
		const { dir } = r.w.at;
		const [atGate, go, atMaking, made] = ["at-gate", "go-gate", "at-making", "go-making"].map((name) =>
			join(dir, name),
		);
		const real = join(git(dir, "--exec-path"), "git");
		const wait = (at: string, until: string) =>
			`[ -e '${at}' ] || { : > '${at}'; while [ ! -e '${until}' ]; do sleep 0.05; done; }`;
		const script = `#!/bin/sh
case "$*" in
"rev-parse --path-format=absolute --show-toplevel --git-dir --git-common-dir") [ -e '${atGate}' ] || { ${wait(atGate!, go!)}; };;
"worktree add --quiet --detach"*) ${wait(atMaking!, made!)};;
esac
exec '${real}' "$@"
`;
		const file = join(dir, "bin", "git");
		await writeFile(file, script, { mode: 0o755 });
		let asked: Promise<unknown>;
		try {
			const saying = say("first", stop.signal).catch(() => undefined);
			await eventually("the message at the gate", () => existsSync(atGate!));
			asked = r.ask(h, "snapshot", 0);
			await eventually("the checkout being made", () => existsSync(atMaking!));
			stop.abort(new Error("stopped"));
			await saying;
			await writeFile(go!, "");
			await eventually("the message taken back", async () => (await noted(h)).length === 1);
			await writeFile(made!, "");
			await asked;
		} finally {
			await writeFile(go!, "");
			await writeFile(made!, "");
			await rm(file);
		}
		await eventually("a verdict", async () => (await r.lines(h))[0]!.endedAt !== null);
		assert.equal((await r.lines(h))[0]!.state, "approved");
		assert.notEqual(await r.mark(h), "approved", "the worker was asked for less than what was judged");
		assert.equal((await say("second")).kind, "sent");
		await r.done(h, "snapshot");
		const mark = await r.mark(h);
		assert.ok(
			mark !== "approved" || given!.messages.includes(MESSAGE),
			`approved, and the reviewer was given ${JSON.stringify(given!.messages)}`,
		);
		assert.deepEqual(given!.messages, [MESSAGE], "what its run is of is what it was given");
		assert.equal(mark, "outOfDate", "sent by another call it is another message");
		assert.equal(await kind(r.ask(h, "snapshot")), "approved");
		assert.deepEqual([(await r.lines(h)).length, given!.messages], [2, [MESSAGE]]);
	});
});

describe("another person's reviewer", () => {
	/** An orchestrator with the reviewer turned on by Bo, whose reviews of `key` end without a verdict. */
	const ofBo = async (key: string) => {
		const { h, place } = await r.orchestrator(`Owners ${key}`);
		const bo = await helper(r.w, h, [{ workspace: place.workspace } as unknown as TestHarness]);
		assert.equal((await r.setReviewer(h, { model: r.reviewer, runs: 5 }, bo.who)).kind, "on");
		return { h, bo: bo.who };
	};
	const about = async (key: string, who?: Parameters<R["inbox"]>[0]) =>
		(await r.inbox(who)).filter(({ description }) => description.includes(`“Task ${key}”`));

	it("starts nothing on the answer of the one before: its own person is asked", async () => {
		const { h, bo } = await ofBo("answers");
		r.reviewers.set("answers", (_given, at) =>
			at === 0 ? submit({ verdict: "cannot", summary: "No compiler." }) : "ok",
		);
		await r.worked(h, "answers");
		assert.equal(await kind(r.ask(h, "answers")), "owner");
		const [asked] = await about("answers", bo);
		assert.ok(asked !== undefined);
		assert.equal((await r.setReviewer(h)).kind, "on", "now it is the owner's");
		// While Bo's question is still open, the owner gets one of their own.
		assert.equal(await kind(r.ask(h, "answers")), "owner");
		const [own, ...more] = await about("answers");
		assert.ok(own !== undefined && more.length === 0, "one question to the owner");
		assert.notEqual(own.request, asked.request);
		await r.reply(asked.request, "Try once more", bo);
		assert.equal(await kind(r.ask(h, "answers")), "owner");
		assert.equal((await r.lines(h)).length, 2, "Bo's yes starts nothing at the owner's cost");
		await r.reply(own.request, "Try once more");
		await r.ask(h, "answers");
		const lines = await r.lines(h);
		assert.equal(lines.length, 3);
		assert.notEqual(lines[2]!.setting, lines[1]!.setting);
	});

	it("still says that it was stopped once it is off, though that one started nothing", async () => {
		const { h } = await r.orchestrator("Stopped anew");
		r.reviewers.set("anew", (_given, at) =>
			at === 0 ? submit({ verdict: "cannot", summary: "No compiler." }) : "ok",
		);
		await r.worked(h, "anew");
		assert.equal(await kind(r.ask(h, "anew")), "owner");
		await r.setReviewer(h, null);
		await r.setReviewer(h);
		assert.equal(await kind(r.ask(h, "anew")), "owner", "turned on anew it asks anew");
		const [asked] = (await about("anew")).filter(({ request }) => request !== undefined);
		await r.reply(asked!.request, null);
		assert.equal(await kind(r.ask(h, "anew")), "stopped");
		assert.equal((await r.lines(h)).length, 2);
		await r.setReviewer(h, null);
		assert.equal(await r.mark(h), "stopped");
	});

	it("stands by the newest one, whatever is answered to an older question later", async () => {
		const { h } = await r.orchestrator("Late answer");
		r.reviewers.set("lateanswer", (_given, at) => (at === 0 ? submit({ verdict: "cannot", summary: "No." }) : "ok"));
		await r.worked(h, "lateanswer");
		assert.equal(await kind(r.ask(h, "lateanswer")), "owner");
		const [old] = await about("lateanswer");
		await r.setReviewer(h, null);
		await r.setReviewer(h);
		await r.ask(h, "lateanswer", 0);
		const [own] = (await about("lateanswer")).filter(({ request }) => request !== old!.request);
		await r.reply(own!.request, "Try once more");
		r.reviewers.set("lateanswer", approves);
		assert.equal(await kind(r.ask(h, "lateanswer")), "approved");
		await r.setReviewer(h, null);
		assert.equal(await r.mark(h), "approved");
		await r.reply(old!.request, null);
		assert.equal(await r.mark(h), "approved");
	});

	it("ends the reviews under way of the one before: no verdict of theirs is taken, and their agent stops", async () => {
		const { h } = await ofBo("live");
		const { command, go } = r.waiting();
		let turns = 0;
		r.reviewers.set("live", (given, at, asked) => {
			turns = Math.max(turns, at);
			return at === 0 ? bash(command) : approves(given, at - 1, asked);
		});
		await r.worked(h, "live");
		const begun = await r.ask(h, "live", 0);
		const session = begun.kind === "reviewing" ? begun.review.session : "";
		assert.equal((await r.setReviewer(h)).kind, "on");
		assert.deepEqual(
			(await r.lines(h)).map(({ state, why }) => [state, why]),
			[["failed", "turnedOff"]],
		);
		const link = await r.w.t.client({ kind: "worker", session: session as never }, context);
		const late = await link.root(async (ctx) => {
			const held = await ctx.get(SessionReviews, { session: session as never });
			return held.submit(
				{ verdict: "approve", summary: "x", unverified: "", checks: [], earlier: [], findings: [] },
				ctx,
			);
		}, context);
		assert.equal(late.kind, "refused");
		await new Promise((next) => setTimeout(next, 2000));
		await go();
		await new Promise((next) => setTimeout(next, 2000));
		assert.equal(turns, 0, "it was stopped in its command");
	});
});

describe("findings", () => {
	/** Once: the next input this server sends arrives, and its answer is lost on the way back. */
	const losing = () => {
		const { host } = r.w.t;
		const { root } = host;
		const lost: string[] = [];
		type Work = Parameters<typeof root>[0];
		host.root = ((work: Work, ctx: never) =>
			root.call(
				host,
				(async (own: Ctx<PiRoamPrincipal>) => {
					const { get } = own;
					Object.defineProperty(own, "get", {
						configurable: true,
						value: async (contract: { readonly name: string }, params: never) => {
							const held = await (get as (...args: unknown[]) => Promise<unknown>).call(own, contract, params);
							if (contract.name !== SessionControl.name) return held;
							return new Proxy(held as object, {
								get: (of, name) => {
									const value = Reflect.get(of, name);
									if (name !== "send" || lost.length > 0) return value;
									return async (input: { readonly requestId: string }, at: unknown) => {
										await value.call(of, input, at);
										lost.push(input.requestId);
										throw new Error("the answer was lost");
									};
								},
							});
						},
					});
					return work(own as never);
				}) as never,
				ctx,
			)) as never;
		return {
			lost,
			end: () => {
				host.root = root;
			},
		};
	};

	it("whose sending had no answer are sent again by their id, and what the worker did meanwhile counts", async () => {
		const { h } = await r.orchestrator("Unsure");
		r.reviewers.set("unsure", (given, at, asked) =>
			(given.earlier.length === 0 ? finds(1) : approves)(given, at, asked),
		);
		await r.worked(h, "unsure");
		await r.ask(h, "unsure", 0);
		await eventually("the findings", async () => (await r.lines(h))[0]!.endedAt !== null);
		const wire = losing();
		try {
			const answer = await r.ask(h, "unsure", 0);
			assert.deepEqual(answer.kind === "changes" && answer.sure, false, JSON.stringify(answer));
		} finally {
			wire.end();
		}
		assert.match(wire.lost.join(), /^findings:/);
		const [row] = await r.o.rowsOf(h);
		await eventually("the worker's fix", async () => (await r.o.answersOf(row!.session)) === 2);
		const again = await r.ask(h, "unsure", 0);
		assert.deepEqual(again.kind === "changes" && again.sure, true, JSON.stringify(again));
		assert.equal(await r.o.answersOf(row!.session), 2, "it got them once");
		assert.equal(await kind(r.ask(h, "unsure")), "approved", "its fix is looked at");
	});

	it("whose sending had no answer keep its time, also when they are refused for sure in between", async () => {
		const { h } = await r.orchestrator("Unsure twice");
		r.reviewers.set("twice", (given, at, asked) =>
			(given.earlier.length === 0 ? finds(1) : approves)(given, at, asked),
		);
		const worker = await r.worked(h, "twice");
		await r.ask(h, "twice", 0);
		await eventually("the findings", async () => (await r.lines(h))[0]!.endedAt !== null);
		const wire = losing();
		try {
			await r.ask(h, "twice", 0);
		} finally {
			wire.end();
		}
		await eventually("the worker's fix", async () => (await r.o.answersOf(worker.session)) === 2);
		// The switch of the place is off for a moment: then nothing is sent, and that is sure.
		const branch = git(worker.path, "branch", "--show-current");
		const held = amid(
			r.w.at.dir,
			"before",
			"rev-parse --path-format=absolute --show-toplevel --git-dir --git-common-dir",
			() => git(worker.path, "switch", "--quiet", "-c", "elsewhere"),
			() => r.ask(h, "twice", 0),
			"merge-base",
		);
		const refusal = (await held).answer;
		assert.equal(refusal.kind, "refused", JSON.stringify(refusal));
		git(worker.path, "switch", "--quiet", branch);
		const again = await r.ask(h, "twice", 0);
		assert.deepEqual(again.kind === "changes" && again.sure, true, JSON.stringify(again));
		assert.equal(await kind(r.ask(h, "twice")), "approved", "its fix is looked at, and at once");
	});

	it("that the worker's model failed at end in a question, not in waiting for good", async () => {
		const { h } = await r.orchestrator("Broken");
		r.reviewers.set("broken", finds(1));
		r.workers.set("broken", (at, asked) =>
			asked.said.some(({ text }) => text.includes("A reviewer looked at commit"))
				? { refused: true }
				: commitsOnce(at, asked),
		);
		await r.worked(h, "broken");
		assert.equal(await kind(r.ask(h, "broken")), "changes");
		await eventually("the failure", async () => {
			const read = await r.o.read(h, "broken", 0);
			return read.kind === "read" && read.state === "failed";
		});
		const answer = await later(2 * 60_000, () => r.ask(h, "broken", 0));
		assert.deepEqual(answer.kind === "owner" && answer.reason, "sameCommit", JSON.stringify(answer));
	});
});

describe("a run under way whose row does not say what it was given", () => {
	/** The store answers so of every run under way, until `end`. */
	const forgetting = () => {
		const { host } = r.w.t;
		const { root } = host;
		type Work = Parameters<typeof root>[0];
		const without = (row: unknown) =>
			(row as { given?: unknown } | null)?.given === undefined ? row : { ...(row as object), given: null };
		host.root = ((work: Work, ctx: never) =>
			root.call(
				host,
				(async (own: Ctx<PiRoamPrincipal>) => {
					const { get } = own;
					Object.defineProperty(own, "get", {
						configurable: true,
						value: async (contract: { readonly name: string }, params: never) => {
							const held = await (get as (...args: unknown[]) => Promise<unknown>).call(own, contract, params);
							if (contract.name !== ReviewsStore.name) return held;
							return new Proxy(held as object, {
								get: (of, name) => {
									const value = Reflect.get(of, name);
									if (name !== "runs" && name !== "doneBy") return value;
									return async (...args: unknown[]) => {
										const answer = await value.apply(of, args);
										return Array.isArray(answer) ? answer.map(without) : without(answer);
									};
								},
							});
						},
					});
					return work(own as never);
				}) as never,
				ctx,
			)) as never;
		return () => {
			host.root = root;
		};
	};
	const VERDICT = { verdict: "approve", summary: "x", unverified: "", checks: [], earlier: [], findings: [] } as const;

	for (const by of ["submit", "ask"] as const)
		it(`is over at the next ${by}, and is not refused for good`, async () => {
			const { h } = await r.orchestrator(`Ungiven ${by}`, {}, 1);
			const { command, go } = r.waiting();
			r.reviewers.set(`ungiven-${by}`, (_given, at) => (at === 0 ? bash(command) : "ok"));
			await r.worked(h, `ungiven-${by}`);
			const begun = await r.ask(h, `ungiven-${by}`, 0);
			const session = (begun.kind === "reviewing" ? begun.review.session : "") as never;
			const end = forgetting();
			try {
				if (by === "ask") await r.ask(h, "ungiven-ask", 0);
				else {
					const link = await r.w.t.client({ kind: "worker", session }, context);
					const answer = await link.root(
						async (ctx) => (await ctx.get(SessionReviews, { session })).submit(VERDICT as never, ctx),
						context,
					);
					assert.equal(answer.kind, "void", JSON.stringify(answer));
				}
			} finally {
				end();
			}
			const [run] = await r.lines(h);
			assert.deepEqual([run!.state, run!.why], ["failed", "cutOff"]);
			await go();
		});
});

describe("a caller that goes right after it asked", () => {
	// A reviewer whose run ended is stopped while its gate asks what it is held to; a page is closed while it reads. The
	// server says so of every change or read of its store that a caller's end cut off: here none may be.
	it("cuts nothing off that the store has begun, and what an owner answered is noted all the same", async () => {
		const { h } = await r.orchestrator("Goes");
		r.reviewers.set("goes", (_given, at) => (at === 0 ? submit({ verdict: "cannot", summary: "No." }) : "ok"));
		await r.worked(h, "goes");
		assert.equal(await kind(r.ask(h, "goes")), "owner");
		const [run] = await r.lines(h);
		const [asked] = (await r.inbox()).filter(({ description }) => description.includes("“Task goes”"));
		await r.reply(asked!.request, null);
		const { review } = run!;
		const reviewer = await r.w.t.client({ kind: "worker", session: run!.session as never }, context);
		const owner = await r.w.t.client(r.w.owner, context);
		type Own = Reference<typeof SessionReviews>;
		type Call = (own: Own, ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>;
		const calls: readonly (readonly [string, typeof owner, string, Call])[] = [
			["held", reviewer, run!.session, (own, ctx) => own.held({}, ctx)],
			["report", owner, h.session, (own, ctx) => own.report({ review }, ctx)],
			["workerModel", owner, h.session, (own, ctx) => own.workerModel({}, ctx)],
			["marks", owner, h.session, (own, ctx) => own.marks({}, ctx)],
		];
		// The older reads of a session's worktree, which a worker's gate asks for each command.
		const [worker] = await r.o.rowsOf(h);
		const itself = await r.w.t.client({ kind: "worker", session: worker!.session as never }, context);
		const at = { machine: r.w.machine, folder: worker!.path } as never;
		const older = (name: "own" | "amiss" | "where"): (typeof calls)[number] => [
			name,
			itself,
			worker!.session,
			async (_own, ctx) =>
				(await ctx.get(SessionWorktree, { session: worker!.session as never }))[name]({ at }, ctx),
		];
		// Gone at once, with the call itself, and then a turn later each time: some while it is under way.
		for (const [name, link, session, call] of [...calls, older("own"), older("amiss"), older("where")]) {
			for (let turns = 0; turns < 40; turns++) {
				const gone = new AbortController();
				await link
					.root(
						async (ctx) => {
							const own = await ctx.get(SessionReviews, { session: session as never });
							const calling = call(own, ctx);
							for (let turn = 0; turn < turns; turn++) await new Promise((next) => setImmediate(next));
							gone.abort(new Error("the caller went"));
							await calling;
						},
						withAbortSignal(gone.signal, context),
					)
					.catch(() => undefined);
			}
			// What the server has begun ends before this, asked after it.
			await r.mark(h);
			assert.deepEqual(r.w.t.errors, [], name);
		}
		assert.equal(await r.mark(h), "stopped");
	});
});

describe("a right that is lost at the last moment", () => {
	/** An approved worker of an orchestrator that Bo may configure, with the reviewer in Bo's name; Bo loses what is told. */
	const ofBo = async (key: string) => {
		const { h, place } = await r.orchestrator(`Rights ${key}`);
		const bo = await helper(r.w, h, [{ workspace: place.workspace } as unknown as TestHarness]);
		assert.equal((await r.setReviewer(h, { model: r.reviewer, runs: 5 }, bo.who)).kind, "on");
		await r.worked(h, key);
		assert.equal(await kind(r.ask(h, key)), "approved");
		return { h, bo };
	};
	/** While the worker's worktree is read for the last time: its commit's files come last. */
	const LAST = ["after", "rev-parse --verify", "merge-base"] as const;

	it("tells the orchestrator of no approval", async () => {
		const { h, bo } = await ofBo("told");
		const lose = () => bo.lose("configure");
		const { answer } = await amid(r.w.at.dir, LAST[0], LAST[1], lose, () => r.ask(h, "told", 0), LAST[2]);
		assert.equal(answer.kind, "refused", JSON.stringify(answer));
	});

	it("tells a person who may no longer use the machine nothing that git said", async () => {
		const { h, bo } = await ofBo("read");
		const marks = () => r.person(h.session, (reviews, ctx) => reviews.marks({}, ctx), bo.who);
		assert.equal((await marks())[0]!.state, "approved");
		const { answer } = await amid(r.w.at.dir, LAST[0], LAST[1], () => bo.lose("use"), marks, LAST[2]);
		assert.equal(answer[0]!.state, "notKnown");
	});

	for (const right of ["configure", "use"] as const)
		it(`removes no checkout (${right})`, async () => {
			const { h, bo } = await ofBo(`removal-${right}`);
			const [run] = await r.lines(h);
			await eventually(
				"the reviewer's end",
				async () =>
					!(await r.w.t.host.root((ctx) => isWorking(r.w.t.host as never, run!.session as never, ctx), context)),
			);
			const { review } = run!;
			const discard = () => r.person(h.session, (reviews, ctx) => reviews.discard({ review }, ctx), bo.who);
			const { answer } = await amid(r.w.at.dir, "after", "symbolic-ref --quiet HEAD", () => bo.lose(right), discard);
			assert.equal(answer.kind, "kept", JSON.stringify(answer));
			assert.match(answer.kind === "kept" ? answer.detail : "", /may no longer/);
			assert.equal(existsSync(run!.path), true);
			assert.match(git(r.w.at.shop, "worktree", "list", "--porcelain"), new RegExp(`locked .*${review}`));
			assert.equal((await r.lines(h))[0]!.checkout, "there");
			assert.deepEqual(await r.person(h.session, (reviews, ctx) => reviews.discard({ review }, ctx)), {
				kind: "removed",
			});
		});
});

it("a role that ends in a call that is stopped just then takes its reviewer along", async () => {
	const { h, place } = await r.orchestrator("Role cut off");
	const { command, go } = r.waiting();
	let turns = 0;
	r.reviewers.set("cutoff", (given, at, asked) => {
		turns = Math.max(turns, at);
		return at === 0 ? bash(command) : approves(given, at - 1, asked);
	});
	await r.worked(h, "cutoff");
	assert.equal(await kind(r.ask(h, "cutoff", 0)), "reviewing");
	// Out of its project the next call ends the role; who made that call goes as the role is taken and before the rest.
	const elsewhere = await r.o.project("Elsewhere", r.worker);
	await r.w.as(async (ctx) => {
		const from = withTicks(await ctx.get(Workspace, { workspace: place.workspace }), "move")!;
		await from.moveWorkspace({ workspace: h.workspace, to: elsewhere.workspace }, ctx);
	});
	const gone = new AbortController();
	const { host } = r.w.t;
	const { root } = host;
	host.root = ((work: (own: never) => unknown, ctx: never) =>
		root.call(
			host,
			(async (own: Ctx<PiRoamPrincipal>) => {
				const { get } = own;
				Object.defineProperty(own, "get", {
					configurable: true,
					value: async (contract: { readonly name: string }, params: never) => {
						if (contract.name === ReviewsStore.name && !gone.signal.aborted) {
							gone.abort(new Error("the caller went"));
							await new Promise((next) => setTimeout(next, 200));
						}
						return (get as (...args: unknown[]) => Promise<unknown>).call(own, contract, params);
					},
				});
				return work(own as never);
			}) as never,
			ctx,
		)) as never;
	try {
		await h.host
			.root(
				async (ctx) => (await ctx.get(SessionWorkers, { session: h.session })).list({}, ctx),
				withAbortSignal(gone.signal, context),
			)
			.catch(() => undefined);
		assert.equal(gone.signal.aborted, true);
		await eventually("the run's end", async () => (await r.lines(h))[0]!.endedAt !== null);
	} finally {
		host.root = root;
	}
	assert.deepEqual(
		(await r.lines(h)).map(({ state, why }) => [state, why]),
		[["failed", "turnedOff"]],
	);
	await new Promise((next) => setTimeout(next, 2000));
	await go();
	await new Promise((next) => setTimeout(next, 2000));
	assert.equal(turns, 0, "its agent was stopped in its command");
});

describe("a checkout whose session was never made", () => {
	it("is removed as any other", async () => {
		const { h } = await r.orchestrator("No session", {}, 1);
		await r.worked(h, "nosession");
		const file = join(r.w.at.dir, "bin", "git");
		const real = join(git(r.w.at.dir, "--exec-path"), "git");
		await writeFile(file, `#!/bin/sh\ncase "$*" in "read-tree"*) exit 1;; esac\nexec '${real}' "$@"\n`, {
			mode: 0o755,
		});
		try {
			await r.ask(h, "nosession", 0);
		} finally {
			await rm(file);
		}
		const [run] = await r.lines(h);
		assert.deepEqual([run!.state, run!.why, run!.session, run!.checkout], ["failed", "notHeld", "", "there"]);
		assert.equal(existsSync(run!.path), true);
		const { review } = run!;
		assert.deepEqual(await r.person(h.session, (reviews, ctx) => reviews.discard({ review }, ctx)), {
			kind: "removed",
		});
		assert.equal(existsSync(run!.path), false);
	});
});

it("a repository whose folder of worktrees is spelled otherwise on the disk has its reviews, too", async (t) => {
	const shop = join(r.w.at.dir, "spelled");
	git(r.w.at.dir, "clone", "--quiet", r.w.at.origin, shop);
	const folder = join(r.w.at.dir, "Spelled.WORKTREES");
	await mkdir(folder);
	if (!existsSync(`${shop}.worktrees`)) return t.skip("the disk tells apart what differs in case");
	const { h } = await r.orchestrator("Spelled", { folder: shop });
	await r.worked(h, "spelled");
	const answer = await r.ask(h, "spelled");
	assert.equal(answer.kind, "approved", JSON.stringify(await r.lines(h)));
	const [run] = await r.lines(h);
	assert.equal(run!.path.startsWith(`${folder}/review-`), true, run!.path);
	const { review } = run!;
	assert.equal(await kind(r.person(h.session, (reviews, ctx) => reviews.discard({ review }, ctx))), "removed");
});
