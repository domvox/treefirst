// The plugin the real-server tests load: a copy of this one without `node_modules` (Pi Roam's built-ins are installed
// there, and a plugin folder may not hold another plugin), inside this plugin's folder, so its imports resolve from its
// `node_modules`; one per test process, removed after the run (`.gitignore` names their folder).

import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const E2E = join(ROOT, ".e2e", String(process.pid));

/** The plugin's copy. */
export const COPY = join(E2E, "domko-worktrees");

/** Writes it. */
export async function copyPlugin(): Promise<void> {
	await mkdir(COPY, { recursive: true });
	for (const name of await readdir(ROOT)) {
		if (["node_modules", "test", ".e2e"].includes(name)) continue;
		await cp(join(ROOT, name), join(COPY, name), { recursive: true });
	}
}

/** Removes it. */
export function removeCopy(): Promise<void> {
	return rm(E2E, { recursive: true, force: true });
}
