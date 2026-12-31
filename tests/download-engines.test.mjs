import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const engines = path.resolve('src-tauri/engines');
const binary = (name) => path.join(engines, `${name}${process.platform === 'win32' ? '.exe' : ''}`);
function run(name, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary(name), args, {
      cwd,
      windowsHide: true,
      timeout: 45000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '',
      errors = '';
    child.stdout.on('data', (data) => {
      output += data;
    });
    child.stderr.on('data', (data) => {
      errors += data;
    });
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve(output) : reject(new Error(`${name} exited ${code}: ${errors}`)),
    );
  });
}

test(
  'bundled website engine inspects and downloads a local generated video',
  { timeout: 120000 },
  async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'forma-download-engine-'));
    const source = path.join(directory, 'source.mp4');
    const result = spawnSync(
      binary('ffmpeg'),
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=green:s=160x120:d=1',
        '-an',
        '-c:v',
        'libx264',
        source,
      ],
      { windowsHide: true, timeout: 30000 },
    );
    assert.equal(result.status, 0, result.stderr?.toString());
    const bytes = readFileSync(source);
    const server = createServer((request, response) => {
      if (request.url === '/page') {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end(
          '<html><head><title>Local generated clip</title></head><body><video controls src="/clip.mp4"></video></body></html>',
        );
      } else if (request.url === '/clip.mp4') {
        const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
        response.writeHead(range ? 206 : 200, {
          'content-type': 'video/mp4',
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
    try {
      assert.match(await run('deno', ['--version']), /^deno /);
      const common = [
        '--ignore-config',
        '--no-plugin-dirs',
        '--no-remote-components',
        '--no-js-runtimes',
        '--js-runtimes',
        `deno:${binary('deno')}`,
        '--no-cache-dir',
        '--no-playlist',
        '--playlist-items',
        '1',
        '--no-warnings',
        '--no-color',
        '--socket-timeout',
        '10',
        '--ffmpeg-location',
        binary('ffmpeg'),
      ];
      const url = `http://127.0.0.1:${server.address().port}/page`;
      const metadata = JSON.parse(
        await run(
          'yt-dlp',
          [...common, '--dump-single-json', '--skip-download', '--', url],
          directory,
        ),
      );
      const item = metadata.entries?.[0] || metadata;
      console.log(
        'Local extractor formats:',
        JSON.stringify(
          item.formats.map(({ ext, vcodec, acodec, height }) => ({ ext, vcodec, acodec, height })),
        ),
      );
      assert.ok(item.formats.some((f) => f.ext === 'mp4'));
      const output = await run(
        'yt-dlp',
        [
          ...common,
          '--no-simulate',
          '--no-continue',
          '--no-overwrites',
          '--windows-filenames',
          '--restrict-filenames',
          '--no-mtime',
          '--no-write-info-json',
          '--no-write-thumbnail',
          '--abort-on-unavailable-fragments',
          '--max-filesize',
          '100G',
          '--match-filter',
          '!is_live & !has_drm',
          '--merge-output-format',
          'mkv',
          '--format',
          'bv*+ba/b',
          '--output',
          'media.%(ext)s',
          '--newline',
          '--progress',
          '--progress-delta',
          '0.4',
          '--progress-template',
          'download:FORMA_PROGRESS:%(progress)j',
          '--print',
          'after_move:FORMA_FILE:%(filepath)j',
          '--',
          url,
        ],
        directory,
      );
      const filepath = JSON.parse(
        output
          .split(/\r?\n/)
          .find((line) => line.startsWith('FORMA_FILE:'))
          .slice('FORMA_FILE:'.length),
      );
      assert.deepEqual(readFileSync(path.resolve(directory, filepath)), bytes);
      assert.ok(output.includes('FORMA_PROGRESS:'));
    } finally {
      await new Promise((resolve) => server.close(resolve));
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
