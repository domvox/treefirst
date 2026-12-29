// What the reviewer's part has to show, as the server itself makes it: each verdict goes through its rules (`judged`), and
// how each worker's review stands comes of its rounds, what the owner said and what git says now (`markOf`), so that no
// state here is made up. For the part's page tests, and for looking at them.

import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { failedIn, judged, knownOf, markOf, type Ruled } from "../review-rules.ts";
import type {
	Finding,
	Missing,
	OwnerReason,
	Review,
	ReviewLine,
	ReviewMark,
	Setting,
	Verdict,
} from "../reviewer-contract.ts";
import type { Role, Worker } from "../workers-contract.ts";

export const SESSION = "s1" as SessionId;
const AT = Date.UTC(2026, 11, 28, 13, 2);
export const MODEL = { provider: "p1", model: "astra", thinking: "high" } as unknown as Setting["model"];
export const ROLE: Role = {
	grant: "g1" as Role["grant"],
	session: SESSION,
	project: "w1" as WorkspaceId,
	machine: "m1",
	repository: "/home/ann/shop",
	folder: "/home/ann/shop",
	person: "ann" as Role["person"],
	since: 1 as Role["since"],
};
export const SETTING: Setting = {
	setting: "on1" as Setting["setting"],
	grant: ROLE.grant,
	session: SESSION,
	person: ROLE.person,
	model: MODEL,
	runs: 10,
	since: 1 as Setting["since"],
};
/** A worker with the key `id`, called `name`. */
export const workerOf = (id: string, name = `Task ${id}`): Worker => ({
	worker: id as Worker["worker"],
	orchestrator: SESSION,
	grant: ROLE.grant,
	key: id,
	name,
	session: `session-${id}`,
	machine: "m1",
	repository: ROLE.repository,
	path: "",
	branch: `pi/${id}`,
	started: true,
	createdAt: 1 as Worker["createdAt"],
});

const VERDICT: Verdict = {
	verdict: "approve",
	summary: "Zmiana robi to, o co prosi zadanie. Nie widzę w niej błędu.",
	unverified: "Nie sprawdziłem wyglądu w przeglądarce.",
	checks: [{ command: "npm test", result: "passed", note: "" }],
	earlier: [],
	findings: [],
};
export const problem = (over: Partial<Verdict["findings"][number]> = {}): Verdict["findings"][number] => ({
	kind: "defect",
	file: "src/szukanie.js",
	line: 2,
	what: "Puste pole zwraca wszystkie produkty",
	consequence: "Klient, który nic nie wpisał, dostaje cały katalog zamiast podpowiedzi.",
	shown: 'Każda nazwa zawiera pusty tekst, więc filtr przepuszcza wszystko:\n\n  szukaj(produkty, "").length === produkty.length',
	...over,
});

/** One round, as it is told: a verdict, or how it ended without one. */
export type Told = {
	readonly verdict?: Partial<Verdict>;
	readonly ends?: Pick<ReviewLine, "state" | "why"> & Partial<Pick<ReviewLine, "detail" | "session" | "checkout">>;
	readonly missing?: readonly Missing[];
	readonly rules?: readonly string[];
	readonly left?: number;
	readonly touched?: Review["earlier"][number]["touched"];
};
const hex = (seed: string, at: number) => {
	let hash = 7;
	for (const sign of `${seed}${at}`) hash = (hash * 31 + sign.charCodeAt(0)) >>> 0;
	return hash.toString(16).padStart(8, "0").repeat(5) as ReviewLine["commit"];
};

/** The reviews of worker `id`, oldest first, each verdict held to what was known before it. */
export function reviewsOf(id: string, told: readonly Told[]): readonly Review[] {
	const done: Review[] = [];
	for (const [at, { verdict, ends, missing = [], rules = [], left = 0, touched = "yes" }] of told.entries()) {
		const known = knownOf(done);
		const before = done.filter(({ state }) => state === "changes").map(({ open }) => open);
		const round = before.length + 1;
		const full: Verdict = { ...VERDICT, ...verdict };
		const said = ends === undefined ? judged(full, round, known, before) : undefined;
		if (typeof said === "string") throw new Error(`${id}: ${said}`);
		const state = ends?.state ?? (said!.state === "approved" && missing.length > 0 ? "incomplete" : said!.state);
		const startedAt = (AT - (told.length - at) * 11 * 60_000) as ReviewLine["startedAt"];
		const running = state === "making" || state === "reviewing";
		const judges = said !== undefined;
		done.push({
			review: `${id}-${at + 1}` as Review["review"],
			setting: SETTING.setting,
			orchestrator: SESSION,
			worker: id as Review["worker"],
			key: id,
			round,
			session: ends?.session ?? `reviewer-${id}-${at + 1}`,
			model: MODEL,
			repository: ROLE.repository,
			path: `${ROLE.repository}.worktrees/review-${id}-${at + 1}`,
			commit: hex(id, at),
			tree: hex(`${id} tree`, at),
			base: hex("base", 0),
			task: "0".repeat(64) as Review["task"],
			taskWhole: !missing.some((each) => each !== "rulesCut"),
			missing: [...missing],
			failedChecks: judges ? failedIn(full.checks) : 0,
			previous: (done.at(-1)?.commit ?? "") as Review["previous"],
			rules: [...rules],
			state,
			why: ends?.why ?? (state === "failed" ? "couldNot" : "none"),
			detail: ends?.detail ?? (said?.state === "failed" ? full.summary.slice(0, 1000) : ""),
			open: said?.open ?? known.filter(({ open }) => open).length,
			fewer: said?.fewer ?? "notKnown",
			sent: state === "changes" ? 1 : 0,
			left: running ? null : left,
			checkout: ends?.checkout ?? "there",
			startedAt,
			endedAt: running ? null : ((startedAt + 4 * 60_000) as ReviewLine["startedAt"]),
			summary: judges ? full.summary : "",
			unverified: judges ? full.unverified : "",
			checks: judges ? full.checks : [],
			earlier: judges ? full.earlier.map((each) => ({ ...each, touched })) : [],
			findings: judges ? ([...said.findings] as Finding[]) : [],
		});
	}
	return done;
}

/** How the worktree is held against the last review: as it was judged, changed since, or not to be read. */
export type Now = "same" | "moved" | "unread";
/** The mark of the worker of `reviews`. */
export function markFrom(
	id: string,
	reviews: readonly Review[],
	now: Now = "same",
	{ ruled = [], waits }: { readonly ruled?: readonly Ruled[]; readonly waits?: OwnerReason } = {},
): ReviewMark {
	const last = reviews.at(-1);
	const stands =
		last === undefined || now === "unread"
			? undefined
			: { commit: now === "same" ? last.commit : hex(id, 99), base: last.base, task: last.task, clean: true };
	return {
		worker: id as ReviewMark["worker"],
		session: `session-${id}`,
		...markOf(reviews, ruled, waits, stands),
	};
}

const EMPTY_FIELD = problem();
const NO_LIMIT = problem({
	kind: "proof",
	file: "",
	line: 0,
	what: "Brakuje testu na bardzo długie słowo",
	consequence: "Nie wiadomo, czy szukanie nie zawiesi strony przy wklejonym tekście.",
	shown: "Zadanie wymaga: „sprawdź granice”. W src/szukanie.test.js nie ma takiego przypadku.",
});
const NAMING = problem({
	kind: "advice",
	line: 1,
	what: "Nazwa „slowo” mogłaby być dłuższa",
	consequence: "Czytający może ją pomylić z hasłem.",
	shown: "W src/konto.js ta sama nazwa znaczy hasło klienta.",
});
const CHANGES: Told = {
	verdict: {
		verdict: "changes",
		summary: "Szukanie działa dla zwykłych słów, ale puste pole zwraca cały katalog.",
		checks: [
			{ command: "npm test", result: "passed", note: "14 testów, żaden nie dotyczy pustego pola" },
			{
				command: 'node -e \'import("./src/szukanie.js").then(({ szukaj }) => console.log(szukaj(["kubek"], "")))\'',
				result: "failed",
				note: 'Zwraca ["kubek"]',
			},
			{ command: "npx playwright test", result: "notRun", note: "Nie ma tu przeglądarki" },
		],
		findings: [EMPTY_FIELD, NO_LIMIT, NAMING],
	},
};
const fixed = (...findings: string[]): Verdict["earlier"] =>
	findings.map((finding) => ({
		finding: finding as Finding["finding"],
		now: "fixed",
		shown: "Puste słowo kończy funkcję pustą listą. Sprawdziłem to jeszcze raz tym samym poleceniem.",
	}));
const APPROVED: Told = {
	verdict: {
		summary: "Puste pole zwraca teraz pustą listę. Nie widzę innych błędów.",
		earlier: fixed("R1.1", "R1.2"),
	},
};

/** A worker and all its reviews; `now` and what the owner is asked, for its mark. */
type Case = readonly [name: string, told: readonly Told[], now?: Now, asked?: Parameters<typeof markFrom>[3]];
/** One worker in each state a review can stand in, by that state. */
export const STATES: Readonly<Record<ReviewMark["state"], Case>> = {
	none: ["Stopka sklepu", []],
	reviewing: ["Filtry katalogu", [CHANGES, { ends: { state: "reviewing", why: "none" } }]],
	approved: ["Szukanie w katalogu", [CHANGES, APPROVED]],
	incomplete: ["Płatności BLIK", [{ missing: ["unknown", "rulesCut"] }]],
	outOfDate: ["Karta produktu", [CHANGES, APPROVED], "moved"],
	changes: ["Koszyk", [CHANGES]],
	noVerdict: ["Eksport zamówień", [{ ends: { state: "failed", why: "tooLong" } }]],
	owner: [
		"Powiadomienia e-mail",
		[
			CHANGES,
			{ verdict: { ...CHANGES.verdict, earlier: fixed("R1.1", "R1.2") } },
			{ verdict: { ...CHANGES.verdict, earlier: fixed("R2.1", "R2.2") } },
		],
	],
	stopped: ["Strona 404", [CHANGES], "same", { ruled: [{ after: "stopped-1", reason: "stalled", say: "stop" }] }],
	notKnown: ["Panel magazynu", [APPROVED].map(() => ({}) as Told), "unread"],
};

/** What the part's server says of the workers `cases`. */
export function sayOf(cases: Readonly<Record<string, Case>>) {
	const all = Object.entries(cases).map(([id, [name, told, now, asked]]) => {
		const reviews = reviewsOf(id, told);
		return { worker: workerOf(id, name), reviews, mark: markFrom(id, reviews, now, asked) };
	});
	return {
		setting: SETTING,
		workers: all.map(({ worker }) => worker),
		marks: all.map(({ mark }) => mark),
		asked: all.flatMap(({ reviews }) => reviews),
	};
}

/** What a day has: one approved after a fix, one to fix, one the reviewer did not get whole, one nobody asked about. */
export const DAY = {
	szukanie: STATES.approved,
	koszyk: STATES.changes,
	blik: STATES.incomplete,
	stopka: STATES.none,
} as const;
