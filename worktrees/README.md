# Worktrees

Agents of a project that needs isolation only change files in a git worktree made for their session. Without one, their commands and edits are blocked.

A fork of `atlas.worktrees` 0.1.1 by Pepijn Senders (MIT, see [`LICENSE`](LICENSE)), under its own plugin ID
`domko.worktrees`. This is the reference. To install, upgrade or remove it: [`INSTALL.md`](../INSTALL.md). Limits:
[`SECURITY.md`](../SECURITY.md). What was tested, and what was not: [`TESTED.md`](../TESTED.md).

## What it adds

- **A switch per place**, off by default: Settings → Worktrees at a project, **Override here**, "Agents need a worktree
  of their own". It applies at the place and below, to the sessions that are there already too.
- **The gate.** While the switch is on, each tool call of a session's agents is checked before it runs, on the machine
  it runs on: the main agent's, subagents', and each call a code mode script makes.
- **Worktree pane** (a side entry of a session, in the session's "+" menu): the session's worktree, or **Create
  worktree** and **Attach** for a person with Configure on the session's agents.
- **Location chip** in each session’s composer footer and in views with a session header. It shows the conversation’s
  chosen folder and the branch Treefirst assigned there. **No worktree** means there’s no Treefirst assignment in
  that folder. **Unknown** means Treefirst couldn’t read the assignment. Hover for the full path. The chip doesn’t
  check the running process’s working directory, the files on disk or the checked-out branch. Where a side panel is
  available, select the chip to open **Worktree** for the main conversation and check for problems.
- **One tool for agents**, `domko__worktrees__tools__info({})`: the repository, folder and branch it works in, and the
  session's worktree there.
- **An orchestrator**, off by default: one session of a project that a person lets start workers, each a session with
  its own worktree. See [Orchestrator](#orchestrator).
- **A reviewer**, off by default: when the orchestrator asks, a fresh session on another model judges one commit of a
  worker against its task. See [Reviewer](#reviewer).
- **Metro**, a map of all sessions of a project with a worktree: who works, what waits for you, how far each is. See
  [Metro](#metro).
- **Pull request** in the pane, on GitHub or Forgejo: how the branch stands, a draft an agent may write, and sending it
  after a person's yes. See [Pull request](#pull-request).
- **Other open worktrees** in the pane: which of them change files this one changes. See
  [Same files in two worktrees](#same-files-in-two-worktrees).
- **Go on later** in the pane: how the worktree stood, to go on from in the same session. See [Go on later](#go-on-later).
- **Clean up worktrees…** in the pane: a person removes one after a look at what goes. The branch stays. See
  [Removing a worktree](#removing-a-worktree).

## What the gate does

| Tool | Where the switch is on | In a reviewer's session, whatever the switch says |
|---|---|---|
| `read`, `codemode` | run | run; `read` takes a relative path from the checkout |
| `info`, the docs tools, the subagent tools, a terminal's `list`, `read` and `capture` | run | blocked |
| the orchestrator's `start`, `message`, `read` and `list` | run; the server refuses them without the role | blocked |
| `domko__worktrees__drafts__propose` | runs; it only writes a draft in Pi | blocked |
| `domko__worktrees__reviews__ask` | runs; the server refuses it without a reviewer | blocked |
| `domko__worktrees__reviews__submit` | runs; the server refuses it | runs; the server decides |
| `pi__things__workspace__ask`, `requests` and `withdraw`: ask people of the session a question, see how it stands, take it back | run | blocked |
| `bash` | runs only in the session's own verified worktree | runs only while its review is under way and its checkout is the very commit |
| `write`, `edit` | run only in the session's own verified worktree | blocked |
| everything else: opening or typing in terminals, MCP servers, asking for rights (`ask_elevation`) or for a thing (`request`), making, sharing or changing things, switching plugins, unknown tools | blocked | blocked |

A question needs no worktree. It waits in the Inbox of the people who may answer, and the answer goes back to the agent
that asked. An answer gives no rights and lifts no block. The agent writes the question, its choices and its reason, and
can put any text there: read it as the agent's word, not as Pi's or this plugin's. `requests` and `withdraw` reach what
this session's agents asked for, not other sessions'. `withdraw` also closes a request for rights or for a thing that the
session left open earlier. It only takes back: it approves nothing.

Verified means, asked of git at each call: the folder is there; it is a linked worktree, not the main checkout; it is
the one made for this very session, as git recorded when it made it, of the same repository; and it is on its own branch
(or in a rebase of it). Then `bash` compares its own `pwd` once more in its shell before anything of the command runs,
and `write` and `edit` get the file's full real path, which must lie in the worktree and not in `.git`, links followed.

Anything else blocks the call and says why: no worktree, another session's (a duplicate starts in the first one's
folder), a missing one, another branch, a lost SSH host, or a switch that can't be read (15 seconds are waited for it).
A session is never put back in the main checkout to go on.

**Disable here** on the switch does not turn the gate off: agents then can't read it, and every call that
needs it is blocked, `bash`, `write` and `edit` among them, each after waiting those 15 seconds. What the table's first
seven rows name still runs. To turn it off at a place, **Override here** and switch it off; while it is disabled
there, first take that back (the project's settings → **Disabled here** → **Enable**).

## Create and Attach

- **Create worktree** makes `<repository>.worktrees/<id>` beside the repository on the new branch `pi/<id>` (`<id>`: the
  last 8 characters of the session's id), from origin's default branch, fetched then (the local one when that fails; the
  pane says so), and moves the session there, at the same sub-folder.
- **Attach** does so for an existing branch, here or on origin, in `<repository>.worktrees/<branch>`. Not for the default
  branch, and not for one checked out elsewhere.

Asked again, they answer the worktree made before. After a make that failed they go on from what git finished, or
refuse with the folder to look at.

**Only beside the repository, on its disk.** `<repository>.worktrees` must be a plain folder on the disk the repository
and the folder above it are on, or not there yet. A link, another disk or anything else mounted there is refused, and so
is a repository that is itself where a disk is mounted: what is beside it is on the disk below. A repository or disk
that is gone is refused too, and a Linux machine that does not say what is mounted. There is no other place it falls back
to. It is looked at before anything is fetched, right before git runs, and again after. Git takes a path, not an open
folder, so someone who swaps the folder in the moment git starts can still make it write elsewhere: that is noticed
after, what git made is kept, and no session gets it, now or asked again, until a person took it away (below, "something
unfinished"). A make cut off before the last look is looked at when asked again. Worktrees made through a link by an
earlier version stay their sessions'.

On a Mac a disk is at `/Volumes/<name>`. While it is not connected, a folder of that name on the startup disk counts for
nothing here: no worktree is made in it and no agent works in it, whatever git says of it. On Linux a disk's place has no
such name, so a copy of the repository in an unmounted disk's folder would be taken for the repository.

**No `:` in the path.** Git reads that sign as the end of a folder's name in the bound that keeps it out of a repository
further up. A repository or worktree with one in its path is refused, and agents don't work there.

Git's hooks don't run, and nothing ignored (`.env`, installed dependencies) is
copied.

**One worktree, one session.** Git makes each worktree locked, and the lock's reason names the session's make
(`git worktree list --verbose` shows it). Only that record makes it the session's: one another session made, or a person by hand,
is never taken over, also not in the place of one that was removed. Whoever attaches a free branch has it.

**Nothing is removed, pushed or opened by itself**, and nothing is ever merged, forced or moved back here. A person can do
the first three in the pane, each after a question of its own.

## Pull request

For a person with Configure on the session's agents and Use of its machine, while the session stands in its worktree.

- **How it stands**, read when the pane opens, on Refresh, after sending, once the session's agents stop working and when
  you come back to the page after a minute or more, with the time: the branch's pull request, its
  state, its checks as one line, the last commit, whether origin has it, and what is not committed. What can't be read
  is "not known" with the reason, never "no pull request", and nothing is offered to be sent until it is. Checks count as passed only when the pull request is at the
  last commit here and nothing is uncommitted; else the row says what they are not of. The row opens the forge's page;
  merging is there.
- **Reviews**: what each account last said, and of which commit. **Approved** is only an approval by another account than
  the one that opened it, of the very commit the worktree and the pull request are at, with nothing uncommitted and no
  request for changes left, while the pull request is open. Any new commit or change makes it **Out of date**, and so does
  Forgejo's own word, or its silence, on whether it is stale. Where the forge does not name the reviewer or who opened it,
  it is no approval. A forge names accounts: whether a person or an agent used one, or how independent it is, is not known. On Forgejo the commit is the one the reviewer's program named.
- What an agent writes of its tests in a draft is its word. Only the forge's checks are shown as checks.
- **A draft**: title, description, branch to go into. An agent may write one with
  `domko__worktrees__drafts__propose({ title, body, base? })`; it never replaces a person's. A switch in Settings →
  Worktrees takes the tool away. Nothing leaves Pi by drafting. What a person types is saved by **Review
  and send…**; until then it is in that page only, and a reload loses it. Of two pages, the one saved last stays.
- **Review and send…** reads everything again and shows the title, the whole description, the host (with an unusual
  port), repository and whether it is public, the branches, the commit and how much it holds. A yes counts for exactly
  that; when any of it changed meanwhile, the draft too, nothing is sent. Then that one commit is pushed to the branch,
  **never forced**, and the pull request opened, unless someone opened one meanwhile. Is there an open one already, new
  commits are only pushed to it; its title and text stay, and so does a draft here.
- **"Open" is said only** when the forge names this repository, branch, commit and base. Else, or when an answer got
  lost, it is "not known": look first. The draft stays then. After a lost answer one counts as this one only when its title
  and description are the confirmed ones, too. An open one that Forgejo names two branches for is not known. A push counts as refused only when git says so for the
  branch; one that timed out may still arrive.
- **Asked for once.** Right before the forge is asked to open one, Pi writes that down, for that repository and branch. Until
  the forge shows it, nothing else is opened from the branch: not from a kept draft or an agent's, not on another page or
  in another session, not after a restart. The pane says which one it waits for, or that it isn't known whether it was
  opened. When the forge's list is behind, it is asked for by its number. Nothing is tried again by itself,
  and what you confirmed is good for one asking: another one needs a new look and a new yes, whatever became of the first.
- **It is not there…** is the way out when nobody will ever know: look on the forge, and confirm that there is none. The
  forge is asked once more; only when it shows none either, and two minutes after the opening at the earliest, one can be
  opened again. That sends nothing. An earlier version of the plugin doesn't know of these records.
- **The rights** (Configure, and Use of the machine) are asked for again right before the push and right before the opening.

It asks GitHub through `gh api` and Forgejo or Gitea through `tea api`, on the session's machine, with the sign-in they
have there. `gh pr create` is never run (it may push, with `--dry-run` too). The plugin reads, asks for and keeps no token.
Without the command or a sign-in the pane says so. github.com only; other GitHub hosts, GitLab and pull requests from forks
are not supported. Origin has to be read from and sent to at one address: the same host, repository and port. Read over https
and sent over ssh, both must have their usual ports. An address without a port is taken at its word: where ssh's own
configuration leads instead isn't looked at.

Over ssh, `tea`'s sign-in has to name the very host and port git asks: `ssh_host` in its `config.yml`, `host:2222`, or
`host` for port 22. When the page has a port of its own (`http://host:3000`), `tea logins add` writes that one there, and
`tea` also names it when `ssh_host` is missing. It says nothing of the ssh server, so such a sign-in is not taken until
`ssh_host` is set right by hand, for port 22 too.

## Removing a worktree

**Clean up worktrees…** lists the repository's worktrees made here, each with its session. **Remove…** looks first. It
refuses, with every reason at once, while

- it is not surely the one made here, its folder is a link or can't be found (a disk not connected: git's entry, its claim and
  the branch stay),
- a session or a program works in it, or the open session it belongs to is not the person's to configure (an archived one's is anybody's who may do this),
- anything is not committed, a rebase or merge is under way, git was told to overlook a changed file, or it has submodules,
- a commit is not on origin's default branch, as origin names it now, nor merged by a pull request at that very commit,
- a commit is known to nothing but this worktree: its log of HEAD (up to 2000 entries), its own refs, `ORIG_HEAD` (one
  that can't be read counts as "can't be told"),
- or any of this can't be told, also because origin doesn't answer.

Else a question shows the folder, where the commits are merged, and the **names of files git ignores** there (`.env`,
builds), 50 at most, and before them every file of instructions for agents (`CLAUDE.local.md`, `AGENTS.md` and the like,
also in a folder ignored as a whole; those in `node_modules` are not picked out). They go for good, so they have a tick of
their own; without it nothing is removed.

After the yes everything is looked at again, origin too. Then the lock is taken off and this machine looked at once more:
who works there, the person's rights, the place, the claim, HEAD, and the files last. Then git removes the folder, **never
forced**. The branch stays with every commit. If it can't be told how that ended, the pane says so, also when git refused
but a folder it ignores as a whole was there: whether every file in it still is, isn't known.

**A removal cut off** (a connection lost, git killed or out of time, Pi stopped) may leave a git that goes on deleting, and
no lock stops one that is past its own look for it. So the worktree stays without its lock: no agent works in it, and
nothing here removes it, makes it again or gives it back, also with every file there and after a restart. The list shows
it, and how many committed files are missing now. Only when git never started, or refused by itself, is it locked again at
once. A person finishes it, in a terminal on its machine; its branch has every commit:

1. Make sure no git is at it any more: `ps ax | grep "worktree remove"` shows none for this path. In doubt restart the
   machine first. One that goes on would delete in the new worktree, too, which is made in the same place.
2. In the repository's main folder, with the path the pane shows (`mv` only if the folder is still there):

   ```sh
   mv ../shop.worktrees/1a2b3c4d ../1a2b3c4d.old
   git worktree remove ../shop.worktrees/1a2b3c4d
   ```

3. Press Refresh: it is off the list. Create in its session makes it again on its branch. Take what you still need from the
   folder moved away, files git ignores say; those already deleted don't come back.

The session is not moved: its agents are blocked until a person presses Create (same branch) or Attach.

**What it can't prevent.** Between the last look and git's own start other programs run on: git refuses changed and new
files itself, but an **ignored** file written in that moment goes with the folder. Nor can a removal be made one step
with what programs outside Pi do to the repository. Not seen: a program that has a file there open but stands elsewhere,
and programs of other users of the machine.

## Orchestrator

Manual Create and Attach stay the default. For one session of a project a person may turn on **"This session may start
workers"** in its Worktree pane. Its main agent can then, without a click per worker:

| `domko__worktrees__workers__…` | |
|---|---|
| `start({ key, name, task })` | makes a session in the project, its worktree and branch, and then sends it the task |
| `message({ key, message })` | sends that worker more words |
| `read({ key, waitSeconds?, needs? })` | its state, newest answer, uncommitted files, newest commits, and what is wrong with its worktree; with `needs`, whether its commit contains those of the workers named |
| `list({})` | its workers, and why the session is no orchestrator if it is none |

A `read` waits at most 120 seconds; ask again for longer tasks, and read the answer once more after the worker is idle.

There is no tool to stop, merge, push, archive or delete: a person does that. The server stops only its own
[reviewers](#reviewer), when their review is over early.

**Who may turn it on:** a person with Configure on the session and Use of its machine who may make sessions in the
project. The project's Worktrees switch must be on and the session must stand in a repository. A project has one
orchestrator, and a worker can't be one.

**What it stands on is read again** when a call arrives, after each wait, and last before anything is sent or answered:
the person's three rights, the switch, the project, the machine and the repository. Git is asked each time which
repository the session's folder is in, also when the folder is the same. Without a right or the switch, or while git
can't say, every call is refused until that is back. A session that leaves the project, the machine or the repository,
or whose folder became another repository, loses the role for good. The pane says who turned it on, and why it does nothing now.

**Each turning on is a new role**, also by the same person. Workers belong to the one they were started under: turned
off and on again, the session reaches none of the earlier ones, and their keys stay taken. They still count to the 8.

**Turning it off** holds at once, wins over someone turning it on at that moment, and once it answered no task or message
goes out any more. A `read` that is waiting is refused.

**The order of a start.** The session is made at the main checkout, where the gate blocks its changes. It gets its
worktree by the same code as Create. Then the worker's own process must say that its gate holds it to that very
worktree. Only then the task is sent. If a step fails, the worker has no task and stays blocked.

- **Asked again with the same key**, `start` answers the same worker or goes on from where it failed. The task is sent
  once, also when the server stopped between the sending and the note of it. The same key with another task is refused.
- **Stopping the orchestrator** stops its starts too: those in the queue make nothing, and the one under way ends the
  step it is in and sends no task, also when the stop comes right before the sending. Nothing made is removed; the same key goes on from there.
- **A start cut off while the session was being made** can't tell whether there is one, so that key stays refused. Use a
  new key; an empty, blocked session may be left to archive.
- **The same instructions, or no start.** Pi Roam gives a session the instruction files of the folders it stands in. It
  tells no plugin which ones, so `start` compares them itself and copies nothing. It refuses, with the file's name and
  never its text, while the orchestrator's folder or the main checkout has an `AGENTS.md`, `AGENTS.override.md` or
  `CLAUDE.md` that is not in git, or not as on origin's default branch; one below the repository's top folder, where
  workers don't start; one above the orchestrator's own worktree that is not above the repository too, or the other way
  round, also for a worktree an earlier version made elsewhere through a link; one that is there and can't be read; or a
  `CLAUDE.local.md`, there, in a folder above or beside the worktrees, which Pi Roam reads in no session. A worker a
  person moved below its worktree's top before it got its task gets none until it is back. What git or its filters print
  is not repeated to agents.
  **What reaches both:** the project's **Instructions** in Pi (Settings of the project, New here), a file in a folder above the
  repository, and a committed and pushed file at its top. Put the text in one of them, remove the file, and start again
  with the same key. Refused only once its worktree was there (the file changed meanwhile, or git was told to ignore the
  change), a task needs a new key if that worktree can't match any more.
  Instructions given to the orchestrator's session alone stay its own. After the task is sent nothing is compared again.
- **At most 8 workers** that are not archived. Archive those that are done.
- Workers start at the repository's top folder, with the project's session model, else the orchestrator's.
- Only the session that started a worker reaches it, by its key. No call takes a session's id. A subagent has none of
  these tools.
- **A worker a person moved** (out of the project or its worktree) or archived, or whose worktree they replaced with
  another, is theirs: the orchestrator is told "gone" and gets none of its answers or commits. While git does not have
  the worktree as it was made (missing, on another branch, the machine not reached), `read` says so and leaves the
  answer out.

What to know before turning it on:

- Workers are made **in the name of the person who turned it on**, and use the model **at that person's cost. 8 at once
  is no spending limit**: there is none here.
- Whoever may write to the orchestrator can have it start workers and, through it, read their answers, also those to a
  person who wrote to a worker. Everyone let in on the orchestrator's session sees its workers' names, branches and
  folders in the pane.
- Turning it off does not stop workers under way; stop them in their sessions.
- The checks read Pi Roam's own records one after the other; it offers no way to hold them still. A right taken away in
  the moment between the last look and the sending may still let one message out, or one answer in. Only turning the role
  off waits for a message on its way.
- Two workers' branches may change the same files. A worker's Worktree pane says so when a person opens it ("Other open
  worktrees"); no agent is told, and nothing is stopped or merged.
- Work in different files can depend on each other all the same, and nothing here guesses that. The orchestrator can name
  it: `read({ key: "page", needs: ["api"] })` says whether the commit of `page` contains the very commit `api` is at now.
  A new commit of `api`, or a rebase, makes that "missing" again. It is advice: it blocks and merges nothing, is not
  stored, and only tests of the commit that has both say whether they work together. Without a known default branch of
  origin the answer is "notKnown", and so it is for a worker that did not get its task, whatever is committed there.
  Parents that `git replace` or a graft gives a commit don't count.
- The worktrees are read one after the other and looked at again before the answer; nothing holds them still. One that
  changed meanwhile is "notKnown": the needed one alone, or all when `page` or origin's default branch moved. A change
  after that last look is not seen, so read again right before a decision.
- **"included" is no test result and no leave to merge.** Each worker's own tests can pass, and git can merge both without
  a conflict, while the two together fail. Before a person decides, have the project's whole acceptance tests run on the
  exact combined candidate: a disposable checkout of the current base with every needed branch merged in, nothing
  uncommitted. Note the full commit ids of the base, of each branch and of the candidate beside the result. Right before
  the decision read them all again, the base from the remote: if one is another, the result is out of date, and the tests
  run anew. The plugin does not run, store or check any of this. A worker's "tests pass" and the checks in a reviewer's
  report are what a model says it ran, and a forge's checks are of one pushed commit, without the base they ran against.

## Reviewer

Off until a person turns it on in the orchestrator's Worktree pane, with a model and a number of reviews. A reviewer is a
session of its own, in the name and at the cost of that person, with a checkout of exactly one commit
(`<repository>.worktrees/review-<id>`, on no branch).

**The orchestrator has to ask**, with `domko__worktrees__reviews__ask({ key, waitSeconds? })`. Nothing is reviewed by
itself. A worker nobody asked about shows "Not reviewed".

1. The worker has to be idle, with everything committed. The reviewer gets all the worker was told, the
   earlier problems and the project's rules as they were before the change; never what the worker answered.
2. It approves, or names problems, each with a file, a line and how it was shown. Only defects, broken rules and missing
   proof block; advice doesn't. It can't approve with a check it calls failed, unless it says why that does not concern
   this commit. Its report shows both: judge the reason yourself.
3. The worker gets the problems word for word, as reports and not as orders. The next `ask` reviews its new commit.

**In the pane**, which is in English, German and Polish, what waits for a person stands at the very top and leads to its
worker. A report's words stand on a ground of their own, along one line, under "Nothing here checked them".

**What an approval is.** A model's opinion of one commit and one task, **no security check**. Another commit, a file not
committed or another message to the worker makes it "Approval out of date", whoever sent it, also while the reviewer is off. It sends, merges and opens nothing, and no
verdict keeps a person from sending. It is not the forge's review, which the pull request shows.

**When the reviewer did not get everything**, its problems still go to the worker, but it approves nothing: the review is
`incomplete`, "Judge the rest yourself", with why. A person has to judge what it did not see. That is so when

- something the worker was told is no text, such as a picture; or it is what people in its session said to each other, which
  has their names; or an answer to a question that can't be found,
- all it was told after its task is longer than 200,000 characters: the oldest is left out,
- the project's rules at the base are longer than 60,000 characters: the end is left out,
- the project has rules there that can't be read for certain from the base commit alone: a link that leads out of the
  repository, to nothing or in a circle, a file a git filter makes (Git LFS, git-crypt), a file or a list of names at the
  top of the repository larger than about 1 MB. A link within the repository is followed.

**Which rules it gets:** the one file Pi gives a worker at the top of the repository (`AGENTS.md`, `CLAUDE.md` and so on).
A file of that kind in a folder below reaches neither the worker nor the reviewer by itself, nor do the repository's skills
and prompt templates. Name them in the task if they matter.

**What the worker was told is its task**, whoever said it: its orchestrator, you in its session, your answer to a question
that it or a subagent of it asked, or an agent of another session. A review is given every such word in the order it came,
from the worker's own conversations, also from before the reviewer was on or while another version of this plugin ran. Each
says whether it is the orchestrator's, a person's or an agent's; who that is, it does not say. A word more ends an approval,
and the next review counts it. If the conversations can't be read, no approval counts and no review starts. A look at the
pane wakes each worker with an approval for that. While a message is still on its way to a worker, no review of it starts.

**A mention brings its content along.** What you mention with `@` in a worker's session, a file or another session, reaches
the worker with its text and names, and so the reviewer and its provider.

**Change the reviewer in the pane, not in its own session.** Another model or another folder given to that session in the
middle of a review makes the review void for good, also if you change it back. Another model picked in the pane counts from the next review on; one that has
begun and has not got its assignment is void, and nothing goes to the model before.

**No reviews with a sparse checkout.** Where the main checkout leaves files out, a commit can't be laid out whole: turning the
reviewer on is refused, and so is each `ask`, before a review is counted. Files whose line ends don't match
`.gitattributes` look changed to git from the start: such a review ends as "not held", and does count.

**When it stops and asks you.** After two rounds in a row without fewer open problems, five rounds, two reviews without a
verdict, or when the worker ended with the same files as were reviewed, the person who turned it on gets a question in Pi's Inbox. A
yes gives one more try; no, or declining, ends the reviews of that worker. Afterwards tell the orchestrator to go on: the
answer wakes nobody. An answer is good for the reviewer it was asked for: turned on anew, or by another person, it is
another one, whose person is asked anew. **When a question lapses:** that the worker
changed nothing is no question any more once it changed files and the orchestrator asked again. A limit is: after two
rounds without progress, five rounds or two reviews without a verdict the question stands until you answer, whatever the
worker does. Each says so itself. Any of them needs no answer once the worker was archived or the reviewer turned off, and
an answer then changes nothing. Pi lets no plugin take a question out of the Inbox: it goes when you answer it, or after 7 days. Turning it on takes it over from another person, whose reviews under way end.

**Limits:** 10 reviews at first, 40 at most, each counted as it starts, also one that fails; two at once; 60 minutes
each, looked at when the orchestrator asks about any worker or somebody opens the pane. A review whose worker was archived,
removed or moved ends then, too. **Tokens and money are not limited**, neither of the reviews nor of the workers' fixes.
The model has to be another than the worker's; the pane shows it beside the one new workers start with.

**What is stored:** each review's findings, in Pi's store, and while it is under way all it was given, the project's rules
among it. They go when the orchestrator's session is removed for good; if that happens while this plugin is off or back at
0.4.0, as soon as it runs again. **The reviewer's own session keeps** its transcript, with all it
was assigned, until you remove that session. The code, the task and everything the worker was told, **what you wrote to it
too**, go to the **second model's provider**.

**Who may read what.** The reviewer's session is private from the start: only the person who turned the reviewer on is let
in, beside Admins of the project and above, who see every private session. It has all the worker was told. They have to be able to read the worker's session, too, or no review of it starts.
A report and its row are for everyone let in on the orchestrator's or the worker's session. **A report may quote what
people wrote to a worker**, also in a session that is closed to those who read the orchestrator's.

**The commit gives the reviewer no instructions through Pi.** Its session stands above the checkout, so no `AGENTS.md`, skill,
prompt template or `.pi/mcp.json` of the commit is loaded, and no review starts while such a file lies in
`<repository>.worktrees`. A commit that changes such files says so beside its verdict.

**Its shell is no sandbox.** It may run tests, and so anything else you could. `git` is asked before each command and at the
end whether the checkout is still the commit; with a committed file changed the review is void. A change made and undone in
one command, or anything written elsewhere, is not noticed.

A session once made as a reviewer stays one: when its review is over it can only read, also after its orchestrator was
removed. A duplicate a person makes of it is an ordinary session, and so is the reviewer's own while this plugin is off or
back at 0.4.0. **Remove checkout** under a finished review takes its folder away, never forced: git refuses with new or changed
files. The files git ignores go with it.

Turning the reviewer or the orchestrator off ends its reviews at once, and a verdict handed in later is not taken.

Also to know:

- **Asked at the next look.** The pane may say that a question is in an Inbox before it is there: it is raised as the
  orchestrator asks again. Tell it to go on.
- **"Whether this session is a reviewer … can't be told now"**, in every session and again after a restart of Pi: this
  plugin's store does not open, and its gate lets no agent's tool run. Turn the plugin off to go on. Then nothing holds
  agents to their worktrees, nor a reviewer to reading.
- **While Pi's server can't be reached**, a reviewer's next request waits, and tries again each second until you stop it.
  So does any conversation that quotes the reviewer's assignment, as long as nobody can say that it is none.
- **An incomplete review stays at the top of the pane** until the worker commits, gets a message or is archived, also after
  you judged the rest yourself. Metro drops it once the pull request is approved on the forge or merged.

## Metro

A map of one project, for a person to look at. **+ → Metro** opens it beside a session, and the project has it as a view of
its own. Each session right in the project that has a worktree of its own is a line with six stations: its copy, commits,
pull request, checks, review and merge. An orchestrator's workers are there from their start.

- **What waits for you** stands above the map: a question or request of an agent, the [Reviewer](#reviewer)'s question
  whether it goes on with a worker, a review of its that is incomplete, an approved pull request whose checks passed, a
  draft to send, commits to push, an agent that stopped with an error, a worktree to repair. A question or request without
  a line, as an orchestrator's own, is counted there and is in your Inbox. "Nothing waits" is said only when none is open
  and that is known of every line.
- **It only shows.** Metro sends, merges, fetches and changes nothing. A line leads to its session, a pull request to the
  forge.
- **It says what it knows.** "Not yet", "not known", "out of date" and "failed" each have a sign of their own. An approval
  and checks count for the very commit in the worktree, with nothing uncommitted. Skipped checks are never told as passed.
  "Approved, tests passed" is not "can be merged": conflicts and the forge's own rules are not read.
- **Two lines meet** where their commits change the same files, by name alone.
- **For whom:** a person sees the sessions Pi shows them. What git and the forge say of one is for those with Configure on
  its agents and Use on its machine.
- **Movement** is one small pulse for each agent at work and a short moment when something changed. It rests while hidden,
  and with reduced motion.

What to know:

- It is as old as its last reading, which it names. While somebody looks, git is read again after 10 minutes, 2 while an
  agent works, and the forge after 5, 15 without an open pull request; both also once an agent stopped. A pull request that
  merged the very commit that is there is asked about again only on **Refresh** or when something else is there.
- **Refresh** reads again what is older than 5 seconds, of the forge 15: pressed twice in a row it may show the same.
  Metro never fetches: origin's default branch is as your last fetch left it.
- What an agent or a reviewer wrote is shown letter for letter on a ground of its own, without only what nobody sees or what
  turns the direction of writing. Above the map it is cut to one line's worth; the details have all of it.
- With several pull requests of one branch it says so, and nothing of any of them. It reads the first 50 of a list, so
  another one beyond that may stay unseen.
- Checks that ended without a verdict (neutral) are told as skipped. Two looks compare numbers: other checks with the same
  numbers look the same.
- A request placed at the project by an agent whose session you can't see is in your Inbox alone: Metro says nothing of it.
- At most 16 lines are shown, those that ask first. The rest is counted, and counts as not known.
- What it remembers of pull requests is lost at a restart, and after 30 minutes without anyone looking.
- Of this plugin's own [Reviewer](#reviewer) the map has only what waits for you: its question, while a decision is still
  needed, and an incomplete review of the commit that is there, until that is approved on the forge or merged. That a worker
  was told something since is seen in the pane alone. That all its
  reviews are used up, or that its model can't be used, waits in the orchestrator's Worktree pane alone, at a worker whose
  last review left something open: "Nothing waits" on the map says nothing of these two. Its verdicts are in that pane, too: the map's review station is the forge's.
- A question of the Reviewer that needs no decision any more counts, while Pi still has it in your Inbox, as one without a
  line.
- While it reads, "Go on later" may ask you to try again.

## Same files in two worktrees

The pane compares the session's worktree with those of the other open sessions of the repository, as it opens, at
**Refresh**, once its agents stop working and when you come back to the page after a while; nothing watches the others. What a worktree changes is what its branch changed since it left origin's default branch, as
this repository knows it. **Only committed changes are compared**: files not committed, here or there, are not looked at.

- **Same files**: both change them. That is a possible overlap, by path alone: whether git could merge both, or whether
  both work together, is not checked. Files with the same content in both are left out.
- **Not compared, so not known**: a worktree that is not as it was made, a clone that lacks the objects needed, or no
  answer; also one that got another commit or branch while this was read. One removed or replaced meanwhile counts
  nowhere. Beyond the 12 newest worktrees none is compared: up to 12 more are named, the rest counted.
- A file whose name differs only in case is not matched.

It is for a person with Configure on the session's agents and Use on the machine, and tells only of sessions where they
have both, asked before each is read and again before the answer. Of the others they hear only how many there are. git
compares the trees of fixed commits: it opens no file of a worktree, so no filter runs, and nothing is written, also no
temporary file. No remote may be asked; for an object a partial clone lacks, git before 2.44 starts its own `git fetch`,
which is then refused every way out. The pane's other parts still ask `git status`, which may run a filter the repository
names. Agents get no tool for this, and nothing is stopped, merged or sent.

## Go on later

A person records how the session's worktree stands: its commit, how many files are not committed, its open pull request
and what the forge's checks said of that commit then, and a note of their own. One record per worktree, on this Pi, for
whoever has Configure on the session's agents and Use on the machine. It goes when a person deletes it, after a question,
or removes the worktree or the session.

- It is **Unchanged** only while the commit is the same, and the files not committed are, with what they hold and how they
  are staged. Of these only a checksum is kept, on this Pi. Files git ignores are not compared. Where a link, a repository
  inside or more than 2000 files are not committed, it can't be told, and nothing is recorded: commit them first.
- It is written over or deleted only by one who saw it: when somebody recorded it anew meanwhile, nothing is changed and
  the newer one is shown.
- When a look fails, the record stays, and nothing is said of how
  the worktree stands now. Of a worktree that is not as it was made it can only be read or deleted.
- **Go on…** shows the whole text, and copies it after a yes, once all of it was asked again: if anything changed by
  then, or somebody is at work, nothing is copied. Paste it in this session, for example after its agent was
  asked to hand off to a fresh context. Nothing is sent from here.
- Neither is done while anybody is seen at work in the worktree: this session's agents, another session, a program that
  stands in the folder, a rebase, merge or git command not finished, or Pi at work on a worktree of the repository. A git
  command of the pane itself, still reading, counts too: try again then. That is seen at one moment, and locks nothing.
- The worktree stays this session's. There is no way here to give it to another session, model or provider.
- In the record are no names or contents of files, no conversation, folder or address. The note is kept and copied as it was
  written: nothing looks for passwords in it. Another model in the same session may get to read the conversation.

## No automatic mode for every session

A worktree at each session's start, with the promise that agents never touch the main checkout, needs a gate that is
always there. A plugin's is not: an owner may switch the plugin off, and then the same calls run in the main checkout
(`test/gone.test.ts` shows it). So this fork makes nothing by itself outside an orchestrator's
`start`, and that sends no task to a worker whose gate does not answer. Switched off later, the plugin holds no worker
either. Pi Roam's device policy (an admin's
`pi.json`: on macOS in `/Library/Application Support/Pi/`, on Linux in `/etc/pi/`) can require a plugin from an admin's
source, which then can't be switched off; that was not tried here.

## What this does not protect from

It is a guard against mistakes, **no security sandbox**, and no protection from an agent that means harm.

- **A command may name any path.** `cd ../../shop && …`, an absolute path, or a script that writes elsewhere runs as
  before. `write` and `edit` are held to the worktree; a shell is not.
- **Git is shared.** All worktrees of a repository share its branches, tags, stash, configuration and remotes. A command
  may move another branch, push, or remove a worktree. The repository's hooks are off by a setting a command can undo;
  its filters (LFS, `core.fsmonitor` in an agent's own command) still run.
- **Everything outside files is shared**: ports, databases, caches, development servers. Two sessions that start the same
  server collide.
- **A session's subagents share its worktree** and can overwrite each other.
- **People and other plugins.** A person's own terminal, the Files pane and MCP servers started outside a tool call are
  not checked. Another plugin's hook may change a call's arguments after this one looked.
- **An agent that switches branch stops itself.** After `git switch` or `git checkout --detach` in its worktree every
  further command is blocked until a person puts the branch back.
- **A moment stays** between the check and a `write` or `edit`, in which someone may move folders or links.
- Windows hosts are not supported.

## Requirements

Pi Roam 1.12.0; git 2.33 or newer and a POSIX shell on each machine sessions work on. For pull requests, there too: `gh`
signed in to github.com, or `tea` signed in once to the Forgejo or Gitea host. To remove worktrees on macOS: `lsof`, which
is part of it. Don't run it beside
`atlas.worktrees`, whose automatic start moves sessions.

## Install, upgrade, go back, remove

See [`INSTALL.md`](../INSTALL.md). Pi Roam runs the plugin from its folder: keep it, and don't work in it.

- To stop an orchestrator, turn its switch off in its Worktree pane. To stop the gate at a place, switch it off there. Both
  hold from the next call.
- **While the plugin is off or removed nothing holds the agents.** Sessions stay in the folder they have. The plugin's rows
  stay in Pi's store and are found again after an install.
- To go through worktrees by hand, without the pane's checks:

```sh
git -C <repository> worktree list
git -C <worktree> status --ignored
git -C <worktree> log --branches --not --remotes --oneline
git -C <repository> worktree unlock <worktree>   # from here on the session no longer has it
git -C <repository> worktree remove <worktree>   # refuses one with changes; ignored files go with it
```

A session goes back to another folder in its own location picker.

### By hand when Create refuses

- **gone:** the folder is missing. Moved: put it back. Deleted: `git -C <repository> worktree unlock <folder>`, then
  `git -C <repository> worktree prune`, and create or attach again: the branch and what was committed on it are there.
- **not as it was made:** on another branch: check its own out again. Unlocked, or made by hand: remove it as above, and
  create or attach again.
- **not as it was made: it works in … now:** git finds another repository there than the worktree was made for: its `.git` is
  gone and the folder is inside that one, or the repository was moved, or a person cloned another one into it. Nothing is
  made in that one. If a removal was cut off, finish it as above; else move the session to a folder of the right repository.
- **something unfinished:** look into the folder it names, save what you need, then unlock it, remove it and create again.
- **branch or folder there already:** it is not this session's; rename or keep it, and attach another branch.
  A repository in brackets has the folder: both repositories' `.worktrees` are links to one, and its git still has a
  worktree there. Give each its own folder, or remove that worktree as above.
- **the disk is not connected:** connect it, then Refresh. If it now has another name, such as `/Volumes/<name> 1`, a plain
  folder has its place: look into that folder, move it away, and connect the disk again.
- **a `:` in its path:** rename the folder that has it, then run `git worktree repair` in the repository.
- **not a plain folder beside the repository:** remove the link, or move the repository so that it and the folder above
  it are on one disk. Look into what is at the link's end first: worktrees made there before still work.

## Develop

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run test:page
```

The tests make repositories in the temporary folder, start Pi Roam's real server in the test's process with a model the
test drives, and for SSH this machine's `sshd` on a loopback port with keys and a home of their own. Pi Roam refuses a
temporary folder on a volume without file owners; set `TMPDIR` to one with them.
