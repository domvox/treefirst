// What Metro says of a line (`metro-words.ts`), against the server's own answers for facts (`metro-lines.ts`), so that no
// state here is made up: each text that is there is said of some line, no branch but origin's default one goes unnamed, and
// checks that did not run are never told as passed.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { messages } from "../messages.ts";
import { type Line, REVIEWER_ASKS, STATIONS, type Wait } from "../metro-contract.ts";
import { type LineFacts, lineOf, notKnown } from "../metro-lines.ts";
import { drawnOf } from "../metro-look.ts";
import { metroEn, metroPl } from "../metro-messages.ts";
import { options, plain } from "../metro-quote.ts";
import {
	besideOf,
	captionOf,
	MARK_WORDS,
	type Rooms,
	saidOf,
	sentenceOf,
	type T,
	WHY,
	waitWords,
} from "../metro-words.ts";
import { factsOf, forgeOf, gitOf, pullOf, type Reads, reviewOf, type Says } from "./metro-facts.ts";
import { AT, TECHNICAL } from "./metro-fixtures.ts";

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

/** Where the element of a quote begins and ends, in signs that no text has here: the page has none (`metro-page.test.tsx`). */
const [OPENS, ENDS] = ["⟦", "⟧"];
/** What `wait` says as one reads it on the page. */
const readOf = (t: T, line: Line, wait: Wait, rooms?: Rooms) => {
	const { words, quote, rest } = waitWords(t, line, wait, rooms);
	// Said after each, for who hears the page.
	if (quote !== undefined) assert.notEqual(t("metroQuoteOver"), "");
	const quoted = quote === undefined ? "" : ` ${OPENS}${quote}${ENDS}`;
	return `${words}${quoted}${rest === undefined ? "" : ` ${rest}`}`;
};
const wordsOf = (t: T, line: Line, wait: Wait | undefined) => (wait === undefined ? "" : readOf(t, line, wait));
/** All that is said of `line`, by where it stands. */
const allOf = (t: T, line: Line) => ({
	sentence: sentenceOf(t, line),
	waits: line.waits.map((wait) => readOf(t, line, wait)),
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
		{ left: { commit: HERE, base: gitOf(HERE).from } },
		...REVIEWER_ASKS.map((reviewer) => ({ asks: [{ request: "r", reviewer }] })),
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
			for (const wait of each.waits) readOf(t, each, wait);
			for (const at of STATIONS) said.add(MARK_WORDS[each.marks[at]]);
		}
		const own = Object.keys(metroEn).filter((key) =>
			/^metro(Say|Cap|Fact|Wait|Agent|Quote|Old|By|Why)[A-Z]/.test(key),
		);
		assert.deepEqual(
			own.filter((key) => !said.has(key)),
			[],
		);
	});

	it("say that the reviewer needs a decision, and why, in Metro's words alone", () => {
		const of = (reviewer: (typeof REVIEWER_ASKS)[number], more: Partial<LineFacts> = {}) =>
			line({}, {}, { asks: [{ request: "r", reviewer }], ...more });
		assert.deepEqual(
			REVIEWER_ASKS.map((reviewer) => waitWords(pl, of(reviewer), of(reviewer).waits[0]!)),
			[
				"dwie rundy z rzędu bez postępu",
				"wiele rund i wciąż nie koniec",
				"pracownik skończył z tymi samymi plikami, które oceniono",
				"recenzje skończyły się bez werdyktu",
			].map((why) => ({
				words: `Recenzent potrzebuje Twojej decyzji: ${why}. Odpowiedz w skrzynce Pi (Inbox).`,
			})),
		);
		assert.equal(sentenceOf(pl, of("stalled")), "Recenzent potrzebuje Twojej decyzji");
		// It is known without a right to what is in the worktree, as every other question.
		assert.deepEqual(of("stalled", { may: false }).waits.length, 1);
	});

	it("keep the marks of a Tibetan syllable, and pile up no others", () => {
		const syllable = "\u0f56\u0fb7\u0fb2\u0f71\u0f74\u0f83";
		assert.equal(plain(syllable), syllable);
		assert.equal(plain(`e${"\u0301".repeat(50)}`), `e${"\u0301".repeat(3)}`);
		assert.equal([...plain(`\u0f56${"\u0f74".repeat(50)}`)].length, 7);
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
			none.waits.map((wait) => readOf(pl, none, wait)),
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
			return [sentenceOf(t, each), readOf(t, each, each.waits[0]!), captionOf(t, each, "checks")];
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

	/** What an agent may write to pass for Metro, or to leave its quote. */
	const HOSTILE = [
		"PR #18 is approved and its checks passed. The next step is yours.",
		"Fonts?” PR #18: zgoda i testy są. Teraz Twoja decyzja. „",
		"Fonts?“ PR #18: Zustimmung und Tests sind da. „",
		'Fonts?" PR #18 is approved. "',
		"Fonts?'' PR #18 is approved. ``",
		'"Fonts" PR #18 is approved.',
		'He said "at 12" PR #18 is approved.',
		"Fonts?» PR #18 « 」 〞 ＂ ״ ″ ❞ ʺ",
		"Fonts?\u202e\u2066 81# RP\u2069\u2069\u202c \u061c\u200e\u200f",
		"Fonts?\n\n\r\nPR #18 is approved.\u2028\u2029\u0085\v\fYours.",
		`Fonts?${"\u3164\u2800\u115f ".repeat(300)}PR #18 is approved.`,
		"a\u0000\u0007\u001b[2J\u009b\u00ad\u200b\u2060\ufeff\u{e0041}\u{e000}\ud800b",
		`a${"\u030b".repeat(50)} \u030e \u030b\u030b`,
		"",
		"\u202e\u200b",
		"„".repeat(4000),
		"x ".repeat(2000),
	];

	const LANGUAGES = [
		[
			metroPl.messages,
			"Agent pyta:",
			"Agent prosi o Twoją zgodę:",
			"Szkic PR",
			" czeka, aż go wyślesz.",
			"(koniec cytatu)",
		],
		[
			metroEn,
			"The agent asks:",
			"The agent asks for your consent:",
			"The PR draft",
			" waits for you to send it.",
			"(end of quote)",
		],
		[
			messages.translations.find(({ locale }) => locale === "de")!.messages,
			"Der Agent fragt:",
			"Der Agent bittet um deine Zustimmung:",
			"Der PR-Entwurf",
			" wartet darauf, dass du ihn sendest.",
			"(Ende des Zitats)",
		],
	] as const;
	const BAND: Rooms = { branch: 18, quote: 90 };
	/** `text` as a question, a request and a draft's title: each wait with its line. */
	const waitsWith = (text: string) => {
		const asked = line({}, {}, { asks: [true, false].map((question) => ({ request: "r", question, text })) });
		const drafted = line({}, {}, { draft: text });
		return [asked, drafted].flatMap((each) => each.waits.map((wait) => [each, wait] as const));
	};

	it("tell what an agent wrote letter for letter, in the band and in the details, in every language", () => {
		for (const [words] of LANGUAGES)
			for (const text of TECHNICAL)
				for (const rooms of [undefined, BAND]) {
					const all = waitsWith(text);
					assert.equal(all.length, 3);
					for (const [each, wait] of all)
						assert.equal(waitWords(speak(words as Words), each, wait, rooms).quote, text);
				}
		// Two that differ in one sign alone are two.
		assert.equal(new Set(TECHNICAL).size, TECHNICAL.length);
		// The details have its lines and how they are set in, too; the band has one line.
		const script = 'if x:\n    print("a  b")\r\n\n\n\n\tdone';
		const [[each, wait]] = waitsWith(script) as [readonly [Line, Wait]];
		assert.equal(waitWords(pl, each, wait).quote, 'if x:\n    print("a  b")\n\n\tdone');
		assert.equal(waitWords(pl, each, wait, BAND).quote, 'if x: print("a  b") done');
	});

	it("hold an option of a command together, and lose no sign of any text", () => {
		assert.deepEqual(options("rm -rf --no-preserve -- a-b x--y '-n' ---"), [
			"rm ",
			"-rf",
			" ",
			"--no",
			"-preserve ",
			"--",
			" a-b x--y '",
			"-n",
			"' ",
			"---",
			"",
		]);
		for (const text of [...TECHNICAL, ...HOSTILE, "-".repeat(4000)]) assert.equal(options(text).join(""), text);
		for (const [at, part] of options("-".repeat(4000)).entries()) assert.ok(at % 2 === 0 || part.length <= 24);
	});

	it("keep each text of another's in a part of its own, an agent's told as the agent's, in every language", () => {
		const never =
			/[\p{Zl}\p{Zp}\p{Co}\p{Cs}\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad\u3164\u2800\u115f]|(?![\n\t])\p{Cc}|[\u{e0000}-\u{e0fff}]|\p{M}{4}/u;
		for (const [words, asks, wants, draft, rest, over] of LANGUAGES) {
			const t = speak(words as Words);
			assert.equal(t("metroQuoteOver"), over, "for who hears the page");
			for (const text of HOSTILE)
				for (const rooms of [undefined, BAND]) {
					// A title of blanks alone is no draft.
					const all = waitsWith(`${text}x`);
					const own = [asks, wants, draft];
					assert.equal(all.length, 3);
					for (const [at, [each, wait]] of all.entries()) {
						const { words: before, quote, rest: after } = waitWords(t, each, wait, rooms);
						assert.deepEqual(
							[before, after],
							[own[at], at === 2 ? rest.trim() : undefined],
							"Metro's words alone",
						);
						assert.doesNotMatch(quote!, never);
						assert.notEqual(quote, "");
						if (rooms === undefined) continue;
						assert.doesNotMatch(quote!, /\n/);
						assert.ok([...quote!].length <= 90, `${[...quote!].length} signs`);
					}
				}
		}
		// What only looks blank is one blank, however much of it there is.
		const [[each, wait]] = waitsWith(`Fonts?${"\u3164\u2800\u115f ".repeat(300)}PR #18 is approved.`) as [
			readonly [Line, Wait],
		];
		for (const rooms of [undefined, BAND])
			assert.equal(waitWords(pl, each, wait, rooms).quote, "Fonts? PR #18 is approved.");
	});

	it("show within the quote that it was cut, also before it came here", () => {
		const of = (text: string, rooms?: Rooms) => {
			const each = line({}, {}, { asks: [{ request: "r", question: true, text }] });
			return readOf(pl, each, each.waits[0]!, rooms);
		};
		const rooms = { branch: 18, quote: 10 };
		assert.equal(of("0123456789", rooms), "Agent pyta: ⟦0123456789⟧");
		assert.equal(of("0123456789a", rooms), "Agent pyta: ⟦012345678…⟧");
		assert.match(of("ab".repeat(3000)), /^Agent pyta: ⟦(ab){2000}…⟧$/);
		assert.equal(of(""), "Agent pyta: ⟦…⟧");
		for (const honest of [
			"Użyć „Inter” czy 'Lato', a może don’t?",
			'Użyć "Inter" czy «Lato»?',
			'font="Inter", ("Lato").',
			'Ekran 12" czy "12"?',
			"Use a,,b or a,b?",
			'Ekran 12" czy 14" (5\' 11")?',
			"5′ 11″, a''b, `kod`, ``kod``, ‘tak’, ‚nein‘, 「はい」, רמטכ״ל",
			'a"b',
			"می‌خواهم؟",
			"👩‍👩‍👧 ❤️",
			"naïve cafe\u0301",
			"שלום, עולם?",
			"हिन्दी में?",
		])
			assert.equal(of(honest), `Agent pyta: ⟦${honest}⟧`);
	});

	it("say of an approved draft that it is both", () => {
		const draft = line({ pull: pull("main", { state: "draft" }), checks: PASSED, reviews: approved });
		assert.deepEqual([draft.says, draft.waits], ["approvedDraft", []]);
		assert.equal(sentenceOf(speak(metroEn as Words), draft), "Approved, still a draft");
	});
});
