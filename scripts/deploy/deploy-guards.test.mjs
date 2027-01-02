import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const repoFile = (name) => fileURLToPath(new URL(`../../${name}`, import.meta.url));

function authorize(env) {
  const base = {
    PATH: process.env.PATH,
    REF: 'refs/heads/main',
    ACTOR: 'merger',
    RUN_ATTEMPT: '1',
  };
  return spawnSync('bash', [repoFile('scripts/deploy/authorize-run.sh')], {
    env: { ...base, ...env },
    encoding: 'utf8',
  });
}

test('authorize: a push to main by the merging user is allowed without the allowlist', () => {
  const r = authorize({ EVENT_NAME: 'push', TRIGGERING_ACTOR: 'merger', DEPLOY_DISPATCHERS: '' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('authorize: listed dispatchers are allowed, ignoring spaces and letter case', () => {
  for (const list of ['alice,bob', 'alice, bob', ' alice ,  bob ', 'alice,Bob']) {
    const r = authorize({
      EVENT_NAME: 'workflow_dispatch',
      ACTOR: 'bob',
      TRIGGERING_ACTOR: 'bob',
      DEPLOY_DISPATCHERS: list,
    });
    assert.equal(r.status, 0, `${list}: ${r.stdout}${r.stderr}`);
  }
});

test('authorize: an unlisted dispatcher or re-runner fails visibly instead of skipping', () => {
  const cases = [
    { EVENT_NAME: 'workflow_dispatch', ACTOR: 'carol', TRIGGERING_ACTOR: 'carol' },
    { EVENT_NAME: 'workflow_dispatch', ACTOR: 'al', TRIGGERING_ACTOR: 'al' },
    { EVENT_NAME: 'push', ACTOR: 'merger', TRIGGERING_ACTOR: 'carol' },
    { EVENT_NAME: 'push', ACTOR: 'merger', TRIGGERING_ACTOR: 'merger', RUN_ATTEMPT: '2' },
  ];
  for (const c of cases) {
    const r = authorize({ ...c, DEPLOY_DISPATCHERS: 'alice, bob' });
    assert.equal(r.status, 1, JSON.stringify(c));
    assert.match(r.stdout, /^::error .*not in the DEPLOY_DISPATCHERS/m);
  }
  const allowedRerun = authorize({
    EVENT_NAME: 'push',
    ACTOR: 'alice',
    TRIGGERING_ACTOR: 'alice',
    RUN_ATTEMPT: '2',
    DEPLOY_DISPATCHERS: 'alice, bob',
  });
  assert.equal(allowedRerun.status, 0, allowedRerun.stdout + allowedRerun.stderr);
  const empty = authorize({
    EVENT_NAME: 'workflow_dispatch',
    TRIGGERING_ACTOR: 'alice',
    DEPLOY_DISPATCHERS: '',
  });
  assert.equal(empty.status, 1);
});

test('authorize: runs off main fail visibly', () => {
  const r = authorize({
    EVENT_NAME: 'workflow_dispatch',
    REF: 'refs/heads/feature',
    ACTOR: 'alice',
    TRIGGERING_ACTOR: 'alice',
    DEPLOY_DISPATCHERS: 'alice',
  });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /runs only on main/);
});

test('check-not-older: refuses a commit older than the live one, allows newer or equal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pyai-order-'));
  try {
    const git = (...args) => {
      const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim();
    };
    git('init', '-q');
    const commit = (msg) => {
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', msg);
      return git('rev-parse', 'HEAD');
    };
    const older = commit('older');
    const newer = commit('newer');
    const check = (sha, live) =>
      spawnSync('bash', [repoFile('scripts/deploy/check-not-older.sh'), sha, live], {
        cwd: dir,
        encoding: 'utf8',
      });
    // The 2026-12-10 order: the newer commit went live first, then the older run reached Activate.
    const refused = check(older, newer);
    assert.equal(refused.status, 1);
    assert.match(refused.stdout, /^::error .*newer than/m);
    assert.equal(check(newer, older).status, 0);
    assert.equal(check(newer, newer).status, 0);
    assert.equal(check(newer, '').status, 0);

    const unknownLive = check(newer, 'f'.repeat(40));
    assert.equal(unknownLive.status, 1);
    assert.match(unknownLive.stdout, /^::error title=Commit order check failed::/m);

    const unknownTarget = check('e'.repeat(40), newer);
    assert.equal(unknownTarget.status, 1);
    assert.match(unknownTarget.stdout, /^::error title=Commit order check failed::/m);

    const nonGitDir = await mkdtemp(join(tmpdir(), 'pyai-order-nogit-'));
    try {
      const noGit = spawnSync(
        'bash',
        [repoFile('scripts/deploy/check-not-older.sh'), newer, older],
        {
          cwd: nonGitDir,
          encoding: 'utf8',
        },
      );
      assert.equal(noGit.status, 1);
      assert.match(noGit.stdout, /^::error title=Commit order check failed::/m);
    } finally {
      await rm(nonGitDir, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('order check step: reads the live release past other output and never guesses it', async () => {
  // Runs the step's own script; a stand-in for ssh prints the `status` output under test.
  const wf = parse(await readFile(repoFile('.github/workflows/deploy-production.yml'), 'utf8'));
  const step = wf.jobs.deploy.steps.find((s) => /check-not-older\.sh/.test(s.run ?? ''));
  const dir = await mkdtemp(join(tmpdir(), 'pyai-order-step-'));
  try {
    const run = (cmd, args, env = {}) =>
      spawnSync(cmd, args, { cwd: dir, env: { ...process.env, ...env }, encoding: 'utf8' });
    const commit = (msg) => {
      const id = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
      run('git', [...id, 'commit', '-q', '--allow-empty', '-m', msg]);
      return run('git', ['rev-parse', 'HEAD']).stdout.trim();
    };
    run('git', ['init', '-q']);
    run('git', ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    run('git', ['remote', 'add', 'origin', '.']);
    const older = commit('older');
    const newer = commit('newer');
    await mkdir(join(dir, 'scripts/deploy'), { recursive: true });
    for (const name of ['remote-release.sh', 'check-not-older.sh'])
      await copyFile(repoFile(`scripts/deploy/${name}`), join(dir, 'scripts/deploy', name));
    await mkdir(join(dir, 'bin'));
    await writeFile(join(dir, 'bin/ssh'), '#!/bin/sh\nprintf %s "$STATUS"\n', { mode: 0o755 });

    const empty = '.well-known\ncgi-bin\n';
    const site = `.htaccess\n${empty}index.html\nversion.json\n`;
    const status = (current, docroot) =>
      `current=${current}\nprevious=\nreleases:\n${older}\ndocroot:\n${docroot}`;
    const check = async (sha, text) => {
      const output = join(dir, 'output');
      await writeFile(output, '');
      const r = run('bash', ['-e', '-c', step.run], {
        PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
        SHA: sha,
        STATUS: text,
        GITHUB_OUTPUT: output,
      });
      return { ...r, output: await readFile(output, 'utf8') };
    };

    // A line printed by the host's shell profile must not hide that a newer release is live.
    for (const profile of ['', 'Welcome\n']) {
      const refused = await check(older, profile + status(newer, site));
      assert.equal(refused.status, 1, refused.stdout);
      assert.match(refused.stdout, /^::error .*newer than/m);
    }
    // Lost or damaged state, a listing that was cut off, and no output at all.
    const cutOff = status('', '').replace('docroot:\n', '');
    for (const text of [status('', site), status('main', site), cutOff, '']) {
      const unknown = await check(newer, text);
      assert.equal(unknown.status, 1, text);
      assert.match(unknown.stdout, /^::error title=Live release unknown::/m);
    }
    // What was checked goes on to Activate; only an empty docroot is a first deploy.
    assert.equal((await check(newer, status(older, site))).output, `live=${older}\n`);
    assert.equal((await check(newer, status('', empty))).output, 'live=none\n');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('activate <sha>@<live> refuses when another release went live after the order check', async () => {
  const home = await mkdtemp(join(tmpdir(), 'pyai-activate-'));
  try {
    const releases = join(home, 'pickyour-releases');
    const bin = join(home, 'bin');
    const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(40));
    for (const sha of [a, b, c]) {
      const version = { commit: sha, builtAt: 'x', contractVersion: '1', contractSourceSha: 's' };
      await mkdir(join(releases, sha, 'assets'), { recursive: true });
      await writeFile(join(releases, sha, 'index.html'), '"/assets/a.js"');
      await writeFile(join(releases, sha, 'assets/a.js'), 'x');
      await writeFile(join(releases, sha, '.htaccess'), 'x');
      await writeFile(
        join(releases, sha, 'version.json'),
        JSON.stringify({ ...version, dataMode: 'fixture' }),
      );
    }
    for (const name of ['.well-known', 'cgi-bin'])
      await mkdir(join(home, 'public_html/pickyour.ai', name), { recursive: true });
    // Only the state files matter here, so the host tools are reduced to what the script needs.
    await mkdir(bin);
    const tools = { flock: 'exit 0', rsync: 'exit 0', stat: 'echo 755' };
    for (const [name, body] of Object.entries(tools))
      await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    const script = await readFile(repoFile('scripts/deploy/remote-release.sh'));
    const activate = (target) =>
      spawnSync('bash', ['-s', '--', 'activate', target], {
        input: script,
        env: { HOME: home, PATH: `${bin}:${process.env.PATH}` },
        encoding: 'utf8',
      });
    const ok = (r) => assert.equal(r.status, 0, r.stderr);
    const state = async (name) => (await readFile(join(releases, '.state', name), 'utf8')).trim();

    ok(activate(`${a}@none`)); // first deploy
    ok(activate(b)); // by hand, after the order check for c had seen a live
    const late = activate(`${c}@${a}`);
    assert.equal(late.status, 1);
    assert.match(late.stderr, new RegExp(`live release is ${b}, but the order check saw ${a}`));
    assert.doesNotMatch(late.stdout, /restore-target-recorded/);
    assert.equal(await state('current'), b);
    assert.equal(await state('restore'), a);
    // A lost check result must not read as "no check wanted".
    assert.equal(activate(`${c}@`).status, 1);
    ok(activate(`${c}@${b}`));
    ok(activate(a)); // a rollback names no live release, so it may always go back
    assert.equal(await state('current'), a);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('deploy workflow: ordered runs, authorisation job, and an order check before Activate', async () => {
  const wf = parse(await readFile(repoFile('.github/workflows/deploy-production.yml'), 'utf8'));
  // Whole runs go one at a time and pending runs wait (queue: max) instead of being cancelled by
  // a newer run, so none is dropped. The order check is what keeps an older commit from going live.
  assert.equal(wf.concurrency['cancel-in-progress'], false);
  assert.equal(wf.concurrency.queue, 'max');
  assert.ok(wf.concurrency.group);
  assert.equal(wf.jobs.deploy.concurrency.group, 'production');
  assert.notEqual(wf.concurrency.group, wf.jobs.deploy.concurrency.group);

  assert.ok([wf.jobs.ci.needs].flat().includes('authorize'), 'ci');
  assert.match(wf.jobs.ci.if, /needs\.authorize\.outputs\.allowed == 'true'/, 'ci');

  assert.match(wf.jobs.authorize.steps.at(-1).run, /scripts\/deploy\/authorize-run\.sh/);
  assert.equal(
    wf.jobs.authorize.steps.at(-1).env.RUN_ATTEMPT,
    '${{ github.run_attempt }}',
    'authorize',
  );
  for (const name of ['deploy', 'rollback']) {
    const job = wf.jobs[name];
    assert.ok([job.needs].flat().includes('authorize'), name);
    assert.match(job.if, /needs\.authorize\.outputs\.allowed == 'true'/, name);
    assert.match(job.if, /github\.ref == 'refs\/heads\/main'/, name);
    assert.doesNotMatch(job.if, /DEPLOY_DISPATCHERS/, name);
  }

  // "Re-run failed jobs" keeps the cached output of a successful `authorize` job, so each
  // production job must re-check the current triggering user itself, before any secret is used.
  for (const name of ['deploy', 'rollback']) {
    const jobSteps = wf.jobs[name].steps;
    const check = jobSteps.findIndex((s) => /scripts\/deploy\/authorize-run\.sh/.test(s.run ?? ''));
    const ssh = jobSteps.findIndex((s) => /setup-ssh\.sh/.test(s.run ?? ''));
    assert.ok(check >= 0 && check < ssh, `${name}: own authorize check before Configure SSH`);
    assert.equal(jobSteps[check].env.TRIGGERING_ACTOR, '${{ github.triggering_actor }}', name);
    assert.equal(jobSteps[check].env.RUN_ATTEMPT, '${{ github.run_attempt }}', name);
    assert.equal(jobSteps[check].env.DEPLOY_DISPATCHERS, '${{ vars.DEPLOY_DISPATCHERS }}', name);
    // Nothing before the check may read a secret.
    assert.doesNotMatch(JSON.stringify(jobSteps.slice(0, check)), /secrets\./, name);
  }

  const steps = wf.jobs.deploy.steps;
  const guard = steps.findIndex((s) => /check-not-older\.sh "\$SHA"/.test(s.run ?? ''));
  const activate = steps.findIndex((s) => s.id === 'activate');
  assert.ok(guard >= 0 && guard < activate);
  // Activate passes on what the check saw, so the host can compare again under its locks.
  assert.equal(steps[guard].id, 'order');
  assert.equal(steps[activate].env.SHA, '${{ github.sha }}@${{ steps.order.outputs.live }}');
  assert.match(steps[activate].run, / activate "\$SHA" /);
  assert.equal(steps[0].with['fetch-depth'], 0);
  // A deliberate rollback may go back in history; it must not be blocked by the order check.
  assert.ok(!wf.jobs.rollback.steps.some((s) => /check-not-older/.test(s.run ?? '')));
});
