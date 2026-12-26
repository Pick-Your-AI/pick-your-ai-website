#!/usr/bin/env bash
# Verifies the live site through Cloudflare after an activation.
# Usage: verify-live.sh <expected-sha> [base-url]
# Exits non-zero (and prints why) unless every check passes.
set -uo pipefail

SHA="${1:?expected sha}"
BASE="${2:-${PRODUCTION_URL:-https://pickyour.ai}}"
BASE="${BASE%/}"
HOST="${BASE#https://}"
ATTEMPTS="${VERIFY_ATTEMPTS:-12}"
SLEEP="${VERIFY_SLEEP:-5}"
UA="pickyour-deploy-verify/1.0 (+https://github.com/Pick-Your-AI/pickyour.ai)"
fail=0

c() { curl -sS --proto '=https' --tlsv1.2 -A "$UA" -H 'Cache-Control: no-cache' -H 'Pragma: no-cache' "$@"; }
ok() { echo "  ok   $*"; }
bad() { echo "  FAIL $*"; fail=1; }

scratch="$(mktemp -d)" || exit 1
trap 'rm -rf "$scratch"' EXIT

echo "Verifying $BASE serves commit $SHA"

# 1. version.json (cache-busted) must report the expected commit. Retry while the edge/origin settle.
# Log only bounded metadata on a mismatch so challenges, stale builds and transport errors are distinct.
read_version() {
  python3 - "$scratch" "$1" "$SHA" <<'PY'
import json, re, sys
from pathlib import Path

folder, status, expected = sys.argv[1:]
commit = None
if status == "200":
    try:
        commit = json.loads((Path(folder) / "version").read_bytes())["commit"]
    except (OSError, ValueError, KeyError, TypeError, RecursionError):
        commit = None
if isinstance(commit, str) and re.fullmatch(r"[0-9a-f]{40}", commit):
    print(commit)
    if commit == expected:
        sys.exit(0)

# Headers can include cookies and redirects. Keep just the final response's diagnostic fields.
headers = {}
for line in (Path(folder) / "headers").read_bytes().decode("latin-1").splitlines():
    if line.startswith("HTTP/"):
        headers.clear()
    key, sep, value = line.partition(":")
    if sep:
        headers[key.lower().strip()] = value.strip()

def field(name, pattern):
    value = headers.get(name, "").split(";")[0].strip()
    return value if re.fullmatch(pattern, value) else "-"

code = status if re.fullmatch(r"[0-9]{3}", status) else "-"
media = field("content-type", r"[a-zA-Z0-9.+-]{1,24}/[a-zA-Z0-9.+-]{1,64}")
ray = field("cf-ray", r"[a-fA-F0-9]{16}(?:-[A-Z]{3})?")
mitigation = field("cf-mitigated", "challenge")
print(f"  version.json HTTP {code} type={media} cf-ray={ray} cf-mitigated={mitigation}", file=sys.stderr)
PY
}

live=""
for i in $(seq 1 "$ATTEMPTS"); do
  live=""
  : > "$scratch/version" || exit 1
  : > "$scratch/headers" || exit 1
  if status="$(c --max-time 15 -D "$scratch/headers" -o "$scratch/version" -w '%{http_code}' "$BASE/version.json?v=$SHA-$(date +%s)-$i")"; then
    live="$(read_version "$status")" || live=""
  else
    echo "  version.json curl exit $?" >&2
  fi
  [ "$live" = "$SHA" ] && break
  echo "  ..   attempt $i: live commit '${live:-<none>}', waiting ${SLEEP}s"
  sleep "$SLEEP"
done
[ "$live" = "$SHA" ] && ok "version.json commit = $SHA" || bad "version.json commit '${live:-<none>}' != $SHA"

# 2. Home page over HTTPS: 200, HTML, revalidating cache policy, security headers.
: > "$scratch/index.html" || exit 1
hdr="$(c -o "$scratch/index.html" -D - --max-time 15 "$BASE/?v=$SHA")"
code="$(printf '%s' "$hdr" | head -1 | awk '{print $2}')"
[ "$code" = "200" ] && ok "GET / → 200" || bad "GET / → $code"
grep -qi '^content-type: text/html' <<<"$hdr" && ok "/ is text/html" || bad "/ content-type"
grep -qi '^cache-control:.*no-cache' <<<"$hdr" && ok "/ Cache-Control no-cache" || bad "/ missing Cache-Control no-cache"
for h in content-security-policy x-content-type-options referrer-policy permissions-policy strict-transport-security; do
  grep -qi "^$h:" <<<"$hdr" && ok "header $h" || bad "missing header $h"
done
grep -q 'id="root"' "$scratch/index.html" && ok "index.html has #root" || bad "index.html has no #root"

# 3. Every asset referenced by index.html loads (200, immutable cache).
assets="$(grep -oE '/assets/[^"'"'"' >]+' "$scratch/index.html" | sort -u)"
[ -n "$assets" ] || bad "no /assets/ references in index.html"
for a in $assets; do
  ah="$(c -o /dev/null -D - --max-time 15 "$BASE$a")"
  acode="$(printf '%s' "$ah" | head -1 | awk '{print $2}')"
  [ "$acode" = "200" ] && ok "GET $a → 200" || bad "GET $a → $acode"
  grep -qi '^cache-control:.*immutable' <<<"$ah" || bad "$a not served immutable"
done

# 4. SPA deep links refresh to index.html (200 HTML), unknown asset is a real 404.
for route in /builder /catalog /compare /methodology /about "/some/unknown/deep/link"; do
  : > "$scratch/route.html" || exit 1
  rcode="$(c -o "$scratch/route.html" -w '%{http_code}' --max-time 15 "$BASE$route")"
  if [ "$rcode" = "200" ] && grep -q 'id="root"' "$scratch/route.html"; then ok "deep link $route → 200 SPA"; else bad "deep link $route → $rcode"; fi
done
mcode="$(c -o /dev/null -w '%{http_code}' --max-time 15 "$BASE/assets/does-not-exist-$SHA.js")"
[ "$mcode" = "404" ] && ok "missing asset → 404" || bad "missing asset → $mcode (expected 404)"

# 5. Canonical & legacy redirects: http → https, www → apex, /contributors → leaderboard.
loc="$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' -A "$UA" --max-time 15 "http://$HOST/builder")"
[[ "$loc" == 30[18]\ https://$HOST/builder ]] && ok "http → https ($loc)" || bad "http redirect: $loc"
loc="$(c -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 15 "https://www.$HOST/builder?x=1")"
[[ "$loc" == "301 https://$HOST/builder?x=1" ]] && ok "www → apex ($loc)" || bad "www redirect: $loc"
for legacy in /contributors /contributors/; do
  loc="$(c -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 15 "$BASE$legacy")"
  [[ "$loc" == "301 https://leaderboard.pickyour.ai/" ]] && ok "$legacy → leaderboard ($loc)" || bad "$legacy redirect: $loc"
done

# 6. Preserved paths are not swallowed by the SPA fallback.
: > "$scratch/well-known" || exit 1
wk="$(c -o "$scratch/well-known" -w '%{http_code}' --max-time 15 "$BASE/.well-known/pyai-nonexistent")"
if [ "$wk" != "200" ] || ! grep -q 'id="root"' "$scratch/well-known"; then ok "/.well-known not rewritten ($wk)"; else bad "/.well-known served SPA"; fi

if [ "$fail" -ne 0 ]; then echo "Live verification FAILED"; exit 1; fi
echo "Live verification passed for $SHA"
