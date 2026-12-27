import { expect, test } from '@playwright/test';

/*
 * A share link carries the build in the URL fragment. "Skip to content" used to be a plain
 * `#main` anchor, so activating it replaced the fragment and the page lost the build.
 */
test('skip to content keeps a shared build open and moves focus to the content', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/templates');
  await page
    .getByRole('button', { name: /Use this build/ })
    .first()
    .click();
  await page.getByRole('button', { name: /Copy share link/ }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(link).hash).toMatch(/^#b1\./);

  await page.goto(link);
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).not.toHaveText('Shared build');
  const name = await heading.innerText();

  await page.getByRole('link', { name: 'Skip to content' }).focus();
  await page.keyboard.press('Enter');

  expect(await page.evaluate(() => location.hash.slice(0, 4))).toBe('#b1.');
  await expect(heading).toHaveText(name);
  await expect(page.getByText('This shared build cannot be opened.')).toHaveCount(0);
  await expect(page.locator('main')).toBeFocused();
});

/*
 * A permanently focusable <main> takes the focus on every click on plain text, and the next Tab
 * then restarts at the top of the page instead of continuing below the click.
 */
for (const skipFirst of [false, true]) {
  test(`Tab continues where the reader clicked${skipFirst ? ' after using the skip link' : ''}`, async ({
    page,
  }) => {
    await page.goto('/methodology');
    const headings = page.locator('main h2');
    await expect(headings.first()).toBeVisible();
    if (skipFirst) {
      await page.getByRole('link', { name: 'Skip to content' }).focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('main')).toBeFocused();
    }

    const heading = headings.nth(Math.floor((await headings.count()) / 2));
    await heading.click();
    await page.keyboard.press('Tab');

    const followsHeading = await heading.evaluate(
      (el) =>
        document.activeElement !== document.body &&
        Boolean(
          el.compareDocumentPosition(document.activeElement!) & Node.DOCUMENT_POSITION_FOLLOWING,
        ),
    );
    expect(followsHeading).toBe(true);
  });
}
