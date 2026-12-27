// One run of the model (`metro-model.ts`) under Metro's reader, from a plan a seed makes, held against the oracle after
// each telling; and a failing plan made as short as it gets.

import { BACKGROUND_CONTEXT as context, type EpochMs } from "@earendil-works/pi-roam/v1";
import type { MetroRead } from "../metro-contract.ts";
import { type Mode, Readings } from "../metro-reads.ts";
import { type Event, KINDS, random, World } from "./metro-model.ts";
import { mapIn } from "./metro-model-map.ts";
import { Oracle, type Tally } from "./metro-oracle.ts";

export type Plan = {
	readonly count: number;
	readonly events: readonly Event[];
	/** Who looks: how long after the last time, and how. */
	readonly looks: readonly { readonly after: number; readonly mode: Mode }[];
};
/** The most commands of a run: far more than any needs. */
const MOST = 3000;
const ENDLESS = "it never ends";

export type Failure = { readonly why: string; readonly story: readonly string[] };

const PICKED = KINDS.flatMap(([kind, weight]) => Array.from({ length: weight }, () => kind));
const NEAR = [
	"check",
	"check",
	"check",
	"review",
	"review",
	"review",
	"draft",
	"ready",
	"close",
	"push",
	"dirty",
	"clean",
	"status",
	"swap",
	"swap",
	"merge",
	"openBeside",
	"lag",
	"lose",
	"lose",
	"garble",
	"retarget",
	"contradict",
	"contradict",
	"reopen",
	"bare",
	"lapse",
];
const LATER = [0, 4_000, 7_000, 20_000, 61_000, 180_000, 360_000, 700_000, 1_000_000];

export function planOf(seed: number): Plan {
	const next = random(seed);
	const looks = Array.from({ length: 2 + next(4) }, () => ({
		after: LATER[next(LATER.length)]!,
		mode: (["now", "now", "tick"] as const)[next(3)]!,
	}));
	const count = next(3) === 0 ? 2 : 1;
	const span = 45 * looks.length * count;
	// One in three is about what is ready, or nearly, and what the forge may take back meanwhile.
	const isNear = next(3) === 0;
	const picked = isNear ? NEAR : PICKED;
	const event = (when: number, kind = picked[next(picked.length)]!): Event => ({
		when,
		kind,
		of: next(2),
		how: next(1 << 12),
	});
	// Mostly there is something to read from the start.
	const start = isNear
		? ["open", "check", "review"].slice(0, 2 + next(2)).map((kind) => ({
				when: 0,
				kind,
				of: 0,
				how: 48 * 7 * next(8) + (kind === "open" ? 1 : 0),
			}))
		: ["open", "check", "review", "review"].slice(0, next(5)).map((kind) => event(0, kind));
	if (isNear && next(3) === 0) start.push({ when: 0, kind: "swap", of: 0, how: 0 });
	const some = Array.from({ length: 1 + next(9) }, () => event(next(span)));
	// Things happen close to one another.
	const close = some.flatMap((each) => (next(3) === 0 ? [event(each.when + 1 + next(8))] : []));
	// And some of it all at once, while the forge is asked.
	const at = 16 + next(14);
	const burst = isNear ? Array.from({ length: 1 + next(3) }, () => event(at + next(7))) : [];
	return { count, events: [...start, ...some, ...close, ...burst], looks };
}

/** Runs `plan`: until something speaks against what is told, or, with `all`, to its end, for each thing that does. */
export async function run(
	{ count, events, looks }: Plan,
	{
		tells = false,
		all,
		lie = (map) => map,
	}: { readonly tells?: boolean; readonly all?: Set<string>; readonly lie?: (map: MetroRead) => MetroRead } = {},
): Promise<{ failure?: Failure; tally: Tally }> {
	const world = new World(count, events, tells);
	const oracle = new Oracle(world);
	let failure: Failure | undefined;
	let isNew = false;
	const fail = (why: string) => {
		if (all !== undefined && why !== ENDLESS) {
			all.add(why);
			return;
		}
		failure ??= { why, story: [...(world.story ?? [])] };
	};
	const readings = new Readings({
		reach: async ({ worktree }) => world.envOf(Number(worktree.slice(1))),
		openingOf: async ({ place, branch }) => openingIn(world, place, branch),
		openings: () => ({ of: async ({ forge }, branch) => openingIn(world, `github.com/${forge.repository}`, branch) }),
		busy: () => false,
		told: () => {
			isNew = true;
		},
		failed: (error) => fail(`error: ${error instanceof Error ? error.stack : error}`),
		now: () => world.now.at as EpochMs,
	});
	const agents = () =>
		world.now.trees.flatMap(({ placed, working, touchedAt }, i) =>
			placed ? [{ row: world.rows[i]!, working, touchedAt: touchedAt as EpochMs }] : [],
		);
	const want = (mode: Mode) => {
		const gone = readings
			.known(world.rows.map(({ worktree }) => worktree))
			.flatMap((each) => (each.gone ? [each.worktree] : []));
		const wishes = agents().filter(({ row }) => !gone.includes(row.worktree));
		readings.want(wishes, mode, context, gone);
	};
	const tell = (isDone = false) => {
		if (!isNew && !isDone) return;
		isNew = false;
		if (failure !== undefined) return;
		// As `project-metro.ts` does it: what the agents did is noted before anything is told.
		world.onAgents();
		const map = lie(mapIn(world, readings));
		if (tells)
			for (const { session, tree, stations, waits, gitAt, forgeAt } of map.lines)
				world.story!.push(
					`  ${world.now.at}  > ${session} git@${gitAt} forge@${forgeAt} ${tree.kind === "read" ? `${tree.commit.slice(0, 4)} +${tree.uncommitted}` : tree.kind} ${Object.entries(
						stations,
					)
						.map(([at, fact]) => `${at}:${fact.kind}`)
						.join(" ")} waits [${waits.map(({ kind }) => kind)}] unsure ${map.unsure}`,
				);
		const why = oracle.against(map, isDone);
		if (why !== undefined) fail(why);
		want("new");
	};
	world.onStep = () => {
		if (world.steps > MOST) {
			fail(ENDLESS);
			throw new Error(ENDLESS);
		}
		tell();
	};
	world.onAgents = () => readings.seen(agents().map(({ row, ...more }) => ({ worktree: row.worktree, ...more })));
	const look = (mode: Mode) => {
		world.story?.push(`  ${world.now.at}  someone looks (${mode})`);
		oracle.looked = world.now.at;
		want(mode);
	};
	world.onLook = () => look("now");
	const settle = async () => {
		for (let steps = -1; steps !== world.steps && failure === undefined; ) {
			steps = world.steps;
			await (readings.done ?? (readings as unknown as { ended(): Promise<void> }).ended).call(readings);
			tell(true);
		}
	};
	want("new");
	await settle();
	for (const { after, mode } of looks) {
		if (failure !== undefined) break;
		world.pass(after);
		look(mode);
		await settle();
	}
	if (failure === undefined) {
		// All is quiet: what is said then has to be all there is.
		world.quiet();
		for (const [of, { working }] of world.now.trees.entries()) {
			world.happen({ when: 0, kind: "said", of, how: 0 });
			if (working) world.happen({ when: 0, kind: "stop", of, how: 0 });
		}
		world.pass(1_200_000);
		look("now");
		await settle();
		const why = failure === undefined ? oracle.incomplete(mapIn(world, readings)) : undefined;
		if (why !== undefined) fail(why);
	}
	// All of it ran in one turn: what that keeps goes with it.
	await new Promise((next) => setImmediate(next));
	return { ...(failure === undefined ? {} : { failure }), tally: oracle.tally };
}

const openingIn = ({ now }: World, place: string, branch: string) =>
	Object.values(now.openings).find((each) => each.place === place && each.branch === branch) ?? null;

/** What a failure is about, whatever its numbers. */
export const ruleOf = (why: string): string => why.replace(/^line \d+: /, "").split(":")[0]!;

/** `plan` with all that is not needed to fail in the same way taken out. */
export async function shrunk(plan: Plan): Promise<Plan> {
	const rule = async (each: Plan) => {
		const { failure } = await run(each);
		return failure === undefined ? undefined : ruleOf(failure.why);
	};
	const same = await rule(plan);
	let small = plan;
	for (let isSmaller = true; isSmaller; ) {
		isSmaller = false;
		const tries = [
			...(small.count > 1 ? [{ ...small, count: 1 }] : []),
			...small.looks.map((_, i) => ({ ...small, looks: small.looks.filter((__, j) => j !== i) })),
			...small.events.map((_, i) => ({ ...small, events: small.events.filter((__, j) => j !== i) })),
		];
		for (const each of tries)
			if ((await rule(each)) === same) {
				small = each;
				isSmaller = true;
				break;
			}
	}
	return small;
}
