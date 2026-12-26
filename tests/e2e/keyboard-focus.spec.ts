import { expect, test, type Locator, type Page } from '@playwright/test';

/*
 * Keyboard and screen-reader paths that used to drop focus on <body>, skip the skip link, or leave
 * a control unnamed or unfindable. Each test drives the control from the keyboard, because a mouse
 * click hides every one of these.
 */

/** Sub-pixel positions can report a control that is fully in view as 99.9 % visible. */
const IN_FULL = 0.99;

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
  // First what the new layer renders: before that, the old link would still have the focus.
  await expect(first).toHaveAttribute('aria-current', 'true');
  await expect(all).not.toHaveAttribute('aria-current');
  await expect(first).toBeFocused();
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
  await expect(summary).toBeInViewport({ ratio: IN_FULL });
});

test('removing an optional component moves focus to its remaining row, then to the table', async ({
  page,
}) => {
  await page.goto('/catalog/workload?show=all');
  await page.getByRole('button', { name: 'Add' }).first().click();
  for (const query of ['show=all', 'show=all&add=1']) {
    await page.goto(`/catalog/tool?${query}`);
    await page
      .getByRole('row', { name: /Demo Web Search Tool/ })
      .getByRole('button', { name: /Add|In stack/ })
      .click();
  }
  await page.goto('/builder');
  const rows = page.locator('tr[data-kind="tool"]');
  await expect(rows).toHaveCount(2);
  const remove = rows.getByRole('button', { name: /^Remove .* from the stack$/ });
  await remove.first().focus();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole('button').first()).toBeFocused();

  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Scrollable parts table' })).toBeFocused();
});

test('the build JSON can be reached and scrolled from the keyboard', async ({ page }) => {
  await openStarter(page);
  await page.getByRole('button', { name: 'View JSON' }).click();
  const json = page.getByRole('dialog').getByRole('region', { name: 'Build JSON' });
  // Chromium lets Tab reach any scrolling block; other browsers need the tabindex.
  await expect(json).toHaveAttribute('tabindex', '0');
  await expect(page.getByRole('dialog').getByRole('button').first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(json).toBeFocused();
  await page.keyboard.press('End');
  await expect.poll(() => json.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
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
    await expect(open).toBeInViewport({ ratio: IN_FULL });
  });
}

test('two quick deletes move focus to the build that follows both', async ({ page }) => {
  await openStarter(page);
  await page.goto('/builds');
  const cards = page.locator('.saved-card');
  await expect(cards).toHaveCount(1);
  for (let count = 2; count <= 4; count++) {
    await page
      .getByRole('button', { name: /^Duplicate / })
      .first()
      .click();
    await expect(cards).toHaveCount(count);
  }
  await expect(cards.getByText('Duplicate…')).toHaveCount(0);
  for (const index of [0, 1])
    await cards
      .nth(index)
      .getByRole('button', { name: /^Delete / })
      .click();
  const confirm = page.getByRole('button', { name: 'Yes, delete' });
  await expect(confirm).toHaveCount(2);
  // In one step, so the second delete starts before the first card is gone.
  await confirm.evaluateAll((buttons) => {
    for (const button of buttons) (button as HTMLButtonElement).click();
  });
  await expect(cards).toHaveCount(2);
  await expect(cards.first().getByRole('button', { name: 'Open build' })).toBeFocused();
});

test('deleting a saved build leaves focus alone when it has moved on', async ({ page }) => {
  await openStarter(page);
  await page.goto('/builds');
  const cards = page.locator('.saved-card');
  await page.getByRole('button', { name: /^Duplicate / }).click();
  await expect(cards).toHaveCount(2);
  await expect(cards.getByText('Duplicate…')).toHaveCount(0);
  await cards
    .last()
    .getByRole('button', { name: /^Delete / })
    .click();
  const elsewhere = page.getByRole('link', { name: 'Skip to content' });
  const link = await elsewhere.elementHandle();
  // In one step, so the focus has moved before the card is gone.
  await page.getByRole('button', { name: 'Yes, delete' }).evaluate((button, target) => {
    (button as HTMLButtonElement).click();
    (target as HTMLElement).focus();
  }, link);
  await expect(page.getByText('Saved build deleted.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Yes, delete' })).toHaveCount(0);
  await expect(elsewhere).toBeFocused();
});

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

test('a link inside a sentence is underlined', async ({ page, context }) => {
  const underlined = (link: Locator) => expect(link).toHaveCSS('text-decoration-line', 'underline');

  // A fresh visit: nothing to compare yet, and most checks are still waiting for a choice.
  await page.goto('/compare?mode=builds');
  await underlined(page.locator('main p').getByRole('link', { name: 'My Builds' }));
  await page.goto('/catalog/workload?show=all');
  await page.getByRole('button', { name: 'Add' }).first().click();
  await page.goto('/builder');
  await page.getByText('Why this applies').first().click();
  await underlined(page.getByRole('link', { name: 'how checks work' }).first());
  await page.goto('/catalog/tool?add=1');
  const adding = page.locator('.pnotice', { hasText: 'Adding an additional component' });
  await underlined(adding.getByRole('link', { name: 'Cancel' }));

  await openStarter(page);
  await page
    .getByRole('link', { name: /^Change / })
    .first()
    .click();
  const replacing = page.locator('.pnotice', { hasText: 'Replacing a component' });
  await underlined(replacing.getByRole('link', { name: 'Cancel' }));

  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/builder');
  await page.getByRole('button', { name: 'Copy share link' }).click();
  await expect(page.getByText(/Share link copied/)).toBeVisible();
  await page.goto(await page.evaluate(() => navigator.clipboard.readText()));
  const hint = page.getByText('Importing saves a copy as a new build');
  await underlined(hint.getByRole('link', { name: 'My Builds' }));
});

test('each scrolling table on the summary has its own name', async ({ page }) => {
  await openStarter(page);
  await page.goto('/summary');
  // Closed at first, and a region inside a closed disclosure is hidden from every query below.
  await page.locator('summary', { hasText: 'All rule outcomes' }).click();
  for (const name of [
    'Rule outcomes, scrollable',
    'Selections, scrollable',
    'Cost line items, scrollable',
  ])
    await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
  await expect(page.locator('.table-scroll')).toHaveCount(3);
  await expect(page.getByRole('region', { name: 'Scrollable table' })).toHaveCount(0);
});
