#!/usr/bin/env bash
# Puts the pinned OpenScreen release (https://github.com/getopenscreen/openscreen, MIT) in .tools/openscreen/, where
# openscreen.mjs looks for it. It fetches the Linux AppImage, checks it against the SHA-512 pinned below, and extracts it
# (--appimage-extract, so no FUSE is needed). Running it again is a no-op; delete .tools/ to start over.
#
#   scripts/docs-media/setup-openscreen.sh
#   OPENSCREEN_APPIMAGE=/path/to/Openscreen-Linux-2.4.0.AppImage scripts/docs-media/setup-openscreen.sh   (no download)
#
# To move to a newer release: set VERSION, and SHA512 to the `sha512` of its AppImage in that release's latest-linux.yml.
set -euo pipefail

VERSION=2.4.0
SHA512='9oN2Sx64GV6APkQYYvYEeothLU/prhxX4oeo8Od6gT879FPPeH2XogrXIGVCq9B95IWpOovzxr3OYOzYAW8Mkg=='

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
dir="$here/.tools/openscreen"
app="$dir/Openscreen-Linux-$VERSION.AppImage"

if [ -x "$dir/squashfs-root/openscreen" ] && [ "$(cat "$dir/.version" 2>/dev/null)" = "$VERSION" ]; then
  echo "OpenScreen $VERSION is in place: $dir/squashfs-root/openscreen"
else
  mkdir -p "$dir"
  if [ -n "${OPENSCREEN_APPIMAGE:-}" ]; then
    cp "$OPENSCREEN_APPIMAGE" "$app.part"
  else
    curl -fL --retry 3 -o "$app.part" "https://github.com/getopenscreen/openscreen/releases/download/v$VERSION/Openscreen-Linux-$VERSION.AppImage"
  fi
  got="$(openssl dgst -sha512 -binary "$app.part" | base64 -w0)"
  if [ "$got" != "$SHA512" ]; then
    rm -f "$app.part"
    echo "OpenScreen $VERSION: checksum mismatch (got $got), nothing installed" >&2
    exit 1
  fi
  mv "$app.part" "$app"
  chmod +x "$app"
  rm -rf "$dir/squashfs-root"
  (cd "$dir" && "$app" --appimage-extract >/dev/null)
  rm -f "$app"
  echo "$VERSION" >"$dir/.version"
  echo "OpenScreen $VERSION installed: $dir/squashfs-root/openscreen"
fi

# What the captures need from the system: an X display for the Electron app, ffmpeg with libx264 for the encodes, and a
# software Vulkan driver (Mesa's lavapipe) for OpenScreen's export on a machine without a GPU.
missing=()
command -v Xvfb >/dev/null || missing+=(xvfb)
command -v ffmpeg >/dev/null || missing+=(ffmpeg)
ls /usr/share/vulkan/icd.d/lvp_icd*.json >/dev/null 2>&1 || missing+=(mesa-vulkan-drivers)
if [ "${#missing[@]}" -gt 0 ]; then
  echo "also needed (Debian/Ubuntu): sudo apt-get install ${missing[*]}" >&2
  exit 1
fi
echo "Xvfb, ffmpeg and lavapipe are present"
