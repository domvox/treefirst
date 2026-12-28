// What an agent wrote, made fit to stand on Metro: on one line, with nothing in it that hides, turns the direction of what
// is around it or is the end of the quote it stands in. The page says before it what it is. Signs that only look like a quotation
// mark (two accents, say) stay: that word and the quote's own look and element hold the border, not the sign.

/** `text` on one line, without what is not seen or turns the direction. Marks stand on a sign, and no more than three. Tibetan stacks more. */
export const plain = (text: string): string =>
	text
		// Blank to the eye, whatever a computer holds it for.
		.replace(/[\s\u0085\u115f\u1160\u2800\u3164\uffa0]+/gu, " ")
		// Controls, direction, tags, halves of a sign, signs of no one's. Kept are the two joiners, which some languages and
		// emoji are written with, and what picks an emoji's look.
		.replace(/(?!\u200c|\u200d|\ufe0e|\ufe0f)[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Default_Ignorable_Code_Point}]/gu, "")
		.replace(/(^| )\p{M}+/gu, "$1")
		.replace(/\p{M}{4,}/gu, stacked)
		.replace(/ +/g, " ")
		.trim();

/** The first of `marks` on one sign, as many as its script has at most: a Tibetan syllable may be written with six. */
function stacked(marks: string): string {
	let [tibetan, others] = [6, 3];
	return [...marks].filter((mark) => (/\p{Script=Tibetan}/u.test(mark) ? tibetan-- > 0 : others-- > 0)).join("");
}

/** What opens or ends a quote of the page's in any of its languages. */
const MARKS = /[„“”«»]/g;

/**
 * `text` with a plain single mark for each that could end the quote it stands in, and all else as it was written. A straight
 * one is taken so where it opens or ends something; right after a digit it is inches, unless a quotation is open there.
 */
function kept(text: string): string {
	let open = false;
	return text.replace(MARKS, "'").replace(/"/g, (mark, at: number) => {
		const [before, after] = [text.slice(0, at), text.slice(at + 1)];
		if (!open && /\p{Nd}$/u.test(before)) return mark;
		const [joins, leads] = [/[\p{L}\p{N}]$/u.test(before), /^[\p{L}\p{N}]/u.test(after)];
		if (joins && leads) return mark;
		open = leads;
		return "'";
	});
}

/**
 * `text` as it stands between quotation marks, which it can't end (`kept`). In at most `room` signs;
 * what is left out shows as `…`, within the marks. `held`: the most that is kept of such a text, so more was cut.
 */
export function quotable(text: string, room: number, held: number): string {
	const signs = [...kept(plain(text))];
	const cut = signs.length > room;
	const shown = (cut ? signs.slice(0, room - 1) : signs).join("").trimEnd();
	return cut || shown === "" || text.length >= held ? `${shown}…` : shown;
}
