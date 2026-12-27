// Runs the panel tests (`npm run test:page`): `node test/pages.ts [node test options] [files]`. A component test runs with
// the plugin its file is in, and a plugin with a `node_modules` in its folder does not load (`plugin-copy.ts`): so they run
// in a copy of this one, its page tests in it. Needs a Chromium (`CHROMIUM_BIN` names one that is not found by itself).

import { spawn } from "node:child_process";
import { cp, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { COPY, copyPlugin, removeCopy } from "./plugin-copy.ts";

const HERE = fileURLToPath(new URL("./", import.meta.url));
const given = process.argv.slice(2);
await copyPlugin();
try {
	await mkdir(join(COPY, "test"));
	const pages = (await readdir(HERE)).filter((name) => /(\.(tsx|node\.ts)|-(fixtures|facts)\.ts)$/.test(name));
	for (const name of pages) await cp(join(HERE, name), join(COPY, "test", name));
	const files = given.filter((each) => each.endsWith(".tsx"));
	const child = spawn(
		process.execPath,
		[
			"--disable-warning=ExperimentalWarning",
			"--import",
			"@earendil-works/pi-roam/v1/testing/register",
			"--test",
			"--test-timeout=120000",
			"--test-force-exit",
			...given.filter((each) => !each.endsWith(".tsx")),
			...(files.length > 0
				? files
				: pages.filter((name) => name.endsWith(".test.tsx")).map((name) => `test/${name}`)),
		],
		{ cwd: COPY, stdio: "inherit" },
	);
	process.exitCode = await new Promise<number>((done) => child.on("close", (code) => done(code ?? 1)));
} finally {
	await removeCopy();
}
