#!/usr/bin/env sh
# Runtime source of truth: runtime/cloaker.js.
#   1. Refresh runtime/cloaker.txt (the text copy embedded in the central Worker and uploaded by Deploy).
#   2. Optionally copy runtime/cloaker.js into a site Worker's src directory:
#        ./tools/sync-runtime.sh /path/to/site/src
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
cp "$root/runtime/cloaker.js" "$root/runtime/cloaker.txt"
echo "Refreshed $root/runtime/cloaker.txt"
if [ "$#" -ge 1 ] && [ -n "$1" ]; then
  mkdir -p "$1"
  cp "$root/runtime/cloaker.js" "$1/cloaker.js"
  echo "Copied cloaker.js -> $1/cloaker.js"
fi
