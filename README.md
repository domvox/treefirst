# Treefirst · Git worktrees for Pi Roam

Treefirst gives each worker its own Git worktree, shows who works and what waits for you, and asks before it pushes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/hero-dark.svg">
  <img src="images/hero-light.svg" alt="Treefirst in a sample repository. Cart, Discount and Notes each made a commit on a separate branch. Main stayed at 87f2d97.">
</picture>

**Never merges. Not a sandbox.** With the project switch on, the plugin blocks an agent’s `write`, `edit` and `bash` until the session has its own worktree. A shell can still write elsewhere or push. Even in a worktree, agents cannot use MCP tools, open or type in terminals, or call [tools outside the allowed list](worktrees/README.md#what-the-gate-does).

The pane shows its **last reading**. Use **Refresh** for changes elsewhere. If Pi loses the reply when opening a pull request, check GitHub or Forgejo before you answer the prompt. A Pi update can leave the plugin unloaded and agents unrestricted. [Read the limits](SECURITY.md).

<p align="center">
  <a href="demo/treefirst-x.mp4"><img width="520" src="images/poster.png" alt="Open the 39-second silent demo. The pane flags a shared file, then asks before opening a pull request. After a restart the same request is still open."></a>
</p>

The film and the older pictures, all but those of Metro and the reviewer, show version 0.4.0. All of them show a made-up shop, with no real model or forge.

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

Workers can [ask you a question](worktrees/README.md#what-the-gate-does). It waits in Pi’s Inbox, and your answer goes back to the worker.

## See it all in Metro

Choose **+ → Metro** in a session. Every session of the project with a worktree is a line: its copy, commits, pull request, checks, review and merge. What waits for you stands on top.

<p align="center">
  <img width="820" src="images/metro.png" alt="Metro with six sessions of an example shop. Two things wait: Cart’s approved pull request and a question of the agent in Notes. Search and Discount change one shared file. For Stock list the git server says nothing, so its stations are not known.">
</p>

**It only shows.** Metro never sends or merges. “Not known” and “out of date” never look like “passed”. “Approved, tests passed” is what the forge said at the last reading: [look before you merge](worktrees/README.md#metro).

## Let another model review

Off until you turn it on in the orchestrator’s Worktree pane. When the orchestrator asks, a fresh session on the model you chose judges [one exact commit](worktrees/README.md#reviewer) against everything the worker was told. Problems go back to the worker. After two rounds without progress you are asked.

<p align="center">
  <img width="560" src="images/reviewer.png" alt="The reviewer approved Cart and found one problem in Discount. Its report names discount.js line 7, what follows from it and how it was shown, under the words: Nothing here checked them.">
</p>

**An approval is a model’s opinion, not a security check**, and it holds for that commit alone. The code and what you wrote to the worker go to that model’s provider. Each review costs you what the model costs: the limit counts reviews, not money.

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

## What was tested

On one Mac, version 0.5.0 passed 1,172 scripted checks: 674 server tests, 246 Chromium page tests, 80 checks in a project from start to merge, and 172 checks in the upgrade from 0.4.0 and back.

Separate disposable Linux pilots used real Pi Roam, local models and Forgejo. Two synthetic pull requests went through draft, push, checks and approval by a second Forgejo account. Pi restarted without reopening the first. The second failed its tests, was corrected, lost its old approval and got a new one before the operator merged it. A distinct local reviewer approved one exact commit in a private session; its approval became out of date when that commit changed.

The full Linux server suite and real GitHub have not been tested with 0.5.0. A memory safety limit stopped the second live reviewer run before it could judge a defect. Negative AI verdicts, findings handoff and stalled-worker escalation have scripted coverage. [Test details and gaps](TESTED.md)

## Origin and license

A modified fork of Pepijn Senders’ [`atlas.worktrees` 0.1.1](https://github.com/PepijnSenders/pi-roam-plugins/tree/9fe38debd781c480f26e82edeb9c0afe678f204c). Pepijn Senders does not maintain or endorse this fork. It is independent of Earendil, the makers of Pi Roam.

[MIT license](LICENSE) · [Reference](worktrees/README.md) · [Changes](worktrees/CHANGELOG.md) · [Run the checks](CONTRIBUTING.md)
