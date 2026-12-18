#!/bin/sh
set -eu
exec /bin/bash "$(dirname "$0")/BUILD-MacOS.command" "$@"
