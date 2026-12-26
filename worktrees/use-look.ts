// A part's reading of how things stand, asked again and again: only the newest look counts, its answer, its error and
// whether it is still out. An earlier one that ends late, or fails late, says nothing any more.

import type { Context } from "@earendil-works/pi-roam/v1";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";

/** `first`: the very first look is out; `again`: a later one is; `read`: the newest look has ended. */
export type Stage = "first" | "again" | "read";

type Stands = { readonly stage: Stage; readonly error: string | undefined };

export type Look = Stands & {
	/** Whether the newest look is still out. */
	readonly pending: boolean;
	/** The stage at this very moment, not at the last render: for what a person confirms. */
	readonly stageNow: () => Stage;
};

/**
 * Looks with `ask` (`undefined`: it can't be asked yet) now and whenever `of` changes, and gives `told` what the newest
 * look found, or `undefined` when it failed.
 */
export function useLook<T>(
	ask: ((ctx: Context) => Promise<T>) | undefined,
	of: string,
	told: (found: T | undefined) => void,
): Look {
	// Never refused as busy: an earlier one may still be out.
	const { overlap } = useAction();
	const [stands, setStands] = useState<Stands>({ stage: "first", error: undefined });
	const stage = useRef<Stage>("first");
	const asked = useRef(false);
	const look = useEffectEvent(async (gone: () => boolean) => {
		if (ask === undefined) return;
		// A later one that overtakes the first is no first one: something happened since.
		if (asked.current) {
			stage.current = "again";
			setStands({ stage: "again", error: undefined });
		}
		asked.current = true;
		const done = await overlap(ask);
		if (gone()) return;
		stage.current = "read";
		setStands({ stage: "read", error: done.kind === "done" ? undefined : done.error });
		told(done.kind === "done" ? done.value : undefined);
	});
	const ready = ask !== undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: asked again each time `of` changes.
	useEffect(() => {
		if (!ready) return;
		let gone = false;
		void look(() => gone);
		return () => {
			gone = true;
		};
	}, [ready, of]);
	return { ...stands, pending: ready && stands.stage !== "read", stageNow: () => stage.current };
}
