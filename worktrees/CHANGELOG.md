## [0.6.0]

### Added

- An orchestrator’s `read` accepts optional `needs`, the keys of other workers. It reports whether the target worker’s exact commit contains the needed workers’ commits, including worktrees with disjoint files. It reports unknown when evidence is unavailable or changes during the read. Advisory only: no merges, blocks or tests.

### Fixed

- Withhold a worker’s answer and commit summary when Git shows its worktree is no longer the one assigned. Check worker scope and grant again, refresh rows after waiting, and do not count replacement objects or grafts as commit ancestry. Unsent dependencies report unknown.

## [0.5.1]

### Fixed

- Show the chosen folder in every session, including sessions without a worktree. For an assigned worktree, show the recorded branch as well.
- Follow location changes, distinguish an unknown or missing location, and show when the session moves outside the assigned worktree. The indicator is responsive, theme-aware and keyboard accessible.

The worktree pane still verifies the assignment against Git and disk. No changes to worktree creation, orchestration, reviews or push gates.

## [0.5.0]

Needs Pi Roam 1.12.0. What 0.4.0 stored stays and is read as before; going back to 0.4.0 works, with the limits named in
[`INSTALL.md`](../INSTALL.md#go-back).

### Added

- **Metro**, a map of a project that only shows: each session with a worktree of its own is a line from its copy over
  commits, pull request, checks and review to the merge. What waits for you stands above it. Open it with "+" in a
  session, or as a view of the project. It says "not known" where git or the forge don't say.
- **A reviewer**, off by default. A person picks a model and a number of reviews in the orchestrator's Worktree pane. When
  the orchestrator asks, a fresh, private session judges one exact commit of a worker against all the worker was told, in a
  checkout of its own. It stands above that checkout, so nothing in the commit instructs it. Problems go to the worker. An
  approval is a model's opinion of that commit and task alone, and sends or merges nothing. Where the reviewer did not get
  the whole task or all rules, nothing is approved: a person judges the rest.
- The gate holds a reviewer's session to reading, `bash` in its unchanged checkout, and handing its verdict in, whatever
  the switch says, for as long as that session exists and this version runs.
- The person who turned the reviewer on is asked in Pi's Inbox when the rounds make no progress. Metro shows that, too.
- **Questions.** Where a worktree is needed, agents may ask people of their session a question, see how it stands and take
  it back (`ask`, `requests` and `withdraw` of `pi__things__workspace`), with or without a worktree. Asking for rights
  (`ask_elevation`) or for a thing, and the rest of that namespace, stay blocked.
- The Worktree pane and Metro in Polish, beside English and German. "polski" appears in Pi's list of languages for it;
  Pi's own words stay English there.

### Changed

- With a reviewer on, Pi stores its findings, and what a worker was told goes to the provider of the reviewer's model, too.
- The plugin needs `pi.providers`, for the model picker.
- A page of 0.4.0 left open during the upgrade can't read the pull request part until it is loaded anew.

### Fixed

- Checks a forge skipped, or ended without a verdict (neutral), are no longer told as passed: the pane says how many were
  skipped, and marks nothing as passed when none passed. A record for going on later counts them as nothing.
- What is stored of a session goes also when it was removed for good while this plugin was off: once it runs again.

## [0.4.0]

Needs Pi Roam 1.12.0. The first release of this fork of `atlas.worktrees` 0.1.1 by Pepijn Senders (MIT), as
`domko.worktrees`. It reads nothing the original recorded and takes over none of its
worktrees.

### Added

- A gate on every tool call of a session's agents (subagents and code mode too): where the place switch is on, `bash`,
  `write` and `edit` run only in a worktree git says is the session's own, on the machine the call runs on; every other
  tool that may change something is blocked.
- Create and Attach in the Worktree pane, for a person with Configure. Each worktree is locked in git and names its
  session; none is taken over.
- An orchestrator, off by default: one session of a project starts up to 8 workers, each a session with a worktree of
  its own, and reads what they did. A task is sent only once the worker's own gate answers.
- Pull requests on GitHub and Forgejo in the pane: how the branch stands, checks, reviews and the commit they are of. A
  person sends a draft after a question that names commit, branch and place; nothing is forced or merged, and one that may
  have been opened is not asked for twice.
- Other open worktrees that change the same files in their commits.
- Go on later: how the worktree stood, with a note, as a text for a fresh context of the same session.
- Clean up worktrees…: a person removes one after a look at what goes, never forced. The branch stays.

### Changed

- git 2.33 or newer is needed.
- Runs on the public Pi Roam (`@earendil-works/pi-roam`), its dependencies pinned to npm.

### Removed

- The automatic worktree at a session's start: a plugin can't guarantee it (`README.md`, "No automatic mode").
- The agents' `checkout`, and Forget in the list of worktrees.

# Before the fork

What follows is of `atlas.worktrees`, by its author.

## [0.1.1]

### Fixed

- A connection to an SSH host that broke while git made a worktree left that worktree and its branch behind, in no list.
  They are now taken back, by the session itself when the host is back within about half a minute, else by the next
  worktree made in that repository. One that someone has worked in since is kept and listed.
- After such a break the session stayed in the project's folder. Its worktree is now made again.
- The time bounds on git were 1000 times too long, so a remote that hung held a session's first request for hours. A
  fetch now ends after 30 seconds, and the worktree starts at the local default branch.

## [0.1.0]

### Added

- A switch per place, off by default: each new session there gets a git worktree on a new branch, beside the project's
  repository, before its agent's first turn, and works there.
- Worktree pane and chip in a session: the branch, what it was made from and the folder, or why there is none; and a
  start on an existing branch or pull request.
- The list of worktrees made at a place, with their session and state on disk; Remove (never forced, never by itself)
  and Forget.
- Agent tools `atlas__worktrees__tools__info` and `__checkout`, each with its switch under Settings → Agent tools →
  Worktree tools.
- The store (tables `worktrees` and `starts`, version 1).
