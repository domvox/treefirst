# Treefirst security

The plugin helps prevent accidental edits in the wrong checkout. **Worktrees are not a sandbox.**
A command can leave its starting folder and act with your operating system permissions.

## Reporting

On this repository’s GitHub page, open **Security → Report a vulnerability**. Include the plugin and Pi Roam versions, the operating system and steps to reproduce the issue in a test repository. Omit credentials, private code and personal data. Please keep vulnerability reports out of public issues.

## Limits

- **Shell commands can reach anything.** `bash` starts in the worktree, but a command may name any path, use the network, run `git push`, or call `gh` or `tea`, all without the plugin’s question.
- **Reading is not restricted.** Agents can read files outside the worktree, secrets included.
- **Worktrees share Git data** including branches, tags, the stash, configuration and remotes. Filters named by the repository (LFS, for example) still run. Turning hooks off is a setting a command can undo.
- **Ports, databases, caches and services are shared.** A session’s subagents share its worktree.
- **A reviewer’s shell is no sandbox either.** It can write, push, read secrets and use the network as you can. The plugin notices a committed file that was changed in its checkout, not a change undone in the same command, nor anything written elsewhere.
- **A reviewer’s approval is a model’s opinion, not a security check.** It reads code others wrote, which may try to sway it. A person who writes to the reviewer can sway it, too. So can everyone who writes to the worker: all it was told is its task, and is given to the reviewer. A duplicate of its session is not held as a reviewer is.
- **No limit on tokens or money.** The reviewer’s limit counts reviews. Workers have none.
- **Other tools.** While a worktree is required, the plugin blocks agents from using MCP tools, typing in terminals or running unrecognized tools, even inside their own worktree.
- **Questions from agents.** An agent may ask people of its session a question, with or without a worktree, and can put any text in it. It is the agent’s word: check what it claims, and put no passwords in an answer. Asking for rights stays blocked.
- **Outside the checks.** The plugin does not check your own terminal, the Files pane or MCP servers started outside a tool call. Another plugin’s hook may change a call after this one looked at it.
- **A plugin that is off or removed guards nothing.** “Disable here” on the switch instead blocks `bash`, `write`, `edit` and whatever else may change something. Reading, drafts, questions to people and calls to subagents and workers still run, and those subagents and workers are held to the same rule.
- **Pi Roam updates itself.** If the plugin can’t be loaded on the new version, Pi starts without it. [Check the switch](INSTALL.md#after-pi-roam-updates) after every update.
- **Races remain** between a check and a write, removal or change in permissions. An ignored file written at the moment of removal is deleted.
- **The pane shows the last status it read.** It reads again when the session’s agents stop, or when you return to the window after a minute or more. Use **Refresh** for other changes, including those in another session.
- **Metro shows, it does not judge.** “Approved, checks passed” is what the forge said of that commit at the last reading. Look at the pull request before you merge. While someone has Metro open, the plugin asks git and the forge by itself, on the sessions’ machines and with their sign-ins.
- **If the forge cannot say whether a pull request exists**, the pane blocks sending. A draft can stay visible with its send action disabled.
- **If the reply to a pull request is lost**, check the forge directly, and leave the question open if you are unsure. The server blocks a second opening until the first is settled. After two minutes, a mistaken **There is none** while the forge still hides the request can allow a later, separately confirmed send to ask for a duplicate.

## Less common cases

- **If the machine drops right after a pull request was opened**, the answer waits for each save of that draft still on its way, up to about 30 seconds each. The pull request is opened once.
- **Drafts.** What you type is saved when you press **Review and send…**. Before that a reload loses it, also while sending is blocked. If you edit one draft in two windows, the one saved last stays. Keep a copy of a long text. A draft whose save fails after a discard and a return to the pane can be lost, and an agent’s slow proposal can appear after a discard.
- **“Go on later”** does not compare files git ignores.
- **After a crash**, commands already started may still run and commit. Stop them before you go on.
- **Disks.** On Linux, a copy of a repository under an unmounted disk’s folder is taken for the repository.
- **SSH.** Where your SSH configuration redirects a host name is not checked.
- Windows hosts are not supported.

## From the session to the forge

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/architecture-dark.svg">
  <img src="images/architecture-light.svg" alt="The plugin checks the worktree before an edit. You confirm the push and pull request. The pane reads checks and reviews from the forge.">
</picture>

## Data and network

- The plugin keeps no token. `gh` and `tea` use their own sign-ins on the session’s machine.
- It talks to the git remote (fetch, and push after confirmation) and, for pull requests, to the forge.
- **With a reviewer on**, Pi also stores the reviewer’s findings until the orchestrator’s session is removed, and while a review is under way all it was given: what the worker was told, and the project’s rules. If it is removed while the plugin is off or back at 0.4.0, which does not know these records, they stay until this version runs again and drops them as it starts. The reviewer’s own session keeps its transcript, with all it was assigned: remove that session, too. It is private to the person who turned the reviewer on (Admins above see it, as every private session), who has to be able to read the worker’s. **Its report is not**: whoever is let in on the orchestrator’s session can read it, and it may quote what people wrote in a private worker’s. The code, the task and everything a worker was told, by its orchestrator, by you or by other agents, and what those words mention with `@`, go to the provider of the reviewer’s model: a second one, if it is another than the workers’.
- Pi stores folder names, branches, drafts and notes. Keep passwords out of notes. **Go on later** stores a checksum of uncommitted changes, not copies of the files.
