// An ordinary day, whole: two workers at once, a question one of them asks a person, a problem the reviewer finds in the
// other's work and its fix, one more message to each. Every review ends in a verdict and every worker is approved: what
// keeps an approval from counting has to stay out of the way of those who do nothing special.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { approves, bash, commitsOnce, eventually, finds, type Given, type R, reviewing } from "./reviewing.ts";

let r: R;
before(async () => {
	r = await reviewing({ prompt: true });
});
after(() => r?.close());

it("two workers, a question answered by a person, a problem, its fix, and one more message: all approved, nothing incomplete", async () => {
	const { h } = await r.orchestrator("A day");
	const given = new Map<string, Given>();
	const ANSWER = "Round down, always.";
	const ask =
		'return JSON.stringify(await tools.pi__things__workspace__ask({ question: "Up or down?", choices: ["Up", "Round down, always."] }));';
	r.workers.set("prices", (at, asked) => {
		const newest = asked.said.findLast(({ role }) => role === "user")!.text;
		if (at === 0 && newest.includes("Do prices.")) return [["codemode", { code: ask }]];
		return newest.includes("Do prices.") ? "I asked, and wait." : commitsOnce(at, asked);
	});
	for (const key of ["prices", "stock"])
		r.reviewers.set(key, (its, at, asked) => {
			given.set(key, its);
			// It looks around first, as one does.
			if (at === 0) return bash("git log --oneline -3 && ls");
			const isFirst = key === "stock" && its.earlier.length === 0 && its.told.length === 1;
			return (isFirst ? finds(1) : approves)(its, at - 1, asked);
		});
	await Promise.all(["prices", "stock"].map((key) => r.worked(h, key)));
	const [question] = (await r.inbox()).filter(({ description }) => description.includes("Up or down?"));
	await r.reply(question!.request, ANSWER);
	const [prices, stock] = (await r.o.rowsOf(h)).sort((one, two) => (one.key < two.key ? -1 : 1));
	await eventually("its work", async () => (await r.o.answersOf(prices!.session)) === 2);
	const verdicts = await Promise.all(["prices", "stock"].map((key) => r.ask(h, key)));
	assert.deepEqual(
		verdicts.map(({ kind }) => kind),
		["approved", "changes"],
	);
	assert.deepEqual(given.get("prices")!.told, [
		{ from: "orchestrator", text: "Do prices.", question: "" },
		{ from: "answer", text: ANSWER, question: `Up or down?\nChoices: Up / ${ANSWER}` },
	]);
	await r.done(h, "stock");
	assert.equal((await r.ask(h, "stock")).kind, "approved");
	const states = async () => (await r.marks(h)).map(({ state }) => state);
	assert.deepEqual(await states(), ["approved", "approved"]);
	for (const key of ["prices", "stock"]) {
		assert.equal((await r.o.message(h, key, `more-${key}`)).kind, "sent");
		await r.done(h, key);
		assert.equal((await r.ask(h, key)).kind, "approved");
		assert.equal(given.get(key)!.told.at(-1)!.text, "Go on.");
	}
	assert.deepEqual(await states(), ["approved", "approved"]);
	const all = await Promise.all(
		[prices!, stock!].map(async ({ worker }) => (await r.runsOf(worker)).map(({ line }) => line)),
	);
	assert.deepEqual(
		all.map((lines) => lines.map(({ state, missing }) => [state, ...missing])),
		[
			[["approved"], ["approved"]],
			[["changes"], ["approved"], ["approved"]],
		],
	);
	assert.deepEqual(r.w.t.errors, []);
});
