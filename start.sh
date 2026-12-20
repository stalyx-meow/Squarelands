#!/bin/sh
set -e
cd -P -- "$(dirname -- "$0")"
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' 2>/dev/null; then
  echo 'Squarelands requires Node.js 24 or newer. Install it from https://nodejs.org/ and try again.' >&2
  exit 1
fi
exec node server/index.js --open
