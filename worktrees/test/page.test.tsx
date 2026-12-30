// The plugin's page parts in a real browser on a real server (`page-world.tsx`): the Worktree pane and the chip of a real
// session against a stand-in `SessionWorktree` that says what the test says, and the place switch's Settings part on a real one:
// each state in its own words, Create and Attach with their refusals; the orchestrator's
// part against a stand-in `SessionWorkers`.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as context,
	deny,
	type IdOf,
	invalid,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { DESKTOP, ids, PHONE, ROOT_CONVERSATION, type Viewport } from "@earendil-works/pi-roam/v1/testing";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { SessionSideProvider } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { type MakeAnswer, PlaceKind, SessionWorktree, type Worktree } from "../contract.ts";
import { WorktreePane } from "../contract.web.ts";
import { SessionLifecycle } from "../lifecycle-contract.ts";
import { SessionOverlap } from "../overlap-contract.ts";
import { PlaceSettings } from "../place-settings.tsx";
import { chosenFolder } from "../use-session-worktree.ts";
import { type Role, type RoleAnswer, SessionWorkers, type Worker } from "../workers-contract.ts";
import { ComposerChip, HeaderChip, WorktreeChip } from "../worktree-chip.tsx";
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
	return { p: page, asked, folder: `${home}${folder}`, machine: ids.thing(machine, Machine) };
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
	const selector = "[data-worktrees-chip]";
	const chip = () => document.querySelector<HTMLElement>(selector)!;
	const controls = { insert: () => {}, focus: () => {} };

	it("shows a plain folder as a note without a pane, and nothing outside a session", async () => {
		const { p, folder } = await open();
		p.render(<ComposerChip {...controls} where={{ workspace: session, session }} />);
		await reads(selector, /^shop·No worktree$/);
		const note = p.screen.getByRole("note", { name: /No worktree assigned here by Treefirst/ });
		assert.ok(note.title.includes(folder));
		assert.equal(note.getAttribute("aria-label"), note.title);
		assert.doesNotMatch(note.title, /branch|Open/);
		assert.equal(note.tabIndex, -1);
		assert.equal(p.screen.queryByRole("button"), null);
		assert.equal(p.screen.queryByRole("link"), null);
		p.setLanguage("de");
		await reads(selector, /^shop·Kein Worktree$/);
		p.setLanguage("pl");
		await reads(selector, /^shop·Bez kopii$/);
		assert.match(chip().title, /Treefirst nie przypisał/);
		p.render(<ComposerChip {...controls} where={{ workspace: p.team }} />);
		await p.loaded();
		assert.equal(chip(), null);
		assert.deepEqual(p.errors, []);
	});

	it("follows each conversation’s chosen subfolder, a move outside and a cleared location", async () => {
		const { p, folder, machine } = await open({ worktrees: [MADE], folder: MADE.path });
		const second = ids.conversation("2");
		const row = (await p.things.placesIn(session)).find(({ kind }) => kind === AgentKind.name)!;
		const params = { workspace: session, thing: ids.thing(row.thing, AgentKind) };
		const nested = `${folder}/src/pages`;
		await folderAtHome(`${MADE.path.slice(ANN.length)}/src/pages`);
		await p.host.root(async (ctx) => {
			const agent = withTicks(await ctx.get(AgentKind.contract, params), "configure")!;
			// Give each conversation its own choice. setMain registers the second conversation with the agent.
			await agent.moveLocation(
				{ conversation: ROOT_CONVERSATION, location: { machine, folder: ids.folder(folder) } },
				ctx,
			);
			await agent.setMain({ conversation: second }, ctx);
			await agent.moveLocation({ conversation: second, location: { machine, folder: ids.folder(nested) } }, ctx);
			await agent.setMain({ conversation: ROOT_CONVERSATION }, ctx);
		}, context);
		p.render(
			<>
				<HeaderChip session={session} conversation={ROOT_CONVERSATION} />
				<ComposerChip {...controls} where={{ workspace: session, session, conversation: second }} />
			</>,
		);
		await reads(selector, /^1a2b3c4dpi\/1a2b3c4d$/);
		const footer = await p.screen.findByText("pages");
		assert.ok(chip().title.includes(folder));
		assert.ok(!chip().title.includes(nested));
		assert.ok(footer.closest(selector)!.getAttribute("aria-label")!.includes(nested));
		assert.equal(footer.closest(selector)!.textContent, "pagespi/1a2b3c4d");

		p.render(<ComposerChip {...controls} where={{ workspace: session, session, conversation: ROOT_CONVERSATION }} />);
		await reads(selector, /^1a2b3c4dpi\/1a2b3c4d$/);
		const home = await folderAtHome("/other");
		await p.host.root(async (ctx) => {
			const agent = withTicks(await ctx.get(AgentKind.contract, params), "configure")!;
			const location = { machine, folder: ids.folder(`${home}/other`) };
			await agent.moveLocation({ conversation: ROOT_CONVERSATION, location }, ctx);
			await reads(selector, /^other·No worktree$/);
			assert.match(chip().title, /elsewhere/);
			assert.doesNotMatch(chip().title, /1a2b3c4d|pages/);
			await agent.moveLocation({ conversation: ROOT_CONVERSATION, location: null }, ctx);
		}, context);
		await reads(selector, /^No folder chosen$/);
		assert.equal(chip().getAttribute("aria-label"), "No folder chosen");
		assert.deepEqual(p.errors, []);
	});

	it("drops both names while the next session loads, then drops its folder if unavailable", async () => {
		const { p } = await open({ worktrees: [MADE], folder: MADE.path });
		const home = await folderAtHome("/second");
		const next = await sessionIn(p, "Next", `${home}/second`);
		p.render(<WorktreeChip session={session} />);
		await reads(selector, /pi\/1a2b3c4d/);
		p.frames.gate("");
		p.render(<WorktreeChip session={next} />);
		await reads(selector, /^Loading…$/);
		assert.equal(chip().title, "Loading…");
		p.frames.release();
		await reads(selector, /^second·No worktree$/);
		assert.doesNotMatch(chip().title, /1a2b3c4d/);
		await p.setRole("none");
		await reads(selector, /^Folder unknown$/);
		assert.equal(chip().title, "Folder unknown");
		assert.deepEqual(p.errors, []);
	});

	it("does not mistake a failed location read for a choice of no folder", async () => {
		const { p } = await open({ worktrees: [MADE], folder: MADE.path });
		p.calls.refuseHolds(AgentKind.contract, "location read failed");
		p.render(<WorktreeChip session={session} />);
		await reads(selector, /^Folder unknown$/);
		assert.equal(chip().getAttribute("aria-label"), "Folder unknown");
		assert.deepEqual(p.errors, []);
	});

	for (const state of ["unavailable", "failed"] as const)
		it(`keeps a known folder and says the assignment is unknown when its hold is ${state}`, async () => {
			const p = await pageWith(
				{
					names: [SessionWorktree],
					serve: (host) =>
						host.serve(
							SessionWorktree,
							() => {
								throw invalid("args", "worktrees: test failure");
							},
							{ admit: () => constant(state === "failed" ? allow({}) : deny("not here")) },
						),
				},
				state === "failed" ? { expectErrors: "broken assignment hold" } : {},
			);
			const home = await folderAtHome("/ledger");
			session = await sessionIn(p, "Ledger", `${home}/ledger`);
			p.render(<WorktreeChip session={session} />);
			await reads(selector, /^ledger·Unknown$/);
			assert.match(chip().title, /Treefirst assignment unknown/);
			assert.doesNotMatch(chip().title, /No worktree|test failure/);
		});

	it("opens the main Worktree pane from the keyboard and pointer, leaving checks to the pane", async () => {
		let checks = 0;
		const { p, folder, asked } = await open({
			folder: `${MADE.path}/app`,
			worktrees: [MADE],
			amiss: () => {
				checks++;
				return "the folder is not on disk";
			},
		});
		const opened: unknown[] = [];
		const button = (
			<SessionSideProvider value={{ area: "test", open: (entry: unknown) => opened.push(entry) }}>
				<ComposerChip {...controls} where={{ workspace: session, session, conversation: ROOT_CONVERSATION }} />
			</SessionSideProvider>
		);
		p.render(button);
		const action = await p.screen.findByRole("button", {
			name: /assigned branch .*pi\/1a2b3c4d.*Open the Worktree panel for the main conversation/s,
		});
		assert.equal(action.getAttribute("type"), "button");
		assert.ok(action.title.includes(folder));
		assert.equal(action.title, action.getAttribute("aria-label"));
		assert.match(action.title, /doesn’t verify the working directory or Git checkout/);
		await p.user.tab();
		assert.equal(document.activeElement, action);
		assert.equal(getComputedStyle(action).outlineStyle, "solid");
		await p.user.keyboard("{Enter}");
		await p.user.click(action);
		assert.deepEqual(opened, [WorktreePane, WorktreePane]);
		assert.equal(checks, 0);
		p.render(
			<>
				{button}
				<HeaderChip session={session} conversation={ROOT_CONVERSATION} />
				<SessionWorktreePane session={session} />
			</>,
		);
		await reads("[data-worktrees-amiss]", /not on disk/);
		assert.equal(checks, 1);
		assert.match(chip().title, /doesn’t verify/);
		assert.deepEqual(asked, []);
		assert.deepEqual(p.errors, []);
	});

	it("ellipsizes long names independently and keeps the full text literal at every width", async () => {
		const name = `Łódź <em> "Folder with spaces" ${"長".repeat(36)}`;
		const branch = `feature/<img>${"x".repeat(120)}`;
		const { p, folder } = await open({ folder: `${MADE.path}/${name}`, worktrees: [{ ...MADE, branch }] });
		p.render(<WorktreeChip session={session} />);
		await reads(selector, /feature\/<img>/);
		assert.equal(chip().querySelector("img,em"), null);
		assert.ok(chip().title.includes(folder));
		assert.ok(chip().title.includes(branch));
		assert.equal(chip().getAttribute("aria-label"), chip().title);
		for (const width of [1440, 1024, 390]) {
			await p.setViewport({ width, height: 844, phone: width === 390 });
			assert.ok(chip().offsetWidth <= width * 0.52);
			const parts = [...chip().querySelectorAll("bdi")];
			assert.deepEqual(
				parts.map((part) => part.textContent),
				[name, branch],
			);
			for (const part of parts) {
				assert.equal(getComputedStyle(part).textOverflow, "ellipsis");
				assert.ok(part.clientWidth > 24 && part.clientWidth < part.scrollWidth);
			}
		}
		assert.deepEqual(p.errors, []);
	});

	it("matches by session, machine and whole path components using the chosen machine’s path rules", () => {
		const machine = ids.thing("m1", Machine);
		const choice = (folder: string, row = MADE) =>
			chosenFolder(MADE.session, { machine, folder: ids.folder(folder) }, [row]);
		assert.equal(choice("/").name, "/");
		assert.equal(choice("C:\\").name, "C:\\");
		assert.equal(choice("C:\\Demo\\ledger").name, "ledger");
		assert.equal(choice("/home/demo/a\\b").name, "a\\b");
		const drive = { ...MADE, path: "C:/Demo/ledger" };
		assert.equal(choice("C:\\Demo\\ledger\\src", drive).current, drive);
		assert.equal(choice("C:\\Demo\\ledger2", drive).current, undefined);
		const share = { ...MADE, path: "//server/share/ledger" };
		assert.equal(choice("\\\\server\\share\\ledger", share).current, share);
		assert.equal(choice(MADE.path, { ...MADE, machine: "m2" }).current, undefined);
		assert.equal(choice(MADE.path, { ...MADE, session: ids.session("other") }).current, undefined);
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
