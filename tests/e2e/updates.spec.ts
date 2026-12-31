import { expect, test, type Page } from '@playwright/test';
import { formats } from '../../src/lib/formats';

async function nativeUpdates(page: Page, scenario: 'available' | 'running' | 'offline') {
  await page.addInitScript(
    ({ catalog, scenario }) => {
      const state = {
        settings: {
          outputDir: '',
          concurrency: 2,
          theme: 'dark',
          enginePaths: {},
          autoStart: true,
          autoCheckUpdates: scenario === 'available',
        },
        jobs: scenario === 'running' ? [{ id: 'active-job', status: 'running' }] : [],
        presets: [],
        engines: [],
        formats: catalog.map((f) => ({ ...f, available: true })),
        queuePaused: false,
      };
      let callbackId = 0;
      const callbacks = new Map<number, (value: unknown) => void>();
      const listeners = new Map<string, number>();
      let finish: (() => void) | undefined;
      let rejectDownload: ((error: Error) => void) | undefined;
      const control = {
        state,
        checks: 0,
        installs: 0,
        offline: scenario === 'offline',
        current: false,
        refuseInstall: scenario === 'running',
        finishDownload: () => finish?.(),
      };
      Object.assign(window, {
        isTauri: true,
        __FORMA_UPDATES_TEST__: control,
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
          convertFileSrc: () => '',
          transformCallback: (callback: (value: unknown) => void) => {
            callbacks.set(++callbackId, callback);
            return callbackId;
          },
          unregisterCallback: (id: number) => callbacks.delete(id),
          invoke: async (command: string, args: Record<string, unknown> = {}) => {
            if (command === 'bootstrap') return structuredClone(state);
            if (command === 'list_jobs') return structuredClone(state.jobs);
            if (command === 'list_watches') return [];
            if (command === 'save_settings') {
              Object.assign(state.settings, args.settings);
              return;
            }
            if (command === 'plugin:event|listen') {
              listeners.set(args.event as string, args.handler as number);
              return callbackId;
            }
            if (command === 'plugin:event|unlisten') return;
            if (command === 'check_app_update') {
              control.checks++;
              if (control.offline) throw new Error('network request failed');
              return control.current
                ? null
                : {
                    version: '0.3.0',
                    currentVersion: '0.2.0',
                    notes:
                      'A newer Forma.\nRelease notes stay plain text: <script>unsafe()</script>',
                  };
            }
            if (command === 'download_app_update') {
              const listener = listeners.get('app-update-progress');
              if (listener)
                callbacks.get(listener)?.({
                  event: 'app-update-progress',
                  id: listener,
                  payload: { downloaded: 40, total: 100 },
                });
              return new Promise<void>((resolve, reject) => {
                finish = resolve;
                rejectDownload = reject;
              });
            }
            if (command === 'cancel_app_update') {
              rejectDownload?.(new Error('Update download cancelled.'));
              return;
            }
            if (command === 'install_app_update') {
              control.installs++;
              if (control.refuseInstall)
                throw new Error(
                  'Wait for active conversions to finish before installing the update.',
                );
              return new Promise(() => {});
            }
            throw new Error(`Unexpected native command: ${command}`);
          },
        },
      });
    },
    { catalog: formats, scenario },
  );
  await page.goto('/');
}

test('startup checks, cancellable download progress, verification and explicit installation', async ({
  page,
}) => {
  await nativeUpdates(page, 'available');
  await page.getByRole('button', { name: 'Forma 0.3.0 available' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('<script>unsafe()</script>', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Download update', exact: true }).click();
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('value', '40');
  await dialog.getByRole('button', { name: 'Cancel download' }).click();
  await expect(dialog.getByRole('button', { name: 'Download update', exact: true })).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Download update', exact: true }).click();
  await page.evaluate(() => (window as any).__FORMA_UPDATES_TEST__.finishDownload());
  await expect(
    dialog.getByText('Download complete. The update signature has been verified.'),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Install and restart' }).click();
  await expect(
    dialog.getByText('Opening the installer. Forma will close and restart.'),
  ).toBeVisible();
  expect(await page.evaluate(() => (window as any).__FORMA_UPDATES_TEST__.installs)).toBe(1);
});

test('installation is disabled during conversions and native job refusals preserve the download', async ({
  page,
}) => {
  await nativeUpdates(page, 'running');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Updates', exact: true }).click();
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
  await page.getByRole('button', { name: 'Download update', exact: true }).click();
  await page.evaluate(() => (window as any).__FORMA_UPDATES_TEST__.finishDownload());
  await expect(page.getByRole('button', { name: 'Install and restart' })).toBeDisabled();
  await page.evaluate(() => {
    (window as any).__FORMA_UPDATES_TEST__.state.jobs = [];
  });
  await expect(page.getByRole('button', { name: 'Install and restart' })).toBeEnabled();
  await page.getByRole('button', { name: 'Install and restart' }).click();
  await expect(page.getByRole('alert')).toContainText('active conversions');
  await expect(page.getByRole('button', { name: 'Install and restart' })).toBeVisible();
});

test('failed checks do not claim the app is up to date and manual checks can recover', async ({
  page,
}) => {
  await nativeUpdates(page, 'offline');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Updates', exact: true }).click();
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Local conversions still work offline');
  await expect(page.getByText('You are using the latest available version.')).toHaveCount(0);
  await page.evaluate(() => {
    const control = (window as any).__FORMA_UPDATES_TEST__;
    control.offline = false;
    control.current = true;
  });
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
  await expect(page.getByText('You are using the latest available version.')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__FORMA_UPDATES_TEST__.checks)).toBe(2);
});

test('browser preview describes native update availability honestly', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Updates', exact: true }).click();
  await expect(
    page.getByText('Update checks are available in the installed desktop app.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check for updates', exact: true })).toHaveCount(0);
});
