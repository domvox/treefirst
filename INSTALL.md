# Install, upgrade and remove Treefirst

Try the plugin in a disposable Git project first. Read the [limits](SECURITY.md).

## Requirements

- Pi Roam 1.12.0 and Node.js 26.15.1 or later. The desktop app includes Node.js.
- To install from the repository’s HTTPS address, npm on the PATH of the machine running Pi Roam. The desktop app does not include npm. Check with `npm --version`.
- macOS or Linux with Git 2.33 or later and a POSIX shell on each machine that runs sessions. Removing a worktree on macOS also needs the system’s `lsof`.
- For pull requests, sign in on the session’s machine with `gh` for github.com or `tea` for Forgejo.
- Remove the original `atlas.worktrees` first. In the 26 December 2026 test, version 0.1.1 did not load on Pi Roam 1.12.0. This fork does not take over its records or worktrees.

## Install

Clone the repository:

```sh
git clone https://github.com/domvox/treefirst
cd treefirst
```

Alternatively, download the source archive for **v0.5.1** from **Releases** and unpack it. Put the folder on the machine running Pi Roam. For either method, use the root folder containing both `package.json` and `worktrees/`.

1. Start Pi Roam. As the Pi owner, open **Plugins → Add plugin**.
2. Enter the full path of the root folder. Choose **Look up** and look for **Worktrees** version **0.5.1**.
3. Choose **Install**. Keep the folder in place and use a separate clone for development. Pi runs the plugin from this folder.

Pi Roam 1.12.0 also accepts a Git repository’s HTTPS address directly in **Add plugin**. Without a tag or commit, Pi follows the default branch. Use the release archive for a fixed version.

With the `pi-roam` command, leave Pi running, enter the line below and confirm the preview:

```sh
pi-roam plugin install https://github.com/domvox/treefirst
```

Pi runs `npm install` for every install from an address. If it says “installing its dependencies failed”, check that npm is on the PATH. We [tested both ways](TESTED.md) with npm available, on a copy of the desktop runtime. We have not checked whether the native macOS app finds npm on your PATH.

To install the folder with the `pi-roam` command instead, run this in the root folder. Leave Pi running.

```sh
pi-roam plugin install "$PWD" --yes
pi-roam plugin list
```

### Check the switch

Use a separate test project with a clean checkout, an `origin` remote with a default branch and no file named `marker`. The plugin needs room to create a sibling folder. The project switch and the orchestrator start off.

1. In the project, choose **Settings → Worktrees → Override here**. Make sure **Agents need a worktree of their own** is on.
2. In a new session, ask the agent to run `echo x > marker`. Check that the tool call is blocked and no file appears. If it runs, stop and check the plugin and switch.
3. In the same session, choose **+ → Worktree → Create worktree**. Ask the agent to run `echo x > marker` again. Check that only the new worktree contains `marker`, with the text `x` inside.

To undo this trial, remove only the test file you just made in the worktree. Once the agent is idle, open **Clean up worktrees…** in the Worktree pane, choose **Remove…** for that worktree, check the folder and confirm. The branch stays. To uninstall the plugin, follow [Remove](#remove).

### After Pi Roam updates

The desktop app updates itself. **After every update, repeat the [switch check](#check-the-switch) before agents work.** The plugin was tested with Pi Roam 1.12.0 only. On another version its page in Pi says “Needs Pi Roam 1.12.0”. The plugin list omits this warning. If Pi can’t load the plugin on a new version, it starts without it, and nothing holds the agents. The Plugins page then says that a plugin failed. The command `pi-roam plugin list` says “not running everywhere yet”.

## Upgrade

Stop all sessions and workers first. **While the plugin is removed, nothing holds the agents.**

1. Let the workers finish, and settle any uncertain removal or pull request in the pane. Then turn the orchestrator off. **Turned on again it no longer reaches the workers it had:** it can’t message or read them, or have them reviewed, and they still count to its eight until you archive them. Their sessions, worktrees and branches stay, and you can write to them yourself.
2. If you installed from the HTTPS address, choose **Check for updates** in **Plugins**, apply any update under **Source** on the plugin’s page and go to step 5.
3. For a folder install, keep the old folder. Unpack the new version into another one.
4. On the old plugin’s page in Pi choose **Remove**, or run `pi-roam plugin remove "$PWD"` in the old folder. Then [install](#install) the new one.
5. [Check the switch](#check-the-switch) before you go on.

Worktrees, branches, drafts, records and the switch stay.

**From 0.4.0 to 0.5.0:** load every open Pi page anew after the upgrade. The [reviewer](worktrees/README.md#reviewer) stays off until you turn it on. [Metro](worktrees/README.md#metro) needs no setup: choose **+ → Metro** in a session. **Only for those who tried an unreleased build of 0.5.0:** its tables may differ, and the plugin may then block every session of that Pi. Try such builds only in a separate test Pi, and start the release with a new one.

## Go back

Follow the upgrade steps with the old folder and the Pi Roam version it needs. An older version may not know newer records. Check the forge before you send again.

**From 0.5.0 to 0.4.0:** let the reviews under way end, then turn the reviewer off: turning it off ends them at once, without a verdict. Version 0.4.0 works on with your worktrees, workers’ sessions, drafts and records.

- Sessions once made as reviewers are ordinary sessions there. Archive them, or remove them with their transcript.
- Checkouts named `review-…` in `<repository>.worktrees` stay, locked. Remove them in the Worktree pane of 0.5.0 before, which shows the newest 20 reviews, or by hand [as below](#remove).
- Reviews and findings stay in Pi’s store, unread. If you remove an orchestrator for good while 0.4.0 runs, they go once 0.5.0 runs again.
- Skipped checks look passed again: that is how 0.4.0 counts them.

## Remove

1. Wait for agents to finish. Turn off the orchestrator if you enabled it, then turn off the project switch in **Settings → Worktrees**.
2. While the plugin is still installed, use **Clean up worktrees…** for those you no longer need.
3. If you installed from the HTTPS address, choose **Remove** under **Source** on the plugin’s page in Pi. For a folder install, use the same button or run `pi-roam plugin remove "$PWD"` in its folder. Sessions stay in their folders, without the checks.

Branches stay. Remaining worktrees stay locked, and the plugin’s records stay in Pi’s store. To remove a worktree by hand, replace the paths in this example.

```sh
git -C /path/to/repository worktree list
git -C /path/to/worktree status --ignored          # ignored files are deleted with the worktree
git -C /path/to/worktree log --branches --not --remotes --oneline
git -C /path/to/repository worktree unlock /path/to/worktree
git -C /path/to/repository worktree remove /path/to/worktree
```

If Git refuses because of changes, commit or save them first. Do not use `--force`. The empty `<repository>.worktrees` folder stays. The session can’t run commands until you choose another folder for it in its location picker.
