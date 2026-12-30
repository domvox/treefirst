# Treefirst release highlights

The [complete changelog](worktrees/CHANGELOG.md) is the canonical history, including earlier releases and changes before the fork.

## 0.6.0

- **Worker dependencies.** An orchestrator can opt in to an exact-commit ancestry check with `read({ key: "page", needs: ["api"] })`, including when the workers change different files.
- The answer distinguishes included, missing, uncommitted, empty and unknown. It checks the current grant and worktree identities and does not treat replacement commits or grafts as ancestry. An unsent dependency remains unknown.
- If Git shows the target worktree has strayed, the read withholds its answer and commit summary.

This is an advisory snapshot, not an integration test or merge approval. Existing reads without `needs` need no changes. Requires Pi Roam 1.12.0.

## 0.5.1

- Every session shows its chosen folder, including sessions without a worktree. Assigned sessions also show the recorded branch. The indicator follows changes to the chosen folder and distinguishes an empty location, a moved session and an unknown assignment.
- The indicator adapts to narrow displays and uses the active theme. The existing Worktree pane remains the place to verify the recorded worktree on disk.

Requires Pi Roam 1.12.0. No worktree, orchestration, review, or push-gate changes.

## 0.5.0

Requires Pi Roam 1.12.0.

- **[Metro](worktrees/README.md#metro)** is a read-only map of the project’s worktrees from local commits through pull requests, checks, review and merge. Yellow marks decisions waiting for you. Lines meet where branches changed the same file.
- The **[optional reviewer](worktrees/README.md#reviewer)** is off by default. On request, another model reviews one exact commit against the worker’s instructions. A new commit invalidates its approval. If progress stalls, Pi asks whether to continue. The provider receives code and instructions, and reviews may cost money. The model picker requires `pi.providers`.
- **Inbox questions** let agents ask for input even before they have a worktree. Answering grants no additional permissions.
- **Polish** joins English and German in the Worktree pane and Metro.
- The Worktree pane now groups **neutral and skipped checks** together and excludes both from the pass count.

To [upgrade from 0.4.0](INSTALL.md#upgrade), stop sessions and workers first. Reload every open Pi page afterward and [check the switch](INSTALL.md#check-the-switch). Existing worktrees, branches and drafts carry over. See the [rollback instructions](INSTALL.md#go-back) before going back.
