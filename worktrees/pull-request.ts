// A worktree's branch and its pull request, on the session's machine: how both stand (`lookAt`), what sending would do
// (`planOf`), and sending it (`send`). Looking changes nothing. A plan is made of what git, origin and the forge say at
// that moment, and `sealOf` stands for the whole of it: `send` makes the plan again and does nothing unless it is the
// very one a person confirmed. What is sent is one commit to one branch, by name and never forced, then one pull
// request, after asking for one that is there. That it is open is said only once the forge names the very repository,
// branch, commit and base. What did not surely arrive is said so, and is never sent a second time by itself: each opening
// is written down before the forge is asked (`openings.ts`), and none is asked for while an earlier one is not settled.

import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { type Context, epochNow, isChordError } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { Worktree } from "./contract.ts";
import {
	type Address,
	addressOf,
	forgeAt,
	isOpen,
	openFirst,
	placeOf,
	type Reached,
	samePlace,
	unknown,
} from "./forge.ts";
import { MachineLost, type Ran, REMOTE_TIMEOUT_MS, run, succeeded, whyNot } from "./git-run.ts";
import { countOf, filesOf, gitFolderOf, underWay } from "./git-state.ts";
import type {
	BranchLook,
	Draft,
	GiveUpAnswer,
	OnOrigin,
	OpenAnswer,
	Plan,
	PlanAnswer,
	PlanBlocker,
	PullRequest,
	Sent,
	Unknown,
} from "./lifecycle-contract.ts";
import type { Opening } from "./openings.ts";
import { fetchBranch, git, remoteDefault, remoteDefaultNow, standing } from "./worktree-git.ts";

/** How long a push may run: it carries every new commit. */
const PUSH_TIMEOUT_MS = 120_000;

/** The waits before each look for whether an open pull request has the commits just pushed: a forge takes a moment. */
const SEEN_AFTER_MS = [0, 1000, 3000];

/** How long after it was asked for an opening nobody has an answer of may still show up: until then none is given up. */
const MAY_COME_MS = 120_000;

/** The openings from the worktree it is made for (`OpeningStore`), whichever wrote them. */
export type Openings = {
	of(reached: Reached, branch: string): Promise<Opening | null>;
	/** `after`: the one before it, as the yes was given; `seen`: the newest number on the list this goes by. `null`: no. */
	begin(reached: Reached, plan: Plan, after: string, seen: number): Promise<string | null>;
	settle(reached: Reached, branch: string, id: string, number: number): Promise<unknown>;
	forget(reached: Reached, branch: string, id: string, last: number): Promise<unknown>;
};

type PullsNow = { readonly kind: "known"; readonly value: readonly PullRequest[]; readonly after: string };

/**
 * The pull requests of `branch`, the open one first, held against what is known here: `Sent` while the forge does not show
 * one that was asked for. Nothing is opened without this. `after`: the id of the last one asked for here, "" for none.
 */
export async function pullsNow(
	reached: Reached,
	branch: string,
	openings: Openings,
	context: Context,
): Promise<PullsNow | Unknown | Sent> {
	const listed = await reached.pulls(branch, context);
	// After the list: what was opened meanwhile is known.
	const row = await openings.of(reached, branch);
	if (listed.kind === "unknown") return listed;
	if (row === null) return { ...listed, after: "" };
	const { id: opening, at, base, commit, last, pending } = row;
	const now = { ...listed, after: opening };
	const newer = listed.value.filter(({ number }) => number > last);
	if (pending) {
		// Of one branch into one base a forge has one open at a time: this is it, or came in its place. A closed one is it
		// with the very commit only: another one may have come and gone while this one is still to show.
		const found = newer.find((pull) => pull.base === base && (isOpen(pull) || pull.commit === commit));
		if (found !== undefined) await openings.settle(reached, branch, opening, found.number);
		else if (!listed.value.some(isOpen)) return { kind: "sent", opening, expected: 0, at };
		return now;
	}
	if (last === 0 || newer.some(isOpen) || listed.value.some(({ number }) => number === last)) return now;
	// The list is behind, whatever newer one is closed on it; asked for by its number a forge mostly knows it at once.
	const one = await reached.pull(last, branch, context);
	if (one.kind === "unknown") return one;
	if (one.value === null) return { kind: "sent", opening, expected: last, at };
	return { ...now, value: openFirst([one.value, ...listed.value]) };
}

const newestOf = (pulls: readonly PullRequest[]): number => Math.max(0, ...pulls.map(({ number }) => number));

/** What a seal stands for: any part of `facts` changed, it is another. */
export const sealOf = (facts: unknown): string => createHash("sha256").update(JSON.stringify(facts)).digest("hex");

/** Origin's address, when it is read from and sent to the same one repository; else why not. */
export async function originOf(
	env: ExecutionEnv,
	cwd: string,
	context: Context,
): Promise<{ readonly address: Address } | PlanBlocker> {
	const urls = async (more: readonly string[]) => {
		const asked = await git(env, cwd, ["remote", "get-url", ...more, "--all", "origin"], context);
		return succeeded(asked) ? asked.stdout.split("\n").filter((line) => line !== "") : [];
	};
	const [read, sent] = [await urls([]), await urls(["--push"])];
	if (read.length === 0 || sent.length === 0) return { reason: "noAddress", detail: "" };
	const from = addressOf(read[0]!);
	const to = addressOf(sent[0]!);
	if (from === undefined || to === undefined) return { reason: "noAddress", detail: "" };
	if (from.secret || to.secret) return { reason: "passwordInAddress", detail: "" };
	if (sent.length > 1 || !samePlace(from, to)) return { reason: "pushElsewhere", detail: placeOf(to) };
	return { address: to };
}

/** The commits of `branches` on `remote` now; one that isn't there has none. `undefined` with why when it can't be asked. */
async function headsOf(
	env: ExecutionEnv,
	cwd: string,
	remote: string,
	branches: readonly string[],
	context: Context,
): Promise<ReadonlyMap<string, string> | string> {
	const refs = branches.map((branch) => `refs/heads/${branch}`);
	const asked = await run(env, ["git", "ls-remote", remote, ...refs], cwd, REMOTE_TIMEOUT_MS, context);
	if (!succeeded(asked)) return whyNot(asked, "git ls-remote");
	const heads = new Map<string, string>();
	for (const line of asked.stdout.split("\n")) {
		const [commit = "", ref = ""] = line.split("\t");
		// A pattern also fits the end of a longer name.
		if (refs.includes(ref)) heads.set(ref.slice("refs/heads/".length), commit);
	}
	return heads;
}

/** How commit `commit` stands to `there`, origin's commit of the same branch. */
async function against(
	env: ExecutionEnv,
	cwd: string,
	commit: string,
	there: string | undefined,
	context: Context,
): Promise<OnOrigin> {
	if (there === undefined) return "absent";
	if (there === commit) return "same";
	// A commit not known here is one of someone else's.
	if (!succeeded(await git(env, cwd, ["cat-file", "-e", `${there}^{commit}`], context))) return "diverged";
	const asked = await git(env, cwd, ["merge-base", "--is-ancestor", there, commit], context);
	if (asked.kind !== "ran" || asked.exitCode > 1) return "unknown";
	return asked.exitCode === 0 ? "behind" : "diverged";
}

/** The commit the worktree at `cwd` is at; `""` when git can't say. */
export const commitOf = async (env: ExecutionEnv, cwd: string, context: Context): Promise<string> => {
	const asked = await git(env, cwd, ["rev-parse", "--verify", "HEAD^{commit}"], context);
	return succeeded(asked) ? asked.stdout.trim() : "";
};

/** How the branch of worktree `own` and its pull request stand now (see the file's head). */
export async function lookAt(
	env: ExecutionEnv,
	own: Worktree,
	openings: Openings,
	context: Context,
): Promise<BranchLook> {
	const { path, branch, worktree } = own;
	if ((await standing(env, path, own, context, true)) !== undefined) return { kind: "none" };
	const commit = await commitOf(env, path, context);
	const files = await filesOf(env, path, context);
	if (commit === "" || files === undefined) return { kind: "none" };
	const now = { kind: "branch", worktree, branch, commit, uncommitted: files.changed.length } as const;
	const origin = await originOf(env, path, context);
	if ("reason" in origin) {
		const none = unknown("noAddress", origin.detail);
		return { ...now, onOrigin: "unknown", defaultBranch: "", forge: none, pull: none, checks: null };
	}
	const [heads, main, reached] = await Promise.all([
		headsOf(env, path, origin.address.url, [branch], context),
		remoteDefault(env, path, context),
		forgeAt(env, path, origin.address, context),
	]);
	const there = typeof heads === "string" ? undefined : heads.get(branch);
	const onOrigin = typeof heads === "string" ? "unknown" : await against(env, path, commit, there, context);
	const stands = { ...now, onOrigin, defaultBranch: main.branch ?? "" };
	if ("reason" in reached) return { ...stands, forge: reached, pull: reached, checks: null };
	const pulls = await pullsNow(reached, branch, openings, context);
	const pull = pulls.kind === "known" ? (pulls.value[0] ?? ({ kind: "noPull" } as const)) : pulls;
	const checks = "number" in pull && isOpen(pull) ? await reached.checks(pull.commit, context) : null;
	const asked = { ...stands, forge: reached.forge, pull };
	if (checks?.kind !== "known") return { ...asked, checks };
	const { skipped, ...counts } = checks.value;
	return { ...asked, checks: skipped === 0 ? counts : { ...counts, skipped } };
}

/** A plan with what sending it needs beside it. */
type Ready = { readonly plan: Plan; readonly address: Address; readonly reached: Reached; readonly after: string };

/** What sending `draft` from worktree `own` would do now, or every reason against it. */
async function readyOf(
	env: ExecutionEnv,
	own: Worktree,
	draft: Pick<Draft, "title" | "body" | "base">,
	openings: Openings,
	context: Context,
): Promise<Ready | readonly PlanBlocker[]> {
	const { path, branch } = own;
	const wrong = await standing(env, path, own, context, true);
	if (wrong !== undefined) return [{ reason: "notStanding", detail: wrong.slice(0, 1000) }];
	const blockers: PlanBlocker[] = [];
	const no = (reason: PlanBlocker["reason"], detail = "") => {
		blockers.push({ reason, detail: detail.slice(0, 1000) });
	};
	const [folder, commit, files, origin] = [
		await gitFolderOf(env, path, context),
		await commitOf(env, path, context),
		await filesOf(env, path, context),
		await originOf(env, path, context),
	];
	if (folder === undefined || commit === "" || files === undefined) return [{ reason: "notStanding", detail: path }];
	const busy = await underWay(env, folder, context);
	if (busy !== "") no("underWay", busy);
	if ("reason" in origin) return [...blockers, origin];
	const { address } = origin;
	const reached = await forgeAt(env, path, address, context);
	if ("reason" in reached) return [...blockers, { reason: reached.reason, detail: reached.detail }];
	const [pulls, about] = await Promise.all([
		pullsNow(reached, branch, openings, context),
		reached.repository(context),
	]);
	if (pulls.kind === "unknown") return [...blockers, { reason: pulls.reason, detail: pulls.detail }];
	if (pulls.kind === "sent") {
		const { expected } = pulls;
		no(expected === 0 ? "openingUnclear" : "openingUnseen", expected === 0 ? "" : `#${expected}`);
		return blockers;
	}
	// Where it goes and who may see it is part of what is confirmed.
	if (about.kind === "unknown") return [...blockers, { reason: about.reason, detail: about.detail }];
	// One that is open keeps its title, its text and where it goes.
	const pull = pulls.value.find(isOpen) ?? null;
	const title = pull?.title ?? draft.title.trim();
	if (pull === null && (title === "" || /[\r\n]/.test(title))) no("noTitle");
	let base = pull?.base ?? draft.base.trim();
	if (base === "") {
		const main = await remoteDefaultNow(env, path, context);
		if (main.branch === undefined) return [...blockers, { reason: "originSilent", detail: main.why }];
		base = main.branch;
	}
	const named = await git(env, path, ["check-ref-format", "--branch", base], context);
	if (!succeeded(named) || base.startsWith("-")) return [...blockers, { reason: "badBase", detail: base }];
	if (base === branch) return [...blockers, { reason: "sameBranch", detail: base }];
	const heads = await headsOf(env, path, address.url, [branch, base], context);
	if (typeof heads === "string") return [...blockers, { reason: "originSilent", detail: heads }];
	const target = heads.get(base);
	if (target === undefined) return [...blockers, { reason: "badBase", detail: base }];
	if (!succeeded(await git(env, path, ["cat-file", "-e", `${target}^{commit}`], context))) {
		const missing = await fetchBranch(env, path, base, context);
		if (missing !== undefined) return [...blockers, { reason: "originSilent", detail: missing }];
	}
	const there = heads.get(branch);
	const stands = await against(env, path, commit, there, context);
	if (stands === "diverged") no("diverged", branch);
	const commits = await countOf(env, path, ["rev-list", "--count", commit, `^${target}`], context);
	const changed = await git(
		env,
		path,
		["diff", "--name-only", "--no-ext-diff", "-z", `${target}...${commit}`],
		context,
	);
	if (commits === 0) no("noCommits", base);
	// A push without hooks carries no Git LFS file, only what points to one.
	const lfs = ["grep", "--quiet", "-e", "filter=lfs", commit, "--", ":(glob)**/.gitattributes"];
	const large = await git(env, path, lfs, context);
	if (large.kind === "ran" && large.exitCode === 0) no("lfs");
	if (
		stands === "unknown" ||
		commits === undefined ||
		!succeeded(changed) ||
		large.kind !== "ran" ||
		large.exitCode > 1
	)
		no("notStanding", `${path}: git can't compare it with origin`);
	const push = stands === "absent" ? "new" : stands === "same" ? "none" : "update";
	if (pull !== null && push === "none") no("nothingNew", `#${pull.number}`);
	if (blockers.length > 0 || !succeeded(changed)) return blockers;
	const facts: Omit<Plan, "seal"> = {
		forge: reached.forge,
		to: placeOf(address),
		visibility: about.value.isPrivate ? "private" : "public",
		branch,
		commit,
		base,
		title: title.slice(0, 250),
		body: pull === null ? draft.body : "",
		push,
		commits: commits ?? 0,
		files: changed.stdout.split("\0").filter((name) => name !== "").length,
		uncommitted: files.changed.length,
		pull,
	};
	// With the last one asked for: a yes is good for one asking, whatever became of it.
	const { after } = pulls;
	const seal = sealOf([own.worktree, address.url, there ?? "", target, after, facts]);
	return { plan: { ...facts, seal }, address, reached, after };
}

/** What sending `draft` from worktree `own` would do now (see the file's head). */
export async function planOf(
	env: ExecutionEnv,
	own: Worktree,
	draft: Pick<Draft, "title" | "body" | "base">,
	openings: Openings,
	context: Context,
): Promise<PlanAnswer> {
	const ready = await readyOf(env, own, draft, openings, context);
	return "plan" in ready ? { kind: "plan", plan: ready.plan } : { kind: "blocked", blockers: [...ready] };
}

/**
 * Sends the plan with seal `seal`, if it is still the one (see the file's head). `allowed` rejects once who confirmed it
 * may not any more: asked right before the push and right before the pull request is opened. `drafted`: the pull request
 * was opened with the words of `draft`. One that was there gets commits only, and keeps its own.
 */
export async function send(
	env: ExecutionEnv,
	own: Worktree,
	draft: Pick<Draft, "title" | "body" | "base">,
	seal: string,
	allowed: () => Promise<void>,
	openings: Openings,
	context: Context,
): Promise<{ readonly answer: OpenAnswer; readonly drafted: boolean }> {
	const ready = await readyOf(env, own, draft, openings, context);
	if (!("plan" in ready)) return { answer: { kind: "blocked", blockers: [...ready] }, drafted: false };
	if (ready.plan.seal !== seal) return { answer: { kind: "changed" }, drafted: false };
	const answer = await sendPlan(env, own, ready, allowed, openings, context);
	return { answer, drafted: ready.plan.pull === null && answer.kind === "open" };
}

/** Sends a plan that was confirmed. */
async function sendPlan(
	env: ExecutionEnv,
	own: Worktree,
	{ plan, address, reached, after }: Ready,
	allowed: () => Promise<void>,
	openings: Openings,
	context: Context,
): Promise<OpenAnswer> {
	const { push, pull } = plan;
	if (push !== "none") {
		await allowed();
		const left = await pushOf(env, own, plan, address, context);
		if (left !== undefined) return left;
	}
	try {
		// So that git here knows it, too; the commits are on origin either way.
		if (push !== "none") await fetchBranch(env, own.path, plan.branch, context);
		return pull === null
			? await create(reached, plan, after, allowed, openings, context)
			: await arrived(reached, plan, pull, context);
	} catch (error) {
		if (!(error instanceof MachineLost)) throw error;
		if (pull !== null) return unclear("commits", LOST);
		// Lost before the forge was asked, there is nothing not to know.
		const asked = (await openings.of(reached, plan.branch))?.pending === true;
		return asked ? unclear("pull", LOST) : { kind: "notOpened", detail: LOST };
	}
}

const LOST = "the machine stopped answering";

/** Pushes the commit of `plan`; what to answer when it did not surely arrive. */
async function pushOf(
	env: ExecutionEnv,
	own: Worktree,
	{ branch, commit }: Plan,
	{ url }: Address,
	context: Context,
): Promise<OpenAnswer | undefined> {
	const args = ["push", "--quiet", "--porcelain", "--no-follow-tags", "--recurse-submodules=no"];
	let why = LOST;
	try {
		const pushed = await run(
			env,
			["git", ...args, url, `${commit}:refs/heads/${branch}`],
			own.path,
			PUSH_TIMEOUT_MS,
			context,
		);
		if (succeeded(pushed)) return undefined;
		why = whyNot(pushed, "git push");
		// Its answer may be lost and the commits there all the same.
		const heads = await headsOf(env, own.path, url, [branch], context);
		if (typeof heads !== "string" && heads.get(branch) === commit) return undefined;
		return wasRefused(pushed) ? { kind: "notPushed", detail: why } : unclear("push", why);
	} catch (error) {
		if (!(error instanceof MachineLost)) throw error;
		return unclear("push", why);
	}
}

/**
 * Whether git says that origin, or git itself, refused the one branch pushed. Anything else that ended it, a timeout or
 * a connection that broke, may still have reached origin, which may take the commits after it was last looked at.
 */
const wasRefused = (pushed: Ran): boolean =>
	pushed.kind === "ran" && /^!\t[^\t]*\t\[(?:remote )?rejected\]/m.test(pushed.stdout);

/** Whether `pull` is open with the commit of `plan` and into its base; its repository and branch the forge's part checked. */
const isOf = (pull: PullRequest, { commit, base }: Plan) =>
	isOpen(pull) && pull.commit === commit && pull.base === base;

/** Opens the pull request of `plan`, whose branch is on origin, unless there is one by now. */
async function create(
	reached: Reached,
	plan: Plan,
	after: string,
	allowed: () => Promise<void>,
	openings: Openings,
	context: Context,
): Promise<OpenAnswer> {
	const { branch, base, title, body } = plan;
	const opened = (pull: PullRequest): OpenAnswer => ({ kind: "open", pull, pushed: plan.push !== "none" });
	const before = await pullsNow(reached, branch, openings, context);
	if (before.kind === "unknown") return { kind: "notOpened", detail: before.detail || before.reason };
	if (before.kind === "sent") return { kind: "notOpened", detail: UNSETTLED };
	const theirs = before.value.find(isOpen);
	if (theirs !== undefined) return { kind: "there", pull: theirs };
	try {
		await allowed();
	} catch (error) {
		if (!isChordError(error, "forbidden")) throw error;
		return { kind: "notOpened", detail: "The right to do it was taken back." };
	}
	// Written down first: whatever happens from here on, nothing asks a second time.
	const id = await openings.begin(reached, plan, after, newestOf(before.value));
	if (id === null) return { kind: "notOpened", detail: UNSETTLED };
	const settle = (number: number) => openings.settle(reached, branch, id, number);
	const made = await reached.create({ title, body, head: branch, base }, context);
	if (made.kind === "known" && isOf(made.value, plan)) {
		await settle(made.value.number);
		return opened(made.value);
	}
	// Its answer was lost or is about another one, or someone else's came first: ours has the very words confirmed.
	const refused = made.kind === "unknown" && made.reason !== "unclear";
	// Known already, whatever comes of looking again. An answer about another one leaves it open what became of this one.
	if (refused) await settle(0);
	const now = await reached.pulls(branch, context, refused ? undefined : { title, body });
	const open = now.kind === "known" ? now.value.filter(isOpen) : [];
	const ours = refused ? undefined : open.find((pull) => isOf(pull, plan));
	const found = refused ? open[0] : ours;
	if (found !== undefined) await settle(found.number);
	if (ours !== undefined) return opened(ours);
	if (refused && found !== undefined) return { kind: "there", pull: found };
	const detail = made.kind === "unknown" ? made.detail || made.reason : `#${made.value.number} is not as asked for`;
	return refused ? { kind: "notOpened", detail } : unclear("pull", detail);
}

const UNSETTLED = "Another one was asked for from this branch meanwhile.";

/**
 * Gives up opening `opening` of the branch of worktree `own`: a person says the forge has none. Only when the forge, asked
 * once more, shows none either, and not while it may still come. Nothing is sent.
 */
export async function giveUpOf(
	env: ExecutionEnv,
	own: Worktree,
	opening: string,
	allowed: () => Promise<void>,
	openings: Openings,
	context: Context,
): Promise<GiveUpAnswer> {
	const { path, branch } = own;
	if ((await standing(env, path, own, context, true)) !== undefined) return "unknown";
	const origin = await originOf(env, path, context);
	const reached = "reason" in origin ? origin : await forgeAt(env, path, origin.address, context);
	if ("reason" in reached) return "unknown";
	const now = await pullsNow(reached, branch, openings, context);
	if (now.kind !== "sent") return now.kind === "known" ? "settled" : "unknown";
	if (now.opening !== opening) return "changed";
	if (epochNow() - now.at < MAY_COME_MS) return "tooSoon";
	await allowed();
	// By the id and what was known: one that got its number meanwhile keeps it.
	if (now.expected === 0) await openings.settle(reached, branch, opening, 0);
	else await openings.forget(reached, branch, opening, now.expected);
	return "givenUp";
}

/** What to answer once the commits of `plan` are on origin, whose open pull request `pull` is to have them. */
async function arrived(reached: Reached, plan: Plan, pull: PullRequest, context: Context): Promise<OpenAnswer> {
	for (const wait of SEEN_AFTER_MS) {
		await pause(wait);
		const now = await reached.pulls(plan.branch, context);
		const same = now.kind === "known" ? now.value.find(({ number }) => number === pull.number) : undefined;
		if (same !== undefined && isOf(same, plan)) return { kind: "open", pull: same, pushed: true };
	}
	return unclear("commits", `#${pull.number}`);
}

const unclear = (what: "push" | "pull" | "commits", detail: string): OpenAnswer => ({
	kind: "unclear",
	what,
	detail: detail.slice(0, 1000),
});
