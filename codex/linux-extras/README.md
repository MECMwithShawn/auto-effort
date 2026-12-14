# Optional Linux desktop indicators

From this directory, install either indicator as your normal user. Both examples use a graphical systemd user session.

## Effort notifications

Install notify-send and Python 3, then run:

```sh
install -Dm644 notify-effort.py ~/.local/share/codex-desktop-auto-effort/notify-effort.py
install -Dm644 codex-effort-notifications.service ~/.config/systemd/user/codex-effort-notifications.service
systemctl --user daemon-reload
systemctl --user enable --now codex-effort-notifications.service
```

Notifications follow accepted decisions recorded by the patch-free launcher.

## Green CODEX banners and effort badge

Two transparent, click-through banners use a thin green outline and solid hexagons. One stays in the title bar. The second follows the detected composer, with a neutral effort badge at its lower right.

On Linux with X11 or XWayland, install a C compiler, pkg-config, Cairo Xlib, Xext and XComposite development libraries, Python 3 with Pillow, xdotool, xprop and Tesseract with English language data. From this directory:

```sh
set -e
dest="$HOME/.local/share/codex-green-banner"
mkdir -p "$dest"
cc -O2 -Wall -Wextra banner.c -o "$dest/banner.new" $(pkg-config --cflags --libs cairo-xlib xext) -lm
cc -O2 -Wall -Wextra capture.c -o "$dest/capture.new" $(pkg-config --cflags --libs cairo-xlib xcomposite)
mv "$dest/banner.new" "$dest/banner"
mv "$dest/capture.new" "$dest/capture"
install -m644 layout.py "$dest/"
install -Dm644 codex-green-banner.service ~/.config/systemd/user/codex-green-banner.service
install -Dm644 codex-composer-layout.service ~/.config/systemd/user/codex-composer-layout.service
systemctl --user daemon-reload
systemctl --user enable codex-composer-layout.service codex-green-banner.service
systemctl --user restart codex-composer-layout.service codex-green-banner.service
```

The tracker samples the Desktop window locally, detects composer edges, and reads the chat header with OCR. It matches the title against the local session index to find that chat’s latest recorded effort. Screenshots are processed in memory. When several chats share a title, the badge uses the only matching chat with a runtime effort record. This can show another chat’s effort if you open an older chat with that title. If a unique chat has no relay record, the tracker reads its saved reasoning effort from the local Codex database in read-only mode and shows “Effort” instead of “Auto effort”. Ambiguous or unavailable results show a dash. Use unique chat titles for reliable matching. If composer detection fails, only the title-bar banner is shown. These overlays can be refreshed without restarting Desktop.

To remove both overlays from view and disable them at login:

```sh
systemctl --user disable --now codex-green-banner.service codex-composer-layout.service
```
