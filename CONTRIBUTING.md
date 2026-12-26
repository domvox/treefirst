# Run the Treefirst checks

Use a separate development clone. Pi Roam loads a folder install in place, and the test dependencies include other plugins.

You need Node.js 26.15.1+, npm, Git 2.33+, a POSIX shell and Chromium. Set `CHROMIUM_BIN` to the browser executable if discovery fails. The SSH tests use a local `sshd` on loopback with temporary keys. Git needs a name and email address for test commits, including in the SSH session. Use a private `TMPDIR` on a volume that tracks file ownership. Pi can refuse its configuration on a volume that ignores ownership.

From the repository root, run

```sh
cd worktrees
npm ci --ignore-scripts
npm run check
npm test
npm run test:page
```

The check covers TypeScript, Biome and Pi Roam’s plugin check. Include the Pi Roam version, operating system and any skipped tests when reporting a result. [Report vulnerabilities privately](SECURITY.md#reporting).

One disk detection test in `test/worktree-git.test.ts` runs only on macOS. Two more tests need a case-insensitive volume, typically the macOS default. They cover interrupted worktree creation in `test/worktree-git.test.ts` and recreation after removal in `test/server.test.ts`.
