#!/usr/bin/env sh
# Copy the shared runtime into a site Worker's src directory:
#   ./tools/sync-runtime.sh /path/to/site/src
set -eu
src="$(cd "$(dirname "$0")/.." && pwd)/runtime/cloaker.js"
dest="${1:?usage: tools/sync-runtime.sh <site/src dir>}"
mkdir -p "$dest"
cp "$src" "$dest/cloaker.js"
echo "Copied $src -> $dest/cloaker.js"
