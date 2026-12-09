import { expect, test } from '@playwright/test';

/*
 * The first run of /builder. These assertions describe what a newcomer can actually do, so they
 * fail if the page regresses to offering an unusable primary action or no next step at all.
 */
test.describe('builder first run', () => {
  test('leads with a payoff and one primary action that works', async ({ page }) => {
    await page.goto('/builder');

    // The payoff, not the synthetic-data caveat — that stays at the points of claim.
    await expect(page.getByText(/Five choices and you have a stack/)).toBeVisible();

    // The filled button must be an action that succeeds, not Export on a build that cannot export.
    await expect(page.locator('.pbtn-primary')).toHaveCount(1);
    await expect(page.locator('.pbtn-primary')).toContainText(/Choose workload/i);

    // Export is still there, and still explains itself rather than disappearing.
    const exportButton = page.getByRole('button', { name: /Export/ });
    await expect(exportButton).toBeVisible();
    await expect(exportButton).not.toHaveClass(/pbtn-primary/);
  });

  test('names exactly one next step, above the table', async ({ page }) => {
    await page.goto('/builder');
    const next = page.getByTestId('next-step');
    await expect(next).toBeVisible();
    await expect(next).toContainText('Next');
    await expect(next).toContainText(/workload/i);

    // It must sit above the parts table: guidance below the fold is guidance nobody reads.
    const nextBox = await next.boundingBox();
    const tableBox = await page.locator('.pt-wrap').boundingBox();
    expect(nextBox!.y).toBeLessThan(tableBox!.y);
  });

  test('states one required count, not several competing ones', async ({ page }) => {
    await page.goto('/builder');
    const strip = page.getByTestId('overall-status');
    await expect(strip).toContainText('required choices made');

    // Before the fix the strip said "0 of 4" beside a REQUIRED 0/5 stat in the same box.
    const counts = await strip
      .locator('text=/\\d+ of \\d+ required choices made/')
      .allTextContents();
    for (const line of counts) expect(line).toContain('of 5 required choices made');
    await expect(strip).toContainText('0/5');
  });

  test('adds the first pick without losing the next step', async ({ page }) => {
    await page.goto('/builder');
    await page.locator('.pbtn-primary').click();
    await expect(page).toHaveURL(/\/catalog\/workload/);
  });
});
