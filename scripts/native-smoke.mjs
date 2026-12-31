import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const fixture = mkdtempSync(path.join(tmpdir(), 'forma-native-test-'));
const output = path.join(fixture, 'output');
mkdirSync(output);
const sourceName = `${path.basename(fixture)}.mp4`;
const source = path.join(fixture, sourceName);
const encoder = path.resolve('src-tauri/engines/ffmpeg.exe');
const generated = spawnSync(
  encoder,
  [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=green:s=320x240:d=1',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=48000:cl=stereo',
    '-shortest',
    '-c:v',
    'libx264',
    '-c:a',
    'aac',
    source,
  ],
  { windowsHide: true, encoding: 'utf8' },
);
assert.equal(generated.status, 0, generated.stderr);
const original = readFileSync(source);
const browser = await chromium.connectOverCDP(process.env.FORMA_CDP_URL || 'http://127.0.0.1:9222');
const context = browser.contexts()[0];
const page =
  context.pages().find((p) => p.url().includes('1420') || p.url().includes('tauri')) ||
  context.pages()[0];
assert.ok(page, 'The native webview is available');
const invoke = (command, args = {}) =>
  page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), {
    command,
    args,
  });
const ids = [];
let originalPause = false;
try {
  await page.getByText('Local conversions', { exact: true }).waitFor({ timeout: 30000 });
  const boot = await invoke('bootstrap');
  originalPause = boot.queuePaused;
  assert.ok(boot.formats.find((f) => f.id === 'mpeg')?.available);
  assert.ok(boot.formats.find((f) => f.id === 'png')?.available);
  if (process.env.FORMA_EXPECT_ENGINE_ROOT) {
    const canonicalPath = (value) => {
      const resolved = realpathSync(value);
      return process.platform === 'win32'
        ? path.toNamespacedPath(resolved).toLowerCase()
        : resolved;
    };
    const expectedRoot = canonicalPath(process.env.FORMA_EXPECT_ENGINE_ROOT) + path.sep;
    for (const engine of boot.engines.filter((entry) => entry.available && entry.path)) {
      assert.ok(
        canonicalPath(engine.path).startsWith(expectedRoot),
        `${engine.name} must use the packaged engine directory`,
      );
    }
  }
  console.log(
    'Native engines:',
    boot.engines
      .filter((e) => e.available)
      .map((e) => e.name)
      .join(', '),
  );
  console.log('Available output formats:', boot.formats.filter((f) => f.available).length);
  const [input] = await invoke('inspect_files', { paths: [source] });
  assert.equal(input.kind, 'video');
  const options = {
    format: 'mpeg',
    videoCodec: 'mpeg2video',
    audioCodec: 'mp2',
    quality: 23,
    audioBitrate: 192,
    width: 160,
    height: null,
    fps: null,
    sampleRate: null,
    channels: null,
    trimStart: 0,
    trimEnd: null,
    stripMetadata: true,
    audioOnly: false,
    removeAudio: false,
    audioTrack: 0,
    subtitleMode: 'none',
    suffix: '_converted',
    normalizeAudio: false,
    rotation: 0,
    flipHorizontal: false,
    flipVertical: false,
  };
  await invoke('set_queue_paused', { paused: true });
  const [first] = await invoke('enqueue_jobs', { inputs: [input], options, outputDir: output });
  ids.push(first.id);
  await page.reload();
  await page.getByText('Offline & private', { exact: true }).waitFor();
  await page.getByRole('button', { name: /^Job queue/ }).click();
  await page.getByRole('button', { name: 'Resume queue' }).waitFor();
  await page.getByRole('button', { name: 'Resume queue' }).click();
  async function finished(id) {
    for (let n = 0; n < 80; n++) {
      const job = (await invoke('list_jobs')).find((j) => j.id === id);
      if (['completed', 'failed', 'cancelled', 'interrupted'].includes(job.status)) {
        assert.equal(job.status, 'completed', job.error || job.log);
        return job;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('Native conversion did not finish');
  }
  const result = await finished(first.id);
  assert.ok(existsSync(result.outputPath));
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await page.getByRole('button', { name: `Show output for ${sourceName}` }).waitFor();
  const [second] = await invoke('enqueue_jobs', { inputs: [input], options, outputDir: output });
  ids.push(second.id);
  const repeated = await finished(second.id);
  assert.notEqual(repeated.outputPath, result.outputPath);
  assert.deepEqual(readFileSync(source), original, 'The source file is unchanged');
  await invoke('set_queue_paused', { paused: true });
  const [third] = await invoke('enqueue_jobs', { inputs: [input], options, outputDir: output });
  ids.push(third.id);
  await page.getByRole('button', { name: /^Job queue/ }).click();
  await page.getByRole('button', { name: `Cancel ${sourceName}` }).click();
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await page.getByRole('button', { name: `Retry ${sourceName}` }).click();
  assert.equal((await invoke('list_jobs')).find((j) => j.id === third.id).status, 'queued');
  await invoke('cancel_job', { id: third.id });
  console.log(
    'Native queue, progress, history, cancellation, retry, collision handling, and source preservation passed.',
  );
  if (process.env.FORMA_TEST_UPDATES === '1') {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Updates', exact: true }).click();
    const check = page.getByRole('button', { name: 'Check for updates', exact: true });
    await check.click({ timeout: 30000 });
    await page.waitForFunction(
      () => {
        const panel = document.querySelector('.update-panel');
        return (
          panel?.querySelector('.update-error') ||
          /latest available|is available/.test(
            panel?.querySelector('.update-status')?.textContent || '',
          )
        );
      },
      null,
      { timeout: 30000 },
    );
    await invoke('install_app_update').then(
      () => assert.fail('An update must not install before download and verification.'),
      (error) =>
        assert.match(String(error), /Download and verify the update first|already in progress/),
    );
    console.log(
      'Packaged update controls, live release check, and unverified-install refusal passed.',
    );
  }
} finally {
  for (const id of ids) {
    try {
      await invoke('cancel_job', { id });
      await invoke('remove_job', { id });
    } catch {}
  }
  await invoke('set_queue_paused', { paused: originalPause }).catch(() => {});
  await browser.close();
  assert.ok(path.basename(fixture).startsWith('forma-native-test-'));
  rmSync(fixture, { recursive: true, force: true });
}
