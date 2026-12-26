# What was tested

Treefirst 0.4.0 on Pi Roam 1.12.0. A scripted model or forge is a stand-in that answers by rule. **No run used a real model and a real forge together.**

| Environment | What the run covered | Result |
| --- | --- | --- |
| macOS, Pi Roam server, real Git, SSH on loopback, scripted model and forge | Server tests | 310/310 |
| Linux, Pi Roam server | Server tests | 306 passed, 3 skipped, 1 failed. The failed SSH test passed on its own after we set a Git name and email address in the test’s temporary home directory. |
| macOS, Chromium, scripted server | Page tests | 105/105 |
| TypeScript, Biome and Pi Roam | Type, format and plugin checks | Passed |
| Separate copy of the desktop runtime, scripted model and forge | Command and in-app install, restart, switch off and on, removal, upgrade from 0.4.0-pilot.11 and rollback | Passed |
| Real github.com, private repository, scripted model | One push, one pull request, a newer local commit and a restart. The same request stayed open. Main and earlier requests were unchanged. | 24/24 |
| Real Forgejo 17.0.5, scripted model | Push, pull request, approval and request for changes from a second account, restart | 29/29 |
| Real GPT-6.3 Astra in Pi Roam, scripted forge | Blocked write, two workers at once, restart, follow-up, changes to the same file, project instructions followed, main unchanged | 29/29 |

The film uses a made-up repository, a scripted model and a scripted forge. The plugin and Git operations run locally.

**Known display issue** · At a window width of 1024 pixels the pane can truncate long labels, including a pull request title.

## Not tested on this version

- Installing Treefirst directly from this repository’s HTTPS address, in Pi or on the command line.
- Pi Roam after 1.12.0, an actual desktop app update, Windows, Safari or phones.
- A real local model, Gitea or a reply lost by a real forge.
- Public or organisation repositories, second-account reviews or completed checks on github.com.
- Very large repositories, submodules, LFS, sparse checkout or multi-day runs.

## Code review

Two AI models, GPT-6.3 Astra and Gemini 4 Neon, reviewed the code. No independent human audit has been verified.
