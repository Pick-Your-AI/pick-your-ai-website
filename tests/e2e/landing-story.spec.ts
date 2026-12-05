/*
 * The home page's live scene: its renderer must actually start where WebGL2 exists (a GLSL error
 * only shows up at runtime, as the silent fallback), the flowing cloud must be pausable (and still,
 * with no control, under reduced motion), and the story's calls to action must stay reachable by
 * keyboard while their chapter is off screen.
 */
import { expect, test, type Page } from '@playwright/test';

test.use({ launchOptions: { args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } });

async function sceneReady(page: Page) {
  await page.goto('/');
  const webgl2 = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
  test.skip(!webgl2, 'no WebGL2 in this browser; the still of the cloud covers it');
  await expect(page.locator('.story-stage')).toHaveAttribute('data-scene', 'ready', {
    timeout: 20_000,
  });
}

test('the scene compiles and starts where WebGL2 is available', async ({ page }) => {
  await sceneReady(page);
  await expect(page.locator('.story-canvas')).toHaveCSS('opacity', '1');
});

test('the hero copy is sharp from the first paint, with no entrance to wait for', async ({
  page,
}) => {
  await page.goto('/');
  const hero = page.locator('.story-hero');
  // Read at once, not retried: an entrance (a blur, a fade) would still be running now.
  const state = await hero.evaluate((el) => ({
    animations: el.getAnimations({ subtree: true }).length,
    soft: el.classList.contains('story-soft'),
    opacity: getComputedStyle(el).opacity,
    filters: Array.from(el.querySelectorAll('.story-w'), (w) => getComputedStyle(w).filter),
  }));
  expect(state).toEqual({
    animations: 0,
    soft: false,
    opacity: '1',
    filters: ['none', 'none', 'none', 'none', 'none'],
  });
});

test('the flowing cloud can be paused and played again (WCAG 2.2.2)', async ({ page }) => {
  await sceneReady(page);
  const pause = page.getByRole('button', { name: "Pause the cloud's motion" });
  await expect(pause).toBeVisible();
  await pause.click();
  const play = page.getByRole('button', { name: "Play the cloud's motion" });
  await expect(play).toHaveText('Play');
  await play.click();
  await expect(page.getByRole('button', { name: "Pause the cloud's motion" })).toHaveText('Pause');
});

test('under reduced motion nothing flows, so there is no pause control', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await sceneReady(page);
  await expect(page.locator('.story-pause')).toHaveCount(0);
});

test('without WebGL2 the sharp still of the cloud stays', async ({ page }) => {
  // No OffscreenCanvas and no WebGL2: the scene cannot start anywhere.
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'OffscreenCanvas');
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) {
      if (type === 'webgl2') return null;
      return (getContext as (...a: unknown[]) => RenderingContext | null).call(this, type, ...rest);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await page.goto('/');
  await expect(page.locator('.story-stage')).toHaveAttribute('data-scene', 'failed');
  const still = page.locator('.story-still');
  await expect(still).toHaveJSProperty('complete', true);
  expect(await still.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(500);
  await expect(page.locator('.story-pause')).toHaveCount(0);
});

test('tabbing to the last chapter brings it into view', async ({ page }, info) => {
  test.skip(info.project.name.startsWith('mobile'), 'keyboard navigation is a desktop concern');
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const last = page.locator('.story-chapter').last();
  const cta = last.getByRole('link', { name: 'Explore the catalog' });
  // Walk the tab order from the hero until the last chapter's link has focus.
  await page
    .locator('.story-hero')
    .getByRole('link', { name: /Browse starter builds/ })
    .focus();
  for (let i = 0; i < 6 && !(await cta.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press('Tab');
  await expect(cta).toBeFocused();
  await expect.poll(() => last.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(1);
});
