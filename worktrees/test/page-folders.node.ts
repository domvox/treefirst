// The folders of a page test's session, made for real in the test server's own home: a session is placed only where one is.

import { mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { caseServer } from "@earendil-works/pi-roam/v1/testing";

/** Makes folder `path` below the server's home; answers that home's real path. */
export async function folderAtHome(path: string): Promise<string> {
	const home = await realpath(caseServer().home);
	await mkdir(join(home, path), { recursive: true });
	return home;
}
