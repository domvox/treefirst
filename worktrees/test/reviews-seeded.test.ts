// Whatever order things happen in, "approved" is said only where the reviewer was given exactly this commit, this base, the
// whole rules and the whole task.
// Hundreds of histories from a seed each: messages noted, sent, taken back, sent again by the same or another call; the
// steps of a review with anything between them; several messages at once, each sent in its own time; another model picked,
// in the setting or in the reviewer's own session, and that session moved; the worker gone; its verdict; the reviewer turned off and on; the worker's commits, there
// and back; the owner asked, and any question ever asked answered at any time, for Pi keeps each in the Inbox: a late answer
// never changes an approval; words the worker got that nobody noted, at any time; and Pi stopped, so that only what is stored is left. The real store and the very functions the server uses,
// without its sessions and git: those take seconds a history, and are what `reviews-stale.test.ts` is for. What was given
// is read back from the assignment's own text, and what is true is kept apart, by this test.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	epochNow,
	type PiRoamPrincipal,
	type Reference,
} from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, type ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { heardBeside } from "../gate.ts";
import { Jobs } from "../jobs.ts";
import { markOf, next, type Ruled } from "../review-rules.ts";
import { assignmentOf, givenOf, heardPart, sentOf, type Task, taskFrom, taskIsWhole } from "../review-subject.ts";
import { MESSAGES_MAX, RULES_MAX } from "../review-task.ts";
import type { ReviewId, Setting } from "../reviewer-contract.ts";
import { type AskedRow, isLive, isSame, noteTask, ReviewsStore } from "../reviews-store.ts";
import { inOrder } from "../session-workers.ts";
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
const FIRST = "first words";
/** Where every reviewer is put, and where it may be moved. */
const FOLDER = "/r.worktrees";
type Judging = { readonly model: ModelChoice; readonly at: string };
/** Two of these are more than a reviewer is handed. */
const LONG = "x".repeat(MESSAGES_MAX / 2 + 1);
const LONG_RULES = `${"y".repeat(RULES_MAX)} and more`;
const TASK = "Do it.";

/** What the reviewer of a run was given, read from the text it got; `missing`: what was unknown as it began. */
type Told = {
	readonly commit: string;
	readonly base: string;
	readonly task: string;
	readonly messages: readonly string[];
	readonly taskWhole: boolean;
	readonly projectRules: { readonly text: string } | null;
	readonly missing: readonly string[];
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
	/** What the worker was asked or is about to be, in order; `seen`: while a reviewer was on. */
	let asked: {
		readonly id: number;
		readonly call: string;
		readonly text: string;
		readonly seen: boolean;
		/** Whose session's agent sent it; `""`: a person. */
		readonly by: string;
	}[] = [];
	const modelOf = (name: string) => ({ provider: "p", model: name, thinking: "off" }) as ModelChoice;
	/** The model that is picked, and what the reviewer at work is now, as a person left it. */
	let picked = modelOf("m");
	let judging: Judging = { model: picked, at: FOLDER };
	/** Who gave each verdict, and from where. */
	const judges = new Map<ReviewId, Judging>();
	const jobs = new Jobs();
	/** What the worker got, in this order. */
	const got: string[] = [];
	const told = new Map<ReviewId, Told>();
	const missing = new Map<ReviewId, readonly string[]>();
	// What only a running Pi knows.
	let out: { readonly call: string; readonly text: string; readonly noted: boolean }[] = [];
	let facts:
		| {
				readonly commit: string;
				readonly base: string;
				readonly task: Task;
				readonly unseen: readonly string[];
				readonly setting: Setting;
		  }
		| undefined;
	let back: { readonly call: string; readonly text: string } | undefined;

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

	const unseen = () => asked.filter(({ seen }) => !seen).map(({ call }) => call);
	const runs = () => store.runs({ worker }, ctx);
	const live = async () => (await runs()).find(({ line }) => isLive(line));
	/** As the server does before it says anything of the task: what the worker's conversation has, held against the notes. */
	const hear = async () => {
		const items = [{ id: 0, text: TASK, by: role.session as string }, ...asked].map(({ id, text, by }) => ({
			id,
			kind: INPUT_ENTRY,
			data: {
				author: by === "" ? { kind: "person", person: "p", name: "P" } : { kind: "agent", session: by, name: "O" },
			},
			model: [
				{
					role: "user",
					content: [
						{ type: "text", text: "<sender/>" },
						{ type: "text", text },
					],
				},
			],
		}));
		const conversation = async () => ({ entries: async () => ({ items }) });
		const parts = await store.task({ worker }, ctx);
		const open = { durable: { conversation } } as never;
		const what = { by: role.session, ...sentOf(parts) };
		for (const entry of await heardBeside(open, "c" as never, what, ctx))
			await store.note({ worker, orchestrator: role.session, part: heardPart(entry) }, ctx);
	};
	const now = async () => {
		await hear();
		return { commit, base, task: taskFrom(FIRST, await store.task({ worker }, ctx)).digest };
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
		together: async () => {
			// Each takes its own time to be noted and sent; some surely don't arrive.
			const later = async () => {
				for (let turns = Math.floor(chance() * 4); turns > 0; turns--)
					await new Promise((next) => setImmediate(next));
			};
			const seen = on;
			const all = Array.from({ length: 2 + Math.floor(chance() * 2) }, () => `call-${++count}`);
			const waits = all.map(() => ({ arrives: chance() < 0.8 }));
			await Promise.all(
				all.map((call, at) => {
					const text = `Say ${call}.`;
					return inOrder(jobs, worker, {
						note: async () => {
							await later();
							return noteTask(role, worker, { call, text, whole: true }, ctx);
						},
						send: async () => {
							await later();
							if (!waits[at]!.arrives) return { kind: "refused", why: "lost" };
							got.push(call);
							asked.push({ id: ++count, call, text, seen, by: role.session });
							return { kind: "sent" };
						},
						isLost: ({ kind }) => kind === "refused",
						unnote: () => store.unnote({ worker, call }, ctx),
					});
				}),
			);
			return `${all.join()} got ${got.slice(-3).join()}`;
		},
		off: async () => {
			on = false;
			await store.turnOff({ session: role.session }, ctx);
		},
		note: async () => {
			// Said again after it was taken back, by the same call (a tool run again) or by another; or something else.
			const again = back !== undefined && chance() < 0.7 ? back : undefined;
			const call = again !== undefined && chance() < 0.5 ? again.call : `call-${++count}`;
			const text = again?.text ?? (chance() < 0.12 ? LONG : pick(["Round down.", "Round up.", `Say ${count}.`]));
			back = undefined;
			const seen = on;
			const noted = await noteTask(role, worker, { call, text, whole: true }, ctx);
			out.push({ call, text, noted });
			asked.push({ id: ++count, call, text, seen, by: role.session });
			return `${call} ${text.slice(0, 20)}`;
		},
		unnoted: async () => {
			// By a version that notes nothing, by a person, or by an agent of another session.
			// Not so often that no history is whole any more.
			if (chance() < 0.7) return "nothing";
			const by = pick([role.session as string, "", "another"]);
			asked.push({ id: ++count, call: "", text: pick(["Round up.", `Say ${count}.`, TASK]), seen: false, by });
			return by;
		},
		sent: async () => {
			out.shift();
		},
		takenBack: async () => {
			const one = out.pop();
			if (one === undefined) return;
			if (one.noted) await store.unnote({ worker, call: one.call }, ctx);
			asked = asked.filter(({ call }) => call !== one.call);
			back = one;
			return one.call;
		},
		look: async () => {
			await hear();
			const task = taskFrom(FIRST, await store.task({ worker }, ctx));
			const setting = await store.setting({ session: role.session }, ctx);
			facts = setting === null ? undefined : { commit, base, task, unseen: unseen(), setting };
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
				missing.set(run.line.review, read.unseen);
				assert.deepEqual(
					run.line.model,
					picked,
					`seed ${seed}: started on what is picked no more\n${log.join("\n")}`,
				);
			}
			return run === null ? "none" : "a run";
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
			told.set(review, { ...data, commit: at, base: from, missing: missing.get(review)!, model: picked });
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
			const { review } = row.line;
			// A person may have set its session to work before it got the assignment.
			if (row.line.state === "reviewing") judges.set(review, judging);
			const by = { by: judging.model, at: judging.at };
			const now = await store.judge({ review, ...by, state, open, fewer: "first", left: 0, report }, ctx);
			if (row.line.state === "making")
				assert.equal(now, null, `seed ${seed}: a verdict of nothing\n${log.join("\n")}`);
			return now?.line.state ?? "nothing kept";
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
		// Whether a message on its way arrived is not known then: it stays noted.
		restart: async () => {
			out = [];
			facts = undefined;
			back = undefined;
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
				task: TASK,
				// All of them, of which none was sent while nobody noted it, and none left out for its length.
				messages: asked.map(({ text }) => text),
				taskWhole: true,
				missing: [],
				projectRules: { file: "AGENTS.md", text: rulesOf(base), cut: false },
			},
			`seed ${seed}: approved, and the reviewer was given something else, after\n${log.join("\n")}`,
		);
		assert.equal(unseen().length, 0);
		return true;
	};

	await steps.on();
	await noteTask(role, worker, { call: "", text: TASK, whole: true }, ctx);
	const names = Object.keys(steps) as (keyof typeof steps)[];
	// A review goes on more often than it is disturbed, so that many of them end; and what disturbs it most is a message
	// taken back and said again, which leaves everything as it was but for what the reviewer was given.
	const review = ["look", "begin", "assign", "submit"] as const;
	const often = [...review, ...review, ...review, "note", "takenBack", "note", "takenBack"] as const;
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
	// As many as it takes: few may have been allowed in between.
	await store.turnOn({ ...(await store.setting({ session: role.session }, ctx))!, runs: 40 }, ctx);
	const last = (await runs()).at(-1)?.line.state;
	if (!["failed", "changes", "void"].includes(last ?? "")) {
		for (const name of ["assign", "submit", "look", "begin", "assign"] as const)
			log.push(`${name} ${await steps[name]()}`);
		const row = await live();
		if (row !== undefined) {
			const report = { summary: "", unverified: "", checks: [], earlier: [], findings: [] };
			judges.set(row.line.review, { model: row.line.model, at: FOLDER });
			await store.advance({ review: row.line.review, state: "reviewing" }, ctx);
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
			const long = asked.reduce((all, { text }) => all + text.length, 0) > MESSAGES_MAX;
			const lacks = unseen().length > 0 || long || rulesOf(base) === LONG_RULES;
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
