// What Metro says of a line (`metro-words.ts`), against the server's own answers for facts (`metro-lines.ts`), so that no
// state here is made up: each text that is there is said of some line, no branch but origin's default one goes unnamed, and
// checks that did not run are never told as passed.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { messages } from "../messages.ts";
import { type Line, STATIONS, type Wait } from "../metro-contract.ts";
import { type LineFacts, lineOf, notKnown } from "../metro-lines.ts";
import { drawnOf } from "../metro-look.ts";
import { metroEn, metroPl } from "../metro-messages.ts";
import { besideOf, captionOf, MARK_WORDS, saidOf, sentenceOf, type T, WHY, waitWords } from "../metro-words.ts";
import { factsOf, forgeOf, gitOf, pullOf, type Reads, reviewOf, type Says } from "./metro-facts.ts";
import { AT } from "./metro-fixtures.ts";

const [HERE, OTHER] = ["a".repeat(40), "b".repeat(40)];

type Words = Readonly<Record<string, string | ((...args: never[]) => string)>>;
/** The texts of `words` as a page gets them; `said` collects which. */
const speak = (words: Words, said = new Set<string>()): T =>
	((key: string, ...args: never[]) => {
		said.add(key);
		const own = words[key];
		assert.ok(own !== undefined, key);
		return typeof own === "function" ? own(...args) : own;
	}) as unknown as T;
const pl = speak(metroPl.messages as Words);

const wordsOf = (t: T, line: Line, wait: Wait | undefined) => (wait === undefined ? "" : waitWords(t, line, wait));
/** All that is said of `line`, by where it stands. */
const allOf = (t: T, line: Line) => ({
	sentence: sentenceOf(t, line),
	waits: line.waits.map((wait) => waitWords(t, line, wait)),
	captions: STATIONS.map((at) => `${captionOf(t, line, at)}${besideOf(t, line, at)}`),
	facts: STATIONS.map((at) => saidOf(t, line, at)),
});

/** A line at rest with commits, and what git (`reads`), the forge (`says`) and Pi (`more`) have of it. */
const line = (says: Says, reads: Reads = {}, more: Partial<LineFacts> = {}): Line =>
	lineOf(factsOf(1, gitOf(HERE, { count: 2, ...reads }), forgeOf(HERE, { ...reads, ...says } as Says), more));
const pull = (into = "main", more: Parameters<typeof pullOf>[3] = {}, at = HERE) =>
	pullOf(18, "Skróty", at, { base: into, ...more });
const approved = { commit: HERE, reviews: [reviewOf(HERE)] };
const [NONE, PASSED, SKIPPED, PARTLY] = [
	{ passed: 0, failed: 0, pending: 0 },
	{ passed: 3, failed: 0, pending: 0 },
	{ passed: 0, failed: 0, pending: 0, skipped: 2 },
	{ passed: 3, failed: 0, pending: 0, skipped: 1 },
];

/** Every line there is of these, with what else a line can be. */
function* lines(): Generator<Line> {
	const agents: readonly Partial<LineFacts>[] = [
		{},
		{ agent: "working", settled: false },
		{ agent: "failed" },
		{ agent: "unstarted" },
		{ draft: "A draft" },
		{ asks: [{ request: "r", question: true, text: "Which one?" }] },
		{ asks: [{ request: "r", question: false, text: "The network" }] },
	];
	const checks = [
		null,
		notKnown("unclear", "tea took too long"),
		NONE,
		PASSED,
		SKIPPED,
		PARTLY,
		{ passed: 1, failed: 1, pending: 1, skipped: 1 },
		{ passed: 1, failed: 0, pending: 2 },
	];
	const reviews = (at: string) => [
		notKnown("unclear"),
		{ commit: at, reviews: [] },
		{ commit: at, reviews: [reviewOf(at)] },
		{ commit: at, reviews: [reviewOf(at), reviewOf(OTHER, { by: "ania" })] },
		{ commit: at, reviews: [reviewOf(at, { said: "changes" }), reviewOf(OTHER, { by: "ania", said: "changes" })] },
		{ commit: at, reviews: [reviewOf(at, { said: "changes" }), reviewOf(at, { by: "", said: "changes" })] },
		{ commit: at, reviews: [reviewOf(OTHER), reviewOf(OTHER, { by: "ania" })] },
		{ commit: at, reviews: [reviewOf(at, { stale: true })] },
	];
	for (const more of agents) {
		for (const count of [0, 2]) yield line({}, { count }, more);
		yield line({ pull: pull("main", { state: "merged" }) }, { count: 0 }, more);
		for (const uncommitted of [0, 2])
			for (const [at, stands] of [
				[HERE, "same"],
				[OTHER, "ahead"],
				[OTHER, "other"],
			] as const)
				for (const state of ["open", "draft", "merged", "closed"] as const)
					for (const into of ["main", "release", ""])
						for (const checked of checks)
							for (const reviewed of reviews(at))
								yield line(
									{ pull: pull(into, { state }, at), stands, checks: checked, reviews: reviewed },
									{ uncommitted },
									more,
								);
		// What is not known, by every reason the server has.
		for (const reason of Object.keys(WHY) as (keyof typeof WHY)[]) {
			yield line({ pull: notKnown(reason, "why") }, {}, more);
			yield line({}, { count: notKnown(reason) }, more);
			yield lineOf(factsOf(1, { ...notKnown(reason), at: AT }, { kind: "reading" }, more));
		}
		for (const expected of [0, 7]) yield line({ pull: { kind: "sent", opening: "o", expected, at: AT } }, {}, more);
		yield lineOf(factsOf(1, gitOf(HERE), { kind: "reading" }, more));
		yield lineOf(factsOf(1, { kind: "reading" }, { kind: "reading" }, more));
		yield lineOf(factsOf(1, { kind: "broken", detail: "empty", at: AT }, { kind: "reading" }, more));
		yield lineOf(factsOf(1, gitOf(HERE), { kind: "reading" }, { ...more, may: false }));
		yield lineOf(factsOf(1, gitOf(HERE), { kind: "reading" }, { ...more, worktree: null }));
	}
}

describe("Metro's words of a line", () => {
	it("are each said of a line the server can send, and none is missing", () => {
		const said = new Set<string>();
		const t = speak(metroEn as Words, said);
		for (const each of lines()) {
			allOf(t, each);
			for (const at of STATIONS) said.add(MARK_WORDS[each.marks[at]]);
		}
		const own = Object.keys(metroEn).filter((key) => /^metro(Say|Cap|Fact|Wait|Old|By|Why)[A-Z]/.test(key));
		assert.deepEqual(
			own.filter((key) => !said.has(key)),
			[],
		);
	});

	it("name the branch a pull request goes into wherever it is not origin's default one", () => {
		const of = (into: string, main = "main") =>
			line({ pull: pull(into), checks: PASSED, reviews: approved }, { main });
		const about = (each: Line) => [
			sentenceOf(pl, each),
			wordsOf(pl, each, each.waits[0]),
			captionOf(pl, each, "merged"),
			saidOf(pl, each, "pull").text,
		];
		assert.deepEqual(about(of("release")), [
			"Zgoda i testy są (do release)",
			"PR #18 do release: zgoda i testy są. Teraz Twoja decyzja.",
			"do release",
			"#18, otwarty · do release",
		]);
		const short = ["Zgoda i testy są", "PR #18: zgoda i testy są. Teraz Twoja decyzja.", "", "#18, otwarty"];
		assert.deepEqual(about(of("main")), short);
		// The forge does not say where it goes: then nothing is said of it, and no other branch is.
		assert.deepEqual(about(of("")), short);
		// Which one is the default is not known: then it is named, whatever it is.
		assert.deepEqual(about(of("main", ""))[2], "do main");
	});

	it("name the branch it went into, once merged", () => {
		const of = (into: string, main = "main", reads: Reads = {}) =>
			line({ pull: pull(into, { state: "merged" }) }, { main, ...reads });
		const about = (each: Line) => [
			sentenceOf(pl, each),
			captionOf(pl, each, "merged"),
			saidOf(pl, each, "pull").text,
			saidOf(pl, each, "merged").text,
		];
		assert.deepEqual(about(of("release")), [
			"Scalone z release",
			"z release",
			"#18, scalony z release",
			"Scalone z release",
		]);
		assert.deepEqual(about(of("main")), ["Scalone", "tak", "#18, scalony", "Scalone z main"]);
		assert.deepEqual(about(of("")), ["Scalone", "tak", "#18, scalony", "Scalone"]);
		assert.equal(sentenceOf(pl, of("main", "")), "Scalone z main");
		const more = of("release", "main", { uncommitted: 1 });
		assert.equal(more.under.merged, "old");
		assert.equal(saidOf(pl, more, "merged").text, "Scalone z release · ale jest tu więcej, niż scalono");
	});

	it("never tell a check that did not run as one that passed", () => {
		const of = (checks: Says["checks"]) => line({ pull: pull(), checks: checks!, reviews: approved });
		const about = (each: Line) => [
			each.under.checks,
			captionOf(pl, each, "checks"),
			besideOf(pl, each, "checks"),
			saidOf(pl, each, "checks").text,
		];
		assert.deepEqual(about(of(PARTLY)), [
			"done",
			"3/4",
			", 1 bez wyniku",
			"Przeszło 3 z 4 · 1 pominięty lub bez wyniku",
		]);
		assert.deepEqual(about(of(PASSED)), ["done", "3/3", "", "Przeszło 3 z 3"]);
		const none = of(SKIPPED);
		assert.deepEqual(about(none), ["notYet", "bez wyniku", "", "Nic nie sprawdzono: 2 pominięte lub bez wyniku"]);
		assert.equal(sentenceOf(pl, none), "Zgoda jest, testy bez wyniku");
		assert.deepEqual(
			none.waits.map((wait) => waitWords(pl, none, wait)),
			["PR #18: zgoda jest, ale wszystkie testy są pominięte lub bez wyniku. Teraz Twoja decyzja."],
		);
		assert.equal(sentenceOf(pl, of(NONE)), "Zgoda jest, testów nie ma");
	});

	it("say it in every language wherever a check was skipped, and never that all passed", () => {
		const de = messages.translations.find(({ locale }) => locale === "de")!.messages;
		const one = { passed: 1, failed: 0, pending: 0, skipped: 1 };
		const of = (into: string) => line({ pull: pull(into), checks: one, reviews: approved });
		const about = (words: object, each: Line) => {
			const t = speak(words as Words);
			return [sentenceOf(t, each), waitWords(t, each, each.waits[0]!), captionOf(t, each, "checks")];
		};
		assert.deepEqual(about(metroPl.messages, of("main")), [
			"Zgoda jest, testy 1 z 2, 1 bez wyniku",
			"PR #18: zgoda jest, testy 1 z 2, 1 pominięty lub bez wyniku. Teraz Twoja decyzja.",
			"1/2",
		]);
		assert.deepEqual(about(metroPl.messages, of("release")).slice(0, 2), [
			"Zgoda jest, testy 1 z 2, 1 bez wyniku (do release)",
			"PR #18 do release: zgoda jest, testy 1 z 2, 1 pominięty lub bez wyniku. Teraz Twoja decyzja.",
		]);
		assert.deepEqual(about(metroEn, of("main")), [
			"Approved, tests 1 of 2, 1 without a result",
			"PR #18 is approved, 1 of 2 checks passed, 1 skipped or without a result. The next step is yours.",
			"1/2",
		]);
		assert.deepEqual(about(de, of("main")), [
			"Zustimmung da, Tests 1 von 2, 1 ohne Ergebnis",
			"PR #18: Zustimmung ist da, Tests 1 von 2, 1 übersprungen oder ohne Ergebnis. Der nächste Schritt liegt bei dir.",
			"1/2",
		]);
		// Of every line there is: with a check skipped, no word is one of those for all that passed, nor is its sign.
		let some = 0;
		for (const each of lines()) {
			const { checks } = each.stations;
			if (!("skipped" in checks) || checks.skipped === 0) continue;
			some += 1;
			const said = new Set<string>();
			const { captions } = allOf(speak(metroEn as Words, said), each);
			assert.ok(!said.has("metroSayMerge") && !said.has("metroWaitMerge"), JSON.stringify(checks));
			const [, passed, all] = /^(\d+)\/(\d+)/.exec(captions[STATIONS.indexOf("checks")]!) ?? [];
			assert.ok(passed === undefined || passed !== all, captions.join());
			assert.notEqual(drawnOf(each, "checks"), "done");
		}
		assert.ok(some > 1000, `${some} lines`);
	});

	it("say of an approved draft that it is both", () => {
		const draft = line({ pull: pull("main", { state: "draft" }), checks: PASSED, reviews: approved });
		assert.deepEqual([draft.says, draft.waits], ["approvedDraft", []]);
		assert.equal(sentenceOf(speak(metroEn as Words), draft), "Approved, still a draft");
	});
});
