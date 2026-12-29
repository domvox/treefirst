// git on a machine: the program itself with an argv (no shell), a timeout and a bound on what it prints; it never prompts
// or pages. A repository's configuration is untrusted, so its hooks (`core.hooksPath`) and its fsmonitor hook are turned
// off for every command here: `git worktree add` runs no `post-checkout`. A filter its configuration names (Git LFS)
// still runs. git looks for its repository in the command's own folder only, never further up: that folder may lose its
// `.git` at any moment, and a repository around it is another's. Only who asks where a folder is lets it look up, and
// checks what it finds. git reads a `:` in that bound as the end of a folder's name, so below one nothing else runs
// (`unbounded`). A run answers what happened, each case its own: ran (its exit code and output), not there (`missing`), out of
// time (`timeout`), or could not run (`failed`); the caller decides what each means. A machine that stopped answering (an
// SSH connection that broke) is none of these: nobody knows what the command did there, so `MachineLost` is thrown and
// ends the whole sequence.

import { type Context, withCancel } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { parentOf } from "./names.ts";

/** How long one quick git command may run (a rev-parse, a status, a branch). */
export const GIT_TIMEOUT_MS = 20_000;

/** How long a command that talks to the remote may run (`git fetch` of one branch, `git ls-remote`). */
export const REMOTE_TIMEOUT_MS = 30_000;

/** How long `git worktree add` may run: it checks out every file of the branch. */
export const ADD_TIMEOUT_MS = 180_000;

/** The most output a command may print before it is stopped: every answer read here is far smaller. */
const STDOUT_MAX = 1024 * 1024;

/** How the detail of a command that was stopped for that ends. */
export const TOO_LONG = "printed more than 1 MiB";

/** The error output kept: a command's words for a failure fit in its start. */
const STDERR_MAX = 8 * 1024;

/** What every git command runs with: no prompt, pager or colour; no hooks; English words. */
const QUIET_ENV: Record<string, string> = {
	GIT_TERMINAL_PROMPT: "0",
	GCM_INTERACTIVE: "never",
	GIT_PAGER: "cat",
	LC_ALL: "C",
	LANG: "C",
	GIT_CONFIG_COUNT: "2",
	GIT_CONFIG_KEY_0: "core.fsmonitor",
	GIT_CONFIG_VALUE_0: "",
	GIT_CONFIG_KEY_1: "core.hooksPath",
	GIT_CONFIG_VALUE_1: "/dev/null",
	NO_COLOR: "1",
};

/** The machine stopped answering in a command: whether and how far it ran is unknown. */
export class MachineLost extends Error {}

/** What a command did (see the file's head). */
export type Ran =
	| { readonly kind: "ran"; readonly exitCode: number; readonly stdout: string; readonly stderr: string }
	| { readonly kind: "missing" }
	| { readonly kind: "timeout" }
	| { readonly kind: "failed"; readonly detail: string };

/**
 * Why git can't be kept from looking above `cwd`, said of `named`: git has no way to write a `:` in its bound.
 * `undefined`: it can.
 */
export function unbounded(cwd: string, named = cwd): string | undefined {
	// Windows' git parts folders with `;`, and `C:` is a drive.
	return parentOf(cwd).includes(/^[A-Za-z]:\//.test(cwd) ? ";" : ":") ? `${named} has a \`:\` in its path` : undefined;
}

/**
 * Why `folder` (its real path) is not on the disk its path names: on a Mac a disk is at `/Volumes/<name>`, and while it
 * is not connected a plain folder of that name is one of the startup disk. `undefined`: it is on it, or names none. Rejects
 * with `MachineLost`.
 */
export async function diskGone(env: ExecutionEnv, folder: string, context: Context): Promise<string | undefined> {
	const [disk] = /^\/Volumes\/[^/]+/.exec(folder) ?? [];
	if (disk === undefined) return undefined;
	const asked = await run(env, ["stat", "-f", "%d", "/Volumes", disk], "/", GIT_TIMEOUT_MS, context);
	const [startup, its] = succeeded(asked) ? asked.stdout.trim().split("\n") : [];
	if (startup !== undefined && its !== undefined && startup !== its) return undefined;
	// Elsewhere it is a folder as any other, and `stat` has other options.
	if (its === undefined) {
		const system = await run(env, ["uname", "-s"], "/", GIT_TIMEOUT_MS, context);
		if (succeeded(system) && system.stdout.trim() !== "Darwin") return undefined;
	}
	return `the disk of ${disk} is not connected`;
}

/**
 * Runs `argv` in `cwd` on `env` within `timeout` ms (see the file's head): `cwd` is the top of a repository or worktree
 * for git, unless it may look `further` up. Rejects when `context` aborts, and with `MachineLost`.
 */
export async function run(
	env: ExecutionEnv,
	argv: readonly string[],
	cwd: string,
	timeout: number,
	context: Context,
	further = false,
): Promise<Ran> {
	const why = further ? undefined : unbounded(cwd);
	if (why !== undefined) return { kind: "failed", detail: why };
	const running = withCancel(context);
	let stdout = "";
	let stderr = "";
	let tooLong = false;
	const result = await env.exec(
		argv,
		{
			cwd,
			// An environment takes seconds.
			timeout: timeout / 1000,
			env: further ? QUIET_ENV : { ...QUIET_ENV, GIT_CEILING_DIRECTORIES: parentOf(cwd) },
			onOutput: (chunk, _context, info) => {
				if (info.stream === "stderr") {
					if (stderr.length < STDERR_MAX) stderr += chunk;
					return;
				}
				if (tooLong) return;
				stdout += chunk;
				if (stdout.length > STDOUT_MAX) {
					tooLong = true;
					running.cancel(new Error("worktrees: the output bound was reached"));
				}
			},
		},
		running.context,
	);
	if (result.ok) return { kind: "ran", exitCode: result.value.exitCode, stdout, stderr };
	context.abortSignal?.throwIfAborted();
	if (tooLong) return { kind: "failed", detail: `${argv[0]} ${TOO_LONG}` };
	if (result.error.code === "spawn_error") {
		// A folder that is gone fails just as a program that is not there does.
		const there = await onDisk(env, cwd, context);
		return there === true ? { kind: "missing" } : { kind: "failed", detail: `${cwd} is not on disk` };
	}
	if (result.error.code === "timeout") return { kind: "timeout" };
	if (result.error.code === "unknown") throw new MachineLost(result.error.message);
	return { kind: "failed", detail: result.error.message };
}

/** Whether `path` is there on `env`, or why that can't be told. Rejects with `MachineLost`. */
export async function onDisk(env: ExecutionEnv, path: string, context: Context): Promise<boolean | string> {
	const found = await env.exists(path, context);
	if (found.ok) return found.value;
	context.abortSignal?.throwIfAborted();
	if (found.error.code === "unknown") throw new MachineLost(found.error.message);
	// Below a file nothing is.
	return found.error.code === "not_directory" ? false : found.error.message;
}

/** The first line of `text` that says something, trimmed, at most 300 characters. */
export function firstLine(text: string): string {
	const line = text
		.split("\n")
		.map((each) => each.trim())
		.find((each) => each !== "");
	return (line ?? "").slice(0, 300);
}

/** Words for a run that did not answer as hoped: its first line of error output, or what happened. */
export function whyNot(ran: Ran, what: string): string {
	switch (ran.kind) {
		case "ran":
			return firstLine(ran.stderr) || firstLine(ran.stdout) || `${what} exited with ${ran.exitCode}`;
		case "missing":
			return `${what}: the command is not installed`;
		case "timeout":
			return `${what} took too long`;
		case "failed":
			return `${what} could not run: ${ran.detail}`;
	}
}

/** Whether `ran` ran and exited 0. */
export function succeeded(ran: Ran): ran is Extract<Ran, { readonly kind: "ran" }> {
	return ran.kind === "ran" && ran.exitCode === 0;
}
