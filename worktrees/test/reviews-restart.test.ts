// Pi stopped and started again in the middle of reviews, each at another step: its row written, its checkout made, its
// session made, its assignment sent, sent but not noted, and its verdict given. What is known goes on where it was; what
// is not is over, and no run ever gets a second session. A file of its own: its server ends with it.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { TestHarness } from "@earendil-works/pi-roam/v1/testing";
import { SessionReviews } from "../reviewer-contract.ts";
import { ReviewsStore } from "../reviews-store.ts";
import { WorkersStore } from "../workers-store.ts";
import { git } from "./repositories.ts";
import { approves, bash, eventually, type R, reviewing, submit } from "./reviewing.ts";

const PATH = process.env.PATH;
let r: R;
before(async () => {
	r = await reviewing();
});
after(async () => {
	process.env.PATH = PATH;
	await r?.close();
});

const KEYS = ["row", "checkout", "session", "sent", "unnoted", "verdict"] as const;
type Key = (typeof KEYS)[number];

it("each goes on from where it was, or is over, and none gets a second session", async () => {
	const { dir } = r.w.at;
	const all = {} as Record<Key, { readonly h: TestHarness; readonly shop: string }>;
	for (const key of KEYS) {
		const shop = join(dir, key);
		git(dir, "clone", "--quiet", r.w.at.origin, shop);
		const { h } = await r.orchestrator(key, { folder: shop });
		await r.worked(h, key);
		all[key] = { h, shop };
	}
	const reached = (what: Key) => join(dir, `at-${what}`);
	// Git holds each start at its moment, and never comes back from there: as when Pi is killed.
	const bin = join(dir, "bin");
	await mkdir(bin);
	const gate = (key: Key) => `*"/${key}.worktrees/review-"*"|--no-optional-locks status --porcelain=v1 -z"*)
	[ -n "$GIT_INDEX_FILE" ] || { echo x >> '${dir}/looks-${key}'; [ "$(wc -l < '${dir}/looks-${key}')" -ne 2 ] || hold ${key}; };;`;
	await writeFile(
		join(bin, "git"),
		`#!/bin/sh
real='${git(dir, "--exec-path")}/git'
hold() { : > '${dir}/at-'"$1"; while [ ! -e '${dir}/over' ]; do sleep 0.05; done; exit 1; }
[ -e '${dir}/over' ] || case "$(pwd -P)|$*" in
*"/row|worktree add --quiet --detach"*) hold row;;
*"/checkout|worktree add --quiet --detach"*) "$real" "$@"; hold checkout;;
${gate("session")}
${gate("unnoted")}
esac
exec "$real" "$@"
`,
		{ mode: 0o755 },
	);
	process.env.PATH = `${bin}:${PATH}`;
	r.reviewers.set("sent", (given, at, asked) =>
		at === 0 ? bash(`while [ ! -e '${dir}/over' ]; do sleep 0.1; done`) : approves(given, at - 1, asked),
	);
	assert.equal((await r.ask(all.verdict.h, "verdict")).kind, "approved");
	assert.equal((await r.ask(all.sent.h, "sent", 0)).kind, "reviewing");
	const cut = (["row", "checkout", "session", "unnoted"] as const).map((key) => {
		void r.ask(all[key].h, key, 0).catch(() => undefined);
		return eventually(key, () => existsSync(reached(key)));
	});
	await Promise.all(cut);
	const first = Object.fromEntries(
		await Promise.all(KEYS.map(async (key) => [key, (await r.lines(all[key].h))[0]!] as const)),
	);
	assert.deepEqual(
		KEYS.map((key) => [key, first[key]!.state, first[key]!.checkout, first[key]!.session !== ""]),
		[
			// Git is at it: until Pi hears how that ended, it may be there.
			["row", "making", "notKnown", false],
			["checkout", "making", "notKnown", false],
			["session", "making", "there", true],
			["sent", "reviewing", "there", true],
			["unnoted", "making", "there", true],
			["verdict", "approved", "there", true],
		],
	);
	// One more, approved, whose orchestrator is then removed for good: nothing of the review is left.
	const { h: gone, place } = await r.orchestrator("gone");
	await r.worked(gone, "gone");
	assert.equal((await r.ask(gone, "gone")).kind, "approved");
	const orphan = (await r.lines(gone))[0]!;
	for (const key of KEYS) await all[key].h.close(context);
	await gone.close(context);
	await r.w.as(async (ctx) => {
		const held = withTicks(await ctx.get(Workspace, { workspace: place.workspace }), "move")!;
		await held.archiveWorkspace({ workspace: gone.workspace, archived: true }, ctx);
		await held.removeWorkspace({ workspace: gone.workspace }, ctx);
	});
	const rowOf = (host = r.w.t.host) =>
		host.root(async (ctx) => (await ctx.get(ReviewsStore, {})).one({ review: orphan.review }, ctx), context);
	await eventually("its row gone", async () => (await rowOf()) === null);
	const next = await r.w.t.restart(context);
	try {
		await writeFile(join(dir, "over"), "");
		// As if Pi had stopped right after the assignment went out: it is there, and nobody wrote that down.
		const { review, session } = first.unnoted!;
		await next.host.root(async (ctx) => {
			const control = await ctx.get(SessionControl, { session: session as SessionId });
			const author = { kind: "plugin", plugin: "domko.worktrees", name: "Worktrees" } as never;
			const text = "Sent before.";
			await control.send({ text, requestId: `review:${review}`, author, whenBusy: "followUp" }, ctx);
		}, context);
		// Its process is a new one, which knows of no review: a person's words set it to work again.
		let seen: readonly string[] = [];
		r.reviewers.set("gone", (_given, at, asked) => {
			seen = asked.said.filter(({ role }) => role === "tool").map(({ text }) => text);
			const tries = ["pi__subagents__tools__spawn({ name: 'x', task: 'x' })", "write({ path: 'x', content: 'x' })"];
			const each = tries.map(
				(one) => `try { await tools.${one}; said.push("RAN"); } catch (e) { said.push(String(e)); }`,
			);
			if (at === 0) return [["codemode", { code: `const said = []; ${each.join(" ")} return said.join("\\n");` }]];
			if (at === 1) return bash("echo COMMAND-RAN");
			if (at === 2) return submit();
			return at === 3 ? [["read", { path: "readme" }]] : "ok";
		});
		await next.host.root(async (ctx) => {
			const control = await ctx.get(SessionControl, { session: orphan.session as SessionId });
			const author = { kind: "person", person: r.w.owner.person, name: "Owner" } as const;
			await control.send({ text: "Go on.", requestId: "after", author, whenBusy: "followUp" }, ctx);
		}, context);
		await eventually("its last try", () => seen.length >= 5);
		const [scripted, command, verdict, read] = seen.slice(-4) as [string, string, string, string];
		assert.equal(scripted.match(/This session reviews one commit, and \w+ is off in it/g)?.length, 2, scripted);
		assert.equal(scripted.includes("RAN"), false);
		assert.match(command, /its review is over/);
		assert.match(verdict, /reviews nothing/);
		assert.match(read, /readme/, "it may read on");
		const ask = async (key: Key, waitSeconds = 60) => {
			const own = all[key].h.session;
			const link = await next.client({ kind: "worker", session: own }, context);
			return link.root(
				async (ctx) => (await ctx.get(SessionReviews, { session: own })).ask({ key, waitSeconds }, ctx),
				context,
			);
		};
		const lines = (key: Key) =>
			next.host.root(async (ctx) => {
				const [row] = await (await ctx.get(WorkersStore, {})).rows({ orchestrator: all[key].h.session }, ctx);
				const runs = await (await ctx.get(ReviewsStore, {})).runs({ worker: row!.worker }, ctx);
				return runs.map(({ line }) => line);
			}, context);

		for (const key of ["row", "checkout"] as const) {
			assert.equal((await ask(key)).kind, "approved", key);
			const [cutOff, again, ...more] = await lines(key);
			assert.deepEqual([cutOff!.state, cutOff!.why, cutOff!.session, more.length], ["failed", "cutOff", "", 0], key);
			assert.notEqual(again!.path, cutOff!.path, "nothing goes where something may be left");
			// What git made and nobody knew of can be removed; where it made nothing that is found out.
			assert.equal(existsSync(cutOff!.path), key === "checkout");
			const { review: left } = cutOff!;
			const owner = await next.client(r.w.owner, context);
			const removed = await owner.root(
				async (ctx) =>
					(await ctx.get(SessionReviews, { session: all[key].h.session })).discard({ review: left }, ctx),
				context,
			);
			assert.deepEqual([removed.kind, existsSync(cutOff!.path)], ["removed", false], key);
			assert.equal((await lines(key))[0]!.checkout, "removed");
		}
		for (const key of ["session", "sent", "verdict"] as const) {
			assert.equal((await ask(key)).kind, "approved", key);
			const [run, ...more] = await lines(key);
			assert.deepEqual([run!.session, run!.path, more.length], [first[key]!.session, first[key]!.path, 0], key);
			assert.equal(git(run!.path, "rev-parse", "HEAD"), run!.commit);
		}
		const from = r.models.asked.length;
		assert.equal((await ask("unnoted", 0)).kind, "reviewing");
		assert.equal((await lines("unnoted"))[0]!.state, "reviewing");
		await new Promise((settle) => setTimeout(settle, 1000));
		assert.equal(
			r.models.asked.slice(from).some(({ body }) => body.includes("You review one commit")),
			false,
			"sent again by its id it was placed once",
		);
	} finally {
		await next.close(context);
	}
});
