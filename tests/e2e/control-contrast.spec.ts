import { expect, test, type Locator, type Page } from '@playwright/test';

/*
 * Buttons and fields in both themes, at rest and under the pointer.
 *
 * The light theme gives a primary button a white label, but the hover fill was the dark theme's
 * pale mint (1.3:1). The saved-build action tiles kept their dark fill under the light theme's dark
 * icons (1.1:1), and "Open build" took the accent as its hover text colour on an accent fill (1:1,
 * both themes). Select and input edges were under 3:1 against the page in both themes.
 *
 * Why it escaped: the axe sweeps in smoke.spec.ts never hover, and axe does not measure borders.
 */

const TEXT = 4.5; // WCAG 1.4.3
const EDGE = 3; // WCAG 1.4.11

type Part = 'text' | 'edge';

/** Contrast of the element's text, or of its border against the surface around it. */
const contrast = (target: Locator, part: Part) =>
  target.evaluate((element, measured) => {
    const channels = (color: string) => color.match(/[\d.]+/g)!.map(Number);
    const luminance = (color: string) =>
      channels(color)
        .slice(0, 3)
        .map((value) => value / 255)
        .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
        .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);
    const surface = (from: Element) => {
      let node = from;
      while (channels(getComputedStyle(node).backgroundColor)[3] === 0) node = node.parentElement!;
      return getComputedStyle(node).backgroundColor;
    };
    const style = getComputedStyle(element);
    const [front, back] =
      measured === 'text'
        ? [style.color, surface(element)]
        : [style.borderTopColor, surface(element.parentElement!)];
    const [a, b] = [luminance(front), luminance(back)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }, part);

/** Measures once the hover transition has finished; a sample taken mid-way still reads as at rest. */
async function expectContrast(target: Locator, part: Part, minimum: number, label: string) {
  await target.evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)),
  );
  expect(await contrast(target, part), label).toBeGreaterThanOrEqual(minimum);
}

async function expectReadableAtRestAndHover(page: Page, target: Locator, label: string) {
  await expectContrast(target, 'text', TEXT, `${label} at rest`);
  await target.hover();
  await expectContrast(target, 'text', TEXT, `${label} under the pointer`);
  await page.mouse.move(0, 0);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`${colorScheme} theme: buttons stay readable under the pointer and fields have a visible edge`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/');
    await expect(page.locator('html')).toHaveClass(new RegExp(colorScheme));
    await expectReadableAtRestAndHover(
      page,
      page.getByRole('button', { name: 'Build your AI stack' }),
      'home call to action',
    );

    // Opening a starter saves it, so /builds has a card to show.
    await page.goto('/templates');
    await page
      .getByRole('button', { name: /Use this build/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/builder$/);

    await page.getByRole('button', { name: 'View JSON' }).click();
    await expectReadableAtRestAndHover(
      page,
      page.getByRole('dialog').locator('.btn-primary'),
      'dialog primary button',
    );
    await page.keyboard.press('Escape');

    await page
      .getByRole('button', { name: /^Configure / })
      .first()
      .click();
    await expectContrast(
      page.getByRole('dialog').locator('.control-input').first(),
      'edge',
      EDGE,
      'settings field edge',
    );
    await page.keyboard.press('Escape');

    await page.goto('/builds');
    const actions = page.locator('.saved-card-actions').first();
    await expectReadableAtRestAndHover(
      page,
      actions.getByRole('button', { name: /^Open build/ }),
      'Open build',
    );
    for (const name of [/^Duplicate /, /^Export JSON of /, /^Delete /])
      await expectReadableAtRestAndHover(page, actions.getByRole('button', { name }), `${name}`);
    await expectContrast(page.locator('.form-select').first(), 'edge', EDGE, 'sort select edge');
  });
}
