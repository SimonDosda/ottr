#!/bin/sh
set -eu

if [ "$(uname -s)" != "Darwin" ]; then
  echo "This script installs OTTR on macOS. For Windows and Linux, download it from https://simondosda.github.io/ottr/" >&2
  exit 1
fi

case "$(uname -m)" in
  arm64) arch=aarch64 ;;
  x86_64) arch=x64 ;;
  *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

url="https://github.com/SimonDosda/ottr/releases/latest/download/OTTR_${arch}.app.tar.gz"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

echo "Downloading OTTR for ${arch}..."
curl -fsSL "$url" | tar -xz -C "$tmp"

osascript -e 'quit app "OTTR"' 2>/dev/null || true
rm -rf /Applications/OTTR.app
mv "$tmp/OTTR.app" /Applications/

echo "OTTR is installed in /Applications."
open /Applications/OTTR.app
