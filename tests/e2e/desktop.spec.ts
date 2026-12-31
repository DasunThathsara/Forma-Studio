import { expect, test } from '@playwright/test';
import { defaultOptions, formats } from '../../src/lib/formats';

test('desktop bridge imports, queues, pauses, cancels, retries and saves presets', async ({
  page,
}) => {
  await page.addInitScript(
    ({ options, catalog }) => {
      const input = {
        path: 'C:/media/test.mp4',
        name: 'test.mp4',
        kind: 'video',
        size: 1024,
        duration: 10,
        width: 320,
        height: 240,
        codec: 'h264',
        audioTracks: 1,
        metadata: {},
      };
      const state = {
        settings: {
          outputDir: 'C:/output',
          concurrency: 2,
          theme: 'dark',
          enginePaths: {},
          autoStart: true,
          autoCheckUpdates: false,
        },
        jobs: [] as Record<string, unknown>[],
        presets: [] as unknown[],
        engines: [
          {
            id: 'ffmpeg',
            name: 'FFmpeg',
            available: true,
            path: 'C:/ffmpeg.exe',
            version: 'test',
            capabilities: ['libx264', 'aac'],
          },
        ],
        formats: catalog.map((f) => ({ ...f, available: true })),
        queuePaused: false,
      };
      let callbackId = 0;
      const callbacks: Record<number, unknown> = {};
      const bridge = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        convertFileSrc: () => '',
        transformCallback: (callback: unknown) => {
          callbacks[++callbackId] = callback;
          return callbackId;
        },
        unregisterCallback: (id: number) => {
          delete callbacks[id];
        },
        invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
          if (cmd === 'bootstrap') return structuredClone(state);
          if (cmd === 'plugin:dialog|open') return ['C:/media/test.mp4'];
          if (cmd === 'inspect_files') return [input];
          if (cmd === 'list_jobs') return structuredClone(state.jobs);
          if (cmd === 'enqueue_jobs') {
            state.jobs.push({
              id: 'job-1',
              input,
              options: args.options || options,
              outputDir: args.outputDir,
              outputPath: null,
              status: 'queued',
              progress: 0,
              speed: null,
              error: null,
              log: '',
              outputSize: null,
              createdAt: new Date().toISOString(),
              finishedAt: null,
              priority: 0,
            });
            return structuredClone(state.jobs);
          }
          if (cmd === 'set_queue_paused') {
            state.queuePaused = Boolean(args.paused);
            return;
          }
          if (cmd === 'cancel_job') {
            state.jobs[0].status = 'cancelled';
            state.jobs[0].finishedAt = new Date().toISOString();
            return;
          }
          if (cmd === 'retry_job') {
            state.jobs[0].status = 'queued';
            return;
          }
          if (cmd === 'save_preset') {
            state.presets.push(args.preset);
            return;
          }
          if (cmd === 'list_watches') return [];
          if (cmd === 'plugin:event|listen') return callbackId;
          if (cmd === 'plugin:event|unlisten') return;
          throw new Error(`Unexpected native command: ${cmd}`);
        },
      };
      Object.assign(window, {
        isTauri: true,
        __TAURI_INTERNALS__: bridge,
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
      });
    },
    { options: defaultOptions, catalog: formats },
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Add files', exact: false }).click();
  await expect(page.getByRole('button', { name: 'Remove test.mp4' })).toBeVisible();
  await page.getByRole('button', { name: 'Save settings as a preset' }).click();
  await page.getByLabel('Preset name').fill('My export');
  await page.getByRole('button', { name: 'Save preset', exact: true }).click();
  await page.getByRole('button', { name: 'Start conversion' }).click();
  await expect(page.getByRole('button', { name: 'Cancel test.mp4' })).toBeVisible();
  await page.getByRole('button', { name: 'Pause queue' }).click();
  await expect(page.getByRole('button', { name: 'Resume queue' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel test.mp4' }).click();
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry test.mp4' })).toBeVisible();
  await page.getByRole('button', { name: 'Retry test.mp4' }).click();
  await page.getByRole('button', { name: 'Job queue', exact: false }).click();
  await expect(page.getByRole('button', { name: 'Cancel test.mp4' })).toBeVisible();
  await page.getByRole('button', { name: 'Presets', exact: true }).click();
  await page.getByRole('button', { name: 'My presets', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'My export' })).toBeVisible();
});
