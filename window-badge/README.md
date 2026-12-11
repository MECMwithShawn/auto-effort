# Window Badge

A small companion mod for Claude Code: a **✻ C L A U D E ✻** banner above the
prompt box, drawn as coral lettering in a thin coral outline with no fill, so a
Claude window is easy to tell apart from Codex or other agent windows at a
glance.

While Claude has Codex or a local model at work, the banner adds a green
segment such as `⇄ CODEX · medium · reviewing 0.14.1`, with `+N` for further
runs. It reads the run records that `codex/exec-auto` and
`multimodel/local-run` write, every two seconds. See
[Multi-model runs](../README.md#multi-model-runs).

## Install

```text
/plugin install window-badge --marketplace MECMwithShawn/auto-effort
```

Open a fresh session to see it. The banner steps aside while Claude Code shows a survey.

## Troubleshooting

If the banner is missing in one desktop session (seen after a desktop app
update), open a new session: an already-open session can keep running mods without
drawing their interface.

## Banner at the top of the window (Linux)

Claude Code has no plugin slot at the top of the window, so the top banner is a
separate small program for the Claude desktop app on Linux. It draws the same
outlined banner at the top centre of each Claude window. The app is not
changed: the banner is its own click-through window that the desktop keeps
above Claude, and it never takes keyboard focus. It shows the same green
segment for multi-model runs beside the coral banner, up to 760 pixels wide in
all, and writes each change to its journal
(`journalctl --user -u claude-top-banner`).

It needs Claude running as an X11 or XWayland window, plus `gcc` and the cairo
and X11 development packages (on Debian or Ubuntu:
`sudo apt install gcc libcairo2-dev libx11-dev libxext-dev`). From the
repository root:

```sh
./window-badge/linux/install.sh
```

This builds the program into `~/.local/share/claude-top-banner` and starts it
as a user service that comes up with your desktop session. To remove it:

```sh
./window-badge/linux/install.sh --remove
```

Tested on one machine: Zorin OS with GNOME on Wayland, Claude under XWayland.

### Claude on Wayland

On a Wayland desktop, Claude may open as a native Wayland window
(`--ozone-platform=wayland`). The banner cannot see that window, so it runs
but never appears; the installer warns when it finds Claude running this way.
Start Claude in X11 mode instead:

```sh
claude-desktop --ozone-platform=x11
```

To make that the default, add the flag to every `Exec=` line of your launcher:

```sh
f=~/.local/share/applications/com.anthropic.Claude.desktop
cp "$f" "$f.bak"
sed -i 's/^Exec=claude-desktop /Exec=claude-desktop --ozone-platform=x11 /' "$f"
```

Then quit Claude fully and reopen it. Claude generates that launcher file, so
an app update may rewrite it and drop the flag; if the banner disappears after
an update, add the flag again. In X11 mode text can look slightly softer on
fractional-scaled screens.
To use only the top banner there, disable this plugin with
`/plugin disable window-badge@auto-effort`.

## Change the colour

Edit `CORAL` or `GREEN` in `hooks/register.tsx`. For the Linux top banner, edit the colour values in `linux/banner.c` and run the installer again.
