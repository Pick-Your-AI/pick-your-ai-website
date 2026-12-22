import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator } from '@playwright/test';

/*
 * The Configure dialog keeps the dark palette in both themes. Its fields used to take the light
 * theme's white background while inheriting the dialog's near-white text, so typed values were
 * unreadable in light mode. Route sweeps never open a dialog, so this opens one in each theme.
 */
const contrast = (locator: Locator, pseudo?: string) =>
  locator.evaluate((element, pseudoElement) => {
    const channel = (value: number) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (color: string) => {
      const [r, g, b] = color.match(/[\d.]+/g)!.map(Number) as [number, number, number];
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const opaque = (node: Element | null): string => {
      for (let current = node; current; current = current.parentElement) {
        const background = getComputedStyle(current).backgroundColor;
        if (!/rgba\(.*,\s*0\)$|transparent/.test(background)) return background;
      }
      return 'rgb(255, 255, 255)';
    };
    const text = luminance(getComputedStyle(element, pseudoElement).color);
    const background = luminance(opaque(element));
    return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
  }, pseudo);

for (const colorScheme of ['dark', 'light'] as const) {
  test(`the Configure dialog is readable in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/templates');
    await page
      .getByRole('button', { name: /Use this build/ })
      .first()
      .click();
    await expect(page.locator('html')).toHaveClass(new RegExp(colorScheme));
    await page
      .getByRole('button', { name: /^Configure / })
      .first()
      .click();
    const dialog = page.getByRole('dialog');
    const field = dialog.locator('input.control-input').first();
    await field.fill('not a number');
    await dialog.getByRole('button', { name: /^(Apply|Save)/ }).click();
    const error = dialog.locator('.field-error').first();
    await expect(error).toBeVisible();

    expect(await contrast(field), 'typed text').toBeGreaterThanOrEqual(4.5);
    expect(await contrast(error), 'error message').toBeGreaterThanOrEqual(4.5);
    const results = await new AxeBuilder({ page })
      .include('[role="dialog"]')
      .withRules(['color-contrast'])
      .analyze();
    expect(results.violations.flatMap((v) => v.nodes.map((n) => n.target.join(' ')))).toEqual([]);
  });
}
