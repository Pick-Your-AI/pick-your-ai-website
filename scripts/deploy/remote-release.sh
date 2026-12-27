#!/usr/bin/env bash
# Server-side release manager for PickYour.AI on GoDaddy cPanel shared hosting.
# Runs on the host over SSH, streamed by the workflow:  ssh host 'bash -s' -- <cmd> [args] < remote-release.sh
#
# Layout (all under the deploy user's home; nothing outside DOCROOT and RELEASES is touched):
#   ~/pickyour-releases/<sha>/          one immutable copy of dist/ per commit
#   ~/pickyour-releases/.state/current  sha of the active release
#   ~/pickyour-releases/.state/previous sha that was active before it (rollback target)
#   ~/pickyour-releases/.state/restore  sha that was live when the last activation started, or `none`
#                                       if it was a first deploy into an empty docroot
#   ~/pickyour-releases/.state/restore-id  id of the activation that wrote .state/restore, then what it wrote
#   ~/pickyour-releases/.state/log      append-only activation log
#   ~/pickyour-releases/backups/        tarball of the docroot taken before each activation
#   ~/.deploy.lock                      shared GoDaddy host deploy lock (acquired first)
#   ~/pickyour-releases/.lock           website release lock (acquired second)
#
# Commands:
#   prepare <sha>            print the staging dir to rsync into (creates it)
#   finalize <sha>           move the staged upload into place as releases/<sha>
#   validate <sha>           check the release is complete and stamped with <sha>
#   activate <sha> [id]      back up docroot, then sync releases/<sha> into it; <id> names this
#                            activation (the workflow passes <run id>-<attempt>)
#   restore [id]             return to what was live before the last activation (or empty docroot).
#                            With <id>, do nothing unless that activation recorded the restore point,
#                            so a run whose activation never started cannot restore a stale one.
#   status                   print current/previous/available releases
#   prune [keep]             keep the newest <keep> releases (default 5) plus current/previous/restore
set -euo pipefail
umask 022

DOCROOT="${PYAI_DOCROOT:-$HOME/public_html/pickyour.ai}"
RELEASES="$HOME/pickyour-releases"
STATE="$RELEASES/.state"
BACKUPS="$RELEASES/backups"
HOST_LOCK="$HOME/.deploy.lock"
LOCK="$RELEASES/.lock"
PRESERVE=(.well-known cgi-bin)

die() { echo "remote-release: $*" >&2; exit 1; }
log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >>"$STATE/log"; echo "$*"; }
need_sha() { [[ "${1:-}" =~ ^[0-9a-f]{40}$ ]] || die "expected a full 40-char commit sha, got '${1:-}'"; }
check_id() { [[ "${1:-}" =~ ^[0-9A-Za-z._-]{0,64}$ ]] || die "invalid activation id '${1:-}'"; }
# Write a state file by renaming a finished copy over it: a killed run or a full disk cannot empty it.
put_state() { printf '%s\n' "$2" >"$STATE/$1.tmp" && mv -f "$STATE/$1.tmp" "$STATE/$1"; }

# Safety rails: refuse to run against anything but the addon docroot.
[[ "$DOCROOT" == "$HOME/public_html/pickyour.ai" ]] || die "unexpected docroot $DOCROOT"
[ -d "$DOCROOT" ] || die "docroot $DOCROOT does not exist"

# Serialize release operations across all sites on this GoDaddy host (HOST_LOCK first)
# and within pickyour.ai (LOCK second); `status` stays lock-free.
acquire_locks() {
  exec 8>"$HOST_LOCK"
  flock -w 300 8 || die "timed out waiting for host deploy lock"
  mkdir -p "$STATE" "$BACKUPS"
  exec 9>"$LOCK"
  flock -w 300 9 || die "timed out waiting for release lock"
}

# Nothing in the docroot but the preserved paths. If it can't be listed, it does not count as empty.
docroot_is_empty() {
  local found p
  found="$(ls -A "$DOCROOT")" || return 1
  for p in "${PRESERVE[@]}"; do found="$(grep -vxF -e "$p" <<<"$found" || true)"; done
  [ -z "$found" ]
}

sync_into_docroot() {
  local src="$1" mode ex=() p
  # --delay-updates stages every changed file and renames them all at the end, so the
  # docroot flips from old to new in one short burst; --delete-delay removes stale files
  # afterwards. Excluded paths (.well-known, cgi-bin) are never modified or deleted.
  # -rlt only (no -p/-g/-o): never copy the source dir's mode/group onto the docroot itself.
  # No process substitution here: CloudLinux CageFS has no /dev/fd.
  for p in "${PRESERVE[@]}"; do ex+=("--exclude=/$p"); done
  mode="$(stat -c %a "$DOCROOT")"
  rsync -rlt --delete-delay --delay-updates "${ex[@]}" "$src/" "$DOCROOT/"
  [ "$(stat -c %a "$DOCROOT")" = "$mode" ] || chmod "$mode" "$DOCROOT"
}

backup_docroot() {
  local stamp; stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  tar -C "$DOCROOT" --exclude=./.well-known --exclude=./cgi-bin -czf "$BACKUPS/docroot-$stamp.tgz" .
  # Keep the 5 most recent backups.
  ls -1t "$BACKUPS"/docroot-*.tgz 2>/dev/null | tail -n +6 | xargs -r rm -f --
}

validate() {
  local sha="$1" dir="$RELEASES/$1"
  [ -d "$dir" ] || die "release $sha not found on host"
  [ -s "$dir/index.html" ] || die "release $sha has no index.html"
  [ -s "$dir/.htaccess" ] || die "release $sha has no .htaccess"
  [ -d "$dir/assets" ] || die "release $sha has no assets/"
  ls "$dir"/assets/*.js >/dev/null 2>&1 || die "release $sha has no JS assets"
  python3 - "$dir/version.json" "$sha" <<'PY' || die "release $sha version.json does not match"
import json, sys
v = json.load(open(sys.argv[1]))
assert v["commit"] == sys.argv[2], f"commit {v['commit']} != {sys.argv[2]}"
for k in ("builtAt", "contractVersion", "contractSourceSha", "dataMode"):
    assert v.get(k), f"missing {k}"
PY
  # Every asset referenced by index.html must exist in the release.
  local ref
  for ref in $(grep -oE '/assets/[^"'"'"' >]+' "$dir/index.html" | sort -u); do
    [ -f "$dir$ref" ] || die "index.html references missing $ref"
  done
  echo "release $sha valid"
}

cmd="${1:-}"; shift || true
case "$cmd" in
  prepare)
    need_sha "${1:-}"
    acquire_locks
    staging="$RELEASES/.incoming-$1"
    rm -rf "$staging"
    # Seed from the newest existing release so rsync only transfers what changed.
    seed="$(cat "$STATE/current" 2>/dev/null || true)"
    if [ -n "$seed" ] && [ -d "$RELEASES/$seed" ]; then cp -a "$RELEASES/$seed" "$staging"; else mkdir -p "$staging"; fi
    echo "$staging"
    ;;
  finalize)
    need_sha "${1:-}"
    acquire_locks
    staging="$RELEASES/.incoming-$1"
    [ -d "$staging" ] || die "nothing staged for $1"
    rm -rf "${RELEASES:?}/$1"
    mv "$staging" "$RELEASES/$1"
    touch "$RELEASES/$1"
    echo "finalized $1"
    ;;
  validate)
    need_sha "${1:-}"
    acquire_locks
    validate "$1"
    ;;
  activate)
    need_sha "${1:-}"; sha="$1"; id="${2:-}"; check_id "$id"
    acquire_locks
    validate "$sha" >/dev/null
    cur="$(cat "$STATE/current" 2>/dev/null || true)"
    # Record what is live *before* touching the docroot, so `restore` returns to it even if
    # this activation dies halfway through. The id ties the restore point to this activation.
    # `none` is only written for an empty docroot: `current` is also empty when it was lost.
    target="$cur"
    if [ -z "$cur" ] && docroot_is_empty; then target=none; fi
    put_state restore "$target"
    put_state restore-id "$id $target"
    echo "restore-target-recorded"
    backup_docroot
    if [ "$cur" != "$sha" ]; then echo "$cur" >"$STATE/previous"; fi
    echo "$sha" >"$STATE/current"
    sync_into_docroot "$RELEASES/$sha"
    for p in "${PRESERVE[@]}"; do [ -e "$DOCROOT/$p" ] || die "preserved path $p missing after activation"; done
    log "activated $sha (was: ${cur:-none})"
    ;;
  restore)
    acquire_locks
    # Return to whatever was live before the most recent activation.
    id="${1:-}"; check_id "$id"
    target="$(cat "$STATE/restore" 2>/dev/null || true)"
    failed="$(cat "$STATE/current" 2>/dev/null || true)"
    owner="$(cat "$STATE/restore-id" 2>/dev/null || true)"
    if [ -n "$id" ] && [ "$id" != "${owner%% *}" ]; then
      # That activation never got as far as recording a restore point, so it did not touch the
      # docroot: the restore point on file belongs to an earlier activation and is stale.
      log "restore skipped: activation $id recorded no restore point; ${failed:-nothing} stays live"
      exit 0
    fi
    # A lost or damaged value must not read as "nothing was live", and with an id it must be the
    # value that activation recorded, not one that a later activation left behind.
    if ! [[ "$target" =~ ^(none|[0-9a-f]{40})$ ]] || { [ -n "$id" ] && [ "$owner" != "$id $target" ]; }; then
      die "no usable restore point on the host (missing, damaged or not matching the activation id); docroot left as is (${failed:-none}). Roll back by sha instead: docs/operations/backup-and-rollback.md"
    fi
    if [ "$target" != none ] && [ ! -d "$RELEASES/$target" ]; then
      die "restore target $target is no longer on the host; docroot left as is (${failed:-none})"
    fi
    if [ "$target" != none ]; then
      validate "$target" >/dev/null
      sync_into_docroot "$RELEASES/$target"
      echo "$target" >"$STATE/current"
      log "restored $target (replacing ${failed:-none})"
    else
      # First-ever deploy failed: return the docroot to its pre-deploy state
      # (only the preserved .well-known and cgi-bin).
      empty="$RELEASES/.empty"
      rm -rf "$empty"; mkdir -m 755 "$empty"
      sync_into_docroot "$empty"
      rmdir "$empty"
      : >"$STATE/current"
      log "restored empty docroot (nothing was live before; replaced ${failed:-none})"
    fi
    ;;
  status)
    echo "current=$(cat "$STATE/current" 2>/dev/null || true)"
    echo "previous=$(cat "$STATE/previous" 2>/dev/null || true)"
    echo "releases:"
    if [ -d "$RELEASES" ]; then
      ls -1t "$RELEASES" | grep -E '^[0-9a-f]{40}$' || true
    fi
    echo "docroot:"; ls -A "$DOCROOT"
    ;;
  prune)
    acquire_locks
    keep="${1:-5}"
    cur="$(cat "$STATE/current" 2>/dev/null || true)"
    prev="$(cat "$STATE/previous" 2>/dev/null || true)"
    rst="$(cat "$STATE/restore" 2>/dev/null || true)"
    rm -rf "$RELEASES"/.incoming-*
    n=0
    for r in $(ls -1t "$RELEASES" | grep -E '^[0-9a-f]{40}$'); do
      n=$((n + 1))
      if [ "$n" -le "$keep" ] || [ "$r" = "$cur" ] || [ "$r" = "$prev" ] || [ "$r" = "$rst" ]; then continue; fi
      rm -rf "${RELEASES:?}/$r"
      log "pruned $r"
    done
    ;;
  *)
    die "unknown command '$cmd' (prepare|finalize|validate|activate|restore|status|prune)"
    ;;
esac
