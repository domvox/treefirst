// A machine as Metro may use it: every command passes one place first (`onlyReads`). None may ask a remote for anything,
// not even for an object a partial clone lacks, by any way git has (as `overlap.ts`). Each waits for its turn and is asked
// about right before it starts, so that none starts in a worktree that Pi has begun to change meanwhile (`Interrupted`).

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";

/** Pi changes something there now: what was being read is read again later, from its beginning. */
export class Interrupted extends Error {}

/** No remote may be asked; and git (from 2.44 on) does not even start to for an object it lacks. */
const ALONE = { GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1" };

/** Whether a command asks a forge; which sign-ins `tea` has it knows by itself. */
export const asksForge = ([program, what]: readonly string[]): boolean =>
	program === "gh" || (program === "tea" && what !== "logins");

/** `env`, each command of which `turn` runs, or rejects; it is told what it runs under. */
export const onlyReads = (
	env: ExecutionEnv,
	turn: <T>(argv: readonly string[], context: Context, run: () => Promise<T>) => Promise<T>,
): ExecutionEnv =>
	new Proxy(env, {
		get: (target, name) => {
			if (name === "exec") {
				const exec: ExecutionEnv["exec"] = (argv, options, context) =>
					turn(argv as readonly string[], context, () =>
						target.exec(argv, { ...options, env: { ...options?.env, ...ALONE } }, context),
					);
				return exec;
			}
			const value = Reflect.get(target, name);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
