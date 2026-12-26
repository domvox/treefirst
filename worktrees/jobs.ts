// The server's work in flight, in this process: one make per session at a time (a second ask waits for the first and
// then finds what it made), and one change at a time per repository's folder and per worktree's path (two sessions making theirs at once
// fetch and add one after the other). In memory: the plugin runs in one server process per Pi, and what a stopped one
// left is found again by the session's next make (`worktree-git.ts`).

/** The work in flight (see the file's head). */
export class Jobs {
	/** Each key's newest change under way. */
	readonly #locks = new Map<string, Promise<unknown>>();
	/** How many callers hold or wait on each key right now. */
	readonly #active = new Map<string, number>();

	/** Whether `key` has work running or queued in this server process. */
	busy(key: string): boolean {
		return (this.#active.get(key) ?? 0) > 0;
	}

	/** Runs `work` once every change of `key` started before it ended. */
	lock<T>(key: string, work: () => Promise<T>): Promise<T> {
		this.#active.set(key, (this.#active.get(key) ?? 0) + 1);
		const before = this.#locks.get(key) ?? Promise.resolve();
		const run = async () => {
			try {
				return await work();
			} finally {
				const left = (this.#active.get(key) ?? 1) - 1;
				if (left <= 0) this.#active.delete(key);
				else this.#active.set(key, left);
			}
		};
		const next = before.then(run, run);
		const settled = next.then(
			() => undefined,
			() => undefined,
		);
		this.#locks.set(key, settled);
		void settled.then(() => {
			if (this.#locks.get(key) === settled) this.#locks.delete(key);
		});
		return next;
	}
}
