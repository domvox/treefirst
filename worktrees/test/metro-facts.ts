// What Metro's readers would have found, from simple words, for tests of what comes of it (`metro-lines.ts`):
// `factsOf(1, gitOf(HERE, { count: 2 }), forgeOf(HERE, { pull: pullOf(7, "Seven", HERE), checks, reviews }))` is a line's facts.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { WorktreeId } from "../contract.ts";
import { addressOf } from "../forge.ts";
import type { Checks, PullRequest, Sent } from "../lifecycle-contract.ts";
import type { NotKnown, Stands } from "../metro-contract.ts";
import type { ForgeRead, ForgeReading, GitRead, GitReading, LineFacts } from "../metro-lines.ts";
import type { Review } from "../readiness-contract.ts";
import { AT } from "./metro-fixtures.ts";

const ORIGIN = addressOf("https://git.example.test/acme/shop.git")!;
export type Reads = Partial<Omit<GitRead, "kind">>;
/** What git read: at commit `at`, a count of nothing new unless a test says otherwise. */
export const gitOf = (at: string, more: Reads = {}): GitRead => ({
	kind: "read",
	commit: at,
	uncommitted: 0,
	at: AT,
	base: "ba5e".padEnd(40, "0"),
	main: "main",
	from: "f40a".padEnd(40, "0"),
	count: 0,
	origin: ORIGIN,
	...more,
});
/** What the forge said of the one pull request there is, each part of the commit it has unless a test says of which. */
export type Says = Partial<Pick<ForgeRead, "at" | "host" | "whole">> & {
	readonly about?: string;
	readonly uncommitted?: number;
	readonly pull?: PullRequest | Sent | NotKnown | null;
	readonly stands?: Stands | NotKnown;
	readonly checks?: (Checks & { readonly skipped?: number }) | NotKnown | null;
	readonly checked?: string;
	readonly reviews?: { readonly commit: string; readonly reviews: readonly Review[] } | NotKnown | null;
};
export function forgeOf(commitThen: string, says: Says = {}): ForgeRead {
	const {
		about = commitThen,
		uncommitted = 0,
		pull = null,
		stands = "same",
		checks = null,
		checked,
		reviews = null,
	} = says;
	const [of, number] = pull !== null && "number" in pull ? [pull.commit, pull.number] : ["", 0];
	return {
		kind: "read",
		at: says.at ?? AT,
		of: gitOf(about, { uncommitted }),
		host: says.host ?? "git.example.test",
		pulls: pull === null ? [] : "number" in pull ? [pull] : pull,
		stands: of === "" ? [] : [{ of, said: stands }],
		checks:
			checks === null ? null : { of: checked ?? of, said: "kind" in checks ? checks : { skipped: 0, ...checks } },
		reviews:
			reviews === null
				? null
				: "kind" in reviews
					? { of, number, said: reviews }
					: { of: reviews.commit, number, said: reviews.reviews },
		whole: says.whole ?? true,
	};
}
/** Pull request `number` as the forge has it: open into main, at commit `at`. */
export const pullOf = (number: number, title: string, at: string, more: Partial<PullRequest> = {}): PullRequest => ({
	number,
	title,
	state: "open",
	url: `https://git.example.test/acme/shop/pulls/${number}`,
	commit: at,
	base: "main",
	...more,
});
/** A review of commit `at`: approved by another account than its author's. */
export const reviewOf = (at: string, more: Partial<Review> = {}): Review => ({
	by: "recenzent",
	said: "approved",
	commit: at,
	whose: "other",
	stale: false,
	...more,
});
/** All that is known of session `n`, whose agent is at rest and who may see everything, unless a test says otherwise. */
export const factsOf = (n: number, git: GitReading, forge: ForgeReading, more: Partial<LineFacts> = {}): LineFacts => ({
	session: `s${n}` as SessionId,
	name: `Line ${n}`,
	worktree: `w${n}` as WorktreeId,
	branch: `pi/${n}`,
	worker: true,
	createdAt: n,
	agent: "idle",
	may: true,
	git,
	forge,
	parted: false,
	settled: true,
	draft: "",
	asks: [],
	shared: { kind: "read", with: [], unread: 0 },
	busy: false,
	...more,
});
