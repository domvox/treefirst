// The plugin in Polish: the whole catalog, each text of the same type and arguments as the English, none left in English,
// and counted as Polish counts. Pi has no Polish of its own, so what this one lacks a person would read in English.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { messages } from "../messages.ts";
import { panePolish, polish } from "../pane-polish.ts";
import { reviewerEn, reviewerPl } from "../reviewer-messages.ts";

type Word = string | ((...args: never[]) => string);
const english = messages.translations.find(({ locale }) => locale === "en")!.messages as Readonly<Record<string, Word>>;
const own = polish.messages as Readonly<Record<string, Word>>;
const said = (word: Word, ...args: readonly unknown[]) =>
	typeof word === "function" ? word(...(args as never[])) : word;

describe("The plugin in Polish", () => {
	it("has every text there is, with the same arguments, each of them told", () => {
		assert.equal(polish.namespace, messages.namespace);
		assert.deepEqual(Object.keys(own).sort(), Object.keys(english).sort());
		for (const [key, word] of Object.entries(english)) {
			const mine = own[key]!;
			assert.equal(typeof mine, typeof word, key);
			if (typeof mine !== "function" || typeof word !== "function") continue;
			assert.equal(mine.length, word.length, key);
			const args = Array.from({ length: word.length }, (_, at) => 700 + at);
			const told = (text: string) => args.filter((arg) => text.includes(`${arg}`));
			assert.deepEqual(told(said(mine, ...args)), told(said(word, ...args)), key);
		}
	});

	it("leaves none in English, but for words that are the same", () => {
		const same = Object.keys(english).filter((key) => {
			const args = [3, 4, 5, 6, 7];
			return said(own[key]!, ...args) === said(english[key]!, ...args);
		});
		assert.deepEqual(same.filter((key) => !key.startsWith("metro")).sort(), [
			"agent",
			"folder",
			"planCommit",
			"reportOf",
			"runBy",
		]);
	});

	it("counts as one does", () => {
		const { uncommitted, planSize } = panePolish;
		assert.deepEqual([1, 3, 5, 12, 22].map(uncommitted), [
			"1 plik poza commitem",
			"3 pliki poza commitem",
			"5 plików poza commitem",
			"12 plików poza commitem",
			"22 pliki poza commitem",
		]);
		assert.equal(planSize(1, 25), "1 commit, 25 plików");
		assert.deepEqual([1, 2, 5, 12, 22].map(reviewerPl.runFailedCommands), [
			"1 polecenie nie przeszło",
			"2 polecenia nie przeszły",
			"5 poleceń nie przeszło",
			"12 poleceń nie przeszło",
			"22 polecenia nie przeszły",
		]);
		assert.deepEqual([1, 2, 5].map(reviewerPl.markOpen), [
			"1 otwarty problem",
			"2 otwarte problemy",
			"5 otwartych problemów",
		]);
	});
});

describe("The reviewer's words", () => {
	const de = messages.translations.find(({ locale }) => locale === "de")!.messages as typeof reviewerEn;
	const each = [
		[reviewerEn, /\bapproved\b|\bapproval\b/i, /no approval/i],
		[de, /zugestimmt|zustimmung/i, /keine Zustimmung/i],
		[reviewerPl, /zgod/i, /bez zgody|to nie jest więc zgoda/i],
	] as const;

	it("never word what is no approval as one, in any language", () => {
		for (const [words, approves, denies] of each)
			for (const [key, word] of Object.entries(words)) {
				if (
					!/ncomplete|^missing|^owner_|^mark(None|Reviewing|Changes|NoVerdict|Owner|Stopped|NotKnown)$|^run(?!Approved|By)/.test(
						key,
					)
				)
					continue;
				const text = said(word as Word, 1, 2);
				assert.ok(!approves.test(text) || denies.test(text), `${key}: ${text}`);
			}
	});

	it("say of an approval and of what is out of date apart, and that a report is the reviewer's word", () => {
		for (const [words] of each) {
			const { markApproved, markOutOfDate, markOldIncomplete, markIncomplete, markNotKnown } = words;
			assert.equal(new Set([markApproved, markOutOfDate, markOldIncomplete, markIncomplete, markNotKnown]).size, 5);
			assert.match(words.reportWords, /Nothing here checked|nichts geprüft|Nikt ich tu nie sprawdził/);
		}
	});
});
