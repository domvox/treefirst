// What moves on Metro's map, in a real browser (`metro-stage.tsx`): one small pulse per working line, and one moment where
// a mark changed while the reader looked on, played once. Everything else stands still, and all of it for whoever asked
// for less motion, on a hidden page and out of view. The browser says what runs (`getAnimations`), the stylesheet itself
// what it may do.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { waitFor } from "@testing-library/dom";
import type { Line, MetroMap, MetroRead } from "../metro-contract.ts";
import { CASES, LATER, mapOf, unread } from "./metro-cases-fixtures.ts";
import { BUSY, LINES } from "./metro-fixtures.ts";
import { hide, metro, NARROW, the, WIDE } from "./metro-stage.tsx";
import { closeWorld } from "./page-world.tsx";

afterEach(closeWorld);

const drawn = (count: number) =>
	waitFor(() => assert.equal(document.querySelectorAll("[data-metro-line]").length, count));
/** What runs within the map, but the pulses. */
const moments = () =>
	document.getAnimations().filter(({ effect }) => {
		const target = (effect as KeyframeEffect).target;
		return target?.closest("[data-metro]") && !target.hasAttribute("data-metro-pulse");
	});
const pulses = () =>
	document.getAnimations().filter(({ effect }) => (effect as KeyframeEffect).target?.hasAttribute("data-metro-pulse"));
/** Every station that is playing a moment, now. */
const playing = () =>
	[...document.querySelectorAll<HTMLElement>("[data-metro-moment]")].map((stop) => [
		stop.closest<HTMLElement>("[data-metro-line]")!.dataset.metroLine,
		stop.dataset.at,
		stop.dataset.metroMoment,
	]);

/** The moments that began from now on, each once, as the page drew them. */
function watch() {
	const begun: (string | undefined)[][] = [];
	const watcher = new MutationObserver((changes) => {
		const added = changes.flatMap(({ addedNodes, target, type }) =>
			type === "attributes" ? [target] : [...addedNodes],
		);
		for (const node of added) {
			if (!(node instanceof HTMLElement) || node.dataset.metroMoment === undefined) continue;
			const line = node.closest<HTMLElement>("[data-metro-line]");
			begun.push([line?.dataset.metroLine, node.dataset.at, node.dataset.metroMoment]);
		}
	});
	watcher.observe(document.body, {
		subtree: true,
		childList: true,
		attributes: true,
		attributeFilter: ["data-metro-moment"],
	});
	return { begun, end: () => watcher.disconnect() };
}

/** The map told next, and drawn: `readAt` tells that it is. */
async function told(tell: (map: MetroMap) => void, map: MetroRead, clock: string) {
	const readAt = Date.parse(`2026-12-27T${clock}:00Z`) as MetroRead["readAt"];
	tell({ ...map, readAt });
	const shown = new Date(readAt!).toISOString();
	await waitFor(() => assert.equal(the("[data-metro-read] time").getAttribute("dateTime"), shown));
}

for (const [width, viewport] of [
	["380 px", NARROW],
	["1280 px", WIDE],
] as const)
	describe(`A change on Metro's map at ${width}`, () => {
		it("plays once, at its station alone, and is over in 700 ms", async () => {
			const { tell } = await metro(BUSY, { viewport });
			await drawn(6);
			assert.deepEqual([playing(), moments().length], [[], 0], "the first draw plays nothing");
			const { begun, end } = watch();
			tell(LATER);
			await waitFor(() => assert.equal(begun.length, 1));
			assert.deepEqual(begun, [["s5", "checks", "arrives"]]);
			const ends = moments().map(({ effect }) => Number(effect!.getComputedTiming().endTime));
			assert.ok(ends.length > 0, "something is played");
			assert.ok(Math.max(...ends) <= 700, `${ends}`);
			await waitFor(() => assert.deepEqual(playing(), []));
			assert.equal(the("[data-metro-line=s5] [data-at=checks]").dataset.under, "done");
			// The same again, read later: nothing changed.
			await told(tell, LATER, "13:09");
			assert.equal(begun.length, 1);
			assert.equal(moments().length, 0);
			end();
		});
	});

describe("Metro's map plays nothing", () => {
	/** Tells `next` and answers what began by then. */
	const begins = async (tell: (map: MetroMap) => void, next: MetroRead, clock = "13:09") => {
		const { begun, end } = watch();
		await told(tell, next, clock);
		end();
		return begun;
	};

	it("of what a reconnect brings, and the next change again", async () => {
		const { tell, connect, page } = await metro(BUSY);
		await drawn(6);
		connect("waiting");
		await page.loaded();
		connect("connected");
		await page.loaded();
		assert.deepEqual(await begins(tell, LATER), []);
		assert.deepEqual(await begins(tell, BUSY, "13:10"), [["s5", "checks", "arrives"]]);
	});

	it("of what a restarted server reads anew", async () => {
		const { tell } = await metro(BUSY);
		await drawn(6);
		tell({ kind: "reading" });
		await waitFor(() => the("[data-metro-first]"));
		assert.deepEqual(await begins(tell, mapOf(LINES.map(unread))), []);
		assert.deepEqual(await begins(tell, LATER, "13:10"), []);
	});

	it("of what changed while the page was hidden", async () => {
		const { tell } = await metro(BUSY);
		await drawn(6);
		hide(true);
		assert.deepEqual(await begins(tell, LATER), []);
		hide(false);
		assert.deepEqual(await begins(tell, LATER, "13:10"), []);
	});

	it("as an agent starts or stops where it stands", async () => {
		const { tell } = await metro(BUSY);
		await drawn(6);
		const stops = BUSY.lines.map(
			(line): Line =>
				line.session === "s4"
					? {
							...line,
							agent: "idle",
							says: "idle",
							marks: { ...line.marks, commits: "done" },
							under: { ...line.under, commits: "done" },
						}
					: line,
		);
		assert.deepEqual(await begins(tell, { ...BUSY, lines: stops }), []);
		assert.deepEqual(await begins(tell, BUSY, "13:10"), []);
	});

	it("of a question that was there before it could be read, nor of a wait found by reading on", async () => {
		// Whether anybody asks is not known: the question of line B is not told.
		const quiet = BUSY.lines.map(
			(line): Line => (line.session === "s2" ? { ...line, waits: [], says: "idle" } : line),
		);
		const { tell } = await metro({ ...BUSY, lines: quiet, asks: "unknown" });
		await drawn(6);
		assert.deepEqual(await begins(tell, BUSY), []);
		// The forge's checks of line A could not be read, so that it waits for a merge was not known either.
		const none = { kind: "unknown", reason: "unclear", detail: "" } as const;
		const unread = BUSY.lines.map(
			(line): Line =>
				line.session === "s1"
					? {
							...line,
							waits: [],
							stations: { ...line.stations, checks: none },
							marks: { ...line.marks, checks: "unknown", merged: "notYet" },
							under: { ...line.under, checks: "unknown" },
						}
					: line,
		);
		assert.deepEqual(await begins(tell, { ...BUSY, lines: unread }, "13:10"), []);
		assert.deepEqual(await begins(tell, BUSY, "13:11"), []);
		// One asked while that is known is new.
		assert.deepEqual(await begins(tell, { ...BUSY, lines: quiet }, "13:12"), []);
		assert.deepEqual(await begins(tell, BUSY, "13:13"), [["s2", "commits", "wait"]]);
	});

	it("but a new wait, at its sign", async () => {
		const { tell } = await metro(BUSY);
		await drawn(6);
		const asks = BUSY.lines.map(
			(line): Line =>
				line.session === "s6"
					? {
							...line,
							waits: [{ kind: "asked", at: "commits", request: "r6", question: true, text: "Which one?" }],
						}
					: line,
		);
		assert.deepEqual(await begins(tell, { ...BUSY, lines: asks }), [["s6", "commits", "wait"]]);
	});
});

describe("Metro at rest", () => {
	it("moves one small ring for each line at work, and nothing else", async () => {
		const { tell } = await metro(BUSY);
		await drawn(6);
		await waitFor(() => assert.equal(pulses().length, 2));
		assert.equal(moments().length, 0);
		// One that is opened says the same twice, and moves once.
		the("[data-metro-line=s4] [data-metro-open]").click();
		await waitFor(() => assert.match(the("[data-metro-details=s4]").textContent!, /At work/));
		assert.deepEqual(
			pulses().map(({ effect }) => (effect as KeyframeEffect).target!.closest("li")!.dataset.metroLine),
			["s3", "s4"],
		);
		for (const { effect } of pulses()) {
			const { width, height } = getComputedStyle((effect as KeyframeEffect).target!);
			assert.ok(Number.parseFloat(width) <= 24 && Number.parseFloat(height) <= 24, `${width} ${height}`);
		}
		tell({ ...BUSY, lines: BUSY.lines.map((line): Line => ({ ...line, agent: "idle" })) });
		await waitFor(() => assert.equal(pulses().length, 0));
	});

	it("stands still on a hidden page, and out of view", async () => {
		await metro(CASES.sixteen, { viewport: { ...NARROW, height: 480 } });
		await drawn(16);
		const states = () => pulses().map(({ playState }) => playState);
		// All that work are far below what shows.
		await waitFor(() => assert.deepEqual([...new Set(states())], ["paused"]));
		the("[data-metro-line=s4]").scrollIntoView();
		await waitFor(() => assert.ok(states().includes("running"), "those in view move"));
		assert.ok(states().includes("paused"), "those out of it do not");
		hide(true);
		await waitFor(() => assert.deepEqual([...new Set(states())], ["paused"]));
		hide(false);
		await waitFor(() => assert.ok(states().includes("running"), "and go on as it shows again"));
	});

	it("has every motion in a rule for those who want it, by transform and opacity alone", async () => {
		await metro(BUSY);
		await drawn(6);
		/** Metro's own rules, each with the conditions it stands under. */
		const rules: { readonly rule: CSSRule; readonly under: string }[] = [];
		const collect = (list: CSSRuleList, under: string) => {
			for (const rule of list) {
				rules.push({ rule, under });
				if ("cssRules" in rule)
					collect(rule.cssRules as CSSRuleList, `${under} ${(rule as CSSMediaRule).conditionText ?? ""}`);
			}
		};
		// The bundle's sheets are of another origin, so they are read as text and parsed anew.
		for (const { href } of document.styleSheets) {
			if (href === null) continue;
			const sheet = new CSSStyleSheet();
			sheet.replaceSync(await (await fetch(href)).text());
			collect(sheet.cssRules, "");
		}
		// The map's classes are of its own file, whatever the bundle calls them.
		const map = the("[data-metro]").className.split(" ").at(-1)!;
		const prefix = map.replace(/metro$/, "");
		assert.notEqual(prefix, map, `the bundle names a class after its file and its name: ${map}`);
		const own = rules.filter(
			({ rule }) =>
				(rule instanceof CSSStyleRule && rule.selectorText.includes(`.${prefix}`)) ||
				(rule instanceof CSSKeyframesRule && rule.name.startsWith(prefix)),
		);
		// As it is written: a shorthand with a variable in it has no longhands.
		const moving = own.filter(
			({ rule }) => rule instanceof CSSStyleRule && /[{;]\s*(animation|transition)\b/.test(rule.cssText),
		);
		assert.ok(moving.length > 5, "there are some");
		for (const { rule, under } of moving) assert.match(under, /prefers-reduced-motion: no-preference/, rule.cssText);
		const frames = own.flatMap(({ rule }) => (rule instanceof CSSKeyframesRule ? [...rule.cssRules] : []));
		assert.ok(frames.length > 5, "and what they do");
		for (const frame of frames as CSSKeyframeRule[])
			assert.deepEqual(
				[...frame.style].filter((property) => property !== "transform" && property !== "opacity"),
				[],
				frame.cssText,
			);
		assert.deepEqual(
			own.filter(({ rule }) => /\b(filter|backdrop-filter):/.test(rule.cssText)).map(({ rule }) => rule.cssText),
			[],
		);
	});
});
