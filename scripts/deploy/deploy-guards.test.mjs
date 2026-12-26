import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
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

test('deploy workflow: ordered runs, authorisation job, and an order check before Activate', async () => {
  const wf = parse(await readFile(repoFile('.github/workflows/deploy-production.yml'), 'utf8'));
  // Whole runs go one at a time and pending runs wait (queue: max) instead of being cancelled by
  // a newer run, so an older run's CI cannot overtake a newer run and no pending run is dropped.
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
  // A missing `current=` line in the status output must fail the step, not read as "nothing live".
  assert.match(steps[guard].run, /^set -euo pipefail$/m);
  assert.match(steps[guard].run, /grep -q '\^current=' <<<"\$status"/);
  assert.match(steps[guard].run, /exit 1/);
  assert.equal(steps[0].with['fetch-depth'], 0);
  // A deliberate rollback may go back in history; it must not be blocked by the order check.
  assert.ok(!wf.jobs.rollback.steps.some((s) => /check-not-older/.test(s.run ?? '')));
});
