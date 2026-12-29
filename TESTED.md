# What was tested

Treefirst 0.5.0 on Pi Roam 1.12.0, on one Mac (macOS 27.3.1, Apple silicon).

**Read this first.** Pi Roam, the plugin and Git were real in every run. The models and the forge were **stand-ins**: scripts that answer by rule. **No run of 0.5.0 used a real model, real GitHub or real Forgejo**, so nothing here shows how well a real reviewer judges code.

## Version 0.5.0

| What ran | Real | Stand-in | Result |
| --- | --- | --- | --- |
| Server tests | Pi Roam server, Git, `sshd` of the same Mac on loopback | Models, `gh`, `tea`, forge | RESULT_SERVER |
| Page tests | Components in Chromium | Server | RESULT_PAGE |
| Type, format and plugin checks | TypeScript, Biome, Pi Roam | | Passed |
| One project from start to merge: two workers and more, a question answered, reviews with a problem and an approval, a late “Stop”, pull requests, checks, merges. Metro compared with Git and the forge at each step | Pi Roam, Git over a local bare repository | Models, `tea`, `ssh`, forge, and the person, who called what the pane calls | RESULT_PILOT |
| Upgrade 0.4.0 → 0.5.0 → 0.4.0 → 0.5.0 with the same data, a restart of Pi at each step, by command and in the Plugins page | Copy of the desktop runtime, both plugin versions, Git, Chromium | Models, `tea`, `ssh`, forge, person | RESULT_UPGRADE |

- **Upgrade and back:** worktrees, branches, locks, drafts, workers and records were the same after each move. While the plugin was removed, a command ran in the main checkout unhindered. [`INSTALL.md`](INSTALL.md#upgrade) warns of that.
- **The reviewer over SSH:** part of the server tests. The “remote” machine is the same Mac over loopback, with a home and keys of its own. It includes a lost connection during a review.
- **Simulations:** part of the server tests. Thousands of short random histories change commits, pull requests, settings and messages between any two steps. They look for an approval or a “passed” that was not so.

## Version 0.4.0, not repeated for 0.5.0

| Environment | What the run covered | Result |
| --- | --- | --- |
| Linux, Pi Roam server | Server tests of 0.4.0 | 306 passed, 3 skipped, 1 failed. The failed SSH test passed on its own after we set a Git name and email address in the test’s temporary home directory. |
| Real github.com, private repository, scripted model | One push, one pull request, a newer local commit and a restart | 24/24 |
| Real Forgejo 17.0.5, scripted model | Push, pull request, approval and request for changes from a second account, restart | 29/29 |
| Real GPT-6.3 Astra in Pi Roam, scripted forge | Blocked write, two workers at once, restart, follow-up, main unchanged | 29/29 |
| Install from this repository’s public HTTPS address, npm on the PATH | In the app’s page and by command | 15/15 and 16/16 |

The film shows 0.4.0. It uses a made-up repository, a scripted model and a scripted forge.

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

AI models reviewed the code in several rounds, the later ones with fresh sessions that had not written it. RESULT_REVIEW

No independent human audit has been made.
