// A few at a time: work waits for its turn among all that has its key (a machine, a machine and a forge's host), in the
// order it came. One key's full turns hold no other key up.

/** At most `most` pieces of work at once per key. */
export class Turns {
	readonly #most: number;
	readonly #running = new Map<string, number>();
	readonly #waiting = new Map<string, (() => void)[]>();

	constructor(most: number) {
		this.#most = most;
	}

	/** Runs `work` once it is its turn under `key`. */
	async run<T>(key: string, work: () => Promise<T>): Promise<T> {
		const running = this.#running.get(key) ?? 0;
		if (running < this.#most) this.#running.set(key, running + 1);
		// Its turn is handed on by the one that ends: the count stays as it is.
		else
			await new Promise<void>((next) => {
				this.#waiting.set(key, [...(this.#waiting.get(key) ?? []), next]);
			});
		try {
			return await work();
		} finally {
			const [next, ...rest] = this.#waiting.get(key) ?? [];
			if (rest.length > 0) this.#waiting.set(key, rest);
			else this.#waiting.delete(key);
			if (next !== undefined) next();
			else {
				const left = (this.#running.get(key) ?? 1) - 1;
				if (left > 0) this.#running.set(key, left);
				else this.#running.delete(key);
			}
		}
	}
}
