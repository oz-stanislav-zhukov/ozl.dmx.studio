#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/desktop"
npm ci --include=dev --no-audit --no-fund
node build.cjs macos "$@"
