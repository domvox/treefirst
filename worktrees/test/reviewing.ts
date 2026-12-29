// What the tests of the Reviewer share: an orchestrator whose workers and reviewers are sessions in processes of their
// own, on models of two providers that play what a case says (`models.ts`), and the calls of its agents and its person.

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type RequestInbox as Inbox,
	type PiRoamPrincipal,
	type Reference,
	Request,
	RequestInbox,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { PagePerson, TestHarness } from "@earendil-works/pi-roam/v1/testing";
import {
	type AskAnswer,
	type Finding,
	type ReviewLine,
	type ReviewMark,
	SessionReviews,
	type SettingAnswer,
	type Told,
	type Verdict,
} from "../reviewer-contract.ts";
import { ReviewsStore } from "../reviews-store.ts";
import { type Asked, httpModels, type Model, newest, type Reply, turn } from "./models.ts";
import { orchestration, started } from "./orchestration.ts";
import { git } from "./repositories.ts";
import { world } from "./world.ts";

/** The data a reviewer was given with its assignment. */
export type Given = {
	readonly told: readonly Told[];
	/** The first words of its orchestrator, and all the others. */
	readonly task: string;
	readonly messages: readonly string[];
	readonly taskWhole: boolean;
	readonly projectRules: { readonly file: string; readonly text: string } | null;
	readonly rulesChanged: readonly string[];
	readonly earlier: readonly { readonly finding: string; readonly open: boolean; readonly what: string }[];
	/** Its checkout, and the commit. */
	readonly path: string;
	readonly commit: string;
	readonly base: string;
};
/** What a model does at a turn of the run it is in (0: the first). */
export type Plays = (turn: number, asked: Asked) => Reply | Promise<Reply>;
export type Reviews = (given: Given, turn: number, asked: Asked) => Reply | Promise<Reply>;

/** The key of what a reviewer does that got no assignment. */
export const UNASSIGNED = "";

/** Words of a worker's last answer that no reviewer may ever see. */
export const ANSWER = "WORKER-ANSWER-c41";

export const finding = (over: Partial<Finding> = {}) => ({
	kind: "defect" as Finding["kind"],
	file: "readme",
	line: 1,
	what: "Zero is shown as free",
	consequence: "Customers see a wrong offer",
	shown: "I ran it",
	...over,
});
const VERDICT: Verdict = {
	verdict: "approve",
	summary: "Looked at it.",
	unverified: "",
	checks: [],
	earlier: [],
	findings: [],
};
/** The call that hands in a verdict. */
export const submit = (over: Partial<Record<keyof Verdict, unknown>> = {}): Reply => [
	[
		"codemode",
		{ code: `return await tools.domko__worktrees__reviews__submit(${JSON.stringify({ ...VERDICT, ...over })});` },
	],
];
export const bash = (command: string): Reply => [["bash", { command }]];

/** The assignment in `asked`, read back from its text. */
function givenIn({ said }: Asked): Given | undefined {
	const text = said.find((each) => each.role === "user" && each.text.includes("You review one commit"))?.text;
	if (text === undefined) return undefined;
	const [, path = "", commit = "", base = ""] = /^Checkout: (.+) \(commit (\w+), base (\w+)\)/m.exec(text) ?? [];
	const data = JSON.parse(text.slice(text.indexOf("\n{\n") + 1));
	const told: readonly Told[] = data.told;
	const first = told.find(({ from }) => from === "orchestrator");
	const messages = told.filter((each) => each !== first).map((each) => each.text);
	return { ...data, task: first?.text ?? "", messages, path, commit, base };
}

let commits = 0;
/** A worker that commits another line of `work` for each input, and ends with an answer. */
export const commitsOnce: Plays = (at) =>
	at === 0
		? bash(`echo ${++commits} >> work && git add work && git commit --quiet -m "Work ${commits}"`)
		: `${ANSWER} All is done and tested.`;
/** A reviewer that approves at once, whatever was open. */
export const approves: Reviews = ({ earlier }, at) =>
	at === 0
		? submit({ earlier: earlier.map((each) => ({ finding: each.finding, now: "fixed", shown: "It is gone" })) })
		: "Handed in.";
/** A reviewer that finds `count` new problems each time, and says every earlier one is fixed. */
export const finds =
	(count: number): Reviews =>
	({ earlier }, at) =>
		at === 0
			? submit({
					verdict: "changes",
					earlier: earlier
						.filter(({ open }) => open)
						.map((each) => ({ finding: each.finding, now: "fixed", shown: "Gone" })),
					findings: Array.from({ length: count }, () => finding()),
				})
			: "Handed in.";

/** A world with both models; `workers` and `reviewers` by the task's key, `commitsOnce` and `approves` where none is. */
export async function reviewing({ prompt = false }: { readonly prompt?: boolean } = {}) {
	const workers = new Map<string, Plays>();
	const reviewers = new Map<string, Reviews>();
	const reviews: Model = (asked) => {
		// Pi has it sum up its own conversation, the assignment in it.
		if (newest(asked).includes("Keep each section concise.")) return "Summed up.";
		const given = givenIn(asked);
		// Set to work by somebody else: what it does then a case says under `UNASSIGNED`.
		if (given === undefined)
			return (
				reviewers.get(UNASSIGNED)?.(undefined as never, turn(asked), asked) ??
				`I got no assignment: ${newest(asked).slice(0, 100)}`
			);
		return (reviewers.get(keyIn(given.task)) ?? approves)(given, turn(asked), asked);
	};
	const keyIn = (task: string) => /Do ([\w-]+)\./.exec(task)?.[1] ?? "";
	const models = await httpModels(
		{
			worker: (asked) => {
				const task = asked.said.find(({ role, text }) => role === "user" && /Do [\w-]+\./.test(text))?.text ?? "";
				return (workers.get(keyIn(task)) ?? commitsOnce)(turn(asked), asked);
			},
			reviewer: reviews,
			// Another one a person may pick for it, which answers the same.
			second: reviews,
		},
		{ twin: "reviewer" },
	);
	const w = await world({ dataDir: models.dataDir, prompt });
	const choices = await models.choices(w);
	const [worker, reviewer, second] = [choices.worker!, choices.reviewer!, choices.second!];
	/** The reviewer's model by its very id, of another provider. */
	const twin = choices.twin!;
	const o = orchestration(() => w);

	/** Runs `act` as the agents of `h`'s session, or as `of`'s, on session `of`'s reviews. */
	const agents = <T>(
		h: TestHarness,
		act: (reviews: Reference<typeof SessionReviews>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
		of = h.session,
	): Promise<T> => h.host.root(async (ctx) => act(await ctx.get(SessionReviews, { session: of }), ctx), context);
	/** Runs `act` as person `who`, the owner by default. */
	const person = <T>(
		session: SessionId,
		act: (reviews: Reference<typeof SessionReviews>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
		who?: PagePerson,
	): Promise<T> => w.as(async (ctx) => act(await ctx.get(SessionReviews, { session }), ctx), who);
	const setReviewer = (
		h: TestHarness,
		on: { readonly model: ModelChoice; readonly runs: number } | null = { model: reviewer, runs: 10 },
		who?: PagePerson,
	): Promise<SettingAnswer> => person(h.session, (reviews, ctx) => reviews.setReviewer({ on }, ctx), who);
	const ask = (h: TestHarness, key: string, waitSeconds = 60): Promise<AskAnswer> =>
		agents(h, (reviews, ctx) => reviews.ask({ key, waitSeconds }, ctx));
	/** An orchestrator in a project of its own with the reviewer on. */
	const orchestrator = async (name: string, options: Parameters<typeof o.project>[2] = {}, runs = 10) => {
		const place = await o.project(name, worker, options);
		const h = await o.orchestrator(place, options.folder);
		const on = await setReviewer(h, { model: reviewer, runs });
		assert.equal(on.kind, "on", JSON.stringify(on));
		return { place, h };
	};
	/** Starts the worker of `key`, and waits until it did its task. */
	const worked = async (h: TestHarness, key: string) => {
		const one = started(await o.start(h, key));
		await done(h, key);
		return one;
	};
	/** Waits until the worker of `key` ended its run. */
	const done = async (h: TestHarness, key: string) => {
		const read = await o.read(h, key);
		assert.equal(read.kind === "read" && read.state, "idle", JSON.stringify(read));
	};
	const rows = (h: TestHarness, server = w.t.host) =>
		server.root(async (ctx) => {
			const live = await ctx.get(ReviewsStore, {});
			const [worker] = await o.rowsOf(h);
			return worker === undefined ? [] : live.runs({ worker: worker.worker }, ctx);
		}, context);
	const runsOf = (worker: ReviewLine["worker"]) =>
		w.t.host.root(async (ctx) => (await ctx.get(ReviewsStore, {})).runs({ worker }, ctx), context);
	const lines = async (h: TestHarness): Promise<readonly ReviewLine[]> => (await rows(h)).map(({ line }) => line);
	const marks = (h: TestHarness): Promise<readonly ReviewMark[]> =>
		person(h.session, (reviews, ctx) => reviews.marks({}, ctx));
	/** The mark of the only worker of `h`. */
	const mark = async (h: TestHarness) => (await marks(h))[0]?.state;
	/** What `who` is asked and has not answered. */
	const inbox = (who?: PagePerson) =>
		w.as(async (ctx) => {
			const held: Reference<typeof Inbox> = await ctx.get(RequestInbox, {});
			return (await held.actionablePage({ limit: 100 }, ctx)).rows;
		}, who);
	/** Answers question `request` with `text`, or declines it. */
	const reply = (request: string, text: string | null, who?: PagePerson) =>
		w.as(async (ctx) => {
			const held = await ctx.get(Request, { request: request as never });
			const can = held as unknown as Record<"answer" | "decline", (args: unknown, ctx: unknown) => Promise<unknown>>;
			await (text === null ? can.decline({}, ctx) : can.answer({ answer: { text } }, ctx));
		}, who);
	const reviewSessions = async (h: TestHarness) => (await lines(h)).map(({ session }) => session);
	const trees = (repository = w.at.shop) => git(repository, "worktree", "list").split("\n").length;
	let waits = 0;
	/** A command that runs until the case says `go`, so that nothing depends on how fast the machine is. */
	const waiting = () => {
		const file = join(w.at.dir, `go-${++waits}`);
		const command = `while [ ! -e '${file}' ]; do sleep 0.1; done`;
		return { command, go: () => writeFile(file, "") };
	};
	const close = async () => {
		await w.close();
		models.close();
	};
	return {
		w,
		o,
		models,
		worker,
		reviewer,
		second,
		twin,
		workers,
		reviewers,
		agents,
		person,
		setReviewer,
		ask,
		orchestrator,
		worked,
		done,
		rows,
		runsOf,
		lines,
		marks,
		mark,
		inbox,
		reply,
		reviewSessions,
		trees,
		waiting,
		close,
	};
}
export type R = Awaited<ReturnType<typeof reviewing>>;

/** Runs `work` as if it were `ms` later: the server is in this process, so its clock is this one. */
export async function later<T>(ms: number, work: () => Promise<T>): Promise<T> {
	const { now } = Date;
	Date.now = () => now() + ms;
	try {
		return await work();
	} finally {
		Date.now = now;
	}
}

/** Waits for `there`, 30 seconds at most. */
export async function eventually(what: string, there: () => boolean | Promise<boolean>): Promise<void> {
	for (let tries = 0; tries < 600; tries++) {
		if (await there()) return;
		await new Promise((next) => setTimeout(next, 50));
	}
	throw new Error(`never: ${what}`);
}
