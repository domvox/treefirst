// A page or a session's process still at 0.4.0 while the server is at this version, and the other way round: what it asks
// is refused as another version's, and shown as "updating", never answered with something it reads as something else.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { int, isChordError, lit, method, nul, obj, Server, SessionId, str, union } from "@earendil-works/pi-roam/v1";
import { WorktreeId } from "../contract.ts";
import { Checks, Forge, OnOrigin, PullRequest, Sent, SessionLifecycle, Unknown } from "../lifecycle-contract.ts";
import { worktreesPlugin } from "../plugin.ts";
import { type World, world } from "./world.ts";

let w: World;
before(async () => {
	w = await world();
});
after(() => w?.close());

/** `SessionLifecycle` with the `look` of 0.4.0, whose checks had no skipped ones, as version `version`. */
const at = (version: number) =>
	worktreesPlugin.remote("session-lifecycle", {
		version,
		params: { session: SessionId },
		hostAddress: () => Server(),
		admission: obj({}),
		methods: {
			look: method(
				obj({}),
				union([
					obj({ kind: lit("none") }),
					obj({
						kind: lit("branch"),
						worktree: WorktreeId,
						branch: str({ max: 500 }),
						commit: str({ max: 100 }),
						uncommitted: int({ min: 0 }),
						onOrigin: OnOrigin,
						defaultBranch: str({ max: 500 }),
						forge: union([Forge, Unknown]),
						pull: union([PullRequest, obj({ kind: lit("noPull") }), Sent, Unknown]),
						checks: union([Checks, nul(), Unknown]),
					}),
				]),
			),
		},
	});

it("refuses the pull request's look to another version, and answers its own", async () => {
	const h = await w.session();
	const session = h.session;
	for (const version of [1, 3]) {
		const old = w.as(async (ctx) => (await ctx.get(at(version), { session }, { readyTimeout: 3000 })).look({}, ctx));
		await assert.rejects(old, (error) => {
			assert.match(String(error), new RegExp(`v${version} does not match the served v2`));
			return isChordError(error, "contract_mismatch");
		});
	}
	const now = await w.as(async (ctx) => (await ctx.get(SessionLifecycle, { session })).look({}, ctx));
	assert.equal(now.kind, "none");
});
