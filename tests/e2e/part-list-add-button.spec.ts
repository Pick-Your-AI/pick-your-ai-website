/*
 * Add is the last column of a part list. On smaller laptops and tablets a list with many specs is
 * wider than its box, so the button was cut off until the visitor scrolled the table sideways.
 */
import { expect, test, type Page } from '@playwright/test';

// The widest lists, at the widths of common laptops and tablets.
const KINDS = ['agent-framework', 'training-dataset', 'workload'];
const WIDTHS = [768, 820, 834, 1024, 1133, 1280, 1366];

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, 'Phones show each part as a card.');
});

async function openList(page: Page, kind: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/catalog/${kind}?show=all`);
  await expect(page.locator('.pt tbody td[data-label="Add"] button').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}

test('the Add button is in view without scrolling the list sideways', async ({ page }) => {
  const problems: string[] = [];
  for (const kind of KINDS) {
    await openList(page, kind, WIDTHS[0]);
    for (const width of WIDTHS) {
      if (width !== WIDTHS[0]) await page.setViewportSize({ width, height: 900 });
      const { hidden, extra } = await page.evaluate(() => {
        const box = document.querySelector('.pt-scroll')!;
        box.scrollLeft = 0;
        const add = document.querySelector('.pt tbody td[data-label="Add"] button')!;
        return {
          hidden: Math.round(add.getBoundingClientRect().right - box.getBoundingClientRect().right),
          extra: box.scrollWidth - box.clientWidth,
        };
      });
      if (hidden > 0) problems.push(`${kind} at ${width}px: Add ends ${hidden}px outside the list`);
      // On a laptop the headings wrap and the whole list fits, so the cost is in view as well.
      if (width >= 1280 && extra > 0) problems.push(`${kind} at ${width}px: ${extra}px too wide`);
    }
  }
  expect(problems).toEqual([]);
});

test('the pinned Add column hides neither text nor keyboard focus', async ({ page }) => {
  await openList(page, 'workload', 800);

  // Every row state has its own colour. A clear cell would show the text that scrolls under it.
  const cells = page.locator('.pt tbody td[data-label="Add"]');
  for (const cell of await cells.all()) {
    await expect(cell).toHaveCSS('position', 'sticky');
    await expect(cell).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  }

  // At this width the cost heading starts under the pinned one. With focus it comes to the front.
  const cost = page.getByRole('button', { name: 'Est. cost' });
  await page.getByRole('button', { name: 'Compatibility' }).focus();
  await page.keyboard.press('Tab');
  await expect(cost).toBeFocused();
  const covered = await cost.evaluate((heading) => {
    const { right, top, height } = heading.getBoundingClientRect();
    return !heading.contains(document.elementFromPoint(right - 4, top + height / 2));
  });
  expect(covered).toBe(false);
});

test('the pinned column leaves the accelerator costs readable at 820px', async ({ page }) => {
  await openList(page, 'accelerator', 820);

  const costs = page.locator('.pt tbody td[data-label="Est. cost"]');
  await expect(costs.first()).toBeVisible();
  const covered = await costs.evaluateAll((cells) =>
    cells.some((cell) => {
      const cost = document.createRange();
      cost.selectNodeContents(cell);
      const add = cell.parentElement!.querySelector('td[data-label="Add"]')!;
      const box = cell.closest('.pt-scroll')!.getBoundingClientRect();
      return (
        cost.getBoundingClientRect().right > Math.min(box.right, add.getBoundingClientRect().left)
      );
    }),
  );
  expect(covered).toBe(false);
});
