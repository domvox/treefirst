// Lines for Metro's page test as the server itself makes them of facts (`metro-lines.ts`), in the test's server, where that
// belongs: what the page shows of them is no state somebody made up for it.

import type { Line } from "../metro-contract.ts";
import { type LineFacts, lineOf } from "../metro-lines.ts";
import { factsOf, forgeOf, gitOf, pullOf, reviewOf, type Says } from "./metro-facts.ts";

const HERE = "a".repeat(40);
const line = (n: number, name: string, base: string, checks: Says["checks"], more: Partial<LineFacts> = {}): Line =>
	at(n, name, { pull: pullOf(n, name, HERE, { base }), checks: checks!, reviews: APPROVED }, more);
const at = (n: number, name: string, says: Says, more: Partial<LineFacts> = {}): Line =>
	lineOf(factsOf(n, gitOf(HERE, { count: n }), forgeOf(HERE, says), { name, ...more }));
const APPROVED = { commit: HERE, reviews: [reviewOf(HERE)] };
const PASSED = { passed: 3, failed: 0, pending: 0 };

/** Pull requests into other branches than the default one (`main`), and checks that did not all run. */
export async function targets(): Promise<Line[]> {
	const long = "release/2026-12-winter-sale-hotfixes";
	return [
		line(1, "Do release", "release", { ...PASSED, skipped: 1 }),
		line(2, "Same pominięte", "main", { passed: 0, failed: 0, pending: 0, skipped: 2 }),
		at(3, "Długi cel", {
			pull: pullOf(3, "Długi cel", HERE, { base: long }),
			checks: PASSED,
			reviews: { commit: HERE, reviews: [] },
		}),
		at(4, "Scalone z release", { pull: pullOf(4, "Scalone", HERE, { base: "release", state: "merged" }) }),
		at(5, "Scalone z long", { pull: pullOf(5, "Scalone", HERE, { base: long, state: "merged" }) }),
		at(6, "Scalone z main", { pull: pullOf(6, "Scalone", HERE, { state: "merged" }) }),
		at(7, "Szkic", { pull: pullOf(7, "Szkic", HERE, { state: "draft" }), checks: PASSED, reviews: APPROVED }),
		line(8, "Jeden pominięty", "main", { passed: 1, failed: 0, pending: 0, skipped: 1 }),
	];
}

/** Three that wait, each into a branch of a very long name, with skipped checks. */
export async function longTargets(): Promise<Line[]> {
	const long = `release/${"2026-12-winter-sale-".repeat(10)}hotfixes`;
	return [
		line(12345, "Część", long, { passed: 128, failed: 0, pending: 0, skipped: 112 }),
		line(12346, "Same pominięte", long, { passed: 0, failed: 0, pending: 0, skipped: 112 }),
		line(12347, "Bez spacji", "x".repeat(300), { passed: 1, failed: 0, pending: 0, skipped: 1 }),
	];
}
