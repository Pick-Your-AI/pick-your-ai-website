import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Runs the real remote-release.sh against a throwaway HOME. rsync is replaced by a stand-in
// that mirrors src into dst (minus --exclude paths), which is all the script relies on.
const SCRIPT = fileURLToPath(new URL('./remote-release.sh', import.meta.url));
const FAKE_RSYNC = `#!/usr/bin/env python3
import os, shutil, sys
args = [a for a in sys.argv[1:] if not a.startswith('-')]
ex = [a.split('=', 1)[1].lstrip('/') for a in sys.argv[1:] if a.startswith('--exclude=')]
src, dst = args[-2], args[-1]
for n in os.listdir(dst):
    if n in ex: continue
    p = os.path.join(dst, n)
    shutil.rmtree(p) if os.path.isdir(p) and not os.path.islink(p) else os.remove(p)
for n in os.listdir(src):
    if n in ex: continue
    s, d = os.path.join(src, n), os.path.join(dst, n)
    shutil.copytree(s, d) if os.path.isdir(s) else shutil.copy(s, d)
`;
const [A, B, C, D] = ['a', 'b', 'c', 'd'].map((c) => c.repeat(40));

async function host() {
  const home = await mkdtemp(join(tmpdir(), 'pyai-release-'));
  const bin = join(home, 'bin');
  const docroot = join(home, 'public_html/pickyour.ai');
  const releases = join(home, 'pickyour-releases');
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, 'rsync'), FAKE_RSYNC);
  await chmod(join(bin, 'rsync'), 0o755);
  // macOS has no flock and its stat takes other options. Linux always runs the real ones.
  if (process.platform === 'darwin') {
    const tools = { flock: 'exit 0', stat: 'exec /usr/bin/stat -f %Lp "$3"' };
    for (const [name, body] of Object.entries(tools))
      await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  }
  await mkdir(join(docroot, '.well-known'), { recursive: true });
  await mkdir(join(docroot, 'cgi-bin'));
  const env = { HOME: home, PATH: `${bin}:${process.env.PATH}` };
  const rr = (...args) =>
    spawnSync('bash', ['-s', '--', ...args], {
      input: spawnSync('cat', [SCRIPT]).stdout,
      env,
      encoding: 'utf8',
    });
  const release = async (sha, mtime) => {
    const dir = join(releases, sha);
    await mkdir(join(dir, 'assets'), { recursive: true });
    await writeFile(join(dir, 'index.html'), '<html><script src="/assets/a.js"></script></html>');
    await writeFile(join(dir, 'assets/a.js'), 'x');
    await writeFile(join(dir, '.htaccess'), 'x');
    await writeFile(
      join(dir, 'version.json'),
      JSON.stringify({
        commit: sha,
        builtAt: 'x',
        contractVersion: '1',
        contractSourceSha: 's',
        dataMode: 'fixture',
      }),
    );
    if (mtime) await utimes(dir, new Date(mtime), new Date(mtime));
  };
  const live = async () => JSON.parse(await readFile(join(docroot, 'version.json'), 'utf8')).commit;
  const state = async (name) => (await readFile(join(releases, '.state', name), 'utf8')).trim();
  const ok = (r) => assert.equal(r.status, 0, r.stdout + r.stderr);
  return { home, docroot, releases, rr, release, live, state, ok };
}

test('restore with an activation id that never recorded a restore point changes nothing', async () => {
  const h = await host();
  try {
    for (const [i, sha] of [A, B, C].entries()) {
      await h.release(sha);
      h.ok(h.rr('activate', sha, `run-${i}`));
    }
    await h.release(D);
    // The workflow's Activate step for D failed before the script ran (ssh drop, lock timeout),
    // then "Restore previous release on failure" ran for that run.
    const r = h.rr('restore', 'run-d');
    h.ok(r);
    assert.match(r.stdout, /restore skipped/);
    assert.equal(await h.live(), C);
    assert.equal(await h.state('current'), C);
  } finally {
    await rm(h.home, { recursive: true, force: true });
  }
});

test('restore with the id of an activation that did run returns to what was live before', async () => {
  const h = await host();
  try {
    for (const [i, sha] of [A, B].entries()) {
      await h.release(sha);
      h.ok(h.rr('activate', sha, `run-${i}`));
    }
    assert.equal(await h.live(), B);
    h.ok(h.rr('restore', 'run-1'));
    assert.equal(await h.live(), A);
    assert.equal(await h.state('current'), A);
    // Without an id (manual operator use), restore still uses the recorded restore point.
    await h.release(C);
    h.ok(h.rr('activate', C, 'run-2'));
    h.ok(h.rr('restore'));
    assert.equal(await h.live(), A);
  } finally {
    await rm(h.home, { recursive: true, force: true });
  }
});

test('restore fails and leaves the docroot alone when its target directory is gone', async () => {
  const h = await host();
  try {
    for (const [i, sha] of [A, B].entries()) {
      await h.release(sha);
      h.ok(h.rr('activate', sha, `run-${i}`));
    }
    await rm(join(h.releases, A), { recursive: true });
    for (const args of [['restore', 'run-1'], ['restore']]) {
      const r = h.rr(...args);
      assert.notEqual(r.status, 0, args.join(' '));
      assert.match(r.stderr, /no longer on the host/);
      assert.equal(await h.live(), B);
      assert.equal(await h.state('current'), B);
    }
    assert.ok((await readdir(h.docroot)).includes('index.html'));
  } finally {
    await rm(h.home, { recursive: true, force: true });
  }
});

test('restore on a first-ever deploy still returns to the empty docroot', async () => {
  const h = await host();
  try {
    await h.release(A);
    h.ok(h.rr('activate', A, 'run-0'));
    assert.equal(await h.state('restore'), 'none');
    h.ok(h.rr('restore', 'run-0'));
    assert.deepEqual((await readdir(h.docroot)).sort(), ['.well-known', 'cgi-bin']);
  } finally {
    await rm(h.home, { recursive: true, force: true });
  }
});

test('restore refuses a lost or damaged restore point instead of emptying the site', async () => {
  const h = await host();
  try {
    for (const [i, sha] of [A, B].entries()) {
      await h.release(sha);
      h.ok(h.rr('activate', sha, `run-${i}`));
    }
    const refuses = async (why) => {
      for (const args of [['restore', 'run-1'], ['restore']]) {
        const r = h.rr(...args);
        assert.equal(r.status, 1, `${why}: ${r.stdout}`);
        assert.match(r.stderr, /no usable restore point/);
        assert.equal(await h.live(), B);
        assert.equal(await h.state('current'), B);
      }
    };
    const file = join(h.releases, '.state/restore');
    await rm(file);
    await refuses('missing');
    for (const damaged of ['', '\n', A.slice(0, 20)]) {
      await writeFile(file, damaged);
      await refuses(JSON.stringify(damaged));
    }
    // A record written before activation ids existed: a plain sha and no restore-id.
    await writeFile(file, `${A}\n`);
    await rm(join(h.releases, '.state/restore-id'));
    h.ok(h.rr('restore'));
    assert.equal(await h.live(), A);
  } finally {
    await rm(h.home, { recursive: true, force: true });
  }
});

test('losing track of the live release is not recorded as a first deploy', async () => {
  const h = await host();
  try {
    await h.release(A);
    h.ok(h.rr('activate', A, 'run-0'));
    await writeFile(join(h.releases, '.state/current'), '');
    // The activation itself still works, so a rollback is never blocked.
    await h.release(B);
    h.ok(h.rr('activate', B, 'run-1'));
    for (const args of [['restore', 'run-1'], ['restore']]) {
      const r = h.rr(...args);
      assert.equal(r.status, 1, r.stdout);
      assert.match(r.stderr, /no usable restore point/);
      assert.equal(await h.live(), B);
    }
  } finally {
    await rm(h.home, { recursive: true, force: true });
  }
});

test('an activation killed while it records the restore point leaves no mixed pair', async () => {
  const h = await host();
  try {
    for (const [i, sha] of [A, B].entries()) {
      await h.release(sha);
      h.ok(h.rr('activate', sha, `run-${i}`));
    }
    // This mv kills the script as soon as the first of the two state files is replaced.
    const mv = join(h.home, 'bin/mv');
    await writeFile(mv, '#!/bin/sh\n/bin/mv "$@"\nkill -9 $PPID\n', { mode: 0o755 });
    await h.release(C);
    const killed = h.rr('activate', C, 'run-2');
    assert.equal(killed.signal, 'SIGKILL', killed.stdout);
    await rm(mv);
    // The new target must not pass for the one run-1 recorded, and run-2 never touched the site.
    const older = h.rr('restore', 'run-1');
    assert.equal(older.status, 1, older.stdout);
    assert.match(older.stderr, /no usable restore point/);
    const own = h.rr('restore', 'run-2');
    h.ok(own);
    assert.match(own.stdout, /restore skipped/);
    // By hand it goes back to what was live when run-2 started, not one release further.
    h.ok(h.rr('restore'));
    assert.equal(await h.live(), B);
  } finally {
    await rm(h.home, { recursive: true, force: true });
  }
});

test('an activation id that looks like an option is recorded and restored', async () => {
  const h = await host();
  try {
    await h.release(A);
    h.ok(h.rr('activate', A, 'run-0'));
    await h.release(B);
    for (const id of ['-n', '-e']) {
      h.ok(h.rr('activate', B, id));
      h.ok(h.rr('restore', id));
      assert.equal(await h.live(), A, id);
    }
  } finally {
    await rm(h.home, { recursive: true, force: true });
  }
});

test('prune keeps the restore target as well as current and previous', async () => {
  const h = await host();
  try {
    await h.release(A, '2026-01-01');
    await h.release(B, '2026-01-02');
    await h.release(C, '2026-01-03');
    await h.release(D, '2026-01-04');
    await mkdir(join(h.releases, '.state'), { recursive: true });
    await writeFile(join(h.releases, '.state/current'), `${D}\n`);
    await writeFile(join(h.releases, '.state/previous'), `${C}\n`);
    await writeFile(join(h.releases, '.state/restore'), `${A}\n`);
    h.ok(h.rr('prune', '1'));
    const left = (await readdir(h.releases)).filter((n) => /^[0-9a-f]{40}$/.test(n)).sort();
    assert.deepEqual(left, [A, C, D]);
  } finally {
    await rm(h.home, { recursive: true, force: true });
  }
});

test('activate and restore reject a malformed activation id', async () => {
  const h = await host();
  try {
    await h.release(A);
    assert.notEqual(h.rr('activate', A, 'bad id;rm').status, 0);
    assert.notEqual(h.rr('restore', '../x y').status, 0);
  } finally {
    await rm(h.home, { recursive: true, force: true });
  }
});
