import { chromium } from '@playwright/test';
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--no-proxy-server'],
});
try {
  const page = await browser.newPage();
  page.on('console', (message) => console.log('browser:', message.type(), message.text()));
  page.on('pageerror', (error) => console.log('pageerror:', error.message));
  page.on('requestfailed', (request) =>
    console.log('requestfailed:', request.url(), request.failure()?.errorText),
  );
  await page.goto('http://127.0.0.1:1420/', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page
    .getByRole('heading', { name: 'New format. Same possibilities.' })
    .waitFor({ timeout: 20000 });
  console.log('Interface rendered:', await page.title());
  await page.screenshot({ path: 'test-results/forma-converter.png', fullPage: true });
} finally {
  await browser.close();
}
