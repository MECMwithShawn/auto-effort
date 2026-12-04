# Auto Effort

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Automatically choose reasoning effort for each prompt in Claude Code or Codex Desktop.

> [!NOTE]
> This is an unofficial community project. It is not affiliated with or
> endorsed by Anthropic or OpenAI.

## Why

Both tools run at one fixed reasoning level until you change it. Real work is
not fixed: a typo should be fast, while a root-cause hunt or architecture
review may benefit from deeper reasoning. Auto Effort picks the level for you.

## Pick your tool

| Where you use it | When effort is selected | Start here |
| --- | --- | --- |
| Claude Code (terminal or desktop app) | For each prompt, with a status line showing the level | [Quick start](#claude-code-quick-start) · [Full guide](claude/README.md) · [Windows setup (unverified)](claude/README.md#install-on-windows) |
| Codex Desktop on Linux | For each local Work prompt | [Quick start](#codex-desktop-quick-start) · [Full guide](codex/README.md) · [Verify in a chat](codex/README.md#test-in-a-chat) |
| Codex CLI on Windows | Once per terminal launch, using the companion PowerShell wrapper | [Quick start](#codex-cli-on-windows-quick-start) · [Full guide](https://github.com/MECMwithShawn/codex-auto-effort#readme) |

## Claude Code quick start

Run this command at the Claude Code terminal prompt.

```text
/plugin install auto-effort --marketplace MECMwithShawn/auto-effort
```

This also installs **window-badge** (the coral banner) as a dependency. Confirm the marketplace, choose a scope, and open a fresh session. Send `What is a mutex?` for **low**, then `Go ahead` to see **medium (follow-up)** beneath the composer. [Claude guide and session controls](claude/README.md#usage)

![The Claude Code status line showing auto effort: medium (follow-up)](claude/screenshot.png)

### Installing by asking Claude

If you point Claude at this repository and ask it to install, it should run these
two commands in a shell (they need the `claude` CLI; install it first with
`curl -fsSL https://claude.ai/install.sh | bash` if `claude` is not on the PATH):

```sh
claude plugin marketplace add MECMwithShawn/auto-effort
claude plugin install auto-effort@auto-effort
```

`/plugin` is a Claude Code chat command, not a shell command: typing it in bash fails.
Both plugins load in sessions started after the install.

## Companion: Window Badge

**window-badge** paints a coral Claude banner above the prompt box that makes Claude
windows easy to spot. Installing auto-effort installs it too. To remove only the banner:

```text
/plugin disable window-badge@auto-effort
```

[Window Badge guide](window-badge/README.md)

## Codex Desktop quick start

The latest verified Linux desktop build is **26.1123.101703**, with bundled Codex CLI **0.173.0-alpha.4.1**. The launcher checks your installed pair against the [supported builds](codex/desktop-builds.json).

```sh
git clone https://github.com/MECMwithShawn/auto-effort.git
cd auto-effort/codex
./launch --check
./install-launcher
```

Fully quit the desktop app and open **Codex Adaptive Effort** from your Applications menu. The green **⬢ CODEX ⬢** banner appears above the Work composer. Send `Define a mutex.` to see **Auto effort: low** beneath the input.

![A green CODEX banner above the Work input and Auto effort: low beneath it](codex/screenshot.png)

## Codex CLI on Windows quick start

For terminal sessions, install Git, PowerShell 7 and Codex CLI (or Codex Desktop with its bundled CLI). Run the following in PowerShell to preview a decision from the checkout.

```powershell
git clone https://github.com/MECMwithShawn/codex-auto-effort.git
Set-Location codex-auto-effort
.\codex-auto.cmd --dry-run -- "fix a typo"
```

The Windows wrapper applies to sessions started with `codex-auto`. Per-prompt routing inside the native Windows desktop app is currently unsupported. [Windows setup and PATH instructions](https://github.com/MECMwithShawn/codex-auto-effort#install-on-windows)

## Repository layout

| Path | Contents |
| --- | --- |
| [`claude/`](claude/) | The Claude Code plugin: hooks module, test, and guide |
| [`codex/`](codex/) | The Codex Desktop launcher for Linux: relay, router, tests, and guide |
| [`.claude-plugin/`](.claude-plugin/) | Marketplace file that makes `/plugin install` work from this repository |

The Codex CLI wrapper for Windows lives in its own repository,
[codex-auto-effort](https://github.com/MECMwithShawn/codex-auto-effort).

## License

[MIT](LICENSE)
