// What a worker was told, read from its conversations: every word from outside, whose it is, in the order it came, and no
// other; what of it can't be handed on; and which of a reviewer's answers judged its assignment.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { givenOf, taskFrom } from "../review-subject.ts";
import { MESSAGES_MAX } from "../review-task.ts";
import { isAssigned, Words } from "../told.ts";
import { agent, OURS, PERSON, Talks } from "./talks.ts";

const O = "s-orchestrator";
const wordsOf = (talks: Talks, words = new Words()) => words.of(talks.durable(), 1 as never, O as never, context);
const taskOf = async (talks: Talks, waiting = 0) => taskFrom(await wordsOf(talks), waiting);
const NO_RULES = { rules: null, unread: false };

describe("what a session was told", () => {
	it("is every word from outside, whoever's, in the order it came, with an answer's question; nobody is named", async () => {
		const talks = new Talks();
		talks.say(agent(O), "Do it.");
		talks.answers();
		const helper = talks.open();
		talks.say({ kind: "conversation", conversation: "1", name: "main", main: true }, "Subtask.", helper);
		const asked = talks.asks({ question: "Round up?", why: "The task names none.", choices: ["Up", "Down"] }, helper);
		talks.say(PERSON, "Be quick.");
		talks.replies(asked, "Down", helper);
		talks.say({ kind: "subagent", conversation: "2", name: "helper", outcome: "answered" }, "I rounded.");
		talks.replies(talks.asks({ question: "Ship it?" }, 1, true), "No");
		talks.replies(talks.asks({ question: "Anybody?" }));
		talks.say(agent("s-other"), "I changed the API.");
		talks.say(OURS, "A reviewer looked at commit x.");
		talks.say({ kind: "plugin", plugin: "some.hook", name: "Hook" }, "The build is red.");
		for (const kind of ["pi.reset", "pi.compaction", "pi.user", "pi.things.request-status"])
			talks.add({ in: 1, kind, model: [{ role: "user", content: "Not said by anybody." }] });
		talks.add({ in: 1, kind: "somebody.elses", model: [{ role: "user", content: "Who knows." }] });
		talks.say(agent(O), "Do it.");
		const { told, whole, cut } = await taskOf(talks);
		const word = (from: string, text: string, question = "") => ({ from, text, question });
		assert.deepEqual(told, [
			word("orchestrator", "Do it."),
			word("person", "Be quick."),
			word("answer", "Down", "Round up?\nWhy: The task names none.\nChoices: Up / Down"),
			word("answer", "No", "Ship it?"),
			word("agent", "I changed the API."),
			word("plugin", "The build is red."),
			word("other", "Who knows."),
			word("orchestrator", "Do it."),
		]);
		assert.deepEqual([whole, cut, JSON.stringify(told).includes("Anna")], [true, false, false]);
	});

	it("is another task with each word more, said again too, and the same whoever reads it when", async () => {
		const talks = new Talks();
		const seen = new Set<string>();
		const kept = new Words();
		const is = async (another: boolean) => {
			const { digest } = taskFrom(await wordsOf(talks, kept), 0);
			assert.equal(digest, (await taskOf(talks)).digest, "a process that knows none of it says the same");
			assert.equal(!seen.has(digest), another);
			seen.add(digest);
		};
		talks.say(agent(O), "Do it.");
		await is(true);
		talks.answers();
		talks.say(OURS, "A reviewer looked at commit x.");
		await is(false);
		talks.say(PERSON, "Go on.");
		await is(true);
		talks.say(PERSON, "Go on.");
		await is(true);
		const branch = talks.open();
		talks.say(PERSON, "Go on.", branch);
		await is(true);
		assert.notEqual((await taskOf(talks, 1)).digest, (await taskOf(talks)).digest, "one on its way is known to be");
	});

	it("is not whole with a picture, people's own talk, an answer to nobody knows what, or a word on its way", async () => {
		const with_ = async (act: (talks: Talks) => void, waiting = 0) => {
			const talks = new Talks();
			talks.say(agent(O), "Do it.");
			act(talks);
			return givenOf(await taskOf(talks, waiting), NO_RULES).missing;
		};
		assert.deepEqual(
			await with_((talks) => talks.say(PERSON, "See.", 1, [{ type: "text", text: "a file's text" }])),
			[],
		);
		assert.deepEqual(await with_((talks) => talks.say(PERSON, "See.", 1, [{ type: "image" }])), ["unknown"]);
		assert.deepEqual(await with_((talks) => talks.say(PERSON, "See.", 1, [], { chat: { messages: 2 } })), [
			"unknown",
		]);
		assert.deepEqual(await with_((talks) => talks.replies("call_gone", "Yes")), ["unknown"]);
		assert.deepEqual(await with_(() => {}, 1), ["unknown"]);
	});

	it("keeps the task and the newest words where all are too many, and says so", async () => {
		const talks = new Talks();
		const long = "x".repeat(MESSAGES_MAX - 2);
		talks.say(agent(O), long);
		talks.say(PERSON, "old");
		talks.say(PERSON, long);
		talks.say(agent(O), "n");
		const { given, missing } = givenOf(await taskOf(talks), NO_RULES);
		assert.deepEqual(
			given.told.map(({ text }) => text),
			[long, long, "n"],
		);
		assert.deepEqual(missing, ["messagesCut"]);
	});
});

describe("a reviewer's answer", () => {
	it("judges its assignment only where that came before it, from this plugin and for this checkout", async () => {
		const path = '/r.worktrees/review-1"';
		const text = (at = path) => `You review one commit.\n\nCheckout: ${at} (commit c, base b).`;
		const says = async (...acts: readonly ((talks: Talks) => void)[]) => {
			const talks = new Talks();
			for (const act of acts) act(talks);
			return isAssigned((await talks.durable().conversation(1 as never, context))!, path, context);
		};
		const [assigned, answers] = [(talks: Talks) => talks.say(OURS, text()), (talks: Talks) => talks.answers()];
		assert.equal(await says(assigned, answers), true);
		assert.equal(await says(assigned, answers, (talks) => talks.say(PERSON, "Well?"), answers), true);
		assert.equal(await says(answers, assigned), false, "it came while that turn was under way");
		assert.equal(await says((talks) => talks.say(PERSON, "Review it."), answers), false);
		assert.equal(await says((talks) => talks.say(PERSON, text()), answers), false, "a person's copy of it");
		assert.equal(await says((talks) => talks.say(OURS, text("/r.worktrees/review-2")), answers), false);
	});
});
