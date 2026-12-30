# Treefirst · Git worktrees for Pi Roam

Treefirst gives each worker its own Git worktree, shows who’s working and what needs your attention, and asks before it pushes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/hero-dark.svg">
  <img src="images/hero-light.svg" alt="Treefirst in a sample repository. Cart, Discount and Notes each made a commit on a separate branch. Main stayed at 87f2d97.">
</picture>

**Never merges. Not a sandbox.** With the project switch on, the plugin blocks an agent’s `write`, `edit` and `bash` until the session has its own worktree. A shell can still write elsewhere or push. Even in a worktree, agents cannot use MCP tools, open or type in terminals, or call [tools outside the allowed list](worktrees/README.md#what-the-gate-does).

The pane shows its **last reading**. Use **Refresh** for changes elsewhere. If Pi loses the reply when opening a pull request, check GitHub or Forgejo before you answer the prompt. A Pi update can leave the plugin unloaded and agents unrestricted. [Read the limits](SECURITY.md).

## See it all in Metro

**[Watch the Treefirst 0.5.0 preview](demo/treefirst-0.5.0-preview.mp4)** · 38.2 seconds · silent MP4

In the film, compare PR #5 at 0:14 with PR #3 at 0:18. Both show three passing tests. Only #5 has a current approval.

<p align="center">
  <a href="demo/treefirst-0.5.0-preview.mp4"><img width="820" src="images/metro.png" alt="Open the Metro preview. In this example, Cart’s approved pull request and a question from Notes need attention. Search and Discount share a file. Gift cards has three passing tests but a stale approval. Stock list’s forge status is unknown."></a>
</p>

Choose **+ → Metro** in a session. Each line follows one of the project’s worktrees from local commits through a pull request, tests, review and merge. Yellow marks what’s waiting for you at the top of the map. Lines meet where two branches changed the same file. Git may still be able to merge them cleanly.

**Metro is read-only.** Its Review station shows the forge’s last response. Unknown, failed and out-of-date results have distinct symbols. Even with passing tests and current approval, [check the pull request before you merge](worktrees/README.md#metro).

The film shows the real 0.5.0 UI and its native motion in a synthetic repository. The models, forge responses and owner actions are scripted. The [live pilots](TESTED.md) were separate. The Metro and reviewer screenshots show the rendered 0.5.0 UI with synthetic data. All other images show 0.4.0.

## Try it in a test project

In Pi the plugin is called **Worktrees** (ID `domko.worktrees`).

Use **Pi Roam 1.12.0** on macOS or Linux with Git 2.33+ and Node.js 26.15.1+ (bundled with the desktop app). To install from the repository’s address you also need [npm on your PATH](INSTALL.md#requirements). For pull requests, sign in with `gh` for github.com or `tea` for Forgejo on the machine running the session.

1. [Clone or unpack the plugin](INSTALL.md#install). In **Plugins → Add plugin**, enter the full path of the folder containing `package.json` and `worktrees/`. Choose **Look up → Install**. Keep the folder in place.
2. In your test project, open **Settings → Worktrees → Override here**. Check that **Agents need a worktree of their own** is on.
3. [Try a blocked command](INSTALL.md#check-the-switch), then choose **+ → Worktree → Create worktree** in the session and try it again.

## Work in parallel

Turn on **This session may start workers** in the Worktree pane. One session can [start up to eight workers](worktrees/README.md#orchestrator). Each worker uses the model at your expense.

Cart and Discount both changed `lib/prices.mjs`. **Same files** compares [committed changes](worktrees/README.md#same-files-in-two-worktrees) and flags a possible conflict.

<p align="center">
  <img width="365" src="images/workers.png" alt="Cart, Discount and Notes are all at work on different branches.">
  <img width="365" src="images/same-files.png" alt="Cart’s pane flags the file lib/prices.mjs on Discount’s branch.">
</p>

To check a declared dependency across branches, the orchestrator can use `read({ key: "page", needs: ["api"] })`. It reports exact commit ancestry without requiring workers to touch the same file. The result is advisory: run integration tests on the combined candidate and check the pull request before merging. [See how it works](worktrees/README.md#orchestrator).

Workers can [ask you a question](worktrees/README.md#what-the-gate-does). It waits in Pi’s Inbox, and your answer goes back to the worker.

## Let another model review

**Off by default.** Choose a different model in the orchestrator’s Worktree pane. When the orchestrator asks, a fresh private session reviews [one exact commit](worktrees/README.md#reviewer) against everything the worker was told. Findings go back to the worker. If the number of open problems fails to drop for two rounds in a row, Pi asks in your Inbox whether to continue.

<p align="center">
  <img width="560" src="images/reviewer.png" alt="The reviewer approved Cart and flagged a bug in Discount. Its report shows how an empty cart can end up with a negative total.">
</p>

The model’s verdict is separate from forge approval. A new commit, an uncommitted change or another message to the worker invalidates the model’s approval. **A model review provides no security guarantee.** The reviewer’s provider receives the code and everything the worker was told. You pay for model use. The review limit puts no cap on spending.

## Review and send

In the pane, choose **Prepare pull request…** and fill in the draft. **Review and send…** shows the destination, branch and commit. You confirm before the plugin pushes or opens a [pull request](worktrees/README.md#pull-request).

<p align="center">
  <img width="400" src="images/confirmation.png" alt="Push and open would send Cart’s commit 6cf7b7db and open a pull request into main in the example shop.">
</p>

**Approved** applies only to the reviewed commit. When Cart commits again, the pane shows **Out of date**.

<p align="center">
  <img width="365" src="images/approved.png" alt="The review matches the latest commit, 6cf7b7db.">
  <img width="365" src="images/out-of-date.png" alt="The approval is out of date. The new commit is c737a098.">
</p>

[Go on later](worktrees/README.md#go-on-later) saves the worktree state and a note for a fresh context in the same session.

**Historical demo** · [Treefirst 0.4.0](demo/treefirst-x.mp4) (39 seconds, silent) · [Poster](images/poster.png)

The pane flags a shared file and asks before opening a pull request. The same request stays open after a restart. The 0.4.0 film and images use a sample shop with a scripted model and forge.

## What was tested

Version 0.6.0 adds optional dependency ancestry checks. On macOS with Pi Roam 1.12.0, 694 server tests and 253 Chromium page tests passed, with no skips. [Test details and limits](TESTED.md#version-060-declared-worker-dependencies).

Version 0.5.1 fixes the location indicator for sessions with and without a worktree. It passed 674 server tests and 253 Chromium page tests on macOS, with a native Pi Roam 1.12.0 location-indicator check. [Patch test details](TESTED.md#version-051-location-indicator).

On one Mac, version 0.5.0 passed 1,172 scripted checks: 674 server tests, 246 Chromium page tests, 80 checks in a project from start to merge, and 172 checks in the upgrade from 0.4.0 and back.

In a separate [native macOS smoke test](TESTED.md#native-macos-smoke-test-for-050), Pi Roam 1.12.0 loaded the local candidate. Treefirst blocked a write in the primary checkout. The same command succeeded in the session’s new worktree, the only place the file appeared.

Separate disposable Linux pilots used real Pi Roam, local models and Forgejo. Two synthetic pull requests went through draft, push, checks and approval by a second Forgejo account. Pi restarted without reopening the first. The second failed its tests, was corrected, lost its old approval and got a new one before the operator merged it. A distinct local reviewer approved one exact commit in a private session; its approval became out of date when that commit changed.

For 0.5.0, the full Linux server suite, live GitHub and installation over HTTPS remain untested. A memory safety limit stopped the second live reviewer run before it could judge a defect. Negative AI verdicts, findings handoff and stalled-worker escalation have scripted coverage. [Test details and gaps](TESTED.md)

## Origin and license

A modified fork of Pepijn Senders’ [`atlas.worktrees` 0.1.1](https://github.com/PepijnSenders/pi-roam-plugins/tree/9fe38debd781c480f26e82edeb9c0afe678f204c). Pepijn Senders does not maintain or endorse this fork. It is independent of Earendil, the makers of Pi Roam.

[MIT license](LICENSE) · [Reference](worktrees/README.md) · [Release highlights](CHANGELOG.md) · [Full history](worktrees/CHANGELOG.md) · [Run the checks](CONTRIBUTING.md)
