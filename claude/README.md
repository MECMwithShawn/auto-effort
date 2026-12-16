# Claude Auto Effort

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../LICENSE)

Automatic reasoning-effort routing for Claude Code, chosen per prompt, with a
visible status line, a higher level after failed attempts, and a one-command
off switch.

> [!NOTE]
> This is an unofficial community project. It is not affiliated with or
> endorsed by Anthropic.

## Why

Claude Code runs a session at one reasoning level until you change it. Real
work is not fixed: a quick lookup should be fast, while a root-cause hunt or
design decision may benefit from deeper reasoning.

`auto-effort` examines each prompt, selects an effort, and sets it on the
request Claude Code sends. It does **not** rewrite your Claude Code settings.

```text
auto effort: high
```

![Claude Code composer with the outlined CLAUDE banner and “auto effort: low” highlighted in yellow](screenshot.png)

## Features

- Routes among `low`, `medium`, and `high` for every prompt, not once per launch
- A small model (Haiku) rates the prompt, with local keyword rules as a fallback
- Short follow-ups such as "go ahead" keep the level of the turn before
- Two failed Bash tool calls in a turn start the next prompt one step higher
- Shows every decision in the status line beneath the composer
- `/auto-effort log` lists recent decisions, what decided each, and what the turn cost
- `/auto-effort off` hands control back to the session's own level
- Runs a goal step by step with `/auto-goal`, each step at its own level
- Rates the text of a built-in `/goal` like a typed prompt, and labels it `(goal)`
- Leaves other slash commands, skills, and subagents on their own settings

## Requirements

- Claude Code (terminal or desktop app) with plugin support
- A model that accepts a reasoning-effort setting

## Chat vs Code

> [!IMPORTANT]
> Auto Effort runs in **Claude Code** only: the `claude` terminal program and
> the **Code** tab of the Claude desktop app. The regular **Chat** tab cannot
> load plugins on any operating system, so the banner and the
> `auto effort` line never appear there and its effort is not changed.

If you installed the plugin and see nothing, check which tab you are in. A
Code session shows a project folder and the plugin's status line beneath the
composer; a Chat conversation shows neither.

## Install

In a Claude Code terminal session, run:

```text
/plugin install auto-effort --marketplace MECMwithShawn/auto-effort
```

Confirm the marketplace and choose an installation scope. To install from a
Linux shell instead:

```sh
claude plugin install auto-effort --marketplace MECMwithShawn/auto-effort
```

In the desktop app, open **+ → Plugins → Add marketplace**, enter
`MECMwithShawn/auto-effort`, and add the plugin. Restart the app to load it in
chats that were already open.

## Install on Windows

Verified on Windows Server 2025 with Claude Code 2.1.339 (terminal) and the
Claude desktop app's bundled Claude Code 2.1.335. Routing was checked in both
directions: a quick question dropped to `low` and a hard debugging prompt rose
to `high`.

**Installer (plugins plus a taskbar pin).** From PowerShell:

```powershell
git clone https://github.com/MECMwithShawn/auto-effort.git
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\auto-effort\claude\windows\install.ps1
```

The installer finds Claude Code (including the copy inside the desktop app),
installs both plugins for your Windows user, and pins the **Claude** app to
the taskbar. The pin is the normal Claude app: because the plugins are
installed for your user, every Code session it opens has Auto Effort.

Windows does not let a script pin an app directly, so the installer applies a
one-entry taskbar rule for your user, restarts Explorer (the taskbar blinks
once), and removes the rule again. That step asks for administrator approval
once. Your other pins are kept, and running the installer again changes
nothing once Claude is pinned. Add `-NoPin` to skip the pin, or `-PinOnly` to
skip the plugins. If the PC already has a managed taskbar layout, the
installer leaves it alone and tells you to pin Claude by hand.

Git is optional for the installer: without it, the plugins are downloaded as a
zip into `%LOCALAPPDATA%\auto-effort` (download the repository zip from GitHub
to get the installer itself). Rerun the installer to update that copy.

Tested from an administrator PowerShell window on Windows Server 2025 with the
Store version of Claude, and on a clean Windows 11 Enterprise PC without Git
using the winget version of Claude (`winget install Anthropic.Claude`).

**Terminal, by hand.** With Claude Code installed, run these in PowerShell:

```powershell
claude plugin marketplace add MECMwithShawn/auto-effort
claude plugin install auto-effort@auto-effort
```

These two commands need Git for Windows; the installer above does not.
If PowerShell cannot find `claude`, use the full path, usually
`$env:USERPROFILE\.local\bin\claude.exe`, or add that folder to your PATH.

**Desktop app.** Open the **Code** tab, then **+ → Plugins → Add marketplace**,
enter `MECMwithShawn/auto-effort`, and add **auto-effort**. The terminal
install above also covers the desktop app for the same Windows user.

**After installing**

1. Fully quit the Claude app (tray icon → Quit) and open it again. Sessions
   that were already open do not pick up new plugins.
2. Open the **Code** tab and start a new session. See
   [Chat vs Code](#chat-vs-code) if nothing appears.
3. Run `/auto-effort`. It should answer that auto effort is on.
4. Send `Define a mutex.` and look for **auto effort: low** beneath the
   composer.

To confirm the install from PowerShell:

```powershell
claude plugin list
```

**Windows notes**

- The failure counter listens for Claude's Bash tool only. PowerShell tool
  failures do not raise the next prompt.
- The coral banner comes from the **window-badge** companion, installed
  automatically. Remove it alone with
  `claude plugin disable window-badge@auto-effort`.
- Remove everything with `claude plugin uninstall auto-effort@auto-effort`.
  To remove the pin, right-click Claude on the taskbar and choose
  **Unpin from taskbar**.

## Usage

Work as usual. The level in force appears beneath the composer after each
prompt.

Check the state:

```text
/auto-effort
```

Review the recent decisions:

```text
/auto-effort log
```

Each entry shows the start of the prompt, the level picked and what decided it
(the Haiku rating, a keyword rule, a follow-up, or a raise after failures), the
level the mod put on the requests, the session's own level, and the turn's
request count, output tokens and duration. Use it to judge whether the choices
match the work: a quick question that drew `high`, or a hard bug that drew
`low`, points at a rule to adjust. The log holds the last 20 decisions in
memory and is cleared when the session restarts. Nothing is written to disk.

Hand control back to the session's own level:

```text
/auto-effort off
```

Resume automatic selection:

```text
/auto-effort on
```

## Default routing policy

| Task signal | Typical effort |
| --- | --- |
| Quick question, lookup, typo, rename, or casual chat | `low` |
| Routine feature, routine bug, tests, configuration, documents | `medium` |
| Root-cause hunt, concurrency, security, architecture, a fix that failed | `high` |
| Short follow-up such as "ok, do it" | Same as the turn before, at least `medium` |
| `/goal` followed by a description of the work | Rated on that description; one level for the whole goal |
| A report that earlier work is wrong or missing ("you didn't…", "it's not showing") | At least medium |
| Anything that is not a question or small talk ("add…", "re-voice both", "its in", "3") | At least medium: only a question or a thank-you can be low |
| A finished background task or timer continues the work | Keeps the level, at least medium |
| Two failed Bash tool calls in one turn | The next prompt starts one step higher; the running turn keeps its level |

Obvious quick questions are decided by local rules with no model call. For
other requests the plugin asks Haiku to rate the first 4,000 characters. If the
rating fails or takes more than five seconds, the rules and the default level
decide. The rules can raise the model's rating, never lower it.

## Goals with a level per step

Claude Code takes a new effort level only when a prompt starts a turn, so the
built-in `/goal` runs at one level from start to end. `/auto-goal` runs the
goal as a chain of prompts instead:

```text
/auto-goal Make the test suite pass and update the changelog
```

1. A small model (`haiku`) reads the goal and names the first step and its
   level.
2. The plugin submits that step as a prompt. The label reads
   `auto goal step 1/12 · auto effort: low`.
3. When the step's turn ends, the small model reads Claude's report and
   either names the next step and its level, or says the goal is met.

`/auto-goal` alone shows the goal and its step. `/auto-goal stop` ends it;
the running step finishes. The goal also ends when you interrupt a step, when
a step fails, or after 12 steps (`GOAL_MAX_STEPS` in `hooks/register.ts`).

Things to know:

- The small model decides when the goal is met, from Claude's own report of
  each step. It can stop early or ask for a step that was not needed. Check
  the result as you would any other work.
- Each step adds one small model call.
- Each step appears in the chat as a message sent by the plugin, not as
  something you typed.
- A prompt you type while a goal runs is rated as usual, and the goal goes on
  after its turn.
- The goal lives in memory: it does not survive closing the session.

## Configuration

The settings are constants at the top of [`hooks/register.ts`](hooks/register.ts):

| Constant | Default | Purpose |
| --- | --- | --- |
| `USE_MODEL` | `true` | Ask a model to rate each prompt; `false` uses the keyword rules alone |
| `RATER_MODEL` | `haiku` | Model that rates the prompt |
| `RATER_TIMEOUT_MS` | `5000` | How long the rating may take before the rules answer |
| `DEFAULT_LEVEL` | `medium` | Tier used without a strong signal |
| `CEILING` | `high` | Maximum selectable tier |
| `FAILURES_TO_ESCALATE` | `2` | Failed Bash calls in a turn before the next prompt goes up a step |
| `LOG_SIZE` | `20` | Decisions `/auto-effort log` keeps |

## Test in a chat

Open a fresh Claude Code session. Run `/auto-effort` to confirm it is on, then
send **What is a mutex?** Look for **auto effort: low** beneath the composer.

For a second check, send **Go ahead**. A short continuation uses at least
medium, and the status line adds **(follow-up)**.

## Limitations

- Each rated prompt adds a short model call before the turn starts.
- The level is set when a prompt starts a turn and holds for that turn. The
  plugin does not raise effort partway through a running turn, for example
  when a build starts or a command fails: Claude Code does not send a changed
  level on later requests of the same turn on models that take effort per
  message. The status line then reads `(next prompt one step higher)`.
- A built-in `/goal` gets one level, chosen from its text when you set it,
  and keeps it until the goal ends. For a level per step, use `/auto-goal`.
- The plugin never goes above `high`: for a goal you want at a higher level,
  run `/auto-effort off` first and set the level yourself.
- The log reports the level the plugin put on each request. A limit set by you
  or your organization can lower it afterwards, and the plugin cannot read
  that final value back for the main conversation.
- On models that apply effort to the whole request, switching levels may make
  the next request reread earlier conversation content and reduce prompt-cache
  reuse.
- The plugin API it uses is marked early access and may change between Claude
  Code releases.

## Remove

```sh
claude plugin uninstall auto-effort
```

## Turn it off completely

`/auto-effort off` covers one chat, until that chat restarts. If the label or
`/auto-effort` still shows up after you removed the plugin, another copy is
loading. A copy can come from four places; check each one:

| Where the copy comes from | How to check | How to turn it off |
| --- | --- | --- |
| Installed from this repo | `claude plugin list` shows `auto-effort@auto-effort` | `claude plugin uninstall auto-effort@auto-effort` |
| Local folder | `CLAUDE_CODE_PLUGIN_DIRS` under `env` in `~/.claude/settings.json` names an `auto-effort` folder; `claude plugin list` shows `auto-effort@inline` | Take that folder out of the value |
| Synced from claude.ai | `claude plugin list` shows `auto-effort@synced` | `claude plugin disable auto-effort@synced` |
| Uploaded to your claude.ai account | The Claude desktop app's plugin settings list it under **My Uploads** | Turn it off or remove it there |

The desktop app keeps its own list for uploaded plugins. Disabling the synced
copy in Claude Code does not change that list, so the app can still load the
uploaded copy into its chats.

Only one copy loads at a time, so removing one can let an older one take over.
Check all four, then fully quit and reopen Claude. To confirm, open a new chat
and type `/auto-effort`: the command should no longer exist.
