// What an agent wrote, made fit to stand on Metro: on one line, with nothing in it that hides, turns the direction of what
// is around it or looks like the end of the quote it stands in. Whose words they are is said before them, by the page.

/** `text` on one line, without what is not seen or turns the direction. Marks stand on a sign, and no more than three. */
export const plain = (text: string): string =>
	text
		// Blank to the eye, whatever a computer holds it for.
		.replace(/[\s\u0085\u115f\u1160\u2800\u3164\uffa0]+/gu, " ")
		// Controls, direction, tags, halves of a sign, signs of no one's. Kept are the two joiners, which some languages and
		// emoji are written with, and what picks an emoji's look.
		.replace(/(?!\u200c|\u200d|\ufe0e|\ufe0f)[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Default_Ignorable_Code_Point}]/gu, "")
		.replace(/(^| )\p{M}+/gu, "$1")
		.replace(/(\p{M}{3})\p{M}+/gu, "$1")
		.replace(/ +/g, " ")
		.trim();

/** Whatever may be taken for a double quotation mark, in any language: by its kind, and by its looks. */
const DOUBLE =
	/[\p{Pi}\p{Pf}"\u201a\u201e\u2033\u2034\u2036\u2037\u2057\u3003\u301d-\u301f\uff02\u300c-\u300f\uff62\uff63\u275b-\u275e\u2760\u276e\u276f\u2e42\u02ba\u02dd\u02ee\u02f6\u05f4\u1426\u{1f676}-\u{1f678}]/gu;
/** Two single ones side by side look like a double one. */
const PAIR =
	/(['\u0060\u00b4\u2032\u2035\u02b9\u02bb\u02bc\u02c8\u05f3\ua78c\uff07])(?:(?:\u200c|\u200d|\ufe0e|\ufe0f)*['\u0060\u00b4\u2032\u2035\u02b9\u02bb\u02bc\u02c8\u05f3\ua78c\uff07])+/gu;

/**
 * `text` as it stands between quotation marks, which it can't end: each of its own is a plain single one. In at most `room`
 * signs; what is left out shows as `…`, within the marks. `held`: the most that is kept of such a text, so more was cut.
 */
export function quotable(text: string, room: number, held: number): string {
	const signs = [...plain(text).replace(DOUBLE, "'").replace(PAIR, "$1").replace(/,,+/g, ",")];
	const cut = signs.length > room;
	const shown = (cut ? signs.slice(0, room - 1) : signs).join("").trimEnd();
	return cut || shown === "" || text.length >= held ? `${shown}…` : shown;
}
