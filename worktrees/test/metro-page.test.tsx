// Metro's map in a real browser (`metro-stage.tsx`), against a stand-in that says what the server could: what is known,
// not yet there, not known and out of date are never one another, "nothing waits" is said only where that is sure, the
// map only shows, and it asks for a look no more often than it should. Its catalogs too, the Polish one among them.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ROOT_CONVERSATION } from "@earendil-works/pi-roam/v1/testing";
import { navigate, PageView, usePageView, type ViewRoute } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { messages } from "../messages.ts";
import { type Line, MARKS, type MetroMap, type MetroRead, STATIONS } from "../metro-contract.ts";
import { besidePolish, metroEn, metroPl } from "../metro-messages.ts";
import { MetroPaneView } from "../metro-pane.tsx";
import { as, CASES, LIST, mapOf, SEARCH, sharing, UNCLEAR } from "./metro-cases-fixtures.ts";
import { BUSY, EMPTY, LINES, NO_RIGHTS, TECHNICAL } from "./metro-fixtures.ts";
import { longTargets, targets } from "./metro-lines.node.ts";
import { clock, hide, metro, NARROW, the, WIDE } from "./metro-stage.tsx";
import { folderAtHome } from "./page-folders.node.ts";
import { closeWorld, sessionIn } from "./page-world.tsx";

afterEach(closeWorld);

const WIDTHS = [
	["380 px", NARROW],
	["1280 px", WIDE],
] as const;
/** The side entry's piece of the address: it has none of its own. */
const NOWHERE = { value: undefined, inner: [], go: () => {}, replace: () => {} } as unknown as ViewRoute<undefined>;
const text = (selector: string) => document.querySelector(selector)?.textContent ?? "";
const lines = () => [...document.querySelectorAll<HTMLElement>("[data-metro-line]")];
const lineOf = (session: string) => the(`[data-metro-line="${session}"]`);
const button = (session: string) => the("[data-metro-open]", lineOf(session));
const drawn = (count: number) => waitFor(() => assert.equal(lines().length, count));

/** What of an element is seen, between the edges of all that cuts it off. */
function seen(element: Element): readonly [number, number] {
	let { left, right } = element.getBoundingClientRect();
	for (let above = element.parentElement; above !== null; above = above.parentElement) {
		if (getComputedStyle(above).overflowX === "visible") continue;
		const edges = above.getBoundingClientRect();
		[left, right] = [Math.max(left, edges.left), Math.min(right, edges.right)];
	}
	return [left, right];
}

/** What reaches past the page's edges, or makes it wider. */
function overflows(): string[] {
	const { clientWidth, scrollWidth } = document.documentElement;
	return [
		...(scrollWidth > clientWidth ? [`the page is ${scrollWidth} wide`] : []),
		...[...document.querySelectorAll("[data-metro] *")]
			.filter((element) => {
				const [left, right] = seen(element);
				return right > left && (left < -1 || right > clientWidth + 1);
			})
			.map((element) => `${element.tagName} ${element.getAttribute("class")} ${seen(element)}`),
	];
}

/** Holds that all of `quote` stands on a ground of its own within `around`, on each line it takes, and nothing else does. */
function held(quote: HTMLElement, around: HTMLElement): void {
	const ground = getComputedStyle(quote).backgroundColor;
	assert.notEqual(ground, getComputedStyle(around).backgroundColor);
	assert.doesNotMatch(ground, /transparent|(?:,|\/) 0\)/, "its ground is seen");
	const text = document.createRange();
	text.selectNodeContents(quote);
	const boxes = [...quote.getClientRects()];
	for (const { left, right, top, bottom, width } of text.getClientRects()) {
		if (width === 0) continue;
		const isOn = boxes.some(
			(box) =>
				box.left <= left &&
				right <= box.right + 0.5 &&
				(boxes.length === 1 || (box.top <= top + 3 && bottom - 3 <= box.bottom)),
		);
		assert.ok(isOn, `${quote.textContent!.slice(0, 60)}: ${[left, right, top, bottom]}`);
	}
}

for (const [width, viewport] of WIDTHS)
	describe(`Metro at ${width}`, () => {
		it("gives each mark a shape and words of its own", async () => {
			const each = MARKS.map((mark, at): Line => {
				const line = as(LINES[3]!, at + 1, mark);
				return {
					...line,
					agent: "idle",
					marks: { ...line.marks, pull: mark },
					under: { ...line.under, pull: mark === "you" ? "done" : mark },
					waits: [],
				};
			});
			await metro(mapOf(each), { viewport });
			await drawn(MARKS.length);
			const named = MARKS.map((_, at) => {
				const label = button(`s${at + 1}`).getAttribute("aria-label")!;
				return /PR: ([^.]*)/.exec(label)![1]!;
			});
			assert.equal(new Set(named).size, MARKS.length, named.join(", "));
			// What is seen without colour: how large the sign is, its edge, and what is in it.
			const shapes = MARKS.filter((mark) => mark !== "you").map((mark) => {
				const sign = the("[data-at=pull] [data-sign]", lineOf(`s${MARKS.indexOf(mark) + 1}`));
				const style = getComputedStyle(sign);
				const inner = getComputedStyle(sign, "::after").inlineSize;
				return [style.inlineSize, style.borderStyle, style.borderWidth, inner, sign.innerHTML].join(" ");
			});
			assert.equal(new Set(shapes).size, MARKS.length - 1, shapes.join("\n"));
		});

		it("says of a merged or closed pull request's checks that they are not read, never not yet", async () => {
			const closed: Line = {
				...LIST,
				session: "s9" as SessionId,
				stations: {
					...LIST.stations,
					pull: {
						...(LIST.stations.pull as Extract<Line["stations"]["pull"], { kind: "merged" }>),
						kind: "closed",
					},
					merged: { kind: "notYet" },
				},
				marks: { ...LIST.marks, pull: "failed", merged: "notYet" },
				under: { ...LIST.under, pull: "failed", merged: "notYet" },
				here: "pull",
				says: "closed",
			};
			const { page, tell } = await metro(mapOf([LIST, closed]), { viewport });
			await drawn(2);
			for (const session of ["s7", "s9"]) {
				const label = button(session).getAttribute("aria-label")!;
				assert.match(label, /Tests: Not read\. Review: Not read\. Merged: /);
				for (const at of ["checks", "review"])
					assert.equal(the(`[data-at=${at}]`, lineOf(session)).dataset.under, "notRead");
				await page.user.click(button(session));
				const details = await waitFor(() => the(`[data-metro-details=${session}]`));
				for (const at of ["checks", "review"])
					assert.equal(
						the(`[data-metro-fact=${at}] dd`, details).textContent,
						"Not read: the PR is not open any more",
					);
			}
			assert.match(button("s9").getAttribute("aria-label")!, /Merged: Not yet$/);
			assert.match(text("[class*=key]"), /Not read/);
			// Of an open one it is known that nothing is there yet.
			tell(mapOf([LINES[3]!]));
			await drawn(1);
			assert.match(button("s4").getAttribute("aria-label")!, /Tests: Not yet\. Review: Not yet/);
			assert.doesNotMatch(text("[class*=key]"), /Not read/);
		});

		it("names both waits above the map, with their lines, and of how many it is not known", async () => {
			await metro(BUSY, { viewport });
			await drawn(6);
			const notice = the("[data-metro-notice=waits]");
			assert.match(notice.textContent!, /2 for you/);
			assert.match(text("[data-metro-unsure]"), /1 more line: not known/);
			const waits = [...notice.querySelectorAll("[data-metro-wait]")].map((each) => each.textContent);
			assert.deepEqual(waits, [
				"ASession Skróty klawiszowe (end of quote) PR #18 is approved and its checks passed. The next step is yours.",
				"BSession Eksport motywów (end of quote) The agent asks: Czy eksport motywu ma zawierać własne fonty? (end of quote) ",
			]);
			assert.ok(
				notice.compareDocumentPosition(lines()[0]!) & Node.DOCUMENT_POSITION_FOLLOWING,
				"the waits come before the lines",
			);
			// A wait has a branch of its own, and the station still says what is known of it.
			assert.equal(document.querySelectorAll("[class*=branch]").length, 2);
			assert.equal(the("[data-at=merged]", lineOf("s1")).dataset.under, "notYet");
			assert.equal(the("[data-at=commits]", lineOf("s2")).dataset.under, "done");
			assert.deepEqual(overflows(), []);
		});

		it("says that nobody works here, and of a first reading neither that nor that nothing waits", async () => {
			const { page, tell } = await metro(EMPTY, { viewport });
			await waitFor(() => assert.match(text("[data-metro-empty]"), /No lines yet/));
			assert.ok(document.querySelector("[data-metro-notice]") === null, "no word on waits");
			tell({ kind: "reading" });
			await waitFor(() => assert.match(text("[data-metro-first]"), /Reading the lines/));
			await page.loaded();
			assert.doesNotMatch(text("[data-metro]"), /No lines yet|Nothing waits|for you/);
			assert.deepEqual(overflows(), []);
		});

		it("says that nothing waits only where that is sure", async () => {
			const quiet = CASES.calm;
			const { tell } = await metro(quiet, { viewport });
			await waitFor(() => assert.equal(text("[data-metro-notice=none]"), "Nothing waits for you"));
			// Each thing not known is said, one never for the other.
			const unsure: readonly (readonly [Partial<MetroRead>, RegExp])[] = [
				[{ unsure: 1 }, /^\?Not known whether 1 line waits for you$/],
				[{ unsure: 3 }, /^\?Not known whether 3 lines wait for you$/],
				[{ asks: "unknown" }, /^\?Not known whether an agent asks you something$/],
				[
					{ asks: "unknown", unsure: 2 },
					/^\?Not known whether an agent asks you somethingNot known whether 2 lines wait for you$/,
				],
			];
			for (const [more, words] of unsure) {
				tell({ ...quiet, ...more });
				await waitFor(() => assert.match(text("[data-metro-notice=unsure]"), words));
				assert.doesNotMatch(text("[data-metro]"), /Nothing waits/);
			}
			// What no line shows waits all the same.
			tell({ ...quiet, unplaced: 1 });
			await waitFor(() =>
				assert.equal(text("[data-metro-inbox]"), "1 question or request without a line here. See your Inbox."),
			);
			assert.match(text("[data-metro-notice=waits]"), /1 for you/);
			assert.doesNotMatch(text("[data-metro]"), /Nothing waits/);
			assert.deepEqual(overflows(), []);
			tell({ ...BUSY, unplaced: 3 });
			await waitFor(() => assert.match(text("[data-metro-notice=waits]"), /5 for you/));
			assert.match(text("[data-metro-inbox]"), /^3 questions or requests/);
			assert.deepEqual(overflows(), []);
			tell({ ...EMPTY, unplaced: 1 });
			await waitFor(() => assert.match(text("[data-metro-notice=waits]"), /1 for you/));
			assert.match(text("[data-metro-empty]"), /No lines yet/);
			// Beside what is known to wait as well.
			tell({ ...BUSY, asks: "unknown", unsure: 2 });
			await waitFor(() =>
				assert.deepEqual(
					[...document.querySelectorAll("[data-metro-notice=waits] [data-metro-unsure]")].map(
						(each) => each.textContent,
					),
					["Not known whether an agent asks you something", "2 more lines: not known"],
				),
			);
			assert.deepEqual(overflows(), []);
		});

		it("tells the reviewer's question at its worker's line, in words of its own", async () => {
			const worker = as(LINES[4]!, 1, "PR #18 merged. Nothing waits for you", {
				waits: [{ kind: "reviewer", at: "review", request: "r", why: "stalled" }],
				says: "reviewer",
				turn: "you",
			});
			const { page, tell } = await metro(mapOf([worker]), { viewport, language: "pl" });
			await drawn(1);
			const wait = the("[data-metro-wait=reviewer]");
			assert.equal(
				wait.textContent,
				"ASesja PR #18 merged. Nothing waits for you (koniec cytatu) Recenzent potrzebuje Twojej decyzji: dwie rundy z rzędu bez postępu. Odpowiedz w skrzynce Pi (Inbox).",
			);
			assert.match(lineOf("s1").textContent!, /Recenzent potrzebuje Twojej decyzji/);
			assert.equal(
				the("[data-at=review]", lineOf("s1")).dataset.under,
				"old",
				"the forge's review stays what it is",
			);
			await page.user.click(wait);
			await waitFor(() => assert.match(text("[data-metro-details=s1]"), /dwie rundy z rzędu bez postępu/));
			assert.deepEqual(overflows(), []);
			tell(mapOf([{ ...worker, waits: [{ kind: "incomplete", at: "review" }], says: "incomplete" }]));
			await waitFor(() =>
				assert.match(
					text("[data-metro-wait=incomplete]"),
					/Recenzent nie ocenił wszystkiego\. Resztę oceniasz Ty: zajrzyj do panelu Worktree\.$/,
				),
			);
			assert.match(lineOf("s1").textContent!, /Recenzent nie ocenił wszystkiego/);
			assert.deepEqual(overflows(), []);
		});

		it("shows names and states without the rights, and no number and no commit", async () => {
			const { page } = await metro(NO_RIGHTS, { viewport });
			await drawn(6);
			for (const { session, name } of LINES) assert.ok(lineOf(session).textContent!.includes(name), name);
			assert.match(lineOf("s4").textContent!, /At work/);
			assert.match(text("[data-metro-notice=unsure]"), /6 lines/);
			assert.equal(document.querySelectorAll("[class*=caption]").length, 0);
			assert.deepEqual(
				[
					...new Set(
						[...document.querySelectorAll<HTMLElement>("[data-under][data-at]")].map((at) => at.dataset.under),
					),
				],
				["unknown"],
			);
			await page.user.click(button("s1"));
			const details = await waitFor(() => the("[data-metro-details=s1]"));
			assert.match(details.textContent!, /You need Configure on the session's agents and Use on its machine/);
			assert.doesNotMatch(details.textContent!, /8f31c0a|#18|\b4 commits\b/);
		});

		it("keeps foreign text text, and within its bounds", async () => {
			const long = "x".repeat(1_000);
			const html = "<img src=x onerror=alert(1)><b>bold</b>";
			const hebrew = "שלום עולם ".repeat(12);
			const wait = (text: string) => [{ kind: "asked", at: "commits", request: "r", question: true, text }] as const;
			const [, themes, cleaning, wiki] = LINES as readonly [Line, Line, Line, Line];
			const review = {
				kind: "changes" as const,
				by: [html, long.slice(500), hebrew],
				more: 2,
				commit: "c02d9e1",
				others: 3,
			};
			const { page } = await metro(
				mapOf([
					as(themes, 1, html, { waits: [...wait(html)], branch: long }),
					as(themes, 2, long, { waits: [...wait(long)] }),
					as(themes, 5, hebrew, { waits: [...wait(hebrew)] }),
					sharing(as(cleaning, 3, long, { stations: { ...cleaning.stations, review } }), [4], html, long),
					sharing(as(wiki, 4, hebrew), [3], html, long),
				]),
				{ viewport, name: long, here: "s2" as SessionId },
			);
			await drawn(5);
			assert.deepEqual(overflows(), []);
			for (const session of ["s1", "s2", "s3"]) {
				await page.user.click(button(session));
				await waitFor(() => the(`[data-metro-details="${session}"]`));
				assert.deepEqual(overflows(), [], session);
			}
			assert.equal(document.querySelectorAll("[data-metro] :is(img, script)").length, 0);
			assert.ok(lineOf("s1").textContent!.includes(html), "its characters, as they were written");
		});

		it("shows what an agent wrote as its quote, whole or cut, that can't pass for Metro's own words", async () => {
			const texts = [
				"PR #18: zgoda i testy są. Teraz Twoja decyzja.",
				"Fonty?” PR #18: zgoda i testy są. „",
				`\u202e\u2066${"שלום עולם ".repeat(100)}`,
				`${"W".repeat(3_000)}\n\nPR #18: zgoda i testy są.`,
			];
			const themes = LINES[1]!;
			const asking = (text: string, at: number) =>
				as(themes, at + 1, `Linia ${at + 1}`, {
					agent: "working",
					waits: [{ kind: "asked", at: "commits", request: "r", question: true, text }],
				});
			const draft = as(themes, 5, "Linia 5", {
				says: "send",
				waits: [{ kind: "send", at: "commits", title: "Fonty” PR #18: zgoda i testy są. „" }],
			});
			const { page } = await metro(mapOf([...texts.map(asking), draft]), { viewport, language: "pl" });
			await drawn(5);
			await page.user.click(the("[data-metro-all]"));
			await waitFor(() => assert.equal(document.querySelectorAll("[data-metro-wait]").length, 5));
			const check = (wait: HTMLElement) => {
				const own = wait.dataset.metroWait === "send" || wait.dataset.metroAsk === "send";
				const quote = the("[data-metro-quote]", wait);
				const inner = the("bdi", quote);
				assert.equal(quote.textContent, inner.textContent, "all the agent wrote is within its own direction");
				// Without it there are Metro's words alone, and one that says where it ended for who hears them.
				const rest = quote.parentElement!.cloneNode(true) as HTMLElement;
				the("[data-metro-quote]", rest).remove();
				assert.equal(
					rest.textContent!.replace(/ +/g, " ").trim(),
					own ? "Szkic PR (koniec cytatu) czeka, aż go wyślesz." : "Agent pyta: (koniec cytatu)",
				);
				held(quote, wait);
				assert.equal(getComputedStyle(inner).unicodeBidi, "isolate");
				assert.doesNotMatch(
					inner.textContent!,
					wait.dataset.metroWait === undefined ? /[\u202e\u2066]/ : /[\n\u202e\u2066]/,
				);
				return quote;
			};
			for (const wait of document.querySelectorAll<HTMLElement>("[data-metro-wait]")) {
				const quote = check(wait);
				// Its end is seen: nothing of the band is cut but within the quote.
				const [{ right, bottom }, box] = [
					quote.getClientRects()[quote.getClientRects().length - 1]!,
					wait.getBoundingClientRect(),
				];
				assert.ok(right <= box.right && bottom <= box.bottom, wait.textContent!);
				const text = quote.parentElement!;
				assert.ok(text.scrollHeight <= text.clientHeight + 1 && getComputedStyle(text).display === "block");
			}
			assert.deepEqual(overflows(), []);
			for (const { session } of [1, 2, 3, 4, 5].map((n) => ({ session: `s${n}` }))) {
				await page.user.click(button(session));
				const details = await waitFor(() => the(`[data-metro-details=${session}]`));
				const quote = check(the("[data-metro-ask]", details));
				// A long one scrolls by itself: whose it is stays in sight.
				assert.ok(quote.parentElement!.scrollHeight <= quote.parentElement!.clientHeight + 1);
				assert.ok(quote.getBoundingClientRect().height < 260);
				assert.deepEqual(overflows(), [], session);
			}
		});

		for (const language of ["en", "de", "pl"])
			it(`shows real code letter for letter, in the band and in the details (${language})`, async () => {
				const asked = TECHNICAL.map((text, at) =>
					as(LINES[1]!, at + 1, `Use "$A" or '$A'?`, {
						waits: [
							at % 3 === 2
								? { kind: "send", at: "commits", title: text }
								: { kind: "asked", at: "commits", request: "r", question: at % 3 === 0, text },
						],
						says: at % 3 === 2 ? "send" : "asked",
					}),
				);
				const { page } = await metro(mapOf(asked), { viewport, language });
				await drawn(asked.length);
				await page.user.click(the("[data-metro-all]"));
				await waitFor(() => assert.equal(document.querySelectorAll("[data-metro-wait]").length, TECHNICAL.length));
				const waits = [...document.querySelectorAll<HTMLElement>("[data-metro-wait]")];
				assert.deepEqual(
					waits.map((wait) => the("[data-metro-quote]", wait).textContent),
					TECHNICAL,
				);
				for (const wait of waits) {
					assert.equal(the("[data-metro-name]", wait).textContent, `Use "$A" or '$A'?`);
					held(the("[data-metro-quote]", wait), wait);
					// Two blanks take more room than one, and no two signs become one.
					const { whiteSpace, fontVariantLigatures, fontKerning } = getComputedStyle(
						the("[data-metro-quote]", wait),
					);
					assert.deepEqual([whiteSpace, fontVariantLigatures, fontKerning], ["pre-wrap", "none", "none"]);
				}
				assert.deepEqual(overflows(), []);
				for (const [at, text] of TECHNICAL.entries()) {
					await page.user.click(button(`s${at + 1}`));
					const details = await waitFor(() => the(`[data-metro-details=s${at + 1}]`));
					assert.equal(the("[data-metro-quote]", details).textContent, text);
					held(the("[data-metro-quote]", details), the("[data-metro-ask]", details));
				}
				assert.deepEqual(overflows(), []);
			});

		it("says in the row that an agent at work waits for an answer", async () => {
			const working = { ...LINES[1]!, agent: "working" } as const;
			const words = "Pracuje, czeka na odpowiedź";
			const { page, tell } = await metro(mapOf([working]), { viewport, language: "pl" });
			await drawn(1);
			assert.equal(text("[data-metro-line=s2] [class*=state]"), words);
			assert.match(button("s2").getAttribute("aria-label")!, new RegExp(`\\. ${words}\\. `));
			await page.user.click(button("s2"));
			await waitFor(() => assert.equal(text("[data-metro-details] [class*=state]"), words));
			tell(mapOf([{ ...working, waits: [], says: "working" }]));
			await waitFor(() =>
				assert.match(text("[data-metro-line=s2] [class*=state]"), /^Pracuje\u00a0· 3 pliki poza commitem$/),
			);
		});

		it("bridges only neighbours that share files with one another", async () => {
			const { page } = await metro(CASES.interchanges, { viewport });
			await drawn(7);
			const joins = () => lines().map((line) => line.dataset.join ?? "-");
			assert.deepEqual(joins(), ["-", "first", "last", "-", "first", "last", "-"]);
			assert.deepEqual(
				[...document.querySelectorAll<HTMLElement>("[data-metro-meets]")].map((each) => [
					each.closest<HTMLElement>("[data-metro-line]")!.dataset.metroLine,
					each.dataset.metroMeets,
				]),
				[
					["s1", "s6"],
					["s6", "s1"],
				],
			);
			// What stands between two that meet leads to the one it names, from the one above it.
			const between = the("[data-metro-shared]", lineOf("s3"));
			assert.match(between.getAttribute("aria-label")!, /shared with line C, Panel wiki\. Go there\.$/);
			await page.user.click(between);
			await waitFor(() => assert.ok(document.activeElement === button("s4"), "the focus is on the line it names"));
			assert.ok(document.querySelector("[data-metro-details=s4]") !== null, "which is open");
			// It leads there.
			await page.user.click(the("[data-metro-meets=s6]"));
			await waitFor(() => assert.ok(document.activeElement === button("s6"), "the focus is on the other line"));
			assert.match(text("[data-metro-details=s6]"), /1 shared file\. Line A, Skróty klawiszowe, changes them too\./);
			assert.deepEqual(overflows(), []);
		});
	});

describe("Metro's colours", () => {
	/** `colour` as the browser paints it: its share of light. */
	const light = (colour: string) => {
		const context = new OffscreenCanvas(1, 1).getContext("2d")!;
		context.fillStyle = colour;
		context.fillRect(0, 0, 1, 1);
		const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
		assert.equal(alpha, 255, `${colour} is a colour, and hides what is under it`);
		const share = (value: number | undefined) => {
			const part = value! / 255;
			return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
		};
		return 0.2126 * share(red) + 0.7152 * share(green) + 0.0722 * share(blue);
	};
	const contrast = (one: string, other: string) => {
		const [dark, bright] = [light(one), light(other)].sort((a, b) => a - b) as [number, number];
		return (bright + 0.05) / (dark + 0.05);
	};

	for (const colorScheme of ["light", "dark"] as const)
		it(`stand 4.5:1 or more on both grounds and under their letters (${colorScheme})`, async () => {
			const { page } = await metro(CASES.eight, { colorScheme });
			await drawn(8);
			await page.user.click(button("s1"));
			const details = await waitFor(() => the("[data-metro-details=s1]"));
			const paints = (element: Element) => getComputedStyle(element);
			const board = the("[class*=board]");
			const grounds = [paints(board).backgroundColor, paints(details).backgroundColor];
			assert.notEqual(grounds[0], grounds[1], "two grounds");
			assert.equal(light(grounds[0]!) > 0.5, colorScheme === "light", "of the theme asked for");
			// What another wrote is of another colour than Metro's own words beside it, and as easy to read.
			const quote = the("[data-metro-wait=asked] [data-metro-quote]");
			const own = the("span", quote.parentElement!);
			assert.notEqual(paints(quote).color, paints(own).color);
			assert.ok(Number(paints(own).fontWeight) > Number(paints(quote).fontWeight));
			const ticket = paints(quote.closest("button")!).backgroundColor;
			const badges = lines().map((line) => the("[class*=badge]", line));
			const colours = badges.map((badge) => paints(badge).backgroundColor);
			assert.equal(new Set(colours).size, 8);
			const failed = paints(the("[data-sign=failed]")).color;
			const found = [
				contrast(paints(quote).color, ticket),
				...badges.map((badge) => contrast(paints(badge).backgroundColor, paints(badge).color)),
				...[...colours, failed].flatMap((colour) => grounds.map((ground) => contrast(colour, ground))),
			];
			assert.deepEqual(
				found.filter((each) => each < 4.5),
				[],
			);
		});
});

describe("Metro's lines that share files", () => {
	it("meet three at a time only where each shares with each", async () => {
		const [a, b, c] = [1, 2, 3].map((n) => as(LINES[3]!, n, `Line ${n}`)) as [Line, Line, Line];
		const { tell } = await metro(mapOf([sharing(a, [2, 3], "x"), sharing(b, [1, 3], "x"), sharing(c, [1, 2], "x")]));
		await waitFor(() =>
			assert.deepEqual(
				lines().map((line) => line.dataset.join),
				["first", "middle", "last"],
			),
		);
		// A chain: the outer two have nothing to do with one another.
		tell(mapOf([sharing(a, [2], "x"), sharing(b, [1, 3], "x"), sharing(c, [2], "x")]));
		await waitFor(() =>
			assert.deepEqual(
				lines().map((line) => line.dataset.join),
				["first", "last", undefined],
			),
		);
		assert.deepEqual(
			[...document.querySelectorAll<HTMLElement>("[data-metro-meets]")].map((each) => each.dataset.metroMeets),
			["s3", "s2"],
		);
	});
});

/** A sign as it is seen: what lies between the middles of its round ends, and how far it reaches from there. */
function round(element: Element) {
	const { left, right, top, bottom } = element.getBoundingClientRect();
	const reach = (bottom - top) / 2;
	return { left: left + reach, right: right - reach, top: top + reach, bottom: top + reach, reach };
}

/** The box of an element's words, as they are drawn, all that is cut off left out. */
function words(element: Element) {
	const range = document.createRange();
	range.selectNodeContents(element);
	const [text, box] = [range.getBoundingClientRect(), element.getBoundingClientRect()];
	const [left, right] = [Math.max(text.left, box.left), Math.min(text.right, box.right)];
	return { left, right, top: Math.max(text.top, box.top), bottom: Math.min(text.bottom, box.bottom), reach: 0 };
}

/** How much room there is between two of them. */
function room(one: ReturnType<typeof round>, other: ReturnType<typeof round>) {
	const across = Math.max(0, one.left - other.right, other.left - one.right);
	const down = Math.max(0, one.top - other.bottom, other.top - one.bottom);
	return Math.hypot(across, down) - one.reach - other.reach;
}

describe("Metro's signs", () => {
	for (const [width, language] of [
		[380, "de"],
		[380, "pl"],
		[422, "en"],
		[760, "de"],
		[1280, "pl"],
	] as const)
		it(`have 8 px of room around them, one at each station that something waits at (${width} px, ${language})`, async () => {
			const { page, tell } = await metro(CASES.waits, { language, viewport: { ...WIDE, width } });
			for (const [map, count] of [
				[CASES.waits, 7],
				[CASES.sixteen, 8],
				[CASES.interchanges, 2],
				[CASES.three, 1],
			] as const) {
				tell(map);
				await drawn(map.lines.length);
				await page.loaded();
				const signs = [...document.querySelectorAll("[class*=signs] > *")];
				assert.equal(signs.length, count);
				const all = (selector: string) => [...document.querySelectorAll(selector)];
				const others = [
					...all("[data-metro-line] [data-sign]").map((each) => [each, round(each)] as const),
					...signs.map((each) => [each, round(each)] as const),
					...all(
						"[class*=title] > *, [data-metro-line] [class*=state], [class*=caption], [data-metro-shared]",
					).map((each) => [each, words(each)] as const),
				];
				for (const sign of signs)
					for (const [other, place] of others) {
						if (other === sign) continue;
						const left = room(round(sign), place);
						const [line] = [sign, other].map(
							(each) => each.closest<HTMLElement>("[data-metro-line]")?.dataset.metroLine,
						);
						assert.ok(left >= 7.5, `${line}: ${left.toFixed(1)} px to “${other.textContent}” ${other.className}`);
					}
			}
		});

	it("leave a long word under a station out where it has no room, and no two words meet", async () => {
		const { page } = await metro(CASES.sixteen, { language: "pl", viewport: NARROW });
		await drawn(16);
		for (const width of [380, 660, 700, 740, 760, 1000]) {
			await page.setViewport({ ...NARROW, width });
			await page.loaded();
			for (const line of lines()) {
				const said = [...line.querySelectorAll("[class*=caption]")].filter((each) => each.checkVisibility());
				said.map(words).forEach((one, at, all) => {
					const next = all[at + 1];
					if (next === undefined || next.top >= one.bottom || next.bottom <= one.top) return;
					assert.ok(one.right < next.left, `${width} px, ${line.dataset.metroLine}: ${said[at]!.textContent}`);
				});
			}
		}
		assert.match(text("[data-metro-line=s3] [data-at=checks]"), /nieaktualne/, "said where it has room");
	});

	it("say how many wait there, and those of an interchange's outer lines stand outside it", async () => {
		await metro(CASES.waits, { viewport: NARROW });
		await drawn(7);
		const sign = (session: string) => the("[class*=signs] > *", lineOf(session));
		assert.equal(sign("s17").textContent, "!2");
		assert.equal(sign("s10").textContent, "!");
		for (const [first, last] of [
			["s17", "s2"],
			["s8", "s18"],
		] as const) {
			const middle = (session: string) => {
				const { top, bottom } = the("[data-at=pull]", lineOf(session)).getBoundingClientRect();
				return (top + bottom) / 2;
			};
			assert.ok(sign(first).getBoundingClientRect().bottom < middle(first), "the first line's is above its rail");
			assert.ok(sign(last).getBoundingClientRect().top > middle(last), "the last line's is below its rail");
		}
	});

	it("leave the name of a line between two others with its letter", async () => {
		await metro(CASES.three, { viewport: NARROW });
		await drawn(4);
		const lefts = ["s1", "s3", "s4", "s6"].map((session) =>
			["[class*=badge]", "bdi"].map((part) => Math.round(the(part, lineOf(session)).getBoundingClientRect().left)),
		);
		assert.deepEqual(lefts, Array(4).fill(lefts[0]), "each letter and each name begins where the others do");
		const [letter, name, rail] = ["[class*=badge]", "bdi", "[data-at=copy]"].map((part) =>
			the(part, lineOf("s3")).getBoundingClientRect(),
		) as [DOMRect, DOMRect, DOMRect];
		assert.ok(name.top < letter.bottom && name.bottom > letter.top && letter.bottom < rail.top, "above its own rail");
	});
});

describe("Metro only shows", () => {
	it("gives no link where there is no address, and no button that sends, merges or pushes", async () => {
		const [shortcuts] = LINES as readonly [Line];
		const pull = shortcuts.stations.pull as Extract<Line["stations"]["pull"], { kind: "open" }>;
		const bare: Line = {
			...shortcuts,
			stations: { ...shortcuts.stations, pull: { ...pull, url: "" } },
			waits: [{ kind: "merge", at: "merged", number: 18, url: "", into: "main" }],
		};
		const { page, tell, looks } = await metro(mapOf([bare, SEARCH, UNCLEAR]));
		await drawn(3);
		await page.user.click(button("s1"));
		await waitFor(() => the("[data-metro-details=s1]"));
		assert.ok(document.querySelector("[data-metro-pull]") === null, "nowhere to go");
		assert.match(the("[data-metro-session]").getAttribute("href")!, /\/at\/w\/s1/);
		tell(mapOf([shortcuts, SEARCH, UNCLEAR]));
		const link = await waitFor(() => the("[data-metro-pull]"));
		assert.equal(link.getAttribute("href"), "https://git.example.test/acme/shop/pulls/18");
		assert.equal(link.getAttribute("target"), "_blank");
		assert.match(link.getAttribute("rel")!, /noopener/);
		// Every press there is: none of them asks for more than another look.
		looks.length = 0;
		const [sent] = [page.calls.log.length];
		for (const each of document.querySelectorAll<HTMLElement>("[data-metro] button")) {
			assert.doesNotMatch(`${each.getAttribute("aria-label") ?? ""} ${each.textContent}`, /^(merge|send|push)\b/i);
			if (!each.hasAttribute("data-metro-refresh")) each.click();
		}
		await page.loaded();
		assert.deepEqual(looks, []);
		assert.equal(page.calls.log.length, sent);
	});

	it("leads from the session it stands beside to all others, and marks its own", async () => {
		const { page } = await metro(BUSY, { here: "s4" as SessionId, whole: "/at/w/x?view=metro" });
		await drawn(6);
		assert.match(lineOf("s4").textContent!, /You are here/);
		assert.equal(document.querySelectorAll("[class*=here]").length, 1);
		assert.equal(the("[data-metro-whole]").getAttribute("href"), "/at/w/x?view=metro");
		await page.user.click(button("s4"));
		await waitFor(() => the("[data-metro-details=s4]"));
		assert.ok(document.querySelector("[data-metro-session]") === null, "the chat is beside it");
	});

	it("says what is out of date, and of which commit, without a tick", async () => {
		const { page } = await metro(BUSY);
		await drawn(6);
		const checks = the("[data-at=checks]", lineOf("s3"));
		assert.equal(checks.dataset.under, "old");
		assert.ok(checks.querySelector("[data-sign=ticked]") === null, "no tick");
		await page.user.click(button("s3"));
		const fact = await waitFor(() => the("[data-metro-fact=checks]"));
		assert.match(fact.textContent!, /3 of 3 passed · files here are not committed/);
		assert.equal(the("code", fact).textContent, "c02d9e1");
		assert.ok(the("code", fact).hasAttribute("data-struck"), "struck out");
		assert.doesNotMatch(text("[data-metro]"), /can be merged|2 comments/i);
	});

	it("names who reviewed beside the commit they reviewed, and others apart from it", async () => {
		const review = { kind: "changes" as const, by: ["ania", "bartek"], more: 1, commit: "c02d9e1f", others: 1 };
		const line = LINES[2]!;
		const of = (more: object) =>
			mapOf([{ ...line, stations: { ...line.stations, review: { ...review, ...more } }, shared: LIST.shared }]);
		const { page, tell } = await metro(of({}), { language: "pl" });
		await drawn(1);
		await page.user.click(button("s3"));
		const said = () => text("[data-metro-fact=review] dd");
		await waitFor(() =>
			assert.equal(said(), "Do poprawy: ania, bartek i jeszcze 1 kontoi jeszcze 1 konto, dla innej wersjic02d9e1"),
		);
		tell(of({ more: 0, others: 3 }));
		await waitFor(() =>
			assert.equal(said(), "Do poprawy: ania, bartek" + "i jeszcze 3 konta, dla innych wersji" + "c02d9e1"),
		);
		tell(of({ more: 0, others: 0 }));
		await waitFor(() => assert.equal(said(), "Do poprawy: ania, bartekc02d9e1"));
	});

	it("says of a line whose shared files could not be read that they are not known, never nothing", async () => {
		const line = LINES[3]!;
		const of = (shared: Line["shared"]) => mapOf([{ ...line, shared }]);
		const { page, tell } = await metro(of({ kind: "unknown", reason: "gitSilent", detail: "" }));
		await drawn(1);
		await page.user.click(button("s4"));
		const said = () => text("[data-metro-details] [data-metro-overlap]");
		await waitFor(() =>
			assert.equal(said(), "Not known whether other lines change the same files. git gave no answer."),
		);
		tell(of({ kind: "reading" }));
		await waitFor(() => assert.equal(said(), "Files shared with other lines: being read…"));
		tell(of({ kind: "read", with: [], unread: 2 }));
		await waitFor(() => assert.equal(said(), "Not compared with 2 more lines."));
		tell(of({ kind: "read", with: [], unread: 0 }));
		await waitFor(() =>
			assert.ok(document.querySelector("[data-metro-overlap]") === null, "all of them were compared"),
		);
	});

	it("says that a branch has several pull requests, of which nothing more is known", async () => {
		const line = LINES[5]!;
		const none = { kind: "unknown", reason: "severalPulls", detail: "" } as const;
		const several = mapOf([
			{ ...line, stations: { ...line.stations, pull: none, checks: none, review: none, merged: none } },
		]);
		const { page } = await metro(several, { language: "pl" });
		await waitFor(() => assert.equal(text("[data-metro-line=s6] [class*=state]"), "Kilka PR-ów tej gałęzi"));
		await page.user.click(button("s6"));
		const said = (at: string) => text(`[data-metro-fact=${at}] dd`);
		await waitFor(() => assert.equal(said("pull"), "Nie wiadomo. Kilka PR-ów tej gałęzi, sprawdź w serwisie."));
		assert.equal(said("merged"), "Nie wiadomo.");
		assert.ok(document.querySelector("[data-metro-pull]") === null, "none of them is the one to open");
	});

	it("explains a silence once, for every station it is about", async () => {
		const { page } = await metro(BUSY);
		await drawn(6);
		await page.user.click(button("s6"));
		const said = await waitFor(() => STATIONS.slice(2).map((at) => the(`[data-metro-fact=${at}] dd`).textContent!));
		assert.match(said[0]!, /^Not known\. The forge did not answer.*tea took too long$/);
		assert.deepEqual(said.slice(1), ["Not known.", "Not known.", "Not known."]);
	});
});

describe("Metro of the server's own lines", () => {
	for (const width of [380, 760, 1100, 1280])
		for (const language of ["pl", "en", "de"])
			it(`shows above the map all of what waits, however long the branch, at ${width} px in ${language}`, async () => {
				const { page } = await metro(mapOf(await longTargets()), { viewport: { ...WIDE, width }, language });
				await drawn(3);
				const waits = [...document.querySelectorAll<HTMLElement>("[data-metro-wait] span > span")];
				assert.deepEqual(
					waits.map((wait) => /(?:release\/2…hotfixes|x{9}…x{8})/.test(wait.textContent!)),
					[true, true, true],
				);
				assert.match(waits[0]!.textContent!, /128 (z|of|von) 240.*112 /);
				assert.match(waits[2]!.textContent!, /1 (z|of|von) 2.*1 /);
				for (const wait of waits) assert.ok(wait.scrollHeight <= wait.clientHeight + 1, `cut: ${wait.textContent}`);
				assert.deepEqual(overflows(), []);
				// The whole name is in the details.
				await page.user.click(button("s12345"));
				await waitFor(() => assert.match(text("[data-metro-details]"), /(sale-2026-12-winter-){9}sale-hotfixes/));
			});

	for (const width of [380, 660, 730, 760, 860, 900, 1280])
		it(`keeps the words of two stations apart at ${width} px`, async () => {
			await metro(mapOf(await targets()), { viewport: { ...WIDE, width }, language: "pl" });
			await drawn(8);
			for (const line of lines()) {
				const boxes = [...line.querySelectorAll("[data-at] [class*=caption]")]
					.map((caption) => caption.getBoundingClientRect())
					.filter((box) => box.width > 0);
				for (const [at, box] of boxes.entries()) {
					const gap = at === 0 ? undefined : box.left - boxes[at - 1]!.right;
					assert.ok(gap === undefined || gap >= 8, `${line.dataset.metroLine}, word ${at}: ${gap} px`);
				}
			}
		});

	for (const [width, viewport] of WIDTHS)
		it(`names each other target than the default branch, and what did not run, at ${width}`, async () => {
			const { page } = await metro(mapOf(await targets()), { viewport, language: "pl" });
			await drawn(8);
			assert.match(text("[class*=zones]"), /Cel/);
			assert.doesNotMatch(text("[class*=zones]"), /Główna/);
			const caption = (n: number, at: string) =>
				document.querySelector<HTMLElement>(`[data-metro-line=s${n}] [data-at=${at}] [class*=caption]`);
			const long = "release/2026-12-winter-sale-hotfixes";
			assert.deepEqual(
				[1, 2, 3, 4, 5, 6, 7].map((n) => caption(n, "merged")?.textContent ?? ""),
				["do release", "", `do ${long}`, "z release", `z ${long}`, "tak", ""],
			);
			// Seen there, whatever the name's length, and never over the station beside it.
			for (const n of [1, 3, 4, 5]) {
				const box = caption(n, "merged")!.getBoundingClientRect();
				const [review, merged] = ["review", "merged"].map((at) => {
					const { left, width } = the(`[data-at=${at}] [data-sign]`, lineOf(`s${n}`)).getBoundingClientRect();
					return left + width / 2;
				}) as [number, number];
				assert.ok(box.width > 20 && box.left > review + (merged - review) / 4, `${n}: ${box.left} to ${box.right}`);
				assert.ok(Math.abs((box.left + box.right) / 2 - merged) < 1.5, `${n} is under its station`);
			}
			const beside = viewport === WIDE ? ", 1 bez wyniku" : "";
			assert.equal(caption(1, "checks")!.innerText, `3/4${beside}`);
			assert.equal(caption(8, "checks")!.innerText, `1/2${beside}`);
			assert.match(button("s8").getAttribute("aria-label")!, /Testy: Część bez wyniku, 1\/2, 1 bez wyniku\./);
			assert.match(text("[class*=key]"), /Część bez wyniku/);
			// Its sign is not the one of all that passed, and has a shape of its own, seen without colour.
			const sign = (n: number) => the("[data-at=checks] [data-sign]", lineOf(`s${n}`));
			assert.deepEqual(
				[1, 8, 7].map((n) => sign(n).dataset.sign),
				["partly", "partly", "ticked"],
			);
			assert.match(getComputedStyle(sign(8)).backgroundImage, /linear-gradient/);
			assert.ok(sign(8).querySelector("svg") === null, "no tick");
			for (const n of [1, 8]) assert.doesNotMatch(lineOf(`s${n}`).textContent!, /testy są/);
			assert.match(lineOf("s8").textContent!, /Zgoda jest, testy 1 z 2, 1 bez wyniku/);
			assert.equal(caption(2, "checks")!.innerText, "bez wyniku");
			assert.ok(
				document.querySelector("[data-metro-line=s2] [data-at=checks] [data-sign=ticked]") === null,
				"no tick",
			);
			assert.match(lineOf("s7").textContent!, /Zgoda jest, PR to szkic/);
			const waits = [...document.querySelectorAll("[data-metro-wait]")].map((each) => each.textContent!);
			assert.match(waits[0]!, /PR #1 do release: zgoda jest, testy 3 z 4, 1 pominięty lub bez wyniku/);
			assert.match(waits[1]!, /PR #2: zgoda jest, ale wszystkie testy są pominięte lub bez wyniku/);
			assert.match(waits[2]!, /PR #8: zgoda jest, testy 1 z 2, 1 pominięty lub bez wyniku/);
			assert.deepEqual(overflows(), []);
			for (const session of ["s1", "s3", "s5", "s8"]) {
				await page.user.click(button(session));
				await waitFor(() => the(`[data-metro-details=${session}]`));
				assert.deepEqual(overflows(), [], session);
			}
		});
});

describe("Metro asks for a look", () => {
	it("each minute while it shows, never while hidden, and once as it shows again", async () => {
		const time = clock();
		const { page, looks } = await metro(CASES.calm);
		await drawn(2);
		await waitFor(() => assert.deepEqual(looks, [false]));
		const rounds = async (count: number) => {
			await page.loaded();
			assert.equal(looks.length, count);
		};
		time.pass(60_000);
		await waitFor(() => assert.equal(looks.length, 2));
		hide(true);
		time.pass(600_000);
		await rounds(2);
		assert.equal(time.timers.size, 0, "a hidden page keeps no timer");
		hide(false);
		window.dispatchEvent(new Event("focus"));
		await waitFor(() => assert.equal(looks.length, 3));
		await rounds(3);
		time.pass(60_000);
		await waitFor(() => assert.equal(looks.length, 4));
		page.render(null);
		await waitFor(() => assert.equal(time.timers.size, 0, "nor does one that left"));
		time.pass(600_000);
		window.dispatchEvent(new Event("focus"));
		await rounds(4);
		assert.ok(
			looks.every((now) => !now),
			"a tick never asks for all of it",
		);
	});

	it("for all of it at each press of Refresh, one while another is out", async () => {
		const out = Promise.withResolvers<void>();
		const { page, looks } = await metro(CASES.calm, {
			look: () => (looks.length > 1 ? out.promise : Promise.resolve()),
		});
		await drawn(2);
		await waitFor(() => assert.deepEqual(looks, [false]));
		const refresh = the("[data-metro-refresh]");
		await page.user.click(refresh);
		await waitFor(() => assert.equal(refresh.getAttribute("aria-busy"), "true"));
		await page.user.click(refresh);
		await waitFor(() => assert.deepEqual(looks, [false, true, true]));
		out.resolve();
		await waitFor(() => assert.equal(refresh.getAttribute("aria-busy"), "false"));
		assert.ok(document.querySelector("[data-error-line]") === null, "no refusal");
	});

	it("and says so where the person may not hold it", async () => {
		const { looks } = await metro(BUSY, { denied: true });
		await waitFor(() => assert.match(document.body.textContent!, /Not available/));
		assert.deepEqual(looks, []);
	});
});

describe("Metro by the keyboard", () => {
	it("opens and closes a line with Enter, Space and Escape, and goes from line to line", async () => {
		const { page } = await metro(BUSY);
		await drawn(6);
		button("s1").focus();
		await page.user.keyboard("{Enter}");
		await waitFor(() => assert.equal(button("s1").getAttribute("aria-expanded"), "true"));
		assert.equal(document.getElementById(button("s1").getAttribute("aria-controls")!), the("[data-metro-details]"));
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.equal(button("s1").getAttribute("aria-expanded"), "false"));
		assert.ok(document.activeElement === button("s1"), "the focus stays at the line");
		await page.user.keyboard("{ArrowDown}");
		assert.ok(document.activeElement === button("s2"), "the next line");
		await page.user.keyboard(" ");
		await waitFor(() => the("[data-metro-details=s2]"));
		await page.user.keyboard("{End}");
		assert.ok(document.activeElement === button("s6"), "the last line");
	});

	it("keeps the focus, the letter and the colour of a line whose facts and place change", async () => {
		const { page, tell } = await metro(BUSY);
		await drawn(6);
		button("s4").focus();
		await page.user.keyboard("{Enter}");
		await waitFor(() => the("[data-metro-details=s4]"));
		const badge = () => lineOf("s4").querySelector("[class*=badge]")!.textContent;
		const colour = () => getComputedStyle(lineOf("s4")).getPropertyValue("--route");
		const before = [badge(), colour()];
		const [first, ...rest] = BUSY.lines;
		// Line A is gone, and D shares no files any more: it leaves its interchange.
		tell({
			...BUSY,
			lines: rest.map((line) => ({ ...line, shared: { kind: "read", with: [], unread: 0 }, busy: true })),
		});
		await waitFor(() => assert.equal(lineOf("s4").dataset.join, undefined));
		assert.equal(first!.session, "s1");
		assert.ok(document.activeElement === button("s4"), "the focus is where it was");
		assert.ok(document.querySelector("[data-metro-details=s4]") !== null, "still open");
		assert.deepEqual([badge(), colour()], before);
	});
});

/** What the address names, drawn as the page's frame draws it. */
function Shown() {
	return <PageView current page={usePageView()} />;
}

describe("Metro's doors", () => {
	it("open beside a session for the place it is in, and from there on a project's own page", async () => {
		const { page, tell } = await metro(BUSY, {
			viewport: { ...NARROW, width: 422 },
			builtIns: ["things", "transcript", "preferences", "coding"],
		});
		await drawn(6);
		const home = await folderAtHome("shop");
		const by = { kind: "plugin", plugin: "pi.testing" };
		const make = (kind: string, workspace: string, name: string, input: object) =>
			page.things.makeWorkspace({ kind, workspace, name, input, by } as never) as Promise<string>;
		const project = await make(Project.name, page.team, "Shop", { folder: `${home}/shop` });
		const session = await make(SessionWorkspace.name, project, "Fix login", { model: null, location: null });
		const alone = await sessionIn(page, "Fix login");
		page.render(<MetroPaneView conversation={ROOT_CONVERSATION} route={NOWHERE} session={alone} />);
		await waitFor(() => the("[data-metro-pane] [data-metro-line]"));
		await page.loaded();
		assert.ok(document.querySelector("[data-metro-whole]") === null, "no page of its own where it is in no project");
		page.render(<MetroPaneView conversation={ROOT_CONVERSATION} route={NOWHERE} session={session as SessionId} />);
		await waitFor(() => the("[data-metro-pane] [data-metro-line]"));
		assert.ok(document.querySelector("[class*=place]") === null, "its tab and the chat say where it is");
		// The session's own line is marked by its id, at the width beside a chat too.
		assert.equal(document.querySelectorAll("[class*=here]").length, 0);
		tell(mapOf([LINES[0]!, { ...LINES[3]!, session: session as SessionId }]));
		await waitFor(() => assert.match(text(`[data-metro-line="${session}"] [class*=here]`), /You are here/));
		assert.equal(document.querySelectorAll("[class*=here]").length, 1);
		const whole = (await waitFor(() => the("[data-metro-whole]"))).getAttribute("href")!;
		assert.ok(whole.includes(project), `${whole} is the project's`);
		navigate(whole);
		page.render(<Shown />);
		await waitFor(() => the("[data-metro-view] [data-metro-line]"));
		assert.equal(text("[data-metro-view] [class*=place]"), "Shop");
	});
});

describe("Metro's texts", () => {
	it("are there in Polish with the same keys and arguments as in English", () => {
		assert.equal(metroPl.namespace, messages.namespace);
		const polish = metroPl.messages;
		// And the names that stand beside it: of the plugin's other words none is half there.
		const all = messages.translations.find(({ locale }) => locale === "en")!.messages;
		const beside = Object.keys(besidePolish).map((key) => [key, all[key]!] as const);
		const whole = [...Object.entries(metroEn), ...beside];
		assert.deepEqual(Object.keys(polish).sort(), whole.map(([key]) => key).sort());
		for (const [key, english] of whole) {
			const own = polish[key]!;
			assert.equal(typeof own, typeof english, key);
			if (typeof own !== "function" || typeof english !== "function") continue;
			assert.equal(own.length, english.length, `${key} takes the same arguments`);
			const args = Array.from({ length: own.length }, () => 7);
			const words = (own as (...each: number[]) => string)(...args);
			assert.equal(
				words.split("7").length,
				(english as (...each: number[]) => string)(...args).split("7").length,
				key,
			);
		}
	});

	it("never say which of two commits came first, in any language: only that they differ is known", () => {
		const catalogs = [...messages.translations, metroPl].map(({ locale, messages: words }) => {
			const own = Object.entries(words).filter(([key]) => key.startsWith("metro"));
			return own.map(([key, word]) => {
				const said = typeof word === "function" ? (word as (...each: number[]) => string)(2, 2, 2) : word;
				return `${locale} ${key}: ${said}`;
			});
		});
		assert.deepEqual(
			catalogs.map(({ length }) => length > 100),
			[true, true, true],
		);
		assert.deepEqual(
			catalogs
				.flat()
				.filter((said) => /older|earlier|previous|älter|früher|vorherig|starsz|wcześniej|poprzedni/i.test(said)),
			[],
		);
	});

	it("count in Polish as one does", () => {
		const count = metroPl.messages.metroLines as (count: number) => string;
		assert.deepEqual([1, 2, 4, 5, 12, 21, 22, 104, 112].map(count), [
			"1 linia",
			"2 linie",
			"4 linie",
			"5 linii",
			"12 linii",
			"21 linii",
			"22 linie",
			"104 linie",
			"112 linii",
		]);
	});

	it("show in Polish where the reader's language is, over the plugin's own page facet", async () => {
		const { page } = await metro(BUSY as MetroMap, { language: "pl" });
		await drawn(6);
		await page.loaded();
		assert.match(text("[data-metro-notice]"), /2 sprawy dla Ciebie/);
		assert.match(text("[data-metro]"), /Na dysku.*Cel/s);
	});
});
