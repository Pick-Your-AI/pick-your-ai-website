import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const VERIFY_LIVE = fileURLToPath(new URL('./verify-live.sh', import.meta.url));
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

function createHarness() {
  const root = mkdtempSync(join(tmpdir(), 'pyai-verify-live-'));
  const binDir = join(root, 'bin');
  const fixtureDir = join(root, 'fixtures');
  mkdirSync(binDir, { recursive: true });
  mkdirSync(fixtureDir, { recursive: true });

  // Deep enough to trigger RecursionError on both CPython <=3.13 (limit 1000) and 3.14+ (C stack guard).
  const nestedJson = join(fixtureDir, 'nested.json');
  writeFileSync(nestedJson, `${'['.repeat(200000)}"PRIVATE"${']'.repeat(200000)}`);

  const curlStub = join(binDir, 'curl');
  writeFileSync(
    curlStub,
    String.raw`#!/usr/bin/env bash
output=/dev/null
headers=/dev/null
while [ "$#" -gt 1 ]; do
  case "$1" in
    -o) output=$2; shift ;;
    -D) headers=$2; shift ;;
  esac
  shift
done
url="$1"
case "$url" in
  */version.json*)
    case "$MODE" in
      offline)
        echo 000
        exit 28 ;;
      partial)
        if [ ! -e "$MOCK_STATE_DIR/partial" ]; then
          touch "$MOCK_STATE_DIR/partial"
          printf '{"commit":"%s"}' "$EXPECTED_COMMIT" > "$output"
          exit 28
        fi
        # An empty 200 response must not reuse the earlier partial body.
        echo 200
        exit 0 ;;
      challenge403)
        printf 'HTTP/2 403\r\nContent-Type: text/html; charset=utf-8\r\nCF-Ray: af0123456789beef-LAX\r\nCf-Mitigated: challenge\r\nSet-Cookie: session=PRIVATE\r\n\r\n' > "$headers"
        echo '<html>PRIVATE</html>' > "$output"
        echo 403
        exit 0 ;;
      origin521)
        printf 'HTTP/2 521\r\nContent-Type: text/html; charset=UTF-8\r\nCF-Ray: 0123456789abcdef-IAD\r\nSet-Cookie: cf_clearance=PRIVATE\r\n\r\n' > "$headers"
        echo '<html>521 Web server is down PRIVATE</html>' > "$output"
        echo 521
        exit 0 ;;
      redirect-then-challenge)
        printf 'HTTP/2 302\r\nLocation: https://demo.invalid/login?token=PRIVATE\r\nCF-Ray: 1111111111111111-SJC\r\nSet-Cookie: first=PRIVATE\r\n\r\nHTTP/2 403\r\nContent-Type: text/html ; boundary=PRIVATE\r\nCF-Ray: af0123456789beef-LAX\r\nCf-Mitigated: challenge\r\nSet-Cookie: second=PRIVATE\r\n\r\n' > "$headers"
        echo '<html>PRIVATE</html>' > "$output"
        echo 403
        exit 0 ;;
      malformed-headers)
        printf 'HTTP/2 503\r\nContent-Type: text/html; boundary=PRIVATE\r\nCF-Ray: PRIVATE\r\nCf-Mitigated: PRIVATE\r\nAuthorization: Bearer PRIVATE\r\n\r\n' > "$headers"
        echo 'PRIVATE' > "$output"
        echo 503
        exit 0 ;;
      non200-valid-json)
        printf 'HTTP/2 503\r\nContent-Type: application/json\r\nCF-Ray: af0123456789beef-LAX\r\nSet-Cookie: token=PRIVATE\r\n\r\n' > "$headers"
        printf '{"commit":"%s","secret":"PRIVATE"}' "$EXPECTED_COMMIT" > "$output"
        echo 503
        exit 0 ;;
      nested503)
        printf 'HTTP/2 503\r\nContent-Type: application/json\r\nCF-Ray: af0123456789beef-LAX\r\nCf-Mitigated: challenge\r\nSet-Cookie: token=PRIVATE\r\n\r\n' > "$headers"
        cp "$NESTED_JSON" "$output"
        echo 503
        exit 0 ;;
      nested200)
        printf 'HTTP/2 200\r\nContent-Type: application/json\r\nCF-Ray: af0123456789beef-LAX\r\nSet-Cookie: token=PRIVATE\r\n\r\n' > "$headers"
        cp "$NESTED_JSON" "$output"
        echo 200
        exit 0 ;;
      invalid-json)
        printf 'HTTP/2 200\r\nContent-Type: application/json\r\nSet-Cookie: token=PRIVATE\r\n\r\n' > "$headers"
        echo '{PRIVATE' > "$output"
        echo 200
        exit 0 ;;
      invalid-commit)
        printf 'HTTP/2 200\r\nContent-Type: application/json\r\nSet-Cookie: token=PRIVATE\r\n\r\n' > "$headers"
        echo '{"commit":"PRIVATE"}' > "$output"
        echo 200
        exit 0 ;;
      json-array)
        printf 'HTTP/2 200\r\nContent-Type: application/json\r\n\r\n' > "$headers"
        echo '["PRIVATE"]' > "$output"
        echo 200
        exit 0 ;;
      stale)
        printf 'HTTP/2 200\r\nContent-Type: application/json\r\n\r\n' > "$headers"
        printf '{"commit":"%s"}' "$PREVIOUS_COMMIT" > "$output"
        echo 200
        exit 0 ;;
      retry)
        if [ ! -e "$MOCK_STATE_DIR/tried" ]; then
          touch "$MOCK_STATE_DIR/tried"
          exit 28
        fi ;;
    esac
    printf 'HTTP/2 200\r\nContent-Type: application/json\r\n\r\n' > "$headers"
    printf '{"commit":"%s"}' "$EXPECTED_COMMIT" > "$output"
    echo 200 ;;
  *'/?v='*)
    printf '<div id="root"></div><script type="module" src="/assets/app-test.js"></script>\n' > "$output"
    printf 'HTTP/2 200\ncontent-type: text/html; charset=utf-8\ncache-control: no-cache\ncontent-security-policy: default-src '\''self'\''\nx-content-type-options: nosniff\nreferrer-policy: strict-origin-when-cross-origin\npermissions-policy: camera=()\nstrict-transport-security: max-age=31536000\n' ;;
  */assets/does-not-exist-*)
    echo 404 ;;
  */assets/*)
    printf 'HTTP/2 200\ncache-control: public, max-age=31536000, immutable\n' ;;
  */catalog)
    if [ "$MODE" = "stale-route" ]; then
      # Return 200 without writing to -o; must not reuse /builder's earlier HTML.
      echo 200
      exit 0
    fi
    printf '<div id="root"></div>\n' > "$output"
    echo 200 ;;
  */contributors|*/contributors/)
    echo '301 https://leaderboard.pickyour.ai/' ;;
  */.well-known/*)
    echo 404 ;;
  http://*)
    echo '301 https://demo.invalid/builder' ;;
  https://www.demo.invalid/*)
    echo '301 https://demo.invalid/builder?x=1' ;;
  *)
    printf '<div id="root"></div>\n' > "$output"
    echo 200 ;;
esac
`,
  );
  chmodSync(curlStub, 0o755);

  let runCounter = 0;
  function verify(mode, { expectSuccess = false, attempts = '2' } = {}) {
    runCounter += 1;
    const stateDir = join(root, `state-${runCounter}`);
    const runTmpDir = join(root, `tmp-${runCounter}`);
    mkdirSync(stateDir, { recursive: true });
    mkdirSync(runTmpDir, { recursive: true });

    const result = spawnSync('bash', [VERIFY_LIVE, SHA_A, 'https://demo.invalid'], {
      env: {
        PATH: `${binDir}:${process.env.PATH}`,
        TMPDIR: runTmpDir,
        VERIFY_ATTEMPTS: attempts,
        VERIFY_SLEEP: '0',
        MODE: mode,
        MOCK_STATE_DIR: stateDir,
        NESTED_JSON: nestedJson,
        EXPECTED_COMMIT: SHA_A,
        PREVIOUS_COMMIT: SHA_B,
      },
      encoding: 'utf8',
    });

    const log = `${result.stdout}${result.stderr}`;
    assert.equal(result.status, expectSuccess ? 0 : 1, log);
    assert.doesNotMatch(log, /PRIVATE/, 'log must never leak response bodies or sensitive headers');
    assert.doesNotMatch(log, /Traceback|RecursionError/, 'log must never print Python tracebacks');
    assert.deepEqual(
      readdirSync(runTmpDir),
      [],
      'verify-live.sh must remove its mktemp scratch directory on exit',
    );
    return { log, stdout: result.stdout, stderr: result.stderr };
  }

  return {
    verify,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test('verify-live.sh uses mktemp scratch files instead of hardcoded /tmp/pyai-* paths', () => {
  const source = readFileSync(VERIFY_LIVE, 'utf8');
  assert.match(source, /mktemp -d/);
  assert.match(source, /trap 'rm -rf "\$scratch"' EXIT/);
  assert.doesNotMatch(source, /\/tmp\/pyai-/);
});

test('verify-live.sh passes immediately on the expected commit and cleans up scratch', (t) => {
  const h = createHarness();
  t.after(() => h.cleanup());

  const { log, stderr } = h.verify('current', { expectSuccess: true });
  assert.match(log, new RegExp(`version\\.json commit = ${SHA_A}`));
  assert.match(log, new RegExp(`Live verification passed for ${SHA_A}`));
  assert.doesNotMatch(log, /attempt 1/);
  assert.equal(stderr, '');
});

test('verify-live.sh retries transient curl failures and passes once the expected commit appears', (t) => {
  const h = createHarness();
  t.after(() => h.cleanup());

  const { log } = h.verify('retry', { expectSuccess: true });
  assert.match(log, /version\.json curl exit 28/);
  assert.match(log, /attempt 1: live commit '<none>'/);
  assert.match(log, new RegExp(`Live verification passed for ${SHA_A}`));
});

test('verify-live.sh reports stale commit SHAs alongside HTTP metadata', (t) => {
  const h = createHarness();
  t.after(() => h.cleanup());

  const { log } = h.verify('stale');
  assert.match(log, /version\.json HTTP 200 type=application\/json cf-ray=- cf-mitigated=-/);
  assert.match(log, new RegExp(`live commit '${SHA_B}'`));
  assert.match(log, new RegExp(`version\\.json commit '${SHA_B}' != ${SHA_A}`));
});

test('verify-live.sh reports curl transport failures explicitly instead of hiding them', (t) => {
  const h = createHarness();
  t.after(() => h.cleanup());

  const { log } = h.verify('offline');
  assert.match(log, /version\.json curl exit 28/);
  assert.match(log, /attempt 1: live commit '<none>'/);
  assert.match(log, new RegExp(`version\\.json commit '<none>' != ${SHA_A}`));
});

test('verify-live.sh reports HTTP 403/503/521 Cloudflare diagnostics without leaking cookies or bodies', (t) => {
  const h = createHarness();
  t.after(() => h.cleanup());

  const challenge = h.verify('challenge403');
  assert.match(
    challenge.stderr,
    /version\.json HTTP 403 type=text\/html cf-ray=af0123456789beef-LAX cf-mitigated=challenge/,
  );

  const origin521 = h.verify('origin521');
  assert.match(
    origin521.stderr,
    /version\.json HTTP 521 type=text\/html cf-ray=0123456789abcdef-IAD cf-mitigated=-/,
  );

  const non200 = h.verify('non200-valid-json');
  assert.match(
    non200.stderr,
    /version\.json HTTP 503 type=application\/json cf-ray=af0123456789beef-LAX cf-mitigated=-/,
  );
  assert.match(non200.log, /live commit '<none>'/);

  const redirected = h.verify('redirect-then-challenge');
  assert.match(
    redirected.stderr,
    /version\.json HTTP 403 type=text\/html cf-ray=af0123456789beef-LAX cf-mitigated=challenge/,
  );
  assert.doesNotMatch(redirected.log, /1111111111111111-SJC/);

  const malformed = h.verify('malformed-headers');
  assert.match(malformed.stderr, /version\.json HTTP 503 type=text\/html cf-ray=- cf-mitigated=-/);
});

test('verify-live.sh truncates scratch files so partial or stale bodies are never reused', (t) => {
  const h = createHarness();
  t.after(() => h.cleanup());

  const partial = h.verify('partial');
  assert.match(partial.stderr, /version\.json curl exit 28/);
  assert.match(partial.stderr, /version\.json HTTP 200 type=- cf-ray=- cf-mitigated=-/);
  assert.match(partial.log, new RegExp(`version\\.json commit '<none>' != ${SHA_A}`));

  const staleRoute = h.verify('stale-route', { attempts: '1' });
  assert.match(staleRoute.log, /ok {3}deep link \/builder/);
  assert.match(staleRoute.log, /FAIL deep link \/catalog/);
});

test('verify-live.sh rejects invalid JSON and non-SHA commits without leaking body text', (t) => {
  const h = createHarness();
  t.after(() => h.cleanup());

  for (const mode of ['invalid-json', 'invalid-commit', 'json-array']) {
    const { log, stderr } = h.verify(mode);
    assert.match(stderr, /version\.json HTTP 200 type=application\/json cf-ray=- cf-mitigated=-/);
    assert.match(log, /live commit '<none>'/);
  }
});

test('verify-live.sh handles deeply nested JSON on HTTP 503 and HTTP 200 without traceback or leaks', (t) => {
  const h = createHarness();
  t.after(() => h.cleanup());

  const nested503 = h.verify('nested503');
  assert.match(
    nested503.stderr,
    /version\.json HTTP 503 type=application\/json cf-ray=af0123456789beef-LAX cf-mitigated=challenge/,
  );
  assert.match(nested503.log, /live commit '<none>'/);

  const nested200 = h.verify('nested200');
  assert.match(
    nested200.stderr,
    /version\.json HTTP 200 type=application\/json cf-ray=af0123456789beef-LAX cf-mitigated=-/,
  );
  assert.match(nested200.log, /live commit '<none>'/);
  assert.match(nested200.log, new RegExp(`version\\.json commit '<none>' != ${SHA_A}`));
});
