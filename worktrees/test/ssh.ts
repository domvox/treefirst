// An SSH host of a test's own: this machine's `sshd` on a loopback port, with keys made for the test and a home in the
// test's folder, reached by the server's `ssh` through a config of the test's (first on PATH), so nobody's `~/.ssh` is
// read or written and Pi's helper is put in the test's home. `cut` stops it and every connection of it.

import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { userInfo } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const SSHD = "/usr/sbin/sshd";

/** Whether this machine can run one. */
export const SSH_SKIP = existsSync(SSHD) && process.platform !== "win32" ? false : "no sshd on this machine";

export type SshServer = {
	readonly port: number;
	readonly user: string;
	/** Its host key, as a person trusts it. */
	readonly hostKey: string;
	/** Its accounts' home. */
	readonly home: string;
	/** Stops it, the connections with it. */
	cut(): Promise<void>;
	/** Starts it again, on the same port. */
	start(): Promise<void>;
};

/** The processes below process `pid`, the deepest first. */
function below(pid: number): number[] {
	const { stdout } = spawnSync("pgrep", ["-P", String(pid)], { encoding: "utf8" });
	return stdout
		.split("\n")
		.filter(Boolean)
		.map(Number)
		.flatMap((child) => [...below(child), child]);
}

/** A free loopback port. */
async function freePort(): Promise<number> {
	const server = createServer().listen(0, "127.0.0.1");
	await once(server, "listening");
	const { port } = server.address() as { port: number };
	server.close();
	await once(server, "close");
	return port;
}

/** Starts one in the new folder `dir`, and puts the `ssh` that reaches it first on this process's PATH. */
export async function sshServer(dir: string): Promise<SshServer> {
	const home = join(dir, "home");
	const bin = join(dir, "bin");
	for (const each of [dir, home, bin]) await mkdir(each, { recursive: true, mode: 0o700 });
	const key = (name: string) =>
		execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "", "-f", join(dir, name)]);
	key("host");
	key("login");
	const port = await freePort();
	const user = userInfo().username;
	const lines = [
		`Port ${port}`,
		"ListenAddress 127.0.0.1",
		`HostKey ${join(dir, "host")}`,
		`AuthorizedKeysFile ${join(dir, "login.pub")}`,
		`PidFile ${join(dir, "sshd.pid")}`,
		"AuthenticationMethods publickey",
		"PasswordAuthentication no",
		"KbdInteractiveAuthentication no",
		"UsePAM no",
		"StrictModes no",
		`AllowUsers ${user}`,
		`SetEnv HOME=${home}`,
	];
	await writeFile(join(dir, "sshd_config"), `${lines.join("\n")}\n`);
	const client = [`IdentityFile ${join(dir, "login")}`, "IdentitiesOnly yes", "IdentityAgent none"];
	await writeFile(join(dir, "ssh_config"), `${client.join("\n")}\n`);
	await writeFile(join(bin, "ssh"), `#!/bin/sh\nexec /usr/bin/ssh -F '${join(dir, "ssh_config")}' "$@"\n`);
	await chmod(join(bin, "ssh"), 0o755);
	process.env.PATH = `${bin}:${process.env.PATH}`;

	let running: ChildProcess | undefined;
	const start = async () => {
		running = spawn(SSHD, ["-D", "-e", "-f", join(dir, "sshd_config")], { stdio: "ignore" });
		for (let tries = 0; ; tries++) {
			const socket = connect(port, "127.0.0.1");
			const open = await Promise.race([
				once(socket, "connect").then(
					() => true,
					() => false,
				),
				wait(1000, false),
			]);
			socket.destroy();
			if (open) return;
			if (tries > 50) throw new Error("the test's sshd does not answer");
			await wait(100);
		}
	};
	const cut = async () => {
		const child = running;
		running = undefined;
		if (child?.pid === undefined || child.exitCode !== null) return;
		const ended = once(child, "exit");
		// The connections' processes leave its process group: each is found below it, and stopped first.
		for (const pid of [...below(child.pid), child.pid])
			try {
				process.kill(pid, "SIGKILL");
			} catch (error) {
				// Gone by itself since it was listed: that is what was wanted.
				if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
			}
		await ended;
	};
	await start();
	const [type, text] = (await readFile(join(dir, "host.pub"), "utf8")).split(" ");
	return { port, user, hostKey: `${type} ${text!.trim()}`, home, cut, start };
}
