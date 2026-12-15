/*
 * This repository is public. Its Markdown docs must not name the production origin's IP address
 * or the hosting account's home folder (`/home/<account>/...`), because both help an attacker go
 * around the Cloudflare edge. The real values live in the `production` environment variables
 * (see docs/operations/environment-variables.md).
 *
 * This test reads every Markdown file in the repository and fails when it finds:
 *  - an IPv4 address that is not a documentation, private, loopback or link-local address, or
 *  - a `/home/<name>/` path, except for the CI runner's home.
 *
 * To show an address in the docs, use a documentation address (RFC 5737: 192.0.2.x,
 * 198.51.100.x, 203.0.113.x) or a placeholder such as `<origin-ip>` or `/home/<account>/`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'coverage',
  'playwright-report',
  'test-results',
  'test-results-visual',
]);
const ALLOWED_HOME_NAMES = new Set(['runner']);

function markdownFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) found.push(...markdownFiles(join(dir, entry.name)));
    } else if (/\.mdx?$/i.test(entry.name)) {
      found.push(join(dir, entry.name));
    }
  }
  return found;
}

/** True for addresses that are safe to publish: documentation, private, loopback, link-local. */
export function isPublishableIpv4([a, b, c]: [number, number, number, number]): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return false;
}

const IPV4 = /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.]*\d)/g;
const HOME_PATH = /\/home\/([A-Za-z0-9._-]+)/g;

export function findHostDetails(text: string): string[] {
  const problems: string[] = [];
  text.split('\n').forEach((line, index) => {
    for (const match of line.matchAll(IPV4)) {
      const octets = match.slice(1, 5).map(Number) as [number, number, number, number];
      if (octets.some((n) => n > 255)) continue;
      // A product version such as `Chrome/156.0.0.0` in a user agent is not an address.
      const at = match.index ?? 0;
      if (line[at - 1] === '/' && /[A-Za-z]/.test(line[at - 2] ?? '')) continue;
      if (!isPublishableIpv4(octets)) {
        problems.push(`line ${index + 1}: non-publishable IPv4 address`);
      }
    }
    for (const match of line.matchAll(HOME_PATH)) {
      if (!ALLOWED_HOME_NAMES.has(match[1] ?? '')) {
        problems.push(`line ${index + 1}: hosting account path`);
      }
    }
  });
  return problems;
}

describe('public docs leave out host details', () => {
  it('reports line and category without echoing the matched address or account path', () => {
    const ipFixture = 'origin `198.18.0.42` here';
    const ipProblems = findHostDetails(ipFixture);
    expect(ipProblems).toEqual(['line 1: non-publishable IPv4 address']);
    expect(ipProblems.join('\n')).not.toContain('198.18.0.42');

    const pathFixture = 'root `/home/synthetic_acct_99/public_html`';
    const pathProblems = findHostDetails(pathFixture);
    expect(pathProblems).toEqual(['line 1: hosting account path']);
    expect(pathProblems.join('\n')).not.toContain('synthetic_acct_99');
  });

  it('allows documentation and private addresses, placeholders and versions', () => {
    const text = [
      'placeholder `192.0.2.1`, `198.51.100.7`, `203.0.113.9`',
      'private `10.0.0.1`, `172.16.0.1`, `192.168.1.1`, loopback `127.0.0.1`, any `0.0.0.0`',
      'docroot `/home/<account>/public_html/pickyour.ai`, runner `/home/runner/work`',
      'rsync 3.1.3, version 1.2.3.4.5',
      'user agent `Mozilla/5.0 (Linux; Android 14) Chrome/156.0.0.0 Mobile Safari/537.36`',
    ].join('\n');
    expect(findHostDetails(text)).toEqual([]);
  });

  it('no Markdown file names the origin IP or the hosting account path', () => {
    const problems = markdownFiles(ROOT).flatMap((file) =>
      findHostDetails(readFileSync(file, 'utf8')).map((p) => `${relative(ROOT, file)} ${p}`),
    );
    expect(problems, 'Use a placeholder; see the comment at the top of this test.').toEqual([]);
  });
});
