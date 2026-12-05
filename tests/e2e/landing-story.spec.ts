/*
 * The home page's live scene: its renderer must actually start where WebGL2 exists (a GLSL error
 * only shows up at runtime, as the silent fallback), carving must work by pointer and by keyboard,
 * the flowing veins must be pausable (and absent under reduced motion), and the story's calls to
 * action must stay reachable by keyboard while their chapter is off screen.
 */
import { expect, test, type Page } from '@playwright/test';

test.use({ launchOptions: { args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } });

async function sceneReady(page: Page) {
  // The stone is built behind the opening cloud: slow on software GL with the suite in parallel.
  test.slow();
  await page.goto('/');
  const webgl2 = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
  test.skip(!webgl2, 'no WebGL2 in this browser; the still of the block covers it');
  // The stage opens on the cloud; the stone is built behind it and assembles out of it. In
  // software GL with the whole suite running in parallel that can take a while.
  await expect(page.locator('.story-stage')).toHaveAttribute('data-scene', /^(cloud|ready)$/, {
    timeout: 20_000,
  });
  await expect(page.locator('.story-stage')).toHaveAttribute('data-scene', 'ready', {
    timeout: 40_000,
  });
  // The carving hint and Strike show once the block is whole.
  await expect(page.getByRole('button', { name: 'Strike' })).toBeVisible();
}

test('the scene compiles and starts where WebGL2 is available', async ({ page }) => {
  await sceneReady(page);
  await expect(page.locator('.story-canvas')).toHaveCSS('opacity', '1');
});

test('dragging across the block carves it', async ({ page }, info) => {
  test.skip(info.project.name.startsWith('mobile'), 'pointer drag is a desktop gesture here');
  await sceneReady(page);
  const box = (await page.locator('.story-canvas').boundingBox())!;
  // The block stands right of centre on wide screens.
  const x = box.x + box.width * 0.68;
  const y = box.y + box.height * 0.5;
  await page.mouse.move(x - 40, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.story-stage')).toHaveAttribute('data-carved', 'true');
});

test('the Strike button carves the block from the keyboard', async ({ page }) => {
  await sceneReady(page);
  const strike = page.getByRole('button', { name: 'Strike' });
  await strike.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.story-stage')).toHaveAttribute('data-carved', 'true');
});

test('the flowing veins can be paused and played again (WCAG 2.2.2)', async ({ page }) => {
  await sceneReady(page);
  const pause = page.getByRole('button', { name: "Pause the marble's motion" });
  await expect(pause).toBeVisible();
  await pause.click();
  const play = page.getByRole('button', { name: "Play the marble's motion" });
  await expect(play).toHaveText('Play');
  await play.click();
  await expect(page.getByRole('button', { name: "Pause the marble's motion" })).toHaveText('Pause');
});

test('under reduced motion nothing flows, so there is no pause control', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await sceneReady(page);
  await expect(page.locator('.story-pause')).toHaveCount(0);
});

test('without WebGL2 the sharp still of the block stays', async ({ page }) => {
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
  await expect(page.locator('.story-stage')).toHaveAttribute('data-scene', 'failed', {
    timeout: 15_000,
  });
  const still = page.locator('.story-still');
  await expect(still).not.toHaveAttribute('data-soft');
  await expect(still).toHaveJSProperty('complete', true);
  expect(await still.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(500);
  await expect(page.getByRole('button', { name: 'Strike' })).toBeHidden();
});

test('a tap on the block carves it on touch screens', async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('mobile'), 'touch is the phone projects');
  await sceneReady(page);
  const box = (await page.locator('.story-canvas').boundingBox())!;
  // Upright screens: the block stands centred, high in the frame.
  await page.touchscreen.tap(box.x + box.width * 0.5, box.y + box.height * 0.22);
  await expect(page.locator('.story-stage')).toHaveAttribute('data-carved', 'true');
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
