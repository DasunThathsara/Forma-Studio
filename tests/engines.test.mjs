import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const engines = path.resolve('src-tauri/engines');
const exe = (name) => path.join(engines, `${name}${process.platform === 'win32' ? '.exe' : ''}`);
function run(name, args) {
  const result = spawnSync(exe(name), args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
    env: {
      ...process.env,
      MAGICK_CONFIGURE_PATH: path.resolve('src-tauri/policies'),
      LC_ALL: 'C',
      LC_CTYPE: 'C',
      LANG: 'C',
    },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${name}: ${result.stderr}`);
  return result.stdout;
}
const probe = (file) =>
  JSON.parse(
    run('ffprobe', [
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-show_format',
      '-show_streams',
      '-of',
      'json',
      file,
    ]),
  );
test('portable engines transcode synthetic video, extract silent audio, convert images, and read metadata', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'forma-engine-test-'));
  try {
    const source = path.join(directory, 'source with spaces.mp4');
    run('ffmpeg', [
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
    ]);
    const mpeg = path.join(directory, 'video.mpeg');
    run('ffmpeg', [
      '-v',
      'error',
      '-nostdin',
      '-y',
      '-protocol_whitelist',
      'file,pipe',
      '-i',
      source,
      '-map',
      '0:v:0',
      '-c:v',
      'mpeg2video',
      '-q:v',
      '4',
      '-vf',
      'scale=160:-2',
      '-map',
      '0:a:0',
      '-c:a',
      'mp2',
      '-b:a',
      '192k',
      '-f',
      'mpeg',
      mpeg,
    ]);
    assert.equal(probe(mpeg).streams.find((s) => s.codec_type === 'video').width, 160);
    for (const [extension, codec, mux] of [
      ['flac', 'flac', 'flac'],
      ['aac', 'aac', 'adts'],
      ['wma', 'wmav2', 'asf'],
      ['m4a', 'aac', 'ipod'],
      ['opus', 'libopus', 'opus'],
    ]) {
      const output = path.join(directory, `audio.${extension}`);
      run('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-protocol_whitelist',
        'file,pipe',
        '-i',
        source,
        '-vn',
        '-map',
        '0:a:0',
        '-c:a',
        codec,
        '-f',
        mux,
        output,
      ]);
      assert.equal(probe(output).streams[0].codec_type, 'audio');
    }
    const frame = path.join(directory, 'frame.png');
    run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-i',
      source,
      '-frames:v',
      '1',
      '-c:v',
      'png',
      '-f',
      'image2',
      '-update',
      '1',
      frame,
    ]);
    const jpeg = path.join(directory, 'frame.jpg');
    run('magick', [
      `${frame}[0]`,
      '-auto-orient',
      '-resize',
      '50x',
      '-strip',
      '-background',
      'white',
      '-alpha',
      'remove',
      '-alpha',
      'off',
      '-quality',
      '90',
      jpeg,
    ]);
    assert.equal(run('magick', ['identify', '-format', '%w', jpeg]), '50');
    if (existsSync(exe('exiftool'))) {
      const tags = JSON.parse(run('exiftool', ['-json', '-n', jpeg]));
      assert.equal(tags[0].ImageWidth, 50);
    }
    assert.ok(existsSync(source), 'Original input is preserved');
  } finally {
    // Only this uniquely created test directory is removed.
    assert.ok(path.basename(directory).startsWith('forma-engine-test-'));
    rmSync(directory, { recursive: true, force: true });
  }
});
