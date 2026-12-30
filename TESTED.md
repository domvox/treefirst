# What was tested

Treefirst 0.5.0 on Pi Roam 1.12.0. The scripted suites ran on one Mac (macOS 27.3.1, Apple silicon). Separate real-model pilots ran in disposable Linux containers on 29 December 2026.

**Read this first.** The scripted tests use real Pi Roam, the plugin and Git, but scripts stand in for models and the forge. Page tests and simulations use a made-up server or world. The Linux pilots below used real local models and, in one run, real Forgejo. Their repositories contained synthetic data only. Neither run establishes general model quality or replaces the full Linux server suite.

The results apply to the code candidate `fba6b1efc8b7188f12f77325bd58d9f10ec07e64`, with Git tree `c92d9bd4bc58eb163593ab60ba22eae81b449c03` for `worktrees/`. This is a later documentation-only revision. The tested plugin tree is unchanged.

## Version 0.6.0: declared worker dependencies

Tested the code at `1138f774012ada62b01b1402c798cbfc1e1b9475` with the 0.6.0 version metadata on macOS 27.3.1 (Apple silicon), Pi Roam 1.12.0, Node.js 26.15.1 and Git 2.54.0.

| Check | Result |
| --- | --- |
| TypeScript, Biome and Pi Roam plugin check | Passed |
| Full server suite (real Pi Roam test server, Git and local SSH; scripted models and forge) | 694/694 |
| Full component suite (Chromium headless shell 159.0.8154.6) | 253/253 |

No tests were skipped or cancelled. The server tests include calls through the orchestrator's actual `read` tool with synthetic workers, disjoint worktree dependencies, changing commits and origin tip, revoked grants, branch changes during a read, replacement objects and grafts, and delivery of a previously unsent task. A separate two-theme Metro test passed 2/2; it is a subset of the component suite, not an extra count.

An earlier run using regular Chrome on a Mac set to Dark appearance also failed the light Metro test at the previous release. Pi's test stage assumes an initial light scheme. Using the already-installed Chromium headless shell instead made the unchanged light and dark tests pass. No test assertion or host appearance setting was changed.

This release does not add a combined-candidate test runner or any automatic merge gate. Commit ancestry is an advisory snapshot, not evidence that the combined code works. We did not repeat the real-model Forgejo pilot, cross-version upgrade pilot, or native desktop installation for 0.6.0. The results below are historical.

## Version 0.5.1: location indicator

The location fix was tested on Pi Roam 1.12.0 at commit `ac076fd521235b2ced64112947971dfd1bdb2f6b`. The release adds only version metadata and documentation to that candidate. The server suite passed 674/674, the Chromium page suite 253/253, and a separate rerun of the focused page suite 25/25 (a subset, not an additional total). Type, format and plugin checks passed. Native Pi Roam verified the ordinary-folder and assigned-worktree states with the local candidate loaded. Five themes (Light, Dark, Baltic, Catppuccin Mocha and Linen) were checked at 1440, 1024 and 390 px in an isolated app. Windows paths and touch were synthetic/emulated; this is not a Windows or physical-phone test. Worktree verification remains in the pane.

The version 0.5.0 results that follow are historical, not repeated live-Forgejo or upgrade runs for 0.5.1.

## Version 0.5.0: scripted checks

1,172/1,172 checks passed across the four counted suites below. The type, format and plugin checks are separate.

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

## Version 0.5.0: real pilots

These are separate integration runs, not additional scripted test totals. The operator was a script calling the same methods as the pane; a second account on the disposable Forgejo supplied actual approvals and did the merges. No production repository or user data was used.

| Environment | What the run covered | Observed result |
| --- | --- | --- |
| Linux, Pi Roam, real Inkling 2 Mini local model, Forgejo 17.0.5 | Worker isolation, Inbox question and answer, drafts with no remote writes, exact push preview, PR opening, restart, real commit checks and second-account approvals, two explicit operator merges | 46 passing assertions across the recorded stages, including 11 checks of Metro against Git and Forgejo |
| Linux, Pi Roam, real Inkling 2 Mini worker and Qwen3.8 27B reviewer | Independent model review of one exact commit, private reviewer session, complete task, test execution, stale verdict after a changed commit | 13 distinct passed assertions (16 logged, three repeats). The second review did not run because its model could not safely fit in memory. |

In the Forgejo run, the first pull request stayed at the same commit through a Pi restart, with no duplicate. Its tests passed (2/2). On the second pull request, the tests actually failed despite approval; Metro did not offer to merge. The worker fixed the defect, the push updated that same pull request, and the new tests passed (3/3). The old approval was out of date. A new approval made the merge wait for the operator. Final main passed 4/4 tests, and the primary checkout stayed unchanged.

In the reviewer run, the local worker passed 3/3 tests in its own worktree. A different local model read the complete task, ran the tests in a private reviewer session and approved the exact commit. The reviewer did not change the worker checkout. A planted defect then made the tests fail and invalidated that approval. A second real reviewer request was queued but never sent because the memory admission check stopped it.

The Forgejo pilot initially tried the same model for worker and reviewer; Treefirst refused that review as designed. The distinct-model pilot above verified the approval and invalidation path. It did **not** complete the real negative AI verdict, findings handoff or stalled-worker escalation. Those scenarios still have scripted coverage. The pilot scripts needed corrections to the test reporter assertion, a reused request ID, draft-preview arguments and initial origin default-branch metadata. The plugin did not change. The 46 assertions are not a single 46/46 run; 49 were logged, including three checks repeated during corrections.

## Native macOS smoke test for 0.5.0

**Passed on 29 December 2026.** The exact candidate above was installed from local source and loaded in the standard Pi Roam 1.12.0 desktop app. The worktree guard was enabled only in a private test project with a synthetic repository and a local bare `origin`.

1. In the primary checkout, Treefirst explicitly blocked the agent’s `echo x > marker` before the shell ran. No file appeared.
2. Choosing **Create worktree** in the native window moved the session into a new worktree. The same command succeeded there. A check on disk found `marker` containing `x` only in that worktree. The primary checkout and bare origin were unchanged.
3. The Worktree pane correctly reported that the local origin had no web forge. Pull request status was unknown and sending was disabled. Nothing was pushed.

Metro opened with no worker lines. The clean worktree was removed in the app and the test project was archived.

## Earlier runs with version 0.4.0

| Environment | What the run covered | Result |
| --- | --- | --- |
| Linux, Pi Roam server | Server tests of 0.4.0 | 306 passed, 3 skipped, 1 failed. The failed SSH test passed on its own after we set a Git name and email address in the test’s temporary home directory. |
| Real github.com, private repository, scripted model | One push, one pull request, a newer local commit and a restart | 24/24 |
| Real Forgejo 17.0.5, scripted model | Push, pull request, approval and request for changes from a second account, restart | 29/29 |
| Real GPT-6.3 Astra in Pi Roam, scripted forge | Blocked write, two workers at once, restart, follow-up, main unchanged | 29/29 |
| Install from this repository’s public HTTPS address, npm on the PATH | In the app’s page and by command | 15/15 and 16/16 |

The [historical 0.4.0 demo](demo/treefirst-x.mp4) and the older pictures use a made-up repository, a scripted model and a scripted forge.

**npm is needed to install from an address** · Without npm on the PATH, both of those installs failed with “installing its dependencies failed”.

## Not tested on 0.5.0

- **A second real AI reviewer verdict finding a defect, real findings handoff and stalled-worker escalation.** The second live review was stopped by the memory admission check. These paths ran with scripted models.
- **The full Linux server suite.** The real integration pilots ran on Linux, but the server test suite has not run there since 0.4.0. An SSH machine other than the same Mac, or a slow connection, has not been tested.
- **Real GitHub.** The live forge in the 0.5.0 pilot was Forgejo.
- Installing 0.5.0 from the repository’s HTTPS address.
- A live forge or full Metro orchestration in the native macOS app.
- Pi Roam after 1.12.0, an actual desktop app update, Windows, Safari or phones.
- A real screen reader. German and Polish texts have not been checked by an independent native reader.
- Git before 2.40, LFS and git-crypt in a real repository, submodules, very large repositories, a full disk.
- Many days of use. Most late findings came from everyday acts that no test had listed.

Sparse checkouts work for worktrees as before, but [a reviewer can’t be turned on there](worktrees/README.md#reviewer).

## Code review

AI models reviewed the code in several rounds, the later ones with fresh sessions that had not written it. Claude Opus 5.6 judged the final code. GPT-6.3 Astra judged several earlier states of 0.5.0 and found defects that others had missed. Its last findings were repaired and judged by Opus, not by Astra again. Gemini 4 Neon judged Metro’s and the reviewer’s look and an earlier state of the reviewer.

No independent human audit has been made.
