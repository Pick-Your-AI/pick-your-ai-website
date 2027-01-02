/*
 * Public documents make statements a reader can check against what ships. These fail when one of
 * them drifts: the origins the production Content-Security-Policy allows, the routes that exist
 * and the size of the fixture catalog.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { routes } from '../../src/app/routes';
import { DEMO_CATALOG } from '../../src/data/fixture/catalog';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('public documents match what ships', () => {
  it('SECURITY.md names every origin the production Content-Security-Policy allows', () => {
    const policy = /Content-Security-Policy "([^"]+)"/.exec(read('public/.htaccess'))?.[1] ?? '';
    const origins = [...new Set(policy.match(/https:\/\/[^\s;]+/g) ?? [])];
    expect(origins.length).toBeGreaterThan(0);
    const security = read('SECURITY.md');
    for (const origin of origins) expect(security).toContain(origin);
    expect(security).not.toMatch(/No third-party trackers or analytics are loaded\./);
  });

  it('docs/PRODUCT.md lists every route', () => {
    const product = read('docs/PRODUCT.md');
    const sitemap = /```text\n([\s\S]*?)```/.exec(product)?.[1] ?? '';
    const paths = (routes[0]?.children ?? [])
      .filter((route) => route.path !== '*')
      .map((route) => (route.index ? '/' : `/${route.path}`))
      .map((path) => path.replace(':kindSlug', ':kind').replace(':itemSlug', ':item'));
    for (const path of paths) expect(sitemap).toMatch(new RegExp(`(^|[\\s,])${path}[\\s,]`, 'm'));
  });

  it('docs/DATA_INTEGRATION.md states the number of fixture items that ship', () => {
    expect(read('docs/DATA_INTEGRATION.md')).toContain(
      `holds ${DEMO_CATALOG.items.length} fictional items`,
    );
  });
});
