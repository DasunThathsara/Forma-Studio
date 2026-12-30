import { expect, test } from '@playwright/test';

test('converter starts with honest empty state and accessible settings', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'New format. Same possibilities.' }),
  ).toBeVisible();
  await expect(page.getByText('Browser preview', { exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Output format' }).selectOption('webm');
  await page.getByRole('button', { name: 'Advanced settings', exact: true }).click();
  await expect(page.getByLabel('Video encoder')).toHaveValue('libvpx-vp9');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Daylight' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(errors).toEqual([]);
});

test('imports an image, applies a preset, and removes the staged file', async ({ page }) => {
  await page.goto('/');
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#c8ef9d"/></svg>';
  await page
    .getByLabel('Choose media files')
    .setInputFiles({ name: 'mint-card.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  await expect(page.getByRole('button', { name: /mint-card.svg/ }).first()).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Output format' })).toHaveValue('png');
  await page.getByRole('button', { name: 'Preview mint-card.svg' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(
    page.getByRole('dialog').getByRole('img', { name: 'mint-card.svg', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Inspect metadata' }).click();
  await expect(page.locator('.log-view')).toContainText('320');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'All presets' }).click();
  await page.getByRole('button', { name: 'Use this preset' }).last().click();
  await expect(page.getByRole('combobox', { name: 'Output format' })).toHaveValue('webp');
  await page.getByRole('button', { name: 'Remove mint-card.svg' }).click();
  await expect(page.getByText('Your files', { exact: true })).toHaveCount(0);
  await page
    .getByLabel('Choose media files')
    .setInputFiles({ name: 'next-image.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  await expect(page.getByRole('button', { name: 'Remove next-image.svg' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Output format' })).toHaveValue('webp');
});

test('navigation, filter and help workflows work without native engines', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Job queue', exact: true }).click();
  await expect(page.getByText('A little quiet before the conversion.')).toBeVisible();
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(page.getByText('A fresh history starts here.')).toBeVisible();
  await page.getByRole('button', { name: 'Presets', exact: true }).click();
  await page.getByRole('button', { name: 'My presets', exact: true }).click();
  await expect(page.getByText('Make room for your favorites.')).toBeVisible();
  await page.getByRole('button', { name: 'Help and keyboard shortcuts' }).click();
  await expect(page.getByRole('dialog')).toContainText('Ctrl O');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('desktop layout fits supported window sizes', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.conversion-panel')).toBeVisible();
  for (const width of [1000, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: 'test-results/forma-converter.png', fullPage: true });
});
