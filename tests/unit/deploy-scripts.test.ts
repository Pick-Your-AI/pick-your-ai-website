import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');

function read(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), 'utf8');
}

describe('deploy scripts and workflow (#478)', () => {
  it('passes bash syntax check for all deploy shell scripts', () => {
    for (const rel of [
      'scripts/deploy/setup-ssh.sh',
      'scripts/deploy/remote-release.sh',
      'scripts/deploy/verify-live.sh',
    ]) {
      expect(() =>
        execFileSync('bash', ['-n', resolve(ROOT, rel)], { stdio: 'pipe' }),
      ).not.toThrow();
    }
  });

  it('configures SSH ControlMaster multiplexing in setup-ssh.sh', () => {
    const script = read('scripts/deploy/setup-ssh.sh');
    expect(script).toContain('chmod 700 ~/.ssh');
    expect(script).toContain('ControlMaster auto');
    expect(script).toContain('ControlPath ~/.ssh/pyai-%C');
    expect(script).toContain('ControlPersist 15m');
    expect(script).toContain('ConnectionAttempts 3');
  });

  it('acquires shared host lock before per-site lock for mutating commands only', () => {
    const script = read('scripts/deploy/remote-release.sh');
    expect(script).toContain('HOST_LOCK="$HOME/.deploy.lock"');
    expect(script).toContain('exec 8>"$HOST_LOCK"');
    expect(script).toContain('flock -w 300 8');
    expect(script).toContain('exec 9>"$LOCK"');
    expect(script).toContain('flock -w 300 9');

    const hostLockIdx = script.indexOf('flock -w 300 8');
    const siteLockIdx = script.indexOf('flock -w 300 9');
    expect(hostLockIdx).toBeGreaterThan(-1);
    expect(siteLockIdx).toBeGreaterThan(hostLockIdx);

    for (const cmd of ['prepare', 'finalize', 'validate', 'activate', 'restore', 'prune']) {
      const match = script.match(new RegExp(`^\\s*${cmd}\\)\\n([\\s\\S]*?)^\\s*;;`, 'm'));
      expect(match, `missing case ${cmd}`).not.toBeNull();
      expect(match?.[1]).toContain('acquire_locks');
    }

    const statusMatch = script.match(/^\s*status\)\n([\s\S]*?)^\s*;;/m);
    expect(statusMatch).not.toBeNull();
    expect(statusMatch?.[1]).not.toContain('acquire_locks');
  });

  it('emits restore-target-recorded in activate after writing .state/restore', () => {
    const script = read('scripts/deploy/remote-release.sh');
    const activateMatch = script.match(/^\s*activate\)\n([\s\S]*?)^\s*;;/m);
    expect(activateMatch).not.toBeNull();
    const body = activateMatch?.[1] ?? '';
    const restoreWriteIdx = body.indexOf('echo "$cur" >"$STATE/restore"');
    const markerIdx = body.indexOf('echo "restore-target-recorded"');
    expect(restoreWriteIdx).toBeGreaterThan(-1);
    expect(markerIdx).toBeGreaterThan(restoreWriteIdx);
  });

  it('keeps live-admission step names, gates restore on started=1, and closes ControlMaster', () => {
    const workflow = read('.github/workflows/deploy-production.yml');
    for (const stepName of [
      'Check the artifact is the exact commit',
      'Validate release on host',
      'Activate',
      'Verify live site through Cloudflare',
      'Restore previous release on failure',
    ]) {
      expect(workflow).toContain(`name: ${stepName}`);
    }

    expect(workflow.match(/ssh -O exit pyai-prod/g)?.length).toBe(2);
    expect(workflow.match(/ssh -O check pyai-prod/g)?.length).toBe(2);
    expect(workflow.match(/if \[ "\$JOB_STATUS" = "success" \]/g)?.length).toBe(2);
    expect(workflow.match(/steps\.activate\.outputs\.started == '1'/g)?.length).toBe(2);
  });
});
