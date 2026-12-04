# Codex Adaptive Effort

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../LICENSE)

A launcher for the Linux edition of Codex Desktop that chooses the reasoning effort for each local Work prompt. It uses the selected model's advertised effort levels and sends the choice to the bundled Codex app server.

> [!NOTE]
> This is an unofficial community project. It is not affiliated with or
> endorsed by OpenAI.

## Install on Linux

You need Git, Python 3, and a supported Linux desktop package installed under `/usr/lib/chatgpt`. Allow about 750 MiB in your user cache for each private desktop build.

From a terminal, clone this repository into a directory you plan to keep and register the launcher in your Applications menu.

```sh
git clone https://github.com/MECMwithShawn/auto-effort.git
cd auto-effort/codex
./launch --check
./install-launcher
```

## Start using it

1. Save any active work and **quit the desktop app completely**. Closing a window can leave the app running.
2. Open **ChatGPT** from the Applications menu. A green **⬢ CODEX ⬢** banner appears above the input in new and existing Work chats, including before the first prompt.
3. Send prompts normally. After a directly submitted turn is accepted, **Auto effort: low** (or the selected level) appears below the composer. It shows the last confirmed direct submission or applied steer for that chat. A queued submission alone does not refresh the label. The native picker can still show the manual preference.

On GNOME, the installer also pins the launcher to Dash favorites when Python Gio bindings are available. Installation reuses the ChatGPT icon and migrates the old adaptive pin.

The Applications entry points to this directory. If you move the mod, run `./install-launcher` in its new location. You can also run `./launch` directly.

![A green CODEX banner above the Work input and Auto effort: low beneath it](screenshot.png)

## How it chooses

| Example prompt | Requested effort |
| --- | --- |
| “Correct the spelling in this title.” | Low |
| “Add keyboard navigation to the menu.” | Medium |
| “Trace a memory leak in the image worker.” | High |
| “Plan our production database migration.” | Strongest supported level |
| “That still fails. Try again.” | At least high, increasing from the previous level when possible |

The classifier uses local English-language rules. Ordinary conversation defaults to low effort, including unfamiliar phrasing. Requests for routine work generally use medium. A short continuation normally carries the previous effort forward. A failed turn followed by “go ahead” raises it. A new, simple request can immediately drop back to low. Attachment-only prompts use a moderate level. For requests with attachments, the classifier uses the attachment types and submitted text.

The model catalog determines the maximum. On models offering **Ultra**, selecting it can enable automatic delegation to subagents. Classification runs in memory using the installed desktop runtime.

## Desktop behavior

- **New turns.** The mod sets the ordinary effort field and, when the app supplies one, the collaboration-mode effort field. Codex applies the setting to the selected chat. [OpenAI app-server reference](https://learn.chatgpt.com/docs/app-server#start-a-turn)
- **Build commands.** When the local server reports a recognized build starting during a tracked low-effort turn (for example, `cargo build` or `dpkg-deb --build`), the mod requests medium for subsequent model steps. The label changes after the server confirms. Shell commands hidden inside opaque tool calls may not emit a command-start event.
- **Mid-turn messages.** The launcher enables the installed server's experimental `step_model_switching` feature for this process. A steer can change the next model step of a running turn. A request already sent to the model finishes with its original effort.
- **Queued messages.** The native queue starts work using the thread's current settings. The mod prepares the head of the queue and reevaluates it after edits, reordering, deletion and dispatch. Queue settings and submission are separate server operations. Simultaneous changes from another client can race.
- **Fallback.** If the runtime cannot identify a supported effort, the original prompt goes through with the app's setting. Input frames larger than 16 MiB also pass through with the submitted setting.
- **Scope.** Routing applies to local desktop Work chats launched through this entry. Terminal Codex, Claude, cloud-hosted turns and standard ChatGPT chats use their own request paths.

## Compatibility and verification

| Linux desktop package (amd64) | Bundled Codex CLI |
| --- | --- |
| `26.1201.41126` | `0.174.0-alpha.17` |
| `26.1123.101703` | `0.173.0-alpha.4.1` |
| `26.1123.92249` | `0.173.0-alpha.4.1` |
| `26.1120.50957` | `0.171.0-alpha.13.2` |

Run `./launch --check` to see the versions installed on disk and whether this checkout supports them. It exits with status 0 for a supported pair and 1 for an unsupported pair. The launcher reads the same [build manifest](desktop-builds.json) at startup. An unrecognized package or CLI opens the standard desktop.

On `26.1201.41126`, an isolated desktop launched the relay and bundled app server. With the submitted effort fixed at medium, the bundled CLI sent low effort for “Define a mutex.” and high effort for “Trace a memory leak in the image worker.” to a local test service. The per-chat status file matched each request.

On the three November builds, an isolated desktop started the relay and connected to its bundled app server. With the input effort fixed at medium, a local test service received five model requests with low, medium, high, extra high and low effort. The standard desktop control sent medium for all five. Separate tests exercised collaboration mode, failed-turn continuation, active-turn steering and the native queue.

The `26.1201` and `26.1123` builds ship the composer in a separate `webview.asar`. The launcher prepares private copies of both archives in the user cache. Renderer tests on the November builds verified that each composer variant's label changed from low to high when its chat's status changed.

## Test in a chat

Send each of these as a separate prompt and wait for the reply.

| Prompt | Expected effort |
| --- | --- |
| Define a mutex. | Low |
| In two sentences, explain how to diagnose a memory leak. | High |
| What is 2 + 2? | Low |

Then ask Codex to check the saved reasoning effort for those three prompts in this chat’s local turn records. A question copied with a single pair of surrounding backticks follows the same rules as plain text.

To run the regression tests from this directory, use `/usr/lib/chatgpt/resources/node --test tests/*.test.cjs`.

## Update

Run `git pull --ff-only` from your clone and `./launch --check` from the `codex` directory. Once it reports **supported**, fully quit Codex and reopen **ChatGPT** to load the updated launcher.

When adding support for a desktop update, verify the build with its bundled CLI. Check that the desktop starts the relay, that simple and complex prompts send different effort levels, and that the composer displays the accepted effort. Record the verified pair in [desktop-builds.json](desktop-builds.json) and the table above.

## Switch back or remove

To resume manual control, restore the launcher with the command below and restart ChatGPT. Codex may remember the most recently applied effort for an existing chat. You can change it in the regular composer.

To restore the original ChatGPT launch command, run this command from the mod directory.

```sh
./install-launcher --remove
```
