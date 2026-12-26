import { expect, test, type Page } from '@playwright/test';

/*
 * Filters, sort, search and the Compare checkboxes live in the URL. Writing them is not a
 * navigation to a new page, so it must not reset the scroll position: a visitor who ticks a
 * checkbox far down the list used to be thrown back to the top with focus left off screen.
 */

/** Waits until the page has stopped growing, so a scroll position chosen now stays valid. */
async function settled(page: Page) {
  let last = -1;
  await expect
    .poll(async () => {
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      const stable = height === last;
      last = height;
      return stable;
    })
    .toBe(true);
}

test('ticking a Compare checkbox far down the catalog keeps the page where it is', async ({
  page,
}) => {
  await page.goto('/catalog?show=all');
  await expect(page.getByRole('checkbox', { name: /^Compare / }).nth(40)).toBeAttached();
  await settled(page);
  const checkbox = page.getByRole('checkbox', { name: /^Compare / }).last();
  await checkbox.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(400);

  await checkbox.focus();
  await page.keyboard.press('Space');
  await expect(page).toHaveURL(/[?&]ids=/);
  await expect(checkbox).toBeChecked();

  await expect(checkbox).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
});

test('choosing a product on the compare page keeps the page where it is', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 });
  await page.goto('/compare');
  const slot = page.getByRole('combobox', { name: /slot 3/i });
  await expect(slot).not.toHaveValue('');
  await settled(page);
  await page.evaluate(() => window.scrollTo({ top: 300, behavior: 'instant' }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(300);

  await slot.selectOption('');
  await expect(page).toHaveURL(/[?&]ids=[^&]*,$|[?&]ids=[^&,]*(%2C|,)[^&,]*(&|$)/);
  expect(await page.evaluate(() => window.scrollY)).toBe(300);
});

// On a narrow screen the filters stand above the list, so they are reached by scrolling.
for (const { from, link, to } of [
  { from: '/catalog?layer=T1', link: 'All layers', to: /\/catalog$/ },
  { from: '/catalog', link: /^T1 · /, to: /[?&]layer=T1$/ },
]) {
  test(`choosing ${link} on a narrow screen keeps the page where it is`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto(from);
    await expect(page.getByRole('checkbox', { name: /^Compare / }).first()).toBeAttached();
    await settled(page);
    const layer = page.locator('.prail').getByRole('link', { name: link });
    await layer.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(200);

    await layer.click();
    await expect(page).toHaveURL(to);
    await settled(page);
    await expect(layer).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
  });
}
