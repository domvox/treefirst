// The page of the panel tests (`componentPage`): a real Chromium on a real Pi Roam server with this plugin, a person with a
// role there, and a real session. Only what this plugin's own server parts answer is a stand-in's, so a case says what
// git or a forge would: a stand-in server host in the page, reached over a link in memory, serves the contracts the case
// names, and the page's holds of these alone go there. Arguments and answers are checked against the contracts, as over
// any link.

import {
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	type FacetHost,
	memoryLinkPair,
	type PiRoamPrincipal,
	Server,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type ComponentPage,
	type ComponentPageOptions,
	closePage,
	componentPage,
} from "@earendil-works/pi-roam/v1/testing/component";

/** What a case serves itself: `names`, the contracts, and how. */
export type StandIns = {
	readonly names: readonly { readonly name: string }[];
	readonly serve: (host: FacetHost<PiRoamPrincipal>) => void;
};

/** This plugin's page beside what it draws in. */
const BUILT_INS = ["things", "transcript", "preferences", "mentions", "providers"];
const SERVER = { kind: "server" } as PiRoamPrincipal;
const BY = { kind: "plugin", plugin: "pi.testing" } as never;

let closing: (() => Promise<void>) | undefined;

/** Closes the case's page, then its stand-ins' hosts: each file's `afterEach`. */
export async function closeWorld(): Promise<void> {
	const close = closing;
	closing = undefined;
	await close?.();
}

/** The case's page, with `standIns` answering for this plugin's server. */
export async function pageWith(standIns: StandIns, options: ComponentPageOptions = {}): Promise<ComponentPage> {
	const page = await componentPage({ builtIns: BUILT_INS, ...options });
	const host = (address?: ReturnType<typeof Server>) =>
		createHost<PiRoamPrincipal>({
			...(address === undefined ? {} : { address, principal: SERVER }),
			principalKey: (principal) => JSON.stringify(principal),
			// The page's own reports: any of them fails the case.
			onError: (error) => console.error(error),
		});
	const [server, client] = [host(Server()), host()];
	const [up, down] = memoryLinkPair();
	client.connect(up, { principal: SERVER }, context);
	server.accept(down, { principal: { kind: "person", person: page.person } as PiRoamPrincipal }, context);
	await client.load([], context);
	const { failed } = await server.load([{ name: "domko.worktrees", facet: defineFacet(standIns.serve) }], context);
	if (failed.length > 0) throw new Error("the stand-ins did not load", { cause: failed[0]!.error });
	const served = new Set(standIns.names.map(({ name }) => name));
	const [hold, get] = [page.host.hold, page.host.get];
	Object.assign(page.host, {
		hold: (...args: Parameters<typeof hold>) => (served.has(args[0].name) ? client.hold(...args) : hold(...args)),
		get: (...args: Parameters<typeof get>) => (served.has(args[0].name) ? client.get(...args) : get(...args)),
	});
	closing = async () => {
		await closePage();
		await client.close(context);
		await server.close(context);
	};
	return page;
}

/** This device's id on the page's server. */
export async function machineOf(page: ComponentPage): Promise<string> {
	const device = (await page.things.placesIn(page.pi)).find(({ kind }) => kind === ThisDevice.name);
	if (device === undefined) throw new Error("the server has no This device");
	return device.thing;
}

/** A real session named `name` in the page's workspace, its agents at `folder` of This device where one is given. */
export async function sessionIn(page: ComponentPage, name: string, folder?: string): Promise<SessionId> {
	const location =
		folder === undefined ? null : { kind: "folder", location: { machine: await machineOf(page), folder } };
	const input = { model: null, location };
	return (await page.things.makeWorkspace({
		kind: SessionWorkspace.name,
		workspace: page.team,
		name,
		input,
		by: BY,
	} as never)) as unknown as SessionId;
}
