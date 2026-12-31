import { expect, test, type Page } from '@playwright/test';
import { formats } from '../../src/lib/formats';

async function downloadDesktop(page: Page) {
  await page.addInitScript(
    ({ catalog }) => {
      const jobs: Record<string, unknown>[] = [];
      let serial = 0;
      const callbacks = new Map<number, (value: unknown) => void>();
      const listeners = new Map<string, number>();
      const media = {
        path: 'C:\\Downloads\\My clip.mkv',
        name: 'My clip.mkv',
        kind: 'video',
        size: 1000,
        duration: 12,
        width: 1280,
        height: 720,
        codec: 'h264',
        audioTracks: 1,
        metadata: {},
      };
      const control = {
        jobs,
        inspected: [] as Record<string, unknown>[],
        starts: [] as Record<string, unknown>[],
        fail: false,
        finish: () => {
          Object.assign(jobs[0], { status: 'completed', progress: 100, outputPath: media.path });
          emit();
        },
      };
      function emit() {
        const id = listeners.get('download-update');
        if (id)
          callbacks.get(id)?.({ event: 'download-update', id, payload: structuredClone(jobs[0]) });
      }
      Object.assign(window, {
        isTauri: true,
        __FORMA_DOWNLOADS_TEST__: control,
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
          convertFileSrc: () => '',
          transformCallback: (callback: (value: unknown) => void) => {
            callbacks.set(++serial, callback);
            return serial;
          },
          unregisterCallback: (id: number) => callbacks.delete(id),
          invoke: async (command: string, args: Record<string, unknown> = {}) => {
            if (command === 'bootstrap')
              return {
                settings: {
                  outputDir: 'C:\\Exports',
                  concurrency: 2,
                  theme: 'dark',
                  enginePaths: {},
                  autoStart: true,
                  autoCheckUpdates: false,
                },
                jobs: [],
                presets: [],
                engines: [],
                formats: catalog.map((f) => ({ ...f, available: true })),
                queuePaused: false,
              };
            if (command === 'list_jobs' || command === 'list_watches') return [];
            if (command === 'plugin:event|listen') {
              listeners.set(args.event as string, args.handler as number);
              return serial;
            }
            if (command === 'plugin:event|unlisten') return;
            if (command === 'plugin:dialog|open') return 'C:\\Downloads';
            if (command === 'list_downloads') return structuredClone(jobs);
            if (command === 'inspect_download_link') {
              control.inspected.push(args);
              if (control.fail)
                throw new Error('This website requires sign-in or blocked the request.');
              return {
                id: 'preview',
                url: args.url,
                title: 'My clip',
                site: 'Example',
                kind: 'video',
                duration: 12,
                size: 1000,
                qualities: [
                  { id: 'best', label: 'Best available' },
                  { id: '720p', label: 'Up to 720p' },
                ],
              };
            }
            if (command === 'start_download') {
              control.starts.push(args);
              jobs.unshift({
                id: 'download',
                url: 'https://example.org/post',
                title: 'My clip',
                site: 'Example',
                kind: 'video',
                quality: args.quality,
                qualityLabel: 'Up to 720p',
                outputDir: args.outputDir,
                outputPath: null,
                status: 'downloading',
                received: 400,
                total: 1000,
                progress: 40,
                speed: 100,
                eta: 6,
                error: null,
                createdAt: new Date().toISOString(),
                finishedAt: null,
              });
              return structuredClone(jobs[0]);
            }
            if (command === 'cancel_download') {
              Object.assign(jobs[0], { status: 'cancelled', error: 'Download cancelled.' });
              emit();
              return;
            }
            if (command === 'retry_download') {
              Object.assign(jobs[0], { status: 'downloading', error: null });
              emit();
              return;
            }
            if (command === 'remove_download') {
              jobs.splice(0);
              return;
            }
            if (command === 'download_to_converter' || command === 'inspect_files') return [media];
            if (command.startsWith('plugin:opener|')) return;
            throw new Error(`Unexpected native command: ${command}`);
          },
        },
      });
    },
    { catalog: formats },
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Downloads', exact: true }).click();
}

test('link download supports quality, cancellation, retry, and sending to converter', async ({
  page,
}) => {
  await downloadDesktop(page);
  await expect(page.getByRole('heading', { name: 'Your next file.' })).toBeVisible();
  await page.getByLabel('Media link', { exact: true }).fill('https://example.org/post');
  await page.getByRole('button', { name: 'Check link', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'My clip', exact: true })).toBeVisible();
  await page.getByLabel('Quality', { exact: true }).selectOption('720p');
  await page.getByRole('button', { name: 'Download file', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Choose a download folder first.');
  await page.getByRole('button', { name: 'Choose folder', exact: true }).click();
  await page.getByRole('button', { name: 'Download file', exact: true }).click();
  const card = page.getByRole('article', { name: 'Download: My clip' });
  await expect(card.getByRole('progressbar')).toHaveAttribute('value', '40');
  await page.getByRole('button', { name: 'Converter', exact: true }).click();
  await page.getByRole('button', { name: /^Downloads/ }).click();
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Cancel My clip', exact: true }).click();
  await expect(card.getByText('Cancelled', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(card.getByText('Downloading', { exact: true })).toBeVisible();
  await page.evaluate(() =>
    (
      window as unknown as { __FORMA_DOWNLOADS_TEST__: { finish: () => void } }
    ).__FORMA_DOWNLOADS_TEST__.finish(),
  );
  await expect(card.getByText('Completed', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Send to converter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'New format.' })).toBeVisible();
  await expect(page.getByText('My clip.mkv', { exact: true }).first()).toBeVisible();
  const starts = await page.evaluate(
    () =>
      (window as unknown as { __FORMA_DOWNLOADS_TEST__: { starts: Record<string, unknown>[] } })
        .__FORMA_DOWNLOADS_TEST__.starts,
  );
  expect(starts[0]).toEqual({ previewId: 'preview', quality: '720p', outputDir: 'C:\\Downloads' });
});

test('image mode and website errors remain explicit and retryable', async ({ page }) => {
  await downloadDesktop(page);
  await page.getByRole('button', { name: 'Image from page', exact: true }).click();
  await page.getByLabel('Media link', { exact: true }).fill('https://example.org/picture');
  await page.evaluate(() => {
    (
      window as unknown as { __FORMA_DOWNLOADS_TEST__: { fail: boolean } }
    ).__FORMA_DOWNLOADS_TEST__.fail = true;
  });
  await page.getByRole('button', { name: 'Check link', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('requires sign-in');
  await expect(page.getByRole('button', { name: 'Download file', exact: true })).toHaveCount(0);
  await page.evaluate(() => {
    (
      window as unknown as { __FORMA_DOWNLOADS_TEST__: { fail: boolean } }
    ).__FORMA_DOWNLOADS_TEST__.fail = false;
  });
  await page.getByRole('button', { name: 'Check link', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Download file', exact: true })).toBeVisible();
  const calls = await page.evaluate(
    () =>
      (window as unknown as { __FORMA_DOWNLOADS_TEST__: { inspected: Record<string, unknown>[] } })
        .__FORMA_DOWNLOADS_TEST__.inspected,
  );
  expect(calls.every((args) => args.mode === 'image')).toBe(true);
});
