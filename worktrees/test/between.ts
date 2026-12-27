// The plugin's git commands, met on the way: what else happens right before or after one of them, at a known moment and
// not by chance. A `git` of the test's stands first on this process's PATH, in the folder the forge's stand-ins are in.

import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { git } from "./repositories.ts";

/** Runs `work` with `script` run by `sh` before each git command, its arguments in `$*`; answers the commands, too. */
export async function withGit<T>(
	dir: string,
	script: string,
	work: () => Promise<T>,
): Promise<{ readonly answer: T; readonly commands: readonly string[] }> {
	const [file, log] = [join(dir, "bin", "git"), join(await mkdtemp(join(dir, "git-")), "log")];
	const real = join(git(dir, "--exec-path"), "git");
	await writeFile(log, "");
	const text = `#!/bin/sh\nreal='${real}'\nprintf '%s\\n' "$*" >> '${log}'\n${script}\nexec "$real" "$@"\n`;
	await writeFile(file, text, { mode: 0o755 });
	try {
		const answer = await work();
		return { answer, commands: (await readFile(log, "utf8")).trim().split("\n") };
	} finally {
		await rm(file);
	}
}

/**
 * Runs `work`, and `act` while it waits: right `before` or `after` its first git command whose arguments start with
 * `command`, with `past` its first one after a command that starts with `past`. Fails when `work` ends without one.
 */
export async function amid<T>(
	dir: string,
	when: "before" | "after",
	command: string,
	act: () => unknown,
	work: () => Promise<T>,
	past = "",
): Promise<{ readonly answer: T; readonly commands: readonly string[] }> {
	const place = await mkdtemp(join(dir, "amid-"));
	const [at, go, by] = [join(place, "at"), join(place, "go"), join(place, "by")];
	const run = when === "after" ? `"$real" "$@"; code=$?; ` : "";
	const wait = `: > '${at}'; while [ ! -e '${go}' ]; do sleep 0.02; done`;
	const end = when === "after" ? "; exit $code" : "";
	const met = `case "$*" in "${command}"*) [ ! -e '${by}' ] || [ -e '${at}' ] || { ${run}${wait}${end}; };; esac`;
	const script = `${met}\ncase "$*" in "${past}"*) : > '${by}';; esac`;
	if (past === "") await writeFile(by, "");
	return withGit(dir, script, async () => {
		let over = false;
		const working = work().finally(() => {
			over = true;
		});
		// Its failure is the caller's to see, once `act` is done.
		working.catch(() => {});
		while (!existsSync(at) && !over) await new Promise((next) => setTimeout(next, 10));
		if (!existsSync(at)) {
			await working;
			throw new Error(`never ran: ${past === "" ? "" : `git ${past}, then `}git ${command}`);
		}
		try {
			await act();
		} finally {
			await writeFile(go, "");
		}
		return working;
	});
}

/** This machine, on which every command whose arguments `hit` picks runs out of time without having run. */
export const timingOut = (cwd: string, hit: (argv: readonly string[]) => boolean): ExecutionEnv =>
	ending(cwd, hit, async () => ({ ok: false, error: { code: "timeout", message: "timeout" } }));

/** This machine, on which every command whose arguments `hit` picks ends as `end` says without having run. */
export function ending(
	cwd: string,
	hit: (argv: readonly string[]) => boolean,
	end: () => Promise<unknown>,
): ExecutionEnv {
	const node = new NodeExecutionEnv({ cwd }) as unknown as ExecutionEnv;
	return new Proxy(node, {
		get: (target, name) => {
			// Awaited, it is asked for a `then`, which it has not.
			if (name !== "exec") return Reflect.get(target, name)?.bind?.(target) ?? Reflect.get(target, name);
			return (...args: Parameters<ExecutionEnv["exec"]>) =>
				hit(args[0] as readonly string[]) ? end() : target.exec(...args);
		},
	});
}
