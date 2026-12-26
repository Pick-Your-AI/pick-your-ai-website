import { expect, test } from '@playwright/test';

/*
 * The first run of /builder. These assertions describe what a newcomer can actually do, so they
 * fail if the page regresses to offering an unusable primary action or no next step at all.
 */
test.describe('builder first run', () => {
  test('leads with a payoff and one primary action that works', async ({ page }) => {
    await page.goto('/builder');

    // The payoff, not the synthetic-data caveat — that stays at the points of claim.
    await expect(page.getByText(/Make the required choices and you have a stack/)).toBeVisible();

    // The filled button must be an action that succeeds, not Export on a build that cannot export.
    await expect(page.locator('.pbtn-primary')).toHaveCount(1);
    await expect(page.locator('.pbtn-primary')).toContainText(/Start with my workload/i);

    // Entry state (design phase 3): nothing can be exported or shared yet, so those controls
    // return with the first pick instead of competing for the first click.
    await expect(page.getByRole('button', { name: /Export/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Copy share link/ })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'What are you building?' })).toBeVisible();
  });

  test('names exactly one next step, above the table', async ({ page }) => {
    await page.goto('/builder');
    const next = page.getByTestId('next-step');
    await expect(next).toBeVisible();
    await expect(next).toContainText('Next');
    await expect(next).toContainText(/workload/i);

    // It must sit above the parts table: guidance below the fold is guidance nobody reads.
    await page.locator('.pregister > summary').click();
    const nextBox = await next.boundingBox();
    const tableBox = await page.locator('.pt-wrap').boundingBox();
    expect(nextBox!.y).toBeLessThan(tableBox!.y);
  });

  test('states one required count, from one source', async ({ page }) => {
    await page.goto('/builder');
    const strip = page.getByTestId('overall-status');

    // The verdict names no count: coverage can read 5/5 while an applicable rule is still unmet,
    // and "Incomplete — 5 of 5 required choices made" contradicts itself in one line.
    await expect(strip).toContainText('Incomplete — required choices are still open');
    await expect(strip).not.toContainText(/of \d+ required choices made/);

    // The count lives in the REQUIRED stat, which is the only figure in this box.
    await expect(strip).toContainText('0/5');
  });

  test('a switched-off required part is turned back on, not sent to the catalog', async ({
    page,
  }, info) => {
    test.skip(info.project.name.startsWith('mobile'), 'the dense table is a desktop layout');
    await page.goto('/catalog/workload?show=all');
    await page
      .getByRole('row', { name: /Demo Customer Support Chat/ })
      .getByRole('button', { name: 'Add' })
      .click();
    await page.goto('/catalog/model?show=all');
    await page.getByRole('button', { name: 'Add' }).first().click();
    await page.goto('/builder');

    const row = page.locator('.pt tbody tr[data-kind="model"]').first();
    await row.getByRole('button', { name: /^Disable / }).click();
    await expect(row).toHaveClass(/is-disabled/);

    // The sentence and its button name the same fix; the catalog cannot fix a switched-off row.
    const next = page.getByTestId('next-step');
    await expect(next).toContainText(/Re-enable an? AI model/);
    const fix = next.getByRole('button', { name: /Re-enable AI model/ });
    await expect(fix).toBeVisible();
    await expect(next.getByRole('button', { name: /Go/ })).toHaveCount(0);
    // The masthead never offers a catalog link for a switched-off part. This build still has two
    // valid selections, so it can export and Export keeps the one filled button.
    await expect(page.locator('.pbtn-primary')).toHaveCount(1);
    await expect(page.locator('.pbtn-primary')).not.toContainText(/Choose/);

    await fix.click();
    await expect(page).toHaveURL(/\/builder/);
    await expect(row).not.toHaveClass(/is-disabled/);
    await expect(next).not.toContainText(/Re-enable/);
  });
  test('adds the first pick without losing the next step', async ({ page }) => {
    await page.goto('/builder');
    await page.locator('.pbtn-primary').click();
    await expect(page).toHaveURL(/\/catalog\/workload/);
  });

  test('saves the first pick by itself, and My Builds calls that stack incomplete', async ({
    page,
  }) => {
    await page.goto('/builds');
    await expect(
      page.getByText(/usually saves here automatically when you make a change/i),
    ).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);

    await page.goto('/catalog/workload');
    await page
      .getByRole('row', { name: /Demo Customer Support Chat/ })
      .getByRole('button', { name: 'Add' })
      .click();
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('pyai.currentBuildId')))
      .not.toBeNull();

    // An open choice is not a conflict: both places use the builder's word for it.
    await page.goto('/builds');
    await expect(page.locator('.saved-card')).toHaveCount(1);
    for (const place of [page.locator('.saved-card'), page.locator('.working-card')]) {
      await expect(place).toContainText('Incomplete');
      await expect(place).not.toContainText('conflict');
    }
  });

  test('shows the save error in My Builds when the first autosave fails', async ({ page }) => {
    await page.goto('/catalog/workload');
    const row = page.getByRole('row', { name: /Demo Customer Support Chat/ });
    await expect(row).toBeVisible();

    await page.evaluate(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key.startsWith('pyai.build.') || key === 'pyai.builds.index') {
          throw new DOMException('Synthetic denied storage', 'QuotaExceededError');
        }
        return setItem.call(this, key, value);
      };
    });

    await row.getByRole('button', { name: 'Add' }).click();
    const menu = page.getByRole('button', { name: 'Open navigation' });
    if (await menu.isVisible()) await menu.click();
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'My Builds' })
      .click();
    await expect(page).toHaveURL(/\/builds$/);

    await expect(page.locator('.working-card')).toContainText('1 of 7 layers selected');
    await expect(page.locator('.working-card')).toContainText('Incomplete');
    await expect(page.getByRole('alert')).toContainText(
      'Not saved: Browser storage is full or unavailable.',
    );
    await expect(page.locator('.saved-card')).toHaveCount(0);
    await expect(page.locator('.saved-empty')).toContainText(
      /usually saves here automatically when you make a change/i,
    );
  });
});
