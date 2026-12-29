// The Reviewer whose worker is on a machine reached over SSH (`ssh.ts`: this machine's sshd, a home and keys of the
// test's): an ordinary review, a person's answer and the base's rules in it, each read there; the reviewer's session, which
// is private there, too, and runs its commands there; the connection lost in the middle of a review and back; and the
// checkout removed. Workers and reviewers are sessions in processes of their own.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SshHost } from "@earendil-works/pi-roam/v1/ssh";
import { person, type TestHarness } from "@earendil-works/pi-roam/v1/testing";
import { sessionNow } from "../places.ts";
import type { ReviewId } from "../reviewer-contract.ts";
import { ticksOn } from "../session.ts";
import type { Asked } from "./models.ts";
import { refused } from "./orchestration.ts";
import { git } from "./repositories.ts";
import { approves, bash, commitsOnce, eventually, finds, type Given, type R, reviewing, submit } from "./reviewing.ts";
import { SSH_SKIP, type SshServer, sshServer } from "./ssh.ts";
import type { Placed } from "./world.ts";

const RULES = "Round down, on the far machine too.\n";

describe("a review over SSH", { skip: SSH_SKIP }, () => {
	let r: R;
	let ssh: SshServer;
	let shop: string;
	let machine: never;
	let waits = 0;
	before(async () => {
		r = await reviewing();
		ssh = await sshServer(join(r.w.at.dir, "ssh"));
		shop = join(r.w.at.dir, "far");
		git(r.w.at.dir, "clone", "--quiet", "--bare", r.w.at.origin, `${shop}.git`);
		git(r.w.at.dir, "clone", "--quiet", `${shop}.git`, shop);
		await writeFile(join(shop, "AGENTS.md"), RULES);
		git(shop, "add", "AGENTS.md");
		git(shop, "commit", "--quiet", "-m", "Rules");
		git(shop, "push", "--quiet", "origin", "main");
		machine = await r.w.t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const input = {
				address: { host: "127.0.0.1", port: ssh.port, user: ssh.user },
				hostKeys: [ssh.hostKey],
				signIn: { kind: "system" },
			};
			const by = { kind: "person", person: r.w.owner.person };
			const of = { workspace: await things.pi({}, ctx), name: "Far away", input, by };
			return (await makeThing(things, SshHost, of as never, ctx)).thing as never;
		}, context);
	});
	after(async () => {
		await ssh?.cut();
		await r?.close();
	});
	afterEach(() => assert.deepEqual(r.w.t.errors, []));

	/** An orchestrator that works on the far machine, with the reviewer on. */
	const orchestrator = async (name: string): Promise<{ readonly h: TestHarness; readonly place: Placed }> => {
		const place = await r.o.project(name, r.worker, { folder: shop });
		const h = await r.w.session(shop, machine);
		await r.w.moveTo(place, h);
		assert.equal((await r.o.setRole(h.session)).kind, "on");
		assert.equal((await r.setReviewer(h)).kind, "on");
		return { h, place };
	};
	const states = async (h: TestHarness) => (await r.lines(h)).map(({ state, why }) => [state, why]);
	const discard = (h: TestHarness, review: ReviewId) =>
		r.person(h.session, (reviews, ctx) => reviews.discard({ review }, ctx));
	/** A command that runs there until `go`; `runs`: once it does. */
	const waiting = () => {
		const { command, go } = r.waiting();
		const at = join(r.w.at.dir, `runs-${++waits}`);
		return { command: `: > '${at}'; ${command}`, go, runs: () => eventually("its command", () => existsSync(at)) };
	};
	const results = ({ said }: Asked) => said.filter(({ role }) => role === "tool").map(({ text }) => text);

	it("goes its ordinary way there: a question answered, a problem, its fix, approved; private, its commands there; removed", async () => {
		const { h, place } = await orchestrator("Far");
		const bo = await person(r.w.t, { name: "Bo", in: [place.workspace], role: "viewer" }, context);
		const ask = 'return JSON.stringify(await tools.pi__things__workspace__ask({ question: "Up or down?" }));';
		r.workers.set("far", (at, asked) => {
			const isTask = asked.said.findLast(({ role }) => role === "user")!.text.includes("Do far.");
			if (!isTask) return commitsOnce(at, asked);
			return at === 0 ? [["codemode", { code: ask }]] : "I wait.";
		});
		const given: Given[] = [];
		let ran = "";
		r.reviewers.set("far", (its, at, asked) => {
			if (at === 0) {
				given.push(its);
				return bash('echo "over $SSH_CONNECTION"; echo "$HOME"; pwd -P; git rev-parse HEAD');
			}
			if (at === 1) ran = results(asked).at(-1)!;
			return (its.earlier.length === 0 ? finds(1) : approves)(its, at - 1, asked);
		});
		const worker = await r.worked(h, "far");
		assert.equal(worker.machine, machine);
		const [question] = (await r.inbox()).filter(({ description }) => description === "Up or down?");
		await r.reply(question!.request, "Down.");
		await eventually("its work", async () => (await r.o.answersOf(worker.session)) === 2);
		assert.equal((await r.ask(h, "far")).kind, "changes");
		await r.done(h, "far");
		assert.equal((await r.ask(h, "far")).kind, "approved");
		assert.equal(await r.mark(h), "approved");
		assert.deepEqual(await states(h), [
			["changes", "none"],
			["approved", "none"],
		]);
		const told = [
			{ from: "orchestrator", text: "Do far.", question: "" },
			{ from: "answer", text: "Down.", question: "Up or down?" },
		];
		for (const its of given) {
			assert.deepEqual(its.told, told);
			assert.deepEqual(its.projectRules, { file: "AGENTS.md", text: RULES, cut: false });
		}
		const [, run] = await r.lines(h);
		assert.match(ran, new RegExp(`over 127\\.0\\.0\\.1 .*\\n${ssh.home}\\n${run!.path}\\n${run!.commit}`));
		const reads = async (who: { readonly person: never }) => {
			const caller = { kind: "person", person: who.person } as const;
			return (await ticksOn(r.w.t.host, run!.session as SessionId, caller, context)).includes("read");
		};
		const live = await r.w.t.host.root((ctx) => sessionNow(run!.session, ctx), context);
		assert.deepEqual(
			[live?.isPrivate, await reads(bo as never), await reads(r.w.owner as never)],
			[true, false, true],
		);
		assert.equal(existsSync(run!.path), true);
		assert.deepEqual(await discard(h, run!.review), { kind: "removed" });
		assert.equal(existsSync(run!.path), false);
		assert.equal(await r.mark(h), "approved", "its checkout gone, what it said still counts");
	});

	it("the connection lost in a review and back: nothing is approved meanwhile, and the same review ends in its verdict", async () => {
		const { h } = await orchestrator("Lost");
		const { command, go, runs } = waiting();
		const said: string[] = [];
		r.reviewers.set("lost", async (its, at, asked) => {
			if (at === 0) return bash(command);
			said.push(results(asked).at(-1)!);
			if (/"kind":"recorded"|Recorded/.test(said.at(-1)!)) return "Handed in.";
			// It hands its verdict in again and again, as it is told to.
			await new Promise((next) => setTimeout(next, 300));
			return approves(its, 0, asked);
		});
		await r.worked(h, "lost");
		await r.worked(h, "other");
		assert.equal((await r.ask(h, "lost", 0)).kind, "reviewing");
		await runs();
		await ssh.cut();
		await eventually("a verdict refused", () => said.some((text) => /can't be read now|call it again/.test(text)));
		assert.deepEqual(await states(h), [["reviewing", "none"]]);
		assert.notEqual(await r.mark(h), "approved");
		// Asked for meanwhile: the one under way stays, and none of another worker starts or is counted.
		assert.notEqual((await r.ask(h, "lost", 0)).kind, "approved");
		refused(await r.ask(h, "other", 0), /./);
		const lines = async () => {
			const all = await Promise.all((await r.o.rowsOf(h)).map(({ worker }) => r.runsOf(worker)));
			return all.flat().map(({ line }) => [line.key, line.state]);
		};
		assert.deepEqual(await lines(), [["lost", "reviewing"]]);
		await ssh.start();
		await eventually("its verdict", async () => (await r.lines(h))[0]!.endedAt !== null);
		assert.deepEqual(await states(h), [["approved", "none"]]);
		await go();
		const again = async (key: string) => {
			let answer = await r.ask(h, key);
			for (let tries = 0; answer.kind === "refused" && tries < 40; tries++) {
				await new Promise((next) => setTimeout(next, 250));
				answer = await r.ask(h, key);
			}
			return answer.kind;
		};
		assert.deepEqual([await again("lost"), await again("other")], ["approved", "approved"]);
		assert.deepEqual(await lines(), [
			["lost", "approved"],
			["other", "approved"],
		]);
	});

	it("a reviewer that gave up while the machine was lost is reminded once it is back, and approves then", async () => {
		const { h } = await orchestrator("Gave up");
		const { command, go, runs } = waiting();
		r.reviewers.set("gaveup", (its, at, asked) => {
			const isReminded = asked.said.some(({ role, text }) => role === "user" && text.includes("has no verdict yet"));
			if (isReminded) return approves(its, at, asked);
			return at === 0 ? bash(command) : at === 1 ? submit() : "I can't go on.";
		});
		await r.worked(h, "gaveup");
		assert.equal((await r.ask(h, "gaveup", 0)).kind, "reviewing");
		const [run] = await r.lines(h);
		await runs();
		await ssh.cut();
		await eventually("its giving up", async () => (await r.o.answersOf(run!.session)) === 1);
		assert.deepEqual(await states(h), [["reviewing", "none"]]);
		await ssh.start();
		await go();
		await eventually("its approval", async () => (await r.ask(h, "gaveup")).kind === "approved");
		assert.deepEqual(await states(h), [["approved", "none"]]);
		// Asked for while it is lost, its checkout stays, and goes once it is back.
		await ssh.cut();
		const lost = await discard(h, run!.review).catch(() => ({ kind: "failed" }));
		assert.deepEqual([lost.kind === "removed", existsSync(run!.path)], [false, true]);
		await ssh.start();
		await eventually("its checkout gone", async () => {
			const answer = await discard(h, run!.review).catch(() => ({ kind: "failed" }));
			return answer.kind === "removed";
		});
		assert.equal(existsSync(run!.path), false);
	});
});
