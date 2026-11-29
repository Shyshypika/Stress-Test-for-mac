#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ICONSET_DIR="$ROOT_DIR/assets/icon.iconset"
ICON_PNG="$ROOT_DIR/assets/icon.png"

mkdir -p "$ICONSET_DIR"
python3 "$ROOT_DIR/scripts/create_icon.py" "$ICON_PNG"

create_icon() {
  local size="$1"
  local name="$2"
  sips -z "$size" "$size" "$ICON_PNG" --out "$ICONSET_DIR/$name" >/dev/null
}

create_icon 16 icon_16x16.png
create_icon 32 icon_16x16@2x.png
create_icon 32 icon_32x32.png
create_icon 64 icon_32x32@2x.png
create_icon 128 icon_128x128.png
create_icon 256 icon_128x128@2x.png
create_icon 256 icon_256x256.png
create_icon 512 icon_256x256@2x.png
create_icon 512 icon_512x512.png
create_icon 1024 icon_512x512@2x.png

iconutil --convert icns --output "$ROOT_DIR/assets/icon.icns" "$ICONSET_DIR"
