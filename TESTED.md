# What was tested

Treefirst 0.5.0 on Pi Roam 1.12.0, on one Mac (macOS 27.3.1, Apple silicon).

**Read this first.** Pi Roam, the plugin and Git were real in the server tests, the project run and the upgrade run. The models and the forge were **stand-ins** everywhere: scripts that answer by rule. Page tests and simulations use a made-up server or world. **No run of 0.5.0 used a real model, real GitHub or real Forgejo**, so nothing here shows how well a real reviewer judges code.

## Version 0.5.0

| What ran | Real | Stand-in | Result |
| --- | --- | --- | --- |
| Server tests | Pi Roam server, Git, `sshd` of the same Mac on loopback | Models, `gh`, `tea`, forge | 674/674 |
| Page tests | Components in Chromium | Server | 246/246 |
| Type, format and plugin checks | TypeScript, Biome, Pi Roam | | Passed |
| One project from start to merge: two workers and more, a question answered, reviews with a problem and an approval, a late “Stop”, pull requests, checks, merges. Metro compared with Git and the forge at each step | Pi Roam, Git over a local bare repository | Models, `tea`, `ssh`, forge, and the person, who called what the pane calls | 80/80 checks |
| Upgrade 0.4.0 → 0.5.0 → 0.4.0 → 0.5.0 with the same data, a restart of Pi at each step, by command and in the Plugins page | Copy of the desktop runtime, both plugin versions, Git, Chromium | Models, `tea`, `ssh`, forge, person | 172/172 checks |

- **Upgrade and back:** two orchestrators stayed on through the moves, a third was turned off and on as [`INSTALL.md`](INSTALL.md#upgrade) says, and then started new workers. Worktrees, branches, locks, drafts, workers and records were the same after each move. While the plugin was removed, a command ran in the main checkout unhindered. [`INSTALL.md`](INSTALL.md#upgrade) warns of that.
- **The reviewer over SSH:** part of the server tests. The “remote” machine is the same Mac over loopback, with a home and keys of its own. It includes a lost connection during a review.
- **Simulations:** part of the server tests, without real sessions or Git. Thousands of short random histories change commits, pull requests, settings and messages between any two steps. They look for an approval or a “passed” that was not so.

## Version 0.4.0, not repeated for 0.5.0

| Environment | What the run covered | Result |
| --- | --- | --- |
| Linux, Pi Roam server | Server tests of 0.4.0 | 306 passed, 3 skipped, 1 failed. The failed SSH test passed on its own after we set a Git name and email address in the test’s temporary home directory. |
| Real github.com, private repository, scripted model | One push, one pull request, a newer local commit and a restart | 24/24 |
| Real Forgejo 17.0.5, scripted model | Push, pull request, approval and request for changes from a second account, restart | 29/29 |
| Real GPT-6.3 Astra in Pi Roam, scripted forge | Blocked write, two workers at once, restart, follow-up, main unchanged | 29/29 |
| Install from this repository’s public HTTPS address, npm on the PATH | In the app’s page and by command | 15/15 and 16/16 |

The film and the older pictures show 0.4.0. They use a made-up repository, a scripted model and a scripted forge.

**npm is needed to install from an address** · Without npm on the PATH, both of those installs failed with “installing its dependencies failed”.

## Not tested on 0.5.0

- **A real model as worker or reviewer, a real forge, or both together.**
- **Linux.** The server tests have not run there since 0.4.0. An SSH machine other than the same Mac, or a slow connection.
- Installing 0.5.0 from the HTTPS address, or in the native macOS app window.
- Pi Roam after 1.12.0, an actual desktop app update, Windows, Safari or phones.
- A real screen reader. German and Polish texts have not been checked by an independent native reader.
- Git before 2.40, LFS and git-crypt in a real repository, submodules, very large repositories, a full disk.
- Many days of use. Most late findings came from everyday acts that no test had listed.

Sparse checkouts work for worktrees as before, but [a reviewer can’t be turned on there](worktrees/README.md#reviewer).

## Code review

AI models reviewed the code in several rounds, the later ones with fresh sessions that had not written it. Claude Opus 5.6 judged the final code. GPT-6.3 Astra judged several earlier states of 0.5.0 and found defects that others had missed. Its last findings were repaired and judged by Opus, not by Astra again. Gemini 4 Neon judged Metro’s and the reviewer’s look and an earlier state of the reviewer.

No independent human audit has been made.
