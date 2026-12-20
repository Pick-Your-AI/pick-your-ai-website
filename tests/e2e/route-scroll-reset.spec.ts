/*
 * A route change must land at the top of the new page at once (website #359).
 *
 * `html { scroll-behavior: smooth }` exists for in-page links, but it also turned the router's
 * scroll reset into a ~0.5 s animation. The builder content loads during that animation and makes
 * the page about 2,700 px taller. In a CES rehearsal on a phone-size screen, the builder once
 * opened part-way down the page (scrollY 2781) instead of at the status strip. An instant reset
 * leaves no window for that race.
 */
import { expect, test } from '@playwright/test';

test('opening a starter jumps to the top of the builder without a scroll animation', async ({
  page,
}) => {
  await page.goto('/templates');
  const button = page
    .locator('.template-showcase', { hasText: 'Self-hosted open model on one GPU' })
    .getByRole('button', { name: /Use this build/ });
  await expect(button).toBeAttached();
  // Start well down the page, as a visitor does after scrolling through the starters. Retry the
  // scroll: the page may still be growing, and the route hold keeps the top for a few frames.
  await expect
    .poll(() =>
      page.evaluate(() => {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
        return window.scrollY;
      }),
    )
    .toBeGreaterThan(200);

  // Click, wait for the route to change, then read the position 100 ms later. A smooth scroll
  // takes about 500 ms, so it is still part-way down at that point.
  const soonAfter = await button.evaluate(async (element) => {
    (element as HTMLButtonElement).click();
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    for (let i = 0; i < 120 && location.pathname !== '/builder'; i++) await frame();
    await new Promise((resolve) => setTimeout(resolve, 100));
    return { path: location.pathname, y: window.scrollY };
  });
  expect(soonAfter).toEqual({ path: '/builder', y: 0 });

  // It stays at the top after the builder content has loaded.
  await expect(page.getByTestId('overall-status')).toContainText('Unknowns — 2 checks unknown');
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  // In-page links get the smooth behaviour from the stylesheet back once the short hold ends.
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior))
    .toBe('smooth');
});
