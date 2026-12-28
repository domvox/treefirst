// What an agent wrote, made fit to be shown beside the page's own words: letter for letter, as `"$HOME"` is another question
// than `'$HOME'`, without what nobody sees and what turns the direction of what is around it. No mark of the page's opens or
// ends it, for a text could write that one, too: what holds it is its element, with a ground and a direction of its own, the
// page's word before it, and one after it for who hears the page. `quotable` is for plain text, which has no elements.

/** Blank to the eye, whatever a computer holds it for: line ends too. */
const BLANK = /[\s\u0085\u115f\u1160\u2800\u3164\uffa0]+/gu;
const END = /\r\n?|[\n\v\f\u0085\u2028\u2029]/;

/** `text` without what is not seen or turns the direction. Marks stand on a sign, and no more than three. Tibetan stacks more. */
const seen = (text: string): string =>
	text
		// Controls but the tab, direction, tags, halves of a sign, signs of no one's. Kept are the two joiners, which some
		// languages and emoji are written with, and what picks an emoji's look.
		.replace(/(?!\u200c|\u200d|\ufe0e|\ufe0f|\t)[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Default_Ignorable_Code_Point}]/gu, "")
		.replace(/(^|[ \t])\p{M}+/gu, "$1")
		.replace(/\p{M}{4,}/gu, stacked);

/** `text` on one line, each blank in it a single one: a name, or a title of the page's. */
export const plain = (text: string): string => seen(text.replace(BLANK, " ")).replace(/ +/g, " ").trim();

/** One line with its blanks as they are; one that only looks blank is a space. */
const line = (text: string): string => seen(text.replace(BLANK, (run) => (/^[ \t]+$/.test(run) ? run : " ")));

/** `text` as it was written, on one line, in at most `room` signs; what is left out shows as `…`. `held`: the most that is kept of such a text, so more was cut before. */
export function written(text: string, room: number, held: number): string {
	const signs = [...line(text).trim()];
	const cut = signs.length > room;
	const shown = (cut ? signs.slice(0, room - 1) : signs).join("").trimEnd();
	return cut || shown === "" || text.length >= held ? `${shown}…` : shown;
}

/** `text` as it was written, line by line: no more than one empty one between two, none at the ends. */
export function verbatim(text: string, held: number): string {
	const all = text
		.split(END)
		.map((each) => (plain(each) === "" ? "" : line(each).trimEnd()))
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.replace(/^\n+|\n+$/g, "");
	return all === "" || text.length >= held ? `${all}…` : all;
}

/** The first of `marks` on one sign, as many as its script has at most: a Tibetan syllable may be written with six. */
function stacked(marks: string): string {
	let [tibetan, others] = [6, 3];
	return [...marks].filter((mark) => (/\p{Script=Tibetan}/u.test(mark) ? tibetan-- > 0 : others-- > 0)).join("");
}

/**
 * `text` in parts, every other one an option of a command (`-rf`, `--grep`, `--`): a line may break after any hyphen, and
 * `--` over two lines is read as two.
 */
export const options = (text: string): readonly string[] => text.split(/((?<![\p{L}\p{N}-])-{1,8}[\p{L}\p{N}]{0,16})/u);

/** What opens or ends a quote in plain text, in any of the plugin's languages. */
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
 * `text` as it stands between quotation marks in plain text, which it can't end (`kept`). In at most `room` signs;
 * what is left out shows as `…`, within the marks. `held`: the most that is kept of such a text, so more was cut.
 */
export function quotable(text: string, room: number, held: number): string {
	const signs = [...kept(plain(text))];
	const cut = signs.length > room;
	const shown = (cut ? signs.slice(0, room - 1) : signs).join("").trimEnd();
	return cut || shown === "" || text.length >= held ? `${shown}…` : shown;
}
