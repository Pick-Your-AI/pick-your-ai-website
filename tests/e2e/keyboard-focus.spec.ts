import { expect, test, type Page } from '@playwright/test';

/*
 * Keyboard and screen-reader paths that used to drop focus on <body>, skip the skip link, or leave
 * a control unnamed or unfindable. Each test drives the control from the keyboard, because a mouse
 * click hides every one of these.
 */

async function openStarter(page: Page) {
  await page.goto('/templates');
  await page
    .getByRole('button', { name: /Use this build/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/builder$/);
  await expect(page.getByText('Loading the parts register…')).toHaveCount(0);
}

test('the first Tab on the page a visit starts on reaches "Skip to content"', async ({ page }) => {
  await page.goto('/about');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
});

test('a catalog layer link keeps focus and says which layer is current', async ({ page }) => {
  await page.goto('/catalog');
  const layers = page.locator('.pfacet', { hasText: 'All layers' });
  const all = layers.getByRole('link', { name: 'All layers' });
  const first = layers.getByRole('link', { name: /^T1 · / });
  await expect(all).toHaveAttribute('aria-current', 'true');
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/layer=T1/);
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute('aria-current', 'true');
  await expect(all).not.toHaveAttribute('aria-current');
});

test('removing a component and applying objectives keep focus in the builder', async ({ page }) => {
  await openStarter(page);
  const row = page.locator('tr[data-kind="workload"]');
  await row.getByRole('button', { name: /^Remove .* from the stack$/ }).focus();
  await page.keyboard.press('Enter');
  await expect(row.getByRole('button', { name: /^Choose / })).toBeFocused();

  await page.locator('summary', { hasText: 'Objectives and policy' }).click();
  const apply = page.getByRole('button', { name: 'Apply objectives' });
  await page.getByLabel('Requests per day').fill('1200');
  await apply.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Requests per day')).toHaveValue('1200');
  await expect(apply).toBeFocused();
});

test('removing the last component moves focus to the closed stack section', async ({ page }) => {
  await page.goto('/catalog/workload?show=all');
  await page.getByRole('button', { name: 'Add' }).first().click();
  await page.goto('/builder');
  const remove = page.getByRole('button', { name: /^Remove .* from the stack$/ });
  await expect(remove).toHaveCount(1);
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'What are you building?' })).toBeVisible();
  // The table closes again on an empty build, so nothing inside it can take focus.
  await expect(page.locator('.pregister')).not.toHaveAttribute('open');
  const summary = page.locator('.pregister > summary');
  await expect(summary).toBeFocused();
  await expect(summary).toBeInViewport({ ratio: 1 });
});

test('the build JSON can be reached and scrolled from the keyboard', async ({ page }) => {
  await openStarter(page);
  await page.getByRole('button', { name: 'View JSON' }).click();
  const json = page.getByRole('dialog').getByRole('region', { name: 'Build JSON' });
  await json.focus();
  await expect(json).toBeFocused();
});

test('deleting a saved build moves focus to the page heading', async ({ page }) => {
  await openStarter(page);
  await page.goto('/builds');
  await page
    .getByRole('button', { name: /^Delete / })
    .first()
    .focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Yes, delete' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.saved-card')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});

for (const [place, index] of [
  ['first', 0],
  ['middle', 3],
  ['last', 7],
] as const) {
  test(`deleting the ${place} of eight saved builds keeps focus at its place in the list`, async ({
    page,
  }) => {
    await openStarter(page);
    await page.goto('/builds');
    const cards = page.locator('.saved-card');
    await expect(cards).toHaveCount(1);
    for (let count = 2; count <= 8; count++) {
      await page
        .getByRole('button', { name: /^Duplicate / })
        .first()
        .click();
      await expect(cards).toHaveCount(count);
    }
    // A card's buttons are disabled while it is being duplicated.
    await expect(cards.getByText('Duplicate…')).toHaveCount(0);

    await cards
      .nth(index)
      .getByRole('button', { name: /^Delete / })
      .focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Yes, delete' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Yes, delete' })).toHaveCount(0);
    // The last card is the current draft, and a new empty build may take its place at the top.
    const card = place === 'last' ? cards.last() : cards.nth(index);
    const open = card.getByRole('button', { name: 'Open build' });
    await expect(open).toBeFocused();
    await expect(open).toBeInViewport({ ratio: 1 });
  });
}

test('a refused delete returns focus to the Delete button', async ({ page }) => {
  await openStarter(page);
  await page.goto('/builds');
  const remove = page.getByRole('button', { name: /^Delete / });
  await remove.focus();
  await page.keyboard.press('Enter');
  await page.evaluate(() => {
    Storage.prototype.removeItem = () => {
      throw new Error('blocked');
    };
  });
  await page.getByRole('button', { name: 'Yes, delete' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.saved-card').getByRole('alert')).toBeVisible();
  await expect(remove).toBeFocused();
});

test('a link inside a sentence is underlined', async ({ page }) => {
  await openStarter(page);
  await page
    .getByRole('link', { name: /^Change / })
    .first()
    .click();
  const notice = page.locator('.pnotice', { hasText: 'Replacing a component' });
  await expect(notice.getByRole('link', { name: 'Cancel' })).toHaveCSS(
    'text-decoration-line',
    'underline',
  );
});

test('each scrolling table on the summary has its own name', async ({ page }) => {
  await openStarter(page);
  await page.goto('/summary');
  await expect(page.getByRole('region', { name: 'Selections, scrollable' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Cost line items, scrollable' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Scrollable table' })).toHaveCount(0);
});
