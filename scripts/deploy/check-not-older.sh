#!/usr/bin/env bash
# Refuses to activate a commit that is older than the release already live, so a deploy run
# that finishes late cannot put older code back over a newer one.
# Usage: check-not-older.sh <sha-to-activate> <live-sha>   (run in a checkout with full history
# of main; the workflow fetches main first). <live-sha> may be empty (nothing live yet).
# Exit 1 when <sha-to-activate> is a strict ancestor of <live-sha>; exit 0 otherwise.
set -euo pipefail
sha="${1:?usage: check-not-older.sh <sha> <live-sha>}"
live="${2:-}"

if [ -z "$live" ] || [ "$live" = "$sha" ]; then
  echo "live release: ${live:-none}; activating $sha"
  exit 0
fi
if ! git cat-file -e "$live^{commit}" 2>/dev/null; then
  echo "::warning::live release $live is not in the fetched history; cannot order it against $sha, continuing"
  exit 0
fi
if git merge-base --is-ancestor "$sha" "$live"; then
  echo "::error title=Older commit not activated::$live is already live and is newer than $sha. Not activating the older commit; production is unchanged. To go back on purpose, use the rollback_to input."
  exit 1
fi
echo "live release: $live is not newer than $sha; activating $sha"
