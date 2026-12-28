// What a reviewer wrote, made fit to be read: line by line as it wrote it, without what nobody sees or what turns the
// direction of writing. In a quote it can't end the quote it stands in (`metro-quote.ts`); a proof and a command are kept
// sign by sign, as another quotation mark there could be another command, and stand on a ground of their own instead.

import { plain, quotable } from "./metro-quote.ts";

const END = /\r\n?|[\n\u0085\u2028\u2029]/;

/** `text`'s lines, each as `each` makes it: no more than one empty one between two, none at the ends. */
function lines(text: string, held: number, each: (line: string) => string): string {
	const all = text
		.split(END)
		.map((line) => (plain(line) === "" ? "" : each(line)))
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.replace(/^\n+|\n+$/g, "");
	return all === "" || text.length >= held ? `${all}…` : all;
}

/** `text` as it stands between quotation marks. `held`: the most that is kept of such a text, so more was cut. */
export const quoted = (text: string, held: number): string =>
	lines(text, held, (line) => quotable(line, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY));

/** `text` as it was written, the blanks within a line and before it as well. */
export const verbatim = (text: string, held: number): string =>
	lines(text, held, (line) =>
		line
			.split(/([ \t]+)/)
			.map((part, at) => (at % 2 === 1 ? part.replace(/\t/g, "  ") : plain(part)))
			.join("")
			.trimEnd(),
	);
