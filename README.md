# Auto Effort

[![Windows PowerShell 5.1](https://img.shields.io/badge/Windows%20PowerShell-5.1-blue.svg)](codex/README.md#install-on-windows)
[![Platforms: Windows and Linux](https://img.shields.io/badge/Platform-Windows%20%7C%20Linux-0078D6.svg)](#choose-your-platform)
[![Apps: Codex Desktop and Claude Code](https://img.shields.io/badge/Apps-Codex%20Desktop%20%7C%20Claude%20Code-238636.svg)](#ask-codex-or-claude-to-install-it)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Claude plugin version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FMECMwithShawn%2Fauto-effort%2Fmain%2Fclaude%2F.claude-plugin%2Fplugin.json&query=%24.version&label=Claude%20plugin&prefix=v&color=blueviolet)](claude/.claude-plugin/plugin.json)

Automatically choose reasoning effort for each prompt in Claude Code or Codex Desktop.

> [!NOTE]
> This is an unofficial community project. It is not affiliated with or
> endorsed by Anthropic or OpenAI.

## Choose your platform

| Install on | Codex Desktop | Claude Code | Codex CLI companion |
| --- | --- | --- | --- |
| **Windows** | [Codex Desktop](#codex-desktop-on-windows) | [Claude Code](#claude-code-on-windows) | [Windows terminal wrapper](#codex-cli-on-windows) |
| **Linux** | [Codex Desktop](#codex-desktop-on-linux) | [Claude Code](#claude-code-on-linux) | — |

Prefer to have your assistant install it? [Copy an install prompt](#ask-codex-or-claude-to-install-it).

## Ask Codex or Claude to install it

Open a **local Codex Work chat** or **Claude Code** (terminal or desktop **Code** tab) on the computer where you want to install Auto Effort. Paste the prompt for the app you want to configure. Either assistant can follow it when it has local shell access.

**For Codex Desktop**

```text
Install Auto Effort for Codex Desktop on this computer from https://github.com/MECMwithShawn/auto-effort. Read the Codex setup guide, check my OS and desktop version, and run the matching Windows or Linux desktop installer. Verify the installation and tell me how to reopen Codex and check the effort label in a chat.
```

**For Claude Code**

```text
Install the Claude Code Auto Effort plugin and its Window Badge dependency for my user account from https://github.com/MECMwithShawn/auto-effort. Follow the Claude setup guide for my OS, verify the plugins are installed, and tell me how to check Auto Effort in a fresh Claude Code session.
```

> [!IMPORTANT]
> The Claude plugin works in **Claude Code** only: the `claude` terminal program
> and the **Code** tab of the Claude desktop app. The regular **Chat** tab
> cannot load plugins, so the banner and effort label never appear there.
> [Chat vs Code](claude/README.md#chat-vs-code)

## Why

Both tools run at one fixed reasoning level until you change it. Real work is
not fixed: a typo should be fast, while a root-cause hunt or architecture
review may benefit from deeper reasoning. Auto Effort picks the level for you.

## How the Claude plugin works

It is a plugin, not a skill. A skill is a set of instructions Claude chooses to
follow. A plugin runs inside Claude Code itself and changes each request before
it is sent, whether or not Claude thinks of it. That matters here because a
session cannot change its own effort setting; only something at the point where
the request is built can.

- **Each prompt you type is rated.** A small, fast model (Haiku) rates it
  `low`, `medium` or `high`. Local keyword rules back that up, and can raise the
  rating but never lower it.
- **The request goes out at that level.** The session's own setting is left as
  it is; the plugin overrides it for that prompt.
- **Failures count.** Two failed Bash tool calls in a turn start the next prompt
  one step higher.
- **You stay in control.** `/auto-effort on` and `/auto-effort off` switch it,
  `/auto-effort` shows its status, and `/auto-effort log` shows what it chose
  and why.
- **Goals step by step.** In Claude Code, `/auto-goal <what you want>` runs a
  goal as separate steps, each at its own effort level.

Two limits to know:

- **The level is set when a turn starts.** It does not rise partway through a
  long turn, so a raise after failures applies to your next prompt.
- **The on-screen label can go missing** in a session that stayed open across an
  app update. The plugin keeps working; a new session shows the label again.

To check what was really sent, look in the session's `.jsonl` log for
`api-request` rows: `params.output_config.effort` is the level that went out.

[Routing policy](claude/README.md#default-routing-policy) ·
[Settings](claude/README.md#configuration) ·
[Limitations](claude/README.md#limitations)

## Windows

### Codex Desktop on Windows

Install the supported Codex Desktop build, then fully quit the app. Download and extract the whole repository or clone it. In Windows PowerShell, run this from the repository root as your regular user:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\codex\windows\install.ps1
```

The installer adds **Codex** to the current user's taskbar layout and skips desktop shortcuts. Sign out and back in if the pin hasn't appeared. Open the pin to start Codex with Auto Effort in the background. After a prompt is accepted, its effort appears beneath the composer. [Supported Windows build and verification](codex/README.md#install-on-windows)

**Remove:** [uninstall steps](codex/README.md#install-on-windows) are at the end of the Windows guide.

### Claude Code on Windows

Download and extract this repository or clone it. From the repository root, run the Windows installer in PowerShell:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\claude\windows\install.ps1
```

The installer sets up Auto Effort and Window Badge for your user account and pins Claude to the taskbar. Fully quit and reopen Claude. Start a session in the **Code** tab or the Claude Code terminal and run `/auto-effort` to check its status. [Windows setup and checks](claude/README.md#install-on-windows)

**Remove:** run `claude plugin uninstall auto-effort@auto-effort`, then right-click Claude on the taskbar and choose **Unpin from taskbar** if you no longer want the pin. [Details](claude/README.md#remove). Still loading? [Turn it off completely](claude/README.md#turn-it-off-completely)

### Codex CLI on Windows

For terminal sessions, install Git, PowerShell 7 and Codex CLI (or Codex Desktop with its bundled CLI). Run the following in PowerShell to preview a decision from the checkout.

```powershell
git clone https://github.com/MECMwithShawn/codex-auto-effort.git
Set-Location codex-auto-effort
.\codex-auto.cmd --dry-run -- "fix a typo"
```

The Windows CLI wrapper applies to sessions started with `codex-auto`. For per-prompt routing in the Windows desktop app, use [Codex Adaptive Effort](codex/README.md#install-on-windows). [CLI setup and PATH instructions](https://github.com/MECMwithShawn/codex-auto-effort#install-on-windows)

## Linux

### Codex Desktop on Linux

The latest tested Linux desktop build is **26.1209.41427**, with bundled Codex CLI **0.177.4**. The launcher checks your installed pair against the [supported builds](codex/desktop-builds.json).

```sh
git clone https://github.com/MECMwithShawn/auto-effort.git
cd auto-effort/codex
./launch --check
./install-launcher
```

Fully quit Desktop and reopen it from your normal Applications shortcut. On the latest tested Linux build, the launcher opens the stock app with a local relay. Send “Define a mutex.” to see **Launcher effort: Low** during the turn. The relay also appends the selected effort to the submitted prompt so it appears in saved chat history.

The green CODEX banners and Auto effort badge pictured below require a [separate overlay installation](codex/linux-extras/README.md#green-codex-banners-and-effort-badge) on X11 or XWayland.

![Linux Desktop composer banner with the Auto effort badge outlined in yellow](codex/linux-desktop.png)

**Remove:** run `./install-launcher --remove` from `auto-effort/codex`. [Switch back or remove](codex/README.md#switch-back-or-remove)

### Claude Code on Linux

With the `claude` CLI installed, run these commands in your shell:

```sh
claude plugin marketplace add MECMwithShawn/auto-effort
claude plugin install auto-effort@auto-effort
```

This installs Auto Effort with its Window Badge dependency. Open a fresh Claude Code session and run `/auto-effort`. Send `What is a mutex?` to see **low** beneath the composer. [Claude Code guide and session controls](claude/README.md#usage)

![Claude Code effort indicator](claude/screenshot.png)

**Remove:** run `claude plugin uninstall auto-effort@auto-effort`. [Details](claude/README.md#remove). Still loading? [Turn it off completely](claude/README.md#turn-it-off-completely)

## Companion: Window Badge

**window-badge** draws a coral-outlined Claude banner above the prompt box that makes Claude
windows easy to spot. Installing auto-effort installs it too. To remove only the banner:

```text
/plugin disable window-badge@auto-effort
```

[Window Badge guide](window-badge/README.md)

## Multi-model runs

When Claude hands work to Codex or a local model, the Claude banners say so. The
Window Badge band and the [Linux top banner](window-badge/README.md#banner-at-the-top-of-the-window-linux)
add a green segment, such as `⇄ CODEX · medium · reviewing 0.14.1` or
`⇄ LOCAL · qwen3:8b · wording pass`, with `+N` while more runs are going. It goes away when
the last run ends. [ORCHESTRATION.md](ORCHESTRATION.md) says when each model is used. These scripts are for Linux and other POSIX systems.

| Script | What it does |
| --- | --- |
| `codex/exec-auto [codex exec options...] "<prompt>"` | Picks the effort with the local classifier (`codex/policy.cjs`, no tokens), asks you first, then runs `codex exec -c model_reasoning_effort=<effort>`. An explicit `-c model_reasoning_effort=...` is kept. Runs at standard speed whatever `~/.codex/config.toml` says, unless you pass `-c service_tier=...`. |
| `multimodel/local-run <model> [ollama run options...] "<prompt>"` | Runs `ollama run`. Local runs are free, so it does not ask. |
| `multimodel/desk test <repo> [cargo test args...]`, `desk ollama <model> "<prompt>"` | Runs a long `cargo test`, or a local model, on another machine over SSH (see below). |
| `multimodel/status start\|stop\|list\|run` | Writes one `<pid>.json` per run to `${XDG_RUNTIME_DIR:-/tmp}/multimodel` and removes it when the run ends, also on SIGTERM, SIGINT or SIGHUP. Readers skip files whose process is gone. |

The prompt comes last in both scripts.

**Install.** None of this is part of the normal install. To put the scripts on your PATH, run `multimodel/install`. It links `codex-exec-auto`, `desk` and `multimodel-local` into `~/.local/bin` (or `BIN_DIR`) and reports anything missing: codex, node, `notify-send`, ssh, rsync, git and ollama. A file already there is kept as `<name>.bak`. `multimodel/install --uninstall` removes the links. The banner segment needs no install step; it comes with Window Badge and the Linux top banner.

**Approval.** Before each Codex run a desktop notification reads “Claude wants to run Codex (*effort*, *speed* speed): *task*” with **Allow** and **Deny**. Deny, closing it, no answer within 120 seconds, no display, or no notification service all count as no: `exec-auto` exits with status 3 and Codex does not start. It needs a `notify-send` with `--action` and `--wait`, as in libnotify 0.8.

| Variable | Default | Effect |
| --- | --- | --- |
| `AUTO_EFFORT_NODE` | `node` on PATH, then `/usr/lib/chatgpt/resources/node` | Node.js that runs the classifier |
| `AUTO_EFFORT_LEVELS` | `low,medium,high,xhigh,ultra` | Efforts the model offers; the classifier picks from these |
| `MULTIMODEL_TASK` | the first 60 characters of the prompt | Label in the notification and on the banners |
| `MULTIMODEL_APPROVE` | unset | `yes` skips the notification, for tests and CI only |
| `MULTIMODEL_APPROVE_TIMEOUT` | `120` | Seconds to wait for an answer |
| `MULTIMODEL_PID` | the caller of `status start` | Process a recorded run belongs to |
| `OLLAMA` | `ollama` on PATH, then `/usr/local/bin/ollama` | ollama program for `local-run` |

**A second machine.** `multimodel/desk` hands long jobs to another computer over SSH, so this one stays free, and shows them as `⇄ DESK · cargo test · <repo>` or `⇄ DESK · <model> · <task>`.

- `desk sync <repo>` copies only the files git tracks, with rsync. Untracked and ignored files stay here, and tracked paths that look like secrets (`vault`, `keyring`, `secret`, `.env`, key and credential files) are skipped and listed.
- `desk test <repo> [args...]` syncs, then runs `cargo test` there, detached so a dropped connection does not stop it, and prints its output until it ends. It exits with cargo's status. It uses rustup's `~/.cargo/bin` before the system Rust, and its own build folder per repo.
- `desk ollama <model> "<prompt>"` runs a model on the other machine's GPU. It is free, so it does not ask.
- `desk status`, `desk log <repo>` and `desk clean [<repo>]` show jobs and disk, print a job's whole log, and delete build folders.

Everything goes under `~/worker` there; nothing else is installed. `--wan` uses the host `home-desktop-wan` instead of `home-desktop` (your SSH aliases), or set `DESK_HOST`. Build folders are kept under `DESK_CAP_GB` (15), least recently used deleted first, and a test does not start with less than `DESK_MIN_FREE_GB` (15) free.

Tests: `node --test codex/tests/exec-auto.test.cjs multimodel/tests/*.test.cjs` (Codex Desktop's `/usr/lib/chatgpt/resources/node` works too) and `claude plugin test window-badge`. They use stand-in programs, so nothing reaches a model.

## Repository layout

| Path | Contents |
| --- | --- |
| [`claude/`](claude/) | The Claude Code plugin: hooks module, test, and guide |
| [`codex/`](codex/) | Windows and Linux desktop launchers, shared routing code, `exec-auto`, tests, and setup guide |
| [`multimodel/`](multimodel/) | Run records for the banners, `local-run`, `desk`, `install`, and their tests |
| [`window-badge/`](window-badge/) | Companion banner plugin for Claude Code |
| [`.claude-plugin/`](.claude-plugin/) | Marketplace file that makes `/plugin install` work from this repository |
| [`ORCHESTRATION.md`](ORCHESTRATION.md) | How Claude uses Codex and local models |

The Codex CLI wrapper for Windows lives in its own repository,
[codex-auto-effort](https://github.com/MECMwithShawn/codex-auto-effort).

## License

[MIT](LICENSE)
