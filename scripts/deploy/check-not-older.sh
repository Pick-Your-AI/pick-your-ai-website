#!/usr/bin/env bash
# Refuses to activate a commit that is older than the release already live, so a deploy run
# that finishes late cannot put older code back over a newer one.
# Usage: check-not-older.sh <sha-to-activate> <live-sha>   (run in a checkout with full history
# of main; the workflow fetches main first). <live-sha> may be empty (nothing live yet).
# Exit 1 when <sha-to-activate> is a strict ancestor of <live-sha> or when ordering cannot be
# proven (missing commit or merge-base error); exit 0 only when activation is safe.
set -euo pipefail
sha="${1:?usage: check-not-older.sh <sha> <live-sha>}"
live="${2:-}"

if ! git cat-file -e "$sha^{commit}" 2>/dev/null; then
  echo "::error title=Commit order check failed::target commit $sha is not in the fetched history; refusing to activate without ordering proof. Production docroot is unchanged."
  exit 1
fi
if [ -z "$live" ] || [ "$live" = "$sha" ]; then
  echo "live release: ${live:-none}; activating $sha"
  exit 0
fi
if ! git cat-file -e "$live^{commit}" 2>/dev/null; then
  echo "::error title=Commit order check failed::live release $live is not in the fetched history; refusing to activate $sha without ordering proof. Production docroot is unchanged."
  exit 1
fi
rc=0
git merge-base --is-ancestor "$sha" "$live" || rc=$?
if [ "$rc" -eq 0 ]; then
  echo "::error title=Older commit not activated::$live is already live and is newer than $sha. Not activating the older commit; production docroot is unchanged. To go back on purpose, use the rollback_to input."
  exit 1
fi
if [ "$rc" -ne 1 ]; then
  echo "::error title=Commit order check failed::git merge-base failed (exit $rc) comparing $sha against live release $live; refusing to activate. Production docroot is unchanged."
  exit 1
fi
echo "live release: $live is not newer than $sha; activating $sha"
