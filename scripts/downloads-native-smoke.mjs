import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const fixture = mkdtempSync(path.join(tmpdir(), 'forma-native-downloads-'));
const output = path.join(fixture, 'output');
mkdirSync(output);
const ffmpeg = path.resolve('src-tauri/engines/ffmpeg.exe');
function generate(args) {
  const result = spawnSync(ffmpeg, ['-v', 'error', ...args], { windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 0, result.stderr?.toString());
}
generate([
  '-f',
  'lavfi',
  '-i',
  'color=c=green:s=160x120:d=1',
  '-an',
  '-c:v',
  'libx264',
  path.join(fixture, 'clip.mp4'),
]);
generate([
  '-f',
  'lavfi',
  '-i',
  'color=c=orange:s=32x32',
  '-frames:v',
  '1',
  path.join(fixture, 'image.png'),
]);
const video = readFileSync(path.join(fixture, 'clip.mp4'));
const image = readFileSync(path.join(fixture, 'image.png'));
let slow = true;
let fail = false;
const server = createServer((request, response) => {
  if (request.url === '/post') {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(
      '<meta property="og:title" content="My local image"><meta property="og:image" content="/image.png">',
    );
  } else if (request.url === '/video-page' || request.url === '/slow-page') {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(
      `<html><head><title>My local video</title></head><body><video src="${request.url === '/slow-page' ? '/slow.mp4' : '/clip.mp4'}" controls></video></body></html>`,
    );
  } else if (request.url === '/slow.mp4' && slow) {
    response.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 8 * 1024 * 1024 });
    let sent = 0;
    const timer = setInterval(() => {
      response.write(Buffer.alloc(4096));
      sent += 4096;
      if (sent >= 8 * 1024 * 1024) {
        clearInterval(timer);
        response.end();
      }
    }, 30);
    response.on('close', () => clearInterval(timer));
  } else if (request.url === '/failure.png' && fail) {
    response.writeHead(503);
    response.end('Test failure');
  } else if (['/clip.mp4', '/slow.mp4', '/image.png', '/failure.png'].includes(request.url)) {
    const bytes = request.url.endsWith('.png') ? image : video;
    const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
    response.writeHead(range ? 206 : 200, {
      'content-type': request.url.endsWith('.png') ? 'image/png' : 'video/mp4',
      'content-length': end - start + 1,
      'accept-ranges': 'bytes',
      ...(range ? { 'content-range': `bytes ${start}-${end}/${bytes.length}` } : {}),
    });
    response.end(request.method === 'HEAD' ? undefined : bytes.subarray(start, end + 1));
  } else {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.connectOverCDP(process.env.FORMA_CDP_URL || 'http://127.0.0.1:9222');
const page =
  browser
    .contexts()[0]
    .pages()
    .find((p) => p.url().includes('tauri')) || browser.contexts()[0].pages()[0];
const invoke = (command, args = {}) =>
  page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), {
    command,
    args,
  });
const ids = [];
async function inspect(route, mode = 'media') {
  return invoke('inspect_download_link', { url: base + route, mode });
}
async function start(preview) {
  const job = await invoke('start_download', {
    previewId: preview.id,
    quality: preview.qualities[0].id,
    outputDir: output,
  });
  ids.push(job.id);
  return job;
}
async function wait(job, predicate, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const current = (await invoke('list_downloads')).find((j) => j.id === job.id);
    if (predicate(current)) return current;
    if (current.status === 'failed') throw new Error(current.error);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for ${job.id}`);
}
try {
  await page.getByRole('button', { name: /^Downloads/ }).click();
  const boot = await invoke('bootstrap');
  assert.equal(
    boot.jobs.some((job) => ['queued', 'running'].includes(job.status)),
    false,
    'Run the smoke test only while conversion jobs are idle.',
  );
  // Pause only this temporary test process's conversion dispatcher. The installed
  // application and the saved automatic-start preference are left untouched.
  await invoke('set_queue_paused', { paused: true });
  assert.ok(boot.engines.find((e) => e.id === 'yt-dlp')?.available);
  assert.ok(boot.engines.find((e) => e.id === 'deno')?.available);
  await assert.rejects(
    invoke('inspect_download_link', { url: 'file:///C:/private', mode: 'media' }),
    /HTTP|HTTPS/,
  );

  const picture = await inspect('/post', 'image');
  assert.equal(picture.kind, 'image');
  assert.equal(picture.title, 'My local image');
  await assert.rejects(
    invoke('start_download', { previewId: picture.id, quality: '--exec calc', outputDir: output }),
    /quality/,
  );
  const first = await wait(await start(picture), (job) => job.status === 'completed');
  const second = await wait(await start(picture), (job) => job.status === 'completed');
  assert.deepEqual(readFileSync(first.outputPath), image);
  assert.deepEqual(readFileSync(second.outputPath), image);
  assert.notEqual(first.outputPath, second.outputPath);
  assert.match(second.outputPath, /\(1\)\.png$/);
  console.log(
    'Native shared-image inspection, real image download, validation, and collision preservation passed.',
  );

  const website = await inspect('/video-page');
  assert.equal(website.kind, 'video');
  const completed = await wait(await start(website), (job) => job.status === 'completed');
  assert.deepEqual(readFileSync(completed.outputPath), video);
  const inspected = await invoke('download_to_converter', { id: completed.id });
  assert.equal(inspected[0].kind, 'video');
  const card = page.getByRole('article', { name: `Download: ${website.title}`, exact: true });
  await card.getByRole('button', { name: 'Send to converter', exact: true }).click();
  await page.getByRole('heading', { name: 'New format.' }).waitFor();
  assert.ok(
    await page.getByText(path.basename(completed.outputPath), { exact: true }).first().isVisible(),
  );
  await page.getByRole('button', { name: /^Downloads/ }).click();
  console.log(
    'Native website extraction, supervised yt-dlp execution, real video download, and send-to-converter passed.',
  );

  const engineCancelled = await start(await inspect('/slow-page'));
  await wait(engineCancelled, (job) => job.received > 0 && job.status === 'downloading');
  await invoke('cancel_download', { id: engineCancelled.id });
  await wait(engineCancelled, (job) => job.status === 'cancelled');
  assert.equal(
    readdirSync(output).some((name) => name.startsWith('.forma-download-')),
    false,
  );
  console.log('Native website process-tree cancellation and temporary-file cleanup passed.');

  const slowJob = await start(await inspect('/slow.mp4'));
  await wait(slowJob, (job) => job.received > 0 && job.status === 'downloading');
  await invoke('cancel_download', { id: slowJob.id });
  await wait(slowJob, (job) => job.status === 'cancelled');
  assert.equal(
    readdirSync(output).some((name) => name.startsWith('.forma-download-')),
    false,
  );
  slow = false;
  await invoke('retry_download', { id: slowJob.id });
  const retried = await wait(slowJob, (job) => job.status === 'completed');
  assert.deepEqual(readFileSync(retried.outputPath), video);
  const failurePreview = await inspect('/failure.png');
  fail = true;
  const failed = await wait(await start(failurePreview), (job) => job.status === 'failed');
  assert.match(failed.error, /503/);
  fail = false;
  await invoke('retry_download', { id: failed.id });
  await wait(failed, (job) => job.status === 'completed');
  assert.equal(
    readdirSync(output).some((name) => name.startsWith('.forma-download-')),
    false,
  );
  console.log(
    'Native streaming progress, cancellation cleanup, retries, and HTTP error recovery passed.',
  );
  await page.screenshot({ path: '.tools/downloads-native.png', fullPage: true });
} finally {
  for (const id of ids) {
    await invoke('cancel_download', { id }).catch(() => {});
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      const job = (await invoke('list_downloads')).find((j) => j.id === id);
      if (!job || !['queued', 'downloading', 'finalizing'].includes(job.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await invoke('remove_download', { id }).catch(() => {});
  }
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  assert.ok(path.basename(fixture).startsWith('forma-native-downloads-'));
  rmSync(fixture, { recursive: true, force: true });
}
