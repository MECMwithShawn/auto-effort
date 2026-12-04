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

![Claude Code composer with “auto effort: medium (follow-up)” outlined in yellow](screenshot.png)

## Features

- Routes among `low`, `medium`, and `high` for every prompt, not once per launch
- A small model (Haiku) rates the prompt, with local keyword rules as a fallback
- Short follow-ups such as "go ahead" keep the level of the turn before
- Two failed Bash tool calls in a turn start the next prompt one step higher
- Shows every decision in the status line beneath the composer
- `/auto-effort log` lists recent decisions, what decided each, and what the turn cost
- `/auto-effort off` hands control back to the session's own level
- Leaves slash commands, skills, and subagents on their own settings

## Requirements

- Claude Code (terminal or desktop app) with plugin support
- A model that accepts a reasoning-effort setting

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

Native Windows compatibility is unverified. With Claude Code installed, run
this in PowerShell:

```powershell
claude plugin install auto-effort --marketplace MECMwithShawn/auto-effort
```

Confirm the marketplace and choose your scope. For Claude desktop on Windows,
use the Plugins menu described under [Install](#install).

On Windows the failure counter listens for Claude's Bash tool only. PowerShell
tool failures do not raise the next prompt.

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
| Two failed Bash tool calls in one turn | The next prompt starts one step higher; the running turn keeps its level |

Obvious quick questions are decided by local rules with no model call. For
other requests the plugin asks Haiku to rate the first 4,000 characters. If the
rating fails or takes more than five seconds, the rules and the default level
decide. The rules can raise the model's rating, never lower it.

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
