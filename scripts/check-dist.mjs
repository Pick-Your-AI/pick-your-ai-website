#!/usr/bin/env node
// Verifies dist/ satisfies the INTERFACES.md build contract consumed by the deploy workflow.
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const escapeAttr = (v) =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const titleOf = (html) => /<title>([^<]*)<\/title>/.exec(html)?.[1];

const errors = [];
if (!existsSync('dist/index.html')) errors.push('dist/index.html missing');

const v = JSON.parse(readFileSync('dist/version.json', 'utf8'));
const keys = Object.keys(v).sort().join(',');
if (keys !== 'builtAt,commit,contractSourceSha,contractVersion,dataMode') {
  errors.push(`version.json keys are ${keys}`);
}
const expectedSha = process.env.PYAI_COMMIT_SHA || process.env.GITHUB_SHA;
if (expectedSha && v.commit !== expectedSha) errors.push(`commit ${v.commit} != ${expectedSha}`);
if (!/^[0-9a-f]{40}$/.test(v.commit)) errors.push(`commit is not a full sha: ${v.commit}`);
if (!/^[0-9a-f]{40}$/.test(v.contractSourceSha)) errors.push('contractSourceSha is not a full sha');
if (v.contractVersion !== '1.0.0') errors.push(`contractVersion ${v.contractVersion}`);
if (!['fixture', 'http'].includes(v.dataMode)) errors.push(`dataMode ${v.dataMode}`);
if (Number.isNaN(Date.parse(v.builtAt))) errors.push('builtAt is not ISO-8601');

const assets = existsSync('dist/assets') ? readdirSync('dist/assets') : [];
if (!assets.some((f) => /-[A-Za-z0-9_-]{8}\.js$/.test(f)))
  errors.push('no hashed JS asset in dist/assets');

// Prerendered static-route heads (#441): each sitemap route needs its own dist/<route>/index.html
// whose canonical matches the sitemap entry, so non-JS link previews see the right page.
if (existsSync('dist/sitemap.xml')) {
  const locs = [...readFileSync('dist/sitemap.xml', 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    (m) => m[1],
  );
  const rootTitle = existsSync('dist/index.html')
    ? titleOf(readFileSync('dist/index.html', 'utf8'))
    : undefined;
  for (const loc of locs) {
    const path = new URL(loc).pathname;
    if (path === '/') continue;
    const file = `dist${path}index.html`;
    if (!existsSync(file)) {
      errors.push(`${file} missing for sitemap entry ${loc}`);
      continue;
    }
    const html = readFileSync(file, 'utf8');
    const href = escapeAttr(loc);
    if (!html.includes(`<link rel="canonical" href="${href}" />`))
      errors.push(`${file} canonical does not match ${loc}`);
    if (!html.includes(`<meta property="og:url" content="${href}" />`))
      errors.push(`${file} og:url does not match ${loc}`);
    const title = titleOf(html);
    if (!title || title === rootTitle) errors.push(`${file} has no route-specific <title>`);
  }
} else {
  errors.push('dist/sitemap.xml missing');
}

if (errors.length) {
  console.error(`dist/ violates the build contract:\n  - ${errors.join('\n  - ')}`);
  process.exit(1);
}
console.log(`dist/ OK: ${JSON.stringify(v)}`);
