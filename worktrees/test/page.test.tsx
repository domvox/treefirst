// The plugin's page parts in a real browser on a real server (`page-world.tsx`): the Worktree pane and the chip of a real
// session against a stand-in `SessionWorktree` that says what the test says, and the place switch's Settings part on a real one:
// each state in its own words, Create and Attach with their refusals; the orchestrator's
// part against a stand-in `SessionWorkers`.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { allow, constant, type IdOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { DESKTOP, ids, PHONE, type Viewport } from "@earendil-works/pi-roam/v1/testing";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { type MakeAnswer, PlaceKind, SessionWorktree, type Worktree } from "../contract.ts";
import { SessionLifecycle } from "../lifecycle-contract.ts";
import { SessionOverlap } from "../overlap-contract.ts";
import { PlaceSettings } from "../place-settings.tsx";
import { type Role, type RoleAnswer, SessionWorkers, type Worker } from "../workers-contract.ts";
import { WorktreeChip } from "../worktree-chip.tsx";
import { SessionWorktreePane } from "../worktree-pane.tsx";
import { folderAtHome } from "./page-folders.node.ts";
import { closeWorld, machineOf, pageWith, sessionIn } from "./page-world.tsx";

const pi = ids.workspace("pi");
/** The case's session: real, made as its page opens. */
let session = ids.session("s1");
/** Where the stories happen; on the page's server it is that server's own home (`open`). */
const ANN = "/home/ann";
const HOME = `${ANN}/shop`;

/** A worktree of the session, on the machine it works on once the page is open (`open`). */
const MADE: Worktree = {
	worktree: "w1" as Worktree["worktree"],
	session: ids.session("s1"),
	machine: "m1",
	repository: HOME,
	path: `${HOME}.worktrees/1a2b3c4d`,
	branch: "pi/1a2b3c4d",
	base: "origin/main",
	note: "",
	made: true,
	createdAt: 1 as Worktree["createdAt"],
};

/** What a make answers unless the test says. */
const NOTHING: MakeAnswer = { kind: "refused", reason: "badRef", detail: "" };

afterEach(closeWorld);

/** What the page's server says: the session's worktrees, where it works, what a make answers. */
type Says = {
	readonly worktrees?: readonly Worktree[];
	readonly folder?: string;
	readonly answer?: MakeAnswer;
	readonly amiss?: string | (() => string | Promise<string>);
	/** Who looks: an Editor, who may configure the session's agents, or a Viewer, who may not. */
	readonly as?: "editor" | "viewer";
	readonly viewport?: Viewport;
	readonly role?: Role;
	readonly workers?: readonly Worker[];
	readonly startedBy?: Worker;
	readonly roleAnswer?: RoleAnswer;
	readonly stands?: { readonly by: string; readonly why: string };
};

/** The page over what `says` says; what it was asked to make. */
async function open(says: Says = {}) {
	const asked: string[] = [];
	const rows: Worktree[] = [];
	const page = await pageWith(
		{
			// The pane's parts on what comes after the work have tests of their own: here nothing answers them, so they stay out.
			names: [SessionWorktree, SessionWorkers, SessionLifecycle, SessionOverlap],
			serve: (host) => {
				host.serve(
					SessionWorktree,
					() => ({
						worktrees: constant({ rows, moreAfter: false }),
						create: async () => {
							asked.push("create");
							return says.answer ?? NOTHING;
						},
						attach: async ({ ref }) => {
							asked.push(`attach ${ref}`);
							return says.answer ?? NOTHING;
						},
						own: async () => null,
						amiss: async () => (typeof says.amiss === "function" ? says.amiss() : (says.amiss ?? "")),
						where: async () => ({ kind: "notRepository" }),
					}),
					{ admit: () => constant(allow({})) },
				);
				host.serve(
					SessionWorkers,
					() => {
						const never = async () => ({ kind: "refused" as const, why: "" });
						const some = <T,>(row: T | undefined) => (row === undefined ? [] : [row]);
						return {
							role: constant({ rows: some(says.role), moreAfter: false }),
							workers: constant({ rows: [...(says.workers ?? [])], moreAfter: false }),
							startedBy: constant({ rows: some(says.startedBy), moreAfter: false }),
							setRole: async ({ on }) => {
								asked.push(`role ${on}`);
								return says.roleAnswer ?? { kind: "off" };
							},
							stands: async () => says.stands ?? { by: "", why: "" },
							start: never,
							message: never,
							read: never,
							list: async () => ({ role: null, why: "", workers: [] }),
						};
					},
					{ admit: () => constant(allow({})) },
				);
			},
		},
		{ as: says.as ?? "editor", viewport: says.viewport ?? DESKTOP },
	);
	const folder = (says.folder ?? HOME).slice(ANN.length);
	const home = await folderAtHome(folder);
	session = await sessionIn(page, "Fix login", `${home}${folder}`);
	const machine = await machineOf(page);
	rows.push(
		...(says.worktrees ?? []).map((each) => ({ ...each, session, machine, path: each.path.replace(ANN, home) })),
	);
	return { p: page, asked };
}

const textOf = (selector: string) => document.querySelector(selector)?.textContent ?? "";

/** Waits until what `selector` finds reads `words`. */
const reads = (selector: string, words: RegExp) => waitFor(() => assert.match(textOf(selector), words));

describe("the Worktree pane", () => {
	const inIt = { folder: `${MADE.path}/app`, worktrees: [MADE] };

	for (const viewport of [DESKTOP, PHONE])
		it(`shows the worktree the session works in (${viewport === PHONE ? "phone" : "desktop"})`, async () => {
			const { p } = await open({ ...inIt, viewport });
			p.render(<SessionWorktreePane session={session} />);
			await reads("[data-worktrees-current]", /pi\/1a2b3c4d.*origin\/main.*shop\.worktrees\/1a2b3c4d/);
			assert.equal(document.querySelector("[data-worktrees-note]"), null);
			assert.equal(p.screen.queryByRole("button", { name: "Create worktree" }), null);
			assert.deepEqual(p.errors, []);
		});

	it("says when it was made from the local branch, and why", async () => {
		const { p } = await open({ ...inIt, worktrees: [{ ...MADE, base: "main", note: "Could not resolve host." }] });
		p.render(<SessionWorktreePane session={session} />);
		await reads("[data-worktrees-note]", /the branch starts at the local main\. Could not resolve host\./);
		assert.deepEqual(p.errors, []);
	});

	it("shows none once the session was moved elsewhere", async () => {
		const { p } = await open({ worktrees: [MADE] });
		p.render(<SessionWorktreePane session={session} />);
		await reads("[data-worktrees-none]", /no worktree of its own/);
		assert.deepEqual(p.errors, []);
	});

	it("says what is wrong with one git no longer has as it was made, and offers both ways again", async () => {
		const { p, asked } = await open({ ...inIt, amiss: `${MADE.path} is not on disk` });
		p.render(<SessionWorktreePane session={session} />);
		await reads("[data-worktrees-amiss]", /can't work here now: .*1a2b3c4d is not on disk/);
		await p.user.click(p.screen.getByRole("button", { name: "Create worktree" }));
		await waitFor(() => assert.deepEqual(asked, ["create"]));
		assert.deepEqual(p.errors, []);
	});

	it("says so no more once it is right again: after Create or Attach answered, and back at the page", async () => {
		let amiss = `${MADE.path} is not on disk`;
		const location = { machine: "m1", folder: MADE.path } as never;
		const { p } = await open({ ...inIt, amiss: () => amiss, answer: { kind: "made", worktree: MADE, location } });
		p.render(<SessionWorktreePane session={session} />);
		await reads("[data-worktrees-amiss]", /is not on disk/);
		amiss = "";
		await p.user.click(p.screen.getByRole("button", { name: "Create worktree" }));
		await waitFor(() => assert.equal(textOf("[data-worktrees-amiss]"), ""));
		assert.equal(p.screen.queryByRole("button", { name: "Create worktree" }), null);
		amiss = "it is on elsewhere";
		window.dispatchEvent(new window.Event("focus"));
		await reads("[data-worktrees-amiss]", /it is on elsewhere/);
		assert.deepEqual(p.errors, []);
	});

	it("has the newest answer when asked again while one is on its way", async () => {
		const waiting: (() => void)[] = [];
		const { p } = await open({
			...inIt,
			amiss: () => {
				if (waiting.length > 0) return "the newest";
				return new Promise((answer) => waiting.push(() => answer("the oldest")));
			},
		});
		p.render(<SessionWorktreePane session={session} />);
		await waitFor(() => assert.equal(waiting.length, 1));
		window.dispatchEvent(new window.Event("focus"));
		await reads("[data-worktrees-amiss]", /the newest/);
		waiting[0]!();
		await reads("[data-worktrees-amiss]", /the newest/);
		assert.deepEqual(p.errors, []);
	});

	it("makes one, and says what was refused", async () => {
		const { p, asked } = await open({ answer: { kind: "refused", reason: "gone", detail: MADE.path } });
		p.render(<SessionWorktreePane session={session} />);
		await p.user.click(await p.screen.findByRole("button", { name: "Create worktree" }));
		await reads("[data-worktrees-refused='gone']", /1a2b3c4d is gone from disk/);
		assert.deepEqual(asked, ["create"]);
		assert.deepEqual(p.errors, []);
	});

	it("attaches a branch, and says where it is checked out already", async () => {
		const { p, asked } = await open({
			answer: { kind: "refused", reason: "checkedOut", detail: "/home/ann/other" },
		});
		p.render(<SessionWorktreePane session={session} />);
		await p.user.type(await p.screen.findByPlaceholderText("feature/login"), " feature/cart ");
		await p.user.click(p.screen.getByRole("button", { name: "Attach" }));
		await reads("[data-worktrees-refused='checkedOut']", /checked out in \/home\/ann\/other\. Nothing is forced/);
		assert.deepEqual(asked, ["attach feature/cart"]);
		assert.deepEqual(p.errors, []);
	});

	it("offers neither to a person without Configure", async () => {
		const { p } = await open({ as: "viewer" });
		p.render(<SessionWorktreePane session={session} />);
		await reads("[data-worktrees-none]", /no worktree/);
		for (const name of ["Create worktree", "Attach"]) assert.equal(p.screen.queryByRole("button", { name }), null);
		assert.deepEqual(p.errors, []);
	});
});

describe("the orchestrator's part", () => {
	const role = {
		grant: "g1",
		session,
		project: pi,
		machine: "m1",
		repository: HOME,
		folder: HOME,
		person: "p1",
		since: 1,
	} as unknown as Role;
	const worker = {
		worker: "k1",
		orchestrator: session,
		grant: "g1",
		key: "cart",
		name: "Fix the cart",
		session: "s2",
		machine: "m1",
		repository: HOME,
		path: `${HOME}.worktrees/s2`,
		branch: "pi/s2",
		started: true,
		createdAt: 1,
	} as unknown as Worker;

	it("is off at first; a person turns it on, or reads why not", async () => {
		const { p, asked } = await open({ roleAnswer: { kind: "refused", reason: "taken", detail: "Planner" } });
		p.render(<SessionWorktreePane session={session} />);
		const flip = await p.screen.findByRole("switch", { name: /may start workers/ });
		assert.equal(flip.getAttribute("aria-checked"), "false");
		await p.user.click(flip);
		await reads("[data-worktrees-role-refused='taken']", /“Planner” is this project's orchestrator already/);
		assert.deepEqual(asked, ["role true"]);
		assert.deepEqual(p.errors, []);
	});

	it("lists the workers, each a link to its session with its branch and what is unfinished", async () => {
		const { p } = await open({
			role,
			workers: [
				worker,
				{ ...worker, worker: "k2" as Worker["worker"], key: "b", name: "Later", started: false },
				{ ...worker, worker: "k4" as Worker["worker"], key: "d", name: "Old", grant: "g0" as Worker["grant"] },
				{
					...worker,
					worker: "k3" as Worker["worker"],
					key: "c",
					name: "Lost",
					session: "",
					branch: "",
					started: false,
				},
			],
		});
		p.render(<SessionWorktreePane session={session} />);
		await reads(
			"[data-worktrees-workers]",
			/Fix the cart.*pi\/s2.*Later.*not get its task yet.*Old.*no longer reaches it.*Lost.*was not made/,
		);
		const links = [...document.querySelectorAll("[data-worktrees-workers] a")].map((a) => a.getAttribute("href"));
		assert.equal(links.length, 3, links.join());
		for (const href of links) assert.match(href ?? "", /s2/);
		assert.deepEqual(p.errors, []);
	});

	it("says what it costs, who turned it on, and why it does nothing now", async () => {
		const { p } = await open({ role, stands: { by: "Bo", why: "the project's Worktrees switch is not on" } });
		p.render(<SessionWorktreePane session={session} />);
		await reads("[data-worktrees-orchestrator='on']", /costs you what its model costs.*no spending limit/);
		await reads("[data-worktrees-role-by]", /Turned on by Bo: .*in their name and at their cost/);
		await reads("[data-worktrees-role-idle]", /can't start or reach workers now: the project's Worktrees switch/);
		assert.deepEqual(p.errors, []);
	});

	it("says in a worker who started it, and offers it no role", async () => {
		const { p } = await open({ startedBy: worker });
		p.render(<SessionWorktreePane session={session} />);
		await reads("[data-worktrees-worker='cart']", /started this one, for its task cart/);
		assert.equal(p.screen.queryByRole("switch"), null);
		assert.deepEqual(p.errors, []);
	});

	it("shows nothing to a person who may not give the role, while there is none", async () => {
		const { p } = await open({ as: "viewer" });
		p.render(<SessionWorktreePane session={session} />);
		await reads("[data-worktrees-none]", /no worktree/);
		assert.equal(p.screen.queryByRole("switch"), null);
		assert.deepEqual(p.errors, []);
	});
});

describe("the chip", () => {
	it("is the branch the session works on", async () => {
		const { p } = await open({ worktrees: [MADE], folder: MADE.path });
		p.render(<WorktreeChip session={session} />);
		await reads("[data-worktrees-chip]", /^pi\/1a2b3c4d$/);
		assert.deepEqual(p.errors, []);
	});

	it("is none for a session in no worktree of its own", async () => {
		const { p: other } = await open({ worktrees: [MADE] });
		other.render(
			<>
				<WorktreeChip session={session} />
				<SessionWorktreePane session={session} />
			</>,
		);
		await reads("[data-worktrees-none]", /no worktree/);
		assert.equal(document.querySelector("[data-worktrees-chip]"), null);
		assert.deepEqual(other.errors, []);
	});
});

/** A part's route: none. */
const NO_ROUTE = { value: undefined, inner: [], go: () => {}, replace: () => {} };

/** The place's Settings part, held as its host holds it. */
function Settings({ team, place }: { readonly team: WorkspaceId; readonly place: IdOf<typeof PlaceKind> }) {
	const hold = useThing(PlaceKind, team, place, []);
	return hold.kind === "ready" ? (
		<PlaceSettings held={hold.held} kept={null} readOnly={false} route={NO_ROUTE} thing={place} workspace={team} />
	) : null;
}

it("the place's settings flip the switch", async () => {
	const { p } = await open();
	p.render(<Settings place={await p.make(PlaceKind, { name: "Worktrees", input: { on: false } })} team={p.team} />);
	await p.user.click(await p.screen.findByRole("switch", { name: /Agents need a worktree of their own/ }));
	const flips = () => p.calls.log.filter(({ method }) => method === "setOn").map(({ args }) => args[0]);
	await waitFor(() => assert.deepEqual(flips(), [{ on: true }]));
	assert.deepEqual(p.errors, []);
});
