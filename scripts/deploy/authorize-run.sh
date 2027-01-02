#!/usr/bin/env bash
# Decides whether a Deploy production run may touch production, and fails the run visibly when
# it may not (a run whose jobs are all skipped would otherwise end green with nothing deployed).
# Allowed: the first attempt (RUN_ATTEMPT=1) of a push to main by the merging user, or any run
# on main whose triggering user is listed in DEPLOY_DISPATCHERS. Re-runs (RUN_ATTEMPT > 1), even
# by the original merging user, require DEPLOY_DISPATCHERS. The list is comma-separated; spaces
# around logins are ignored and logins compare case-insensitively, as GitHub logins do.
# Inputs (env): EVENT_NAME, REF, ACTOR, TRIGGERING_ACTOR, RUN_ATTEMPT, DEPLOY_DISPATCHERS (may be empty).
# Output: allowed=true in $GITHUB_OUTPUT (when set) and exit 0, or an error annotation and exit 1.
set -euo pipefail
: "${EVENT_NAME:?}" "${REF:?}" "${ACTOR:?}" "${TRIGGERING_ACTOR:?}" "${RUN_ATTEMPT:?}"

fail() {
  echo "::error title=Production not touched::$*"
  exit 1
}

[ "$REF" = refs/heads/main ] || fail "Deploy production runs only on main, not $REF. Nothing was deployed or rolled back."

if [ "$EVENT_NAME" = push ] && [ "$RUN_ATTEMPT" = 1 ] && [ "$TRIGGERING_ACTOR" = "$ACTOR" ]; then
  why="first attempt of push to main by $ACTOR"
else
  listed=no
  # Works on Bash 3.2 too, which macOS ships: no ${login,,}, and `:-` keeps an empty list valid.
  shopt -s nocasematch
  IFS=',' read -r -a logins <<<"${DEPLOY_DISPATCHERS:-}"
  for login in "${logins[@]:-}"; do
    login="${login//[[:space:]]/}"
    if [[ -n "$login" && "$login" == "$TRIGGERING_ACTOR" ]]; then listed=yes; fi
  done
  [ "$listed" = yes ] || fail "$TRIGGERING_ACTOR is not in the DEPLOY_DISPATCHERS repository variable, so this $EVENT_NAME run (attempt $RUN_ATTEMPT) may not deploy or roll back. Nothing was deployed or rolled back. Ask a repository admin to add the login, then run it again."
  why="$TRIGGERING_ACTOR is in DEPLOY_DISPATCHERS"
fi

echo "allowed: $why"
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "allowed=true" >>"$GITHUB_OUTPUT"; fi
