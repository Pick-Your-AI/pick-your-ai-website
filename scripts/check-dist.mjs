#!/usr/bin/env node
// Verifies dist/ satisfies the INTERFACES.md build contract consumed by the deploy workflow.
import { existsSync, readFileSync, readdirSync } from 'node:fs';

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

// Prerendered per-route heads (issue #441): every non-root static route must
// ship dist/<route>/index.html carrying its own title/canonical/robots so
// non-JS link previews do not fall back to the homepage head. The plugin
// records what it emitted in dist/route-heads.json; verify the files and
// the sitemap against that record rather than duplicating the route list.
// The plugin writes title/canonical through escapeText/escapeAttribute;
// escape the expected values the same way before comparing, so a title
// containing &, <, > or a quote does not fail the build misleadingly.
const escapeText = (value) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const escapeAttribute = (value) => escapeText(value).replaceAll('"', '&quot;');

if (!existsSync('dist/route-heads.json')) {
  errors.push('dist/route-heads.json missing (prerender-heads plugin did not run)');
} else {
  const { routes } = JSON.parse(readFileSync('dist/route-heads.json', 'utf8'));
  if (!Array.isArray(routes) || routes.length === 0) {
    errors.push('dist/route-heads.json lists no routes');
  } else {
    for (const route of routes) {
      const file = `dist/${route.file}`;
      if (!existsSync(file)) {
        errors.push(`${file} missing for ${route.path}`);
        continue;
      }
      const html = readFileSync(file, 'utf8');
      if (!html.includes(`<title>${escapeText(route.title)}</title>`))
        errors.push(`${file} title is not "${route.title}"`);
      if (!html.includes(`<link rel="canonical" href="${escapeAttribute(route.canonicalUrl)}" />`))
        errors.push(`${file} canonical is not ${route.canonicalUrl}`);
      if (
        !html.includes(
          `<meta property="og:url" content="${escapeAttribute(route.canonicalUrl)}" />`,
        )
      )
        errors.push(`${file} og:url is not ${route.canonicalUrl}`);
      const hasNoindex = /<meta name="robots" content="noindex" \/>/.test(html);
      if (route.robots === 'noindex' && !hasNoindex)
        errors.push(`${file} must carry robots noindex`);
      if (route.robots !== 'noindex' && hasNoindex)
        errors.push(`${file} must not carry robots noindex`);
    }
    if (!existsSync('dist/sitemap.xml')) {
      errors.push('dist/sitemap.xml missing');
    } else {
      const locs = [
        ...readFileSync('dist/sitemap.xml', 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g),
      ].map((m) => m[1]);
      const expected = [
        'https://pickyour.ai/',
        ...routes.filter((r) => r.indexable).map((r) => r.canonicalUrl),
      ];
      if (locs.join('\n') !== expected.map(escapeText).join('\n'))
        errors.push(
          `dist/sitemap.xml locs ${JSON.stringify(locs)} != indexable routes ${JSON.stringify(expected)}`,
        );
    }
  }
}

if (errors.length) {
  console.error(`dist/ violates the build contract:\n  - ${errors.join('\n  - ')}`);
  process.exit(1);
}
console.log(`dist/ OK: ${JSON.stringify(v)}`);
