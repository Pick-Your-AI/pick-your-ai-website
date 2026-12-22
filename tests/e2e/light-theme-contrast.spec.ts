import { expect, test, type Page } from '@playwright/test';

/*
 * Light theme: marks on the tiles that stay dark, and captions on the starter cards.
 *
 * The header count, the layer icons and a few more tiles are dark in both themes, but they used the
 * light theme's dark green accent and ended up at 1.8–2.9:1. The captions on the light starter cards
 * kept their dark-theme colours, down to 1.6:1.
 *
 * Why it escaped: axe does not check icon contrast. It lists the count (a single character) and the
 * captions (their card has a decorative layer) as "incomplete", not as violations, so the sweeps in
 * smoke.spec.ts pass either way. This test compares the colours themselves.
 */

test.use({ colorScheme: 'light' });

const TEXT = 4.5; // WCAG 1.4.3
const ICON = 3; // WCAG 1.4.11

/** Checks every match against the first opaque background behind it. */
async function expectContrast(page: Page, minimums: Record<string, number>) {
  for (const [selector, minimum] of Object.entries(minimums)) {
    const marks = page.locator(selector);
    await expect(marks.first()).toBeAttached();
    const lowest = await marks.evaluateAll((elements) => {
      const channels = (color: string) => color.match(/[\d.]+/g)!.map(Number);
      const luminance = (color: string) =>
        channels(color)
          .slice(0, 3)
          .map((value) => value / 255)
          .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
          .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);
      return Math.min(
        ...elements.map((element) => {
          let tile = element;
          while (channels(getComputedStyle(tile).backgroundColor)[3] === 0)
            tile = tile.parentElement!;
          const mark = luminance(getComputedStyle(element).color);
          const back = luminance(getComputedStyle(tile).backgroundColor);
          return (Math.max(mark, back) + 0.05) / (Math.min(mark, back) + 0.05);
        }),
      );
    });
    expect.soft(lowest, selector).toBeGreaterThanOrEqual(minimum);
  }
}

test('light theme keeps dark tiles and starter captions readable', async ({ page }) => {
  await page.goto('/');
  await expectContrast(page, {
    '.tiny-counter': TEXT,
    '.template-type': TEXT,
    '.template-bottom > span': TEXT,
    '.template-icon .ico': ICON,
    '.catalog-ico .ico': ICON,
    '.float-chip .ico': ICON,
  });

  await page.goto('/catalog/model/demo~model~open-8b');
  await expectContrast(page, { '.detail-note .ico': ICON });

  await page.goto('/templates');
  await expectContrast(page, { '.template-node:not(.empty) .ico': ICON });

  // Opening a starter saves it, so /builds has a card to show.
  await page
    .getByRole('button', { name: /Use this build/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/builder$/);
  await page.goto('/builds');
  await expectContrast(page, { '.working-symbol .ico': ICON, '.saved-card-brand .ico': ICON });
});
