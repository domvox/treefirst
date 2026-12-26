// The place switch on the server (`PlaceKind`): its `on`, a value per thing the base stores and retires with it, made on
// unless the make says otherwise (Pi's seeded one off).

import { bool, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { PlaceKind } from "./contract.ts";
import { worktreesPlugin } from "./plugin.ts";

/** A place switch's `on`: on until written, so a value that is missing keeps the gate shut (a make writes its own). */
const On = worktreesPlugin.thingValue(PlaceKind, "on", { version: 1, schema: bool(), empty: true });

/** Serves `PlaceKind` on `host`. */
export function servePlace(host: FacetHost<PiRoamPrincipal>): void {
	thingServer(host, PlaceKind, {
		values: [On],
		implement: ({ thing, self }) => {
			const on = On.at(self, thing);
			return {
				on: () => on.value,
				setOn: async ({ on: value }, ctx) => {
					await on.update(() => value, ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			await On.start(thing, input.on ?? true, ctx);
		},
	});
}
