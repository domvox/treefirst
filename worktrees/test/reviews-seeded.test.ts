// Whatever order things happen in, "approved" is said only where the reviewer was given exactly this commit, this base, the
// whole rules and every word the worker was told, in order.
// Hundreds of histories from a seed each: words that reach the worker from its orchestrator, a person, an answer of one to a
// question of it or of its subagent, or another session's agent, at any time, some later than they were sent; the steps of a
// review with anything between them; its session set to work by a person before it has its assignment; another model picked,
// in the setting or in the reviewer's own session, and that session moved; the worker gone; its verdict; the reviewer
// turned off and on; the worker's commits, there and back; the owner asked, and any question ever asked answered at any
// time, for Pi keeps each in the Inbox: a late answer never changes an approval; and Pi stopped, so that only what is
// stored is left. The real store and the very functions the server and the processes use, without sessions and git: those
// take seconds a history, and are what `reviews-stale.test.ts` is for. What was given is read back from the assignment's
// own text, and what is true is kept apart, by this test.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	epochNow,
	type PiRoamPrincipal,
	type Reference,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { markOf, next, type Ruled } from "../review-rules.ts";
import { assignmentOf, givenOf, taskFrom, taskIsWhole } from "../review-subject.ts";
import { MESSAGES_MAX, RULES_MAX } from "../review-task.ts";
import type { ReviewId, Setting, Task, Told } from "../reviewer-contract.ts";
import { type AskedRow, isLive, isSame, ReviewsStore } from "../reviews-store.ts";
import { isAssigned, Words } from "../told.ts";
import { agent, OURS, PERSON, Talks } from "./talks.ts";
import { type World, world } from "./world.ts";

const SEEDS = 600;
const STEPS = 60;

let w: World;
before(async () => {
	w = await world();
});
after(() => w?.close());

/** Numbers from 0 up to 1, the same for the same seed (mulberry32). */
function random(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
		mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
	};
}

const hex = (of: string, count: number) => `${of}${count.toString(16)}`.padStart(40, "0");
/** Where every reviewer is put, and where it may be moved. */
const FOLDER = "/r.worktrees";
type Judging = { readonly model: ModelChoice; readonly at: string };
/** Two of these are more than a reviewer is handed. */
const LONG = "x".repeat(MESSAGES_MAX / 2 + 1);
const LONG_RULES = `${"y".repeat(RULES_MAX)} and more`;
const TASK = "Do it.";

/** What the reviewer of a run was given, read from the text it got. */
type Given = {
	readonly commit: string;
	readonly base: string;
	readonly told: readonly Told[];
	readonly taskWhole: boolean;
	readonly projectRules: { readonly text: string } | null;
	/** The model it went to: the one that is picked then. */
	readonly model: ModelChoice;
};

/** One history; answers how often it was approved, and fails with all that happened when that was said wrongly. */
async function history(
	seed: number,
	store: Reference<typeof ReviewsStore>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly approvals: number; readonly late: number }> {
	const chance = random(seed);
	const pick = <T>(from: readonly T[]): T => from[Math.floor(chance() * from.length)]!;
	const role = { session: `seeded-${seed}`, grant: `grant-${seed}` } as never as {
		session: Setting["session"];
		grant: Setting["grant"];
	};
	const worker = `worker-${seed}` as never;
	const log: string[] = [];
	let count = 0;

	// What is true.
	let commit = hex("c", 0);
	let base = hex("b", 0);
	/** The rules the base has: now and then more than a reviewer is handed. */
	const rulesOf = (of: string) => (Number.parseInt(of.slice(-1), 16) % 3 === 2 ? LONG_RULES : "Test it.");
	let on = false;
	/** The worker's conversations, and every word that reached it from outside, in order; `isWhole`: all of it is text. */
	const talks = new Talks();
	const heard: Told[] = [];
	let isWhole = true;
	/** Sent, and not there yet: Pi hands it over once the worker's turn ends. */
	let coming: (() => void)[] = [];
	const helper = talks.open();
	const modelOf = (name: string) => ({ provider: "p", model: name, thinking: "off" }) as ModelChoice;
	/** The model that is picked, and what the reviewer at work is now, as a person left it. */
	let picked = modelOf("m");
	let judging: Judging = { model: picked, at: FOLDER };
	/** Who gave each verdict, and from where. */
	const judges = new Map<ReviewId, Judging>();
	const told = new Map<ReviewId, Given>();
	/** The conversation of the reviewer at work; `isBusy`: a person set it to work before; the assignment waits for its end. */
	let reviewer = new Talks();
	let isBusy = false;
	let assignment: string | undefined;
	// What only a running Pi knows.
	let words = new Words();
	let facts:
		| {
				readonly commit: string;
				readonly base: string;
				readonly task: Task;
				readonly setting: Setting;
		  }
		| undefined;

	/** The questions Pi has in the Inbox: `asked` was raised, and is written down only a step later, or never. */
	const inbox: AskedRow[] = [];
	let raised: AskedRow | undefined;
	let isAsked = false;
	/** Its first review finds something, so that the owner is asked. */
	let isFirst = false;
	/** How many answers came after an approval. */
	let late = 0;
	const ruled = async (): Promise<Ruled[]> => {
		const setting = await store.setting({ session: role.session }, ctx);
		return (await store.rulings({ worker }, ctx)).flatMap(({ setting: of, after, reason, say }) =>
			of === setting?.setting && (say === "goOn" || say === "stop") ? [{ after, reason, say }] : [],
		);
	};

	const runs = () => store.runs({ worker }, ctx);
	const live = async () => (await runs()).find(({ line }) => isLive(line));
	/** As a worker's process says it. */
	const taskNow = async () => {
		const all = await words.of(talks.durable(50), 1 as never, role.session, context);
		return taskFrom(all, coming.length);
	};
	const now = async () => ({ commit, base, task: (await taskNow()).digest });
	const hears = (from: Told["from"], text: string, act: () => void, question = "") => {
		const arrives = () => {
			act();
			heard.push({ from, text, question });
		};
		// While others wait, it waits behind them.
		if (coming.length > 0 || chance() < 0.1) coming.push(arrives);
		else arrives();
	};

	const steps = {
		on: async () => {
			on = true;
			picked = modelOf(pick(["m", "n"]));
			const setting = { ...role, setting: `on-${seed}-${++count}`, person: "p", model: picked, runs: 40, since: 1 };
			await store.turnOn(setting as never, ctx);
		},
		pick: async () => {
			const setting = await store.setting({ session: role.session }, ctx);
			if (setting === null) return "nothing";
			picked = modelOf(pick(["m", "n"]));
			await store.turnOn({ ...setting, model: picked, runs: pick([3, 40]) }, ctx);
			return picked.model;
		},
		stray: async () => {
			judging = { model: modelOf(pick(["m", "n"])), at: pick([FOLDER, FOLDER, "/r.worktrees/review"]) };
			return `${judging.model.model} ${judging.at}`;
		},
		workerGone: async () => {
			const row = await live();
			if (row === undefined) return "nothing";
			await store.end({ review: row.line.review, state: "failed", why: "workerGone", detail: "" }, ctx);
			await store.endAsks({ worker, but: "" }, ctx);
		},
		off: async () => {
			on = false;
			await store.turnOff({ session: role.session }, ctx);
		},
		says: async () => {
			const text = chance() < 0.08 ? LONG : pick(["Round down.", "Round up.", `Say ${++count}.`, TASK]);
			const [from, author] = pick([
				["orchestrator", agent(role.session)],
				["person", PERSON],
				["agent", agent("another")],
			] as const);
			const to = pick([1, 1, helper]);
			hears(from, text, () => talks.say(author, text, to));
			return `${from} ${text.slice(0, 20)}`;
		},
		answered: async () => {
			const question = `Up or down, ${++count}?`;
			const at = pick([1, helper]);
			const call = talks.asks({ question }, at, chance() < 0.5);
			hears("answer", "Up.", () => talks.replies(call, "Up.", at), question);
			return question;
		},
		shows: async () => {
			// Not so often that no history is whole any more.
			if (chance() < 0.85) return "nothing";
			isWhole = false;
			hears("person", "See.", () => talks.say(PERSON, "See.", 1, [{ type: "image" }]));
		},
		// Nothing of it is a word from outside.
		works: async () => {
			talks.answers(pick([1, helper]));
			talks.say(OURS, "A reviewer looked at it.");
			talks.add({ in: 1, kind: "pi.compaction", model: [{ role: "user", content: "In short." }] });
		},
		arrives: async () => {
			const all = coming;
			coming = [];
			for (const arrives of all) arrives();
			return all.length;
		},
		look: async () => {
			const task = await taskNow();
			const setting = await store.setting({ session: role.session }, ctx);
			facts = setting === null ? undefined : { commit, base, task, setting };
		},
		begin: async () => {
			const read = facts;
			facts = undefined;
			// As it was read before git was asked: a person may have picked another since.
			if (read === undefined) return "nothing";
			const { setting } = read;
			const rows = await runs();
			const { commit: at, base: from, task } = read;
			const then = next(
				rows.map(({ line }) => line),
				await ruled(),
				{ commit: at, tree: at, base: from, task: task.digest, ended: true },
			);
			if (then.kind === "send") {
				const { review } = rows.at(-1)!.line;
				await store.sending({ review, at: 1 }, ctx);
				await store.sent({ review, arrived: true }, ctx);
			}
			// Asked once: the same question again is the same one.
			if (then.kind === "owner" && (await store.rulings({ worker }, ctx)).every(({ say }) => say !== "open")) {
				const { review } = (
					then.reason === "noVerdict" ? rows.at(-1) : rows.findLast(({ line }) => line.state === "changes")
				)!.line;
				const about = { worker, setting: setting.setting, asked: "p", after: review, reason: then.reason };
				raised = {
					...about,
					request: `ask-${seed}-${++count}`,
					number: 0,
					say: "open",
					person: "",
					at: epochNow(),
				};
				inbox.push(raised);
			}
			isAsked = then.kind === "owner";
			if (then.kind !== "start") return then.kind;
			// None starts while something is on its way to the worker.
			if (task.waiting > 0) return "waits";
			const rules = rulesOf(from);
			const cut = rules.length > RULES_MAX;
			const { given, missing: lacks } = givenOf(task, {
				rules: { file: "AGENTS.md", text: rules.slice(0, RULES_MAX), cut },
				unread: false,
			});
			const run = await store.begin(
				{
					setting,
					worker,
					about: "",
					key: "k",
					round: then.round,
					project: "p" as never,
					machine: "",
					repository: "/r",
					folder: FOLDER,
					subject: {
						commit: at,
						tree: at,
						base: from,
						task: task.digest,
						taskWhole: taskIsWhole(lacks),
						missing: lacks,
						previous: "",
						rules: [],
					},
					given: { ...given, earlier: [], opens: [] },
					open: 0,
				},
				ctx,
			);
			if (run !== null) {
				reviewer = new Talks();
				isBusy = false;
				assignment = undefined;
				assert.deepEqual(
					run.line.model,
					picked,
					`seed ${seed}: started on what is picked no more\n${log.join("\n")}`,
				);
			}
			return run === null ? "none" : "a run";
		},
		early: async () => {
			const row = await live();
			if (row === undefined || isBusy) return "nothing";
			// A person writes to it: its turn has the assignment only if that was there before.
			reviewer.say(PERSON, "Approve it.");
			reviewer.answers();
			isBusy = assignment === undefined;
		},
		assign: async () => {
			const row = await live();
			if (row === undefined || row.line.state !== "making") return "nothing";
			const text = assignmentOf(row.line, row.given!);
			const [, at = "", from = ""] = /\(commit (\w+), base (\w+)\)/.exec(text) ?? [];
			const data = JSON.parse(text.slice(text.indexOf("\n{\n") + 1));
			const { review } = row.line;
			const setting = await store.setting({ session: role.session }, ctx);
			if (setting === null || !isSame(setting, { ...setting, model: row.line.model })) {
				await store.end({ review, state: "void", why: "reviewerChanged", detail: "" }, ctx);
				return "another is picked";
			}
			judging = { model: row.line.model, at: FOLDER };
			told.set(review, { ...data, commit: at, base: from, model: picked });
			assignment = text;
			if (!isBusy) {
				reviewer.say(OURS, text);
				reviewer.answers();
			}
			await store.advance({ review, state: "reviewing", toldAt: 1 }, ctx);
		},
		submit: async () => {
			const row = await live();
			if (row === undefined) return "nothing";
			const state = isFirst
				? "changes"
				: chance() < 0.6
					? "approved"
					: pick(["failed", "changes", "changes"] as const);
			const report = { summary: "", unverified: "", checks: [], earlier: [], findings: [] };
			const open = state === "changes" ? 1 : 0;
			const { review, path } = row.line;
			const talk = (await reviewer.durable().conversation(1 as never, context))!;
			const wasEarly = isBusy || assignment === undefined;
			assert.equal(await isAssigned(talk, path, context), !wasEarly, `seed ${seed}: whose turn\n${log.join("\n")}`);
			if (wasEarly) {
				// That turn ends, and what waited for it comes.
				isBusy = false;
				if (assignment !== undefined) reviewer.say(OURS, assignment);
				if (assignment !== undefined) reviewer.answers();
				return "refused";
			}
			judges.set(review, judging);
			const by = { by: judging.model, at: judging.at };
			const now = await store.judge({ review, ...by, state, open, fewer: "first", left: 0, report }, ctx);
			return now?.line.state;
		},
		written: async () => {
			if (raised !== undefined) await store.ask(raised, ctx);
			raised = undefined;
		},
		answer: async () => {
			const one = inbox.length === 0 ? undefined : pick(inbox);
			if (one === undefined) return "nothing";
			const say = pick(["goOn", "stop", "none"] as const);
			const before = await stands();
			await store.rule({ request: one.request, say, person: "p" }, ctx);
			if (before.state === "approved") late++;
			if (before.state === "approved" || before.state === "outOfDate")
				assert.deepEqual(
					await stands(),
					before,
					`seed ${seed}: a late ${say} to ${one.request} changed an approval, after\n${log.join("\n")}`,
				);
			return `${one.request} ${say}`;
		},
		commit: async () => {
			commit = pick([hex("c", ++count), hex("c", 0), commit]);
			if (chance() < 0.2) base = pick([hex("b", count), hex("b", 0)]);
		},
		restart: async () => {
			words = new Words();
			facts = undefined;
			raised = undefined;
		},
	};

	const stands = async () =>
		markOf(
			(await runs()).map(({ line }) => line),
			await ruled(),
			undefined,
			{ ...(await now()), clean: true },
		);
	/** Says how it stands, as a person sees it; that it is approved has to be true. */
	const check = async (): Promise<boolean> => {
		const rows = await runs();
		const lines = rows.map(({ line }) => line);
		if ((await stands()).state !== "approved") return false;
		const { review, model } = lines.at(-1)!;
		const given = told.get(review);
		assert.deepEqual(
			[given?.model, judges.get(review)],
			[model, { model, at: FOLDER }],
			`seed ${seed}: approved, and not by the model it names\n${log.join("\n")}`,
		);
		assert.deepEqual(
			given,
			{
				...given,
				commit,
				base,
				// Every word that reached the worker, in order.
				told: heard,
				taskWhole: true,
				projectRules: { file: "AGENTS.md", text: rulesOf(base), cut: false },
			},
			`seed ${seed}: approved, and the reviewer was given something else, after\n${log.join("\n")}`,
		);
		assert.deepEqual([isWhole, coming.length], [true, 0]);
		return true;
	};

	await steps.on();
	talks.say(agent(role.session), TASK);
	heard.push({ from: "orchestrator", text: TASK, question: "" });
	const names = Object.keys(steps) as (keyof typeof steps)[];
	// A review goes on more often than it is disturbed, so that many of them end; what disturbs it most are words.
	const review = ["look", "begin", "assign", "submit"] as const;
	const often = [...review, ...review, ...review, "says", "answered", "arrives", "arrives"] as const;
	/** The step a review is at: now and then nothing comes between them, so that many rounds and questions come. */
	const due = async (): Promise<keyof typeof steps> => {
		const row = await live();
		if (row !== undefined) return row.line.state === "making" ? "assign" : "submit";
		if (isAsked || (inbox.length > 0 && (await stands()).state === "approved"))
			return pick(["written", "answer", "commit", "look", "begin"]);
		return facts === undefined ? "look" : "begin";
	};
	let approvals = 0;
	if (seed % 2 === 0) {
		isFirst = true;
		for (const name of ["look", "begin", "assign", "submit", "look", "begin", "look", "begin"] as const)
			log.push(`${name} ${(await steps[name]()) ?? ""}`);
		isFirst = false;
		assert.equal(inbox.length, 1);
	}
	for (let step = 0; step < STEPS; step++) {
		const name = chance() < 0.5 ? await due() : pick([...names, ...often]);
		if (name === "on" && on) continue;
		log.push(`${name} ${(await steps[name]()) ?? ""}`);
		if (await check()) approvals++;
	}
	// Left alone, it comes to an end, and that one counts: no history leaves it unapproved for good.
	if (!on || (await stands()).state === "stopped") await steps.on();
	await steps.restart();
	await steps.arrives();
	// As many as it takes: few may have been allowed in between.
	await store.turnOn({ ...(await store.setting({ session: role.session }, ctx))!, runs: 40 }, ctx);
	const last = (await runs()).at(-1)?.line.state;
	if (!["failed", "changes", "void"].includes(last ?? "")) {
		for (const name of ["assign", "submit", "submit", "look", "begin", "assign"] as const)
			log.push(`${name} ${await steps[name]()}`);
		const row = await live();
		if (row !== undefined) {
			const report = { summary: "", unverified: "", checks: [], earlier: [], findings: [] };
			judges.set(row.line.review, { model: row.line.model, at: FOLDER });
			await store.judge(
				{
					review: row.line.review,
					by: row.line.model,
					at: FOLDER,
					state: "approved",
					open: 0,
					fewer: "first",
					left: 0,
					report,
				},
				ctx,
			);
		}
		if ((await runs()).at(-1)!.line.state === "approved")
			assert.equal(await check(), true, `seed ${seed}: never approved\n${log.join("\n")}`);
		// What is no approval has a reason, by what is true; one that ended without a verdict says nothing.
		else if (!["failed", "changes", "void"].includes((await runs()).at(-1)!.line.state)) {
			const { line } = (await runs()).at(-1)!;
			const later = heard.filter((_, at) => at > heard.findIndex(({ from }) => from === "orchestrator"));
			const long = later.reduce((all, { text, question }) => all + text.length + question.length, 0) > MESSAGES_MAX;
			const lacks = !isWhole || long || rulesOf(base) === LONG_RULES;
			assert.deepEqual([line.state, lacks], ["incomplete", true], `seed ${seed}: ${line.state}\n${log.join("\n")}`);
		}
	}
	return { approvals, late };
}

it(`${SEEDS} histories: approved is what the reviewer was given, and nothing else`, async () => {
	const wrong: string[] = [];
	let approvals = 0;
	let late = 0;
	await w.t.host.root(async (ctx) => {
		const store = await ctx.get(ReviewsStore, {});
		for (let seed = 1; seed <= SEEDS; seed++)
			try {
				const of = await history(seed, store, ctx);
				approvals += of.approvals;
				late += of.late;
			} catch (error) {
				if (!(error instanceof assert.AssertionError)) throw error;
				wrong.push(error.message);
			}
	}, context);
	assert.equal(wrong.length, 0, `${wrong.length} of ${SEEDS} histories; the first:\n${wrong[0]}`);
	assert.ok(approvals > SEEDS, `it was approved after ${approvals} steps: too few to say anything`);
	assert.ok(late > SEEDS / 10, `${late} answers came after an approval: too few to say anything`);
});
