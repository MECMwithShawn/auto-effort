# Codex Adaptive Effort

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../LICENSE)

A launcher for Codex Desktop on Windows and Linux that chooses the reasoning effort for each local Work prompt. It uses the selected model's advertised effort levels and sends the choice to the bundled Codex app server.

> [!NOTE]
> This is an unofficial community project. It is not affiliated with or
> endorsed by OpenAI.

## Install on Windows

The Windows installer pins Codex to the taskbar by default and skips desktop shortcuts. This sets a Start layout policy for the current user and appends the Codex Start menu shortcut to the taskbar at the next sign-in. Windows can reapply the pin and restrict Start customization.

The Windows launcher targets Store package **26.1201.5006.0** with bundled CLI **0.174.0-alpha.17**. Save your work and fully quit ChatGPT, including its tray icon. Run this from the `codex` directory of the extracted repository as your regular Windows user. It uses Windows PowerShell, the .NET Framework C# compiler and the app's bundled Node runtime.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\windows\install.ps1
```

1. If the new pin has not appeared, sign out of Windows and sign back in.
2. Open **Codex** from the taskbar or **Codex Adaptive Effort** from the Start menu. The launcher runs in the background. The pin shares the running app’s taskbar icon.
3. Send “Define a mutex.” in a local Work chat. Open **Codex Adaptive Effort Status** from Start and look for low. In the same chat send “Trace a memory leak in the image worker.” and reopen Status to check for high. The available choices depend on the selected model.

The launcher adds the green **CODEX** banner above the Work composer and an **Auto effort** label under it for the open chat. The Store package is not modified: the launcher starts the desktop with a loopback-only DevTools port on a random number and adds the banner and label to the page from outside. Any program running as your Windows user could also connect to that port while the app is open. Use `-OverlayBanner` on the launcher to skip DevTools and show a floating banner with the latest effort across chats instead. The launcher also falls back to that overlay when the composer cannot be reached.

Status shows the connection, the composer banner state, the most recent confirmed effort per chat and the last routed turns in this session. The launcher stores process IDs, connection time, one effort file per chat and a capped `turns.jsonl` with time, chat ID, turn ID, model and effort under `%LOCALAPPDATA%\Codex Adaptive Effort\status`. It does not log prompt text. Cloud sessions and standard ChatGPT messages are outside the local server path.

`-Verify` compares those records with the effort Codex saved for each turn of a chat in `%USERPROFILE%\.codex\sessions`. It uses the newest routed chat unless you pass `-Chat <id>`.

The installer checks the package version and tests two turns with the real bundled server and a local mock Responses endpoint. To repeat the test or check a running connection, run the following commands.

```powershell
$launcher = "$env:LOCALAPPDATA\Programs\Codex Adaptive Effort\windows\launch.ps1"
powershell.exe -NoProfile -File $launcher -SelfTest
powershell.exe -NoProfile -File $launcher -Status
powershell.exe -NoProfile -File $launcher -Verify
```

After an unrecognized app update, the shortcut reports the mismatch. Quit and start the original app normally to use standard behavior. To uninstall, quit the app. If `HKCU\Software\Policies\Microsoft\Windows\Explorer\StartLayoutFile` still points to this installation’s `taskbar.xml`, remove that registry value and its companion `LockedStartLayout` value. Unpin Codex, then remove the Adaptive Effort shortcuts, `%LOCALAPPDATA%\Programs\Codex Adaptive Effort` and `%LOCALAPPDATA%\Codex Adaptive Effort`. The separate `codex-auto` terminal launcher is independent.

## Install on Linux

You need Git, Python 3, and a supported Linux desktop package installed under `/usr/lib/chatgpt`. Only older launcher builds need private UI copies. Allow about 750 MiB in your user cache for each private desktop build.

From a terminal, clone this repository into a directory you plan to keep and register the launcher in your Applications menu.

```sh
git clone https://github.com/MECMwithShawn/auto-effort.git
cd auto-effort/codex
./launch --check
./install-launcher
```

## Start using it on Linux

Fully quit Desktop and reopen **ChatGPT** from the Applications menu or its existing pin. Keep the checkout in place because the shortcut points to its launcher.

On Linux Desktop 26.1204.51411, 26.1209.21633, 26.1209.22210 and 26.1209.41427 the launcher sets a process-local CLI override and launches the stock app. For direct local prompts it displays a temporary commentary row as the turn starts. Desktop can collapse commentary after completion. The relay appends the selected effort to the outgoing user input, so the model sees the label and the saved prompt retains it when you reopen the chat. The native picker shows the manual preference. Try “Define a mutex.” followed by “Trace a memory leak in the image worker.”

To display the green CODEX banners and Auto effort badge shown below, [install the optional overlay](linux-extras/README.md#green-codex-banners-and-effort-badge) on X11 or XWayland. [Desktop notifications](linux-extras/README.md#effort-notifications) are also available. The older Linux pairs listed below retain their existing private UI-copy launcher.

![Linux Desktop composer banner with the Auto effort badge outlined in yellow](linux-desktop.png)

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
- **Mid-turn messages.** The legacy launcher enables the installed server's experimental `step_model_switching` feature for this process. A steer can change the next model step of a running turn. A request already sent to the model finishes with its original effort.
- **Queued messages.** The native queue starts work using the thread's current settings. The mod prepares the head of the queue and reevaluates it after edits, reordering, deletion and dispatch. Queue settings and submission are separate server operations. Simultaneous changes from another client can race.
- **Fallback.** If the runtime cannot identify a supported effort, the original prompt goes through with the app's setting. Input frames larger than 16 MiB also pass through with the submitted setting.
- **Scope.** Routing applies to local Codex and Work desktop chats launched through this entry. Terminal Codex, Claude, cloud-hosted turns and standard ChatGPT chats use their own request paths.

## Compatibility and verification

| Linux desktop package (amd64) | Bundled Codex CLI |
| --- | --- |
| `26.1209.41427` | `0.177.4` |
| `26.1209.22210` | `0.177.1` |
| `26.1209.21633` | `0.177.0-alpha.2.1` |
| `26.1204.51411` | `0.176.0-alpha.10` |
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
