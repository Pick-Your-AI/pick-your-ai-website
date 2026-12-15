/*
 * Team page. The live list comes from the Discord bridge on another origin, so every test here
 * answers that request itself (page.route): CI never contacts the real bridge, and the synthetic
 * profiles below are test data, not real people.
 *
 * /team is deliberately not in the "no request leaves the origin" route lists: it is the one page
 * that reads from the bridge, as the privacy notice on /legal says.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const BRIDGE = 'https://pick-your-ai-discord-bridge.completedottech.workers.dev';

// 1×1 PNG, so the photo path is exercised without any binary fixture.
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const MEMBERS = [
  {
    schemaVersion: 1,
    id: 'test-sam',
    name: 'Sam Rivera (test profile)',
    role: 'Research lead',
    bio: 'A synthetic profile with a deliberately long bio so the card has to wrap its text across several lines at narrow widths without pushing the page sideways.',
    highlights: {
      contributions: ['Designed the stack builder flow', 'Reviewed compatibility rules'],
      outside: 'Ran the city marathon',
      funFact: 'Got into AI through chess engines',
    },
    teams: ['Research', 'Hardware & Infrastructure'],
    links: { github: 'https://github.com/octodev', website: 'https://example.test/sam' },
    photo: `${BRIDGE}/team/photo/test-sam.png`,
  },
  {
    schemaVersion: 1,
    id: 'test-alex',
    name: 'Alex (test profile)',
    role: 'Contributor',
    bio: '',
    highlights: { contributions: [] },
    teams: [],
    links: {},
    photo: null,
  },
];

async function serveTeam(page: Page, body: unknown, status = 200) {
  await page.route(`${BRIDGE}/**`, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/team.json')
      return route.fulfill({
        status,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify(body),
      });
    return route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL });
  });
}

const team = (members: unknown[]) => ({
  schemaVersion: 1,
  generatedAt: '2026-12-10T12:00:00Z',
  members,
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`team page renders profiles and passes axe (${colorScheme})`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.emulateMedia({ colorScheme });
    await serveTeam(page, team(MEMBERS));
    await page.goto('/team');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Meet the team');
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.getByRole('article', { name: 'Sam Rivera (test profile)' })).toBeVisible();
    await expect(page.getByRole('article', { name: 'Alex (test profile)' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('team page has no horizontal scroll at supported widths', async ({ page }) => {
  await serveTeam(page, team(MEMBERS));
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/team');
    await expect(page.getByRole('article').first()).toBeVisible();
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth, `${width}px`).toBeLessThanOrEqual(clientWidth + 1);
  }
});

test('team page shows the empty state and the error state with a retry', async ({ page }) => {
  await serveTeam(page, team([]));
  await page.goto('/team');
  await expect(page.getByText('No profiles yet')).toBeVisible();

  await page.unrouteAll();
  await serveTeam(page, { error: 'not found' }, 404);
  await page.goto('/team');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText("The team list didn't load", { timeout: 15_000 });
  await page.unrouteAll();
  await serveTeam(page, team(MEMBERS));
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('article', { name: 'Alex (test profile)' })).toBeVisible();
});

test('the only off-origin requests on /team go to the bridge', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') external.push(url.origin);
  });
  await serveTeam(page, team(MEMBERS));
  await page.goto('/team');
  await page.waitForLoadState('networkidle');
  expect([...new Set(external)]).toEqual([BRIDGE]);
});
