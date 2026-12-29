// How Polish counts, for every Polish catalog of the plugin.

/** Polish counts three ways: 1 plik, 2 pliki, 5 plików (and 12 plików, 22 pliki). */
export const pl = (count: number, one: string, few: string, many: string): string => {
	const [tens, last] = [count % 100, count % 10];
	return `${count} ${count === 1 ? one : last >= 2 && last <= 4 && (tens < 12 || tens > 14) ? few : many}`;
};
