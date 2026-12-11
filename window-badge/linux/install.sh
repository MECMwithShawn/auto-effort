#!/bin/sh
# Build and start the Claude top banner for this user, or remove it with --remove.
set -eu
here=$(dirname "$(readlink -f -- "$0")")
target="$HOME/.local/share/claude-top-banner"
unit="$HOME/.config/systemd/user/claude-top-banner.service"

if [ "${1:-}" = --remove ]; then
    systemctl --user disable --now claude-top-banner.service 2>/dev/null || true
    rm -f "$unit" "$target/banner"
    rmdir "$target" 2>/dev/null || true
    systemctl --user daemon-reload
    echo 'Removed the Claude top banner.'
    exit 0
fi

for tool in gcc pkg-config; do
    command -v "$tool" >/dev/null || { echo "Missing $tool. See window-badge/README.md for the packages to install." >&2; exit 1; }
done
pkg-config --exists cairo-xlib x11 xext || { echo 'Missing cairo or X11 development packages. See window-badge/README.md.' >&2; exit 1; }

mkdir -p "$target" "$(dirname "$unit")"
# Build beside the old binary, then swap, so a running banner is never half-written.
gcc -O2 -Wall -o "$target/banner.new" "$here/banner.c" $(pkg-config --cflags --libs cairo-xlib x11 xext) -lm
mv "$target/banner.new" "$target/banner"
cp "$here/claude-top-banner.service" "$unit"
systemctl --user daemon-reload
systemctl --user enable claude-top-banner.service
systemctl --user restart claude-top-banner.service
echo 'The Claude top banner is running. It appears at the top centre of Claude desktop windows.'

# The banner only sees X11/XWayland windows. A Claude started natively on Wayland
# has no X11 window, so the banner runs but never appears: warn instead of failing silently.
if pgrep -f 'claude-desktop.*--ozone-platform=wayland' >/dev/null 2>&1; then
    echo >&2
    echo 'Warning: Claude is running as a native Wayland window, which the banner cannot see.' >&2
    echo 'Start Claude in X11 mode instead: quit it fully, then run' >&2
    echo '    claude-desktop --ozone-platform=x11' >&2
    echo 'To make that the default, see "Claude on Wayland" in window-badge/README.md.' >&2
fi
