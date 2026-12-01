#!/bin/sh
set -eu

releases="https://github.com/SimonDosda/ottr/releases/latest/download"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

install_macos() {
  case "$(uname -m)" in
    arm64) arch=aarch64 ;;
    x86_64) arch=x64 ;;
    *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
  esac

  echo "Downloading OTTR for macOS (${arch})..."
  curl -fsSL "${releases}/OTTR_${arch}.app.tar.gz" | tar -xz -C "$tmp"

  osascript -e 'quit app "OTTR"' 2>/dev/null || true
  rm -rf /Applications/OTTR.app
  mv "$tmp/OTTR.app" /Applications/

  echo "OTTR is installed in /Applications."
  open /Applications/OTTR.app
}

has_fuse2() {
  { ldconfig -p 2>/dev/null || /sbin/ldconfig -p 2>/dev/null; } | grep -q 'libfuse\.so\.2'
}

install_linux() {
  if [ "$(uname -m)" != "x86_64" ]; then
    echo "OTTR is only built for x86_64 Linux, not $(uname -m)." >&2
    exit 1
  fi

  appimage_url="$(curl -fsSL "${releases}/latest.json" | grep -o 'https://[^"]*_amd64\.AppImage' | head -n 1)"
  if [ -z "$appimage_url" ]; then
    echo "Could not find the OTTR AppImage in the latest release." >&2
    exit 1
  fi

  bin_dir="$HOME/.local/bin"
  data_dir="${XDG_DATA_HOME:-$HOME/.local/share}"
  mkdir -p "$bin_dir" "$data_dir/applications" "$data_dir/icons/hicolor/scalable/apps"

  echo "Downloading OTTR for Linux..."
  curl -fsSL -o "$tmp/ottr" "$appimage_url"
  chmod +x "$tmp/ottr"
  mv "$tmp/ottr" "$bin_dir/ottr"

  curl -fsSL -o "$data_dir/icons/hicolor/scalable/apps/ottr.svg" https://simondosda.github.io/ottr/icon.svg
  cat > "$data_dir/applications/ottr.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=OTTR
Comment=Databases. Made delightful.
Exec=$bin_dir/ottr
Icon=ottr
Categories=Development;Database;
Terminal=false
EOF

  echo "OTTR is installed in $bin_dir/ottr and in your applications menu."

  if ! has_fuse2; then
    echo
    echo "OTTR needs FUSE 2 to run, and it does not seem to be installed. Install it with:"
    echo "  Ubuntu 24.04 and later:  sudo apt install libfuse2t64"
    echo "  Older Ubuntu and Debian: sudo apt install libfuse2"
    echo "  Fedora:                  sudo dnf install fuse-libs"
    echo "  Arch:                    sudo pacman -S fuse2"
  fi
}

case "$(uname -s)" in
  Darwin) install_macos ;;
  Linux) install_linux ;;
  *) echo "This script installs OTTR on macOS and Linux. For Windows, download it from https://simondosda.github.io/ottr/" >&2; exit 1 ;;
esac
