import { expect, test } from '@playwright/test';

const routes = [
  { name: 'home', path: '/', heading: /^Find AI that fits you\.$/ },
  { name: 'builder', path: '/builder', heading: /Choose your parts/i },
  { name: 'catalog-model', path: '/catalog/model', heading: /Choose an AI model/i },
];

for (const theme of ['light', 'dark'] as const) {
  for (const route of routes) {
    test(`${route.name} in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.clock.setFixedTime(new Date('2026-10-16T12:00:00Z'));
      await page.addInitScript((value) => localStorage.setItem('pyai.theme', value), theme);
      if (route.name === 'home') {
        // The live scene is GPU output, which differs between machines: pin the home page to its
        // still (the scene's captured first frame) by withholding WebGL2. e2e covers the scene.
        await page.addInitScript(() => {
          Reflect.deleteProperty(window, 'OffscreenCanvas');
          const getContext = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (
            this: HTMLCanvasElement,
            type: string,
            ...rest: unknown[]
          ) {
            if (type === 'webgl2') return null;
            return (getContext as (...a: unknown[]) => RenderingContext | null).call(
              this,
              type,
              ...rest,
            );
          } as typeof HTMLCanvasElement.prototype.getContext;
        });
      }
      await page.goto(route.path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(route.heading);
      await expect(page.getByRole('note', { name: 'Demo mode' })).toBeVisible();
      if (route.name === 'home') {
        await expect(page.locator('.story-stage')).toHaveAttribute('data-scene', 'failed');
        await expect(page.locator('.story-still')).toHaveJSProperty('complete', true);
        // The sections below the story mount after first paint, and their counts come from the
        // in-memory fixture catalog: wait for both, since networkidle covers neither.
        await expect(page.locator('.catalog-row')).toHaveCount(7);
        await expect(page.locator('.catalog-metric strong').first()).not.toHaveText('0 items');
      }
      await page.waitForLoadState('networkidle');
      // Standardize the system-font aliases across Linux runners; keep mono text mono. The demo
      // banner's line box is pinned to whole pixels: at 1.6 x 11 px it is 17.6 px tall, and the
      // rounding of everything below it flipped between runs (a 1 px shift of the whole header).
      await page.addStyleTag({
        content:
          ':root { --font-sans: "DejaVu Sans"; --font-mono: "DejaVu Sans Mono"; } .demo-banner { line-height: 18px !important; }',
      });
      await page.evaluate(() => document.fonts.ready);
      const options = {
        animations: 'disabled' as const,
        mask: [page.getByTestId('build-sha')],
        maxDiffPixels: 0,
      };
      if (route.name === 'home') {
        // A full-page shot of the home page is mostly the pinned story's scroll track, and its
        // height is not stable under capture. Shoot what is there to see: the opening (the
        // viewport), and the sections after the story.
        await expect(page).toHaveScreenshot(`${route.name}-${theme}.png`, options);
        await expect(page.locator('.home-sections')).toHaveScreenshot(
          `${route.name}-sections-${theme}.png`,
          options,
        );
      } else {
        await expect(page).toHaveScreenshot(`${route.name}-${theme}.png`, {
          ...options,
          fullPage: true,
        });
      }
    });
  }
}
