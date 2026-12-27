import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Serving contract for prerendered static routes (#441, #457): Apache must answer /<route> with
// 200 from dist/<route>/index.html, not with mod_dir's 301 to /<route>/, because canonical,
// og:url, the sitemap and scripts/deploy/verify-live.sh all use the slash-less form.
const activeLines = readFileSync(resolve(process.cwd(), 'public/.htaccess'), 'utf8')
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line.length > 0 && !line.startsWith('#'));

describe('public/.htaccess prerendered route serving', () => {
  it('turns DirectorySlash off and keeps directory listings off', () => {
    expect(activeLines).toContain('DirectorySlash Off');
    expect(activeLines.some((line) => /^Options\s.*-Indexes\b/.test(line))).toBe(true);
  });

  it('rewrites a directory with its own index.html before the SPA fallback', () => {
    const prerenderIdx = activeLines.indexOf('RewriteRule ^(.+?)/?$ $1/index.html [L]');
    const spaIdx = activeLines.indexOf('RewriteRule ^ index.html [L]');
    const httpsIdx = activeLines.findIndex((line) =>
      /^RewriteRule\s+\^\s+https:\/\/%\{HTTP_HOST\}%\{REQUEST_URI\}\s+\[R=301,L,NE\]$/.test(line),
    );

    expect(prerenderIdx).toBeGreaterThan(httpsIdx);
    expect(spaIdx).toBeGreaterThan(prerenderIdx);
    expect(activeLines.slice(prerenderIdx - 3, prerenderIdx)).toEqual([
      'RewriteCond %{REQUEST_URI} !^/assets(/|$)',
      'RewriteCond %{REQUEST_FILENAME} -d',
      'RewriteCond %{REQUEST_FILENAME}/index.html -f',
    ]);
  });
});
