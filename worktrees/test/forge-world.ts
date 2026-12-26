// A forge for the tests: `gh`, `tea` and `ssh` stand-ins (`forges.mjs`) first on this process's PATH, so on that of the
// commands the plugin runs, and what the forge holds, in a file.

import { chmod, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { git, type Repositories } from "./repositories.ts";

/** A pull request as the forge has it, of `branch` at `commit`, open into `main`; `more` instead. */
export const pullOf = (number: number, branch: string, commit: string, more: Record<string, unknown> = {}) => ({
	number,
	title: "Theirs",
	state: "open",
	draft: false,
	html_url: `https://github.com/acme/shop/pull/${number}`,
	merged_at: null,
	head: { sha: commit, ref: branch, label: branch, repo: { full_name: "acme/shop" } },
	base: { ref: "main", repo: { full_name: "acme/shop" } },
	...more,
});

/** What the stand-in forge holds, and how it fails. */
export type ForgeState = {
	readonly repository?: string;
	readonly private?: boolean;
	readonly pulls?: readonly Record<string, unknown>[];
	readonly checks?: readonly string[];
	/** The reviews of whichever pull request is asked about, and how many of them it gives. */
	readonly reviews?: readonly Record<string, unknown>[];
	readonly most?: number;
	readonly logins?: readonly Record<string, unknown>[];
	readonly ignoresHead?: boolean;
	readonly fail?: Readonly<Record<string, unknown>>;
	/** The name the forge has the repository under now. */
	readonly movedTo?: string;
	/** Fields the pull request it makes has instead of what was asked for. */
	readonly made?: Readonly<Record<string, unknown>>;
	/** Open pull requests keep the commit they have, whatever is pushed; or get it only after so many looks. */
	readonly frozen?: boolean;
	readonly lag?: number;
	/** Its newest pull request is on no list for so many looks; `unseen`: nor found by its number. */
	readonly unlisted?: number;
	readonly unseen?: boolean;
	/** What someone else has pushed to a branch by the time a push arrives. */
	readonly race?: { readonly branch: string; readonly commit: string };
};

export type ForgeWorld = {
	/** Replaces what the forge holds, and forgets its calls. */
	set(state: ForgeState): Promise<void>;
	get(): Promise<ForgeState & { readonly pulls?: readonly { number: number; title: string; body: string }[] }>;
	/** The calls since, each `[command, ...arguments]`. */
	calls(): Promise<readonly (readonly string[])[]>;
	/** Takes `command` off the PATH, or puts it back. */
	installed(command: "gh" | "tea", on: boolean): Promise<void>;
};

export const LOGIN = {
	name: "home",
	url: "https://git.example.test",
	ssh_host: "git.example.test:2222",
	user: "ann",
	default: "true",
};

/** Sets it up for the repositories `at`, whose `shop` then has `address` as origin. */
export async function forgeWorld(at: Repositories, address = "git@github.com:acme/shop.git"): Promise<ForgeWorld> {
	const bin = join(at.dir, "bin");
	const state = join(at.dir, "forge.json");
	const source = fileURLToPath(new URL("forges.mjs", import.meta.url));
	await mkdir(bin);
	const install = async (command: string) => {
		await copyFile(source, join(bin, command));
		await chmod(join(bin, command), 0o755);
	};
	// Copies named without an ending are read as modules only with this beside them.
	await writeFile(join(bin, "package.json"), '{"type":"module"}');
	for (const command of ["gh", "tea", "ssh"]) await install(command);
	const world: ForgeWorld = {
		set: async (next) => {
			await writeFile(state, JSON.stringify(next));
			await writeFile(`${state}.log`, "");
		},
		get: async () => JSON.parse(await readFile(state, "utf8")),
		calls: async () =>
			(await readFile(`${state}.log`, "utf8"))
				.split("\n")
				.flatMap((line) => (line === "" ? [] : [JSON.parse(line)])),
		installed: async (command, on) => {
			if (on) return install(command);
			// Not the machine's own, which may be there: one that is not found is the same as this for `env`.
			await writeFile(join(bin, command), "");
			await chmod(join(bin, command), 0o644);
		},
	};
	await world.set({});
	// The machine's own tools stay out of reach: only git, node and the system's.
	process.env.PATH = [bin, join(process.execPath, ".."), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter);
	process.env.FORGE_STATE = state;
	process.env.FORGE_ORIGIN = at.origin;
	git(at.shop, "remote", "set-url", "origin", address);
	return world;
}
