import { describe, expect, it } from 'vitest';
import {
  defaultOptions,
  formatBytes,
  formatDuration,
  optionsForFormat,
  validateOptions,
} from './formats';
describe('conversion choices', () => {
  it('selects codecs compatible with the output container', () => {
    const webm = optionsForFormat(defaultOptions, 'webm');
    expect(webm.videoCodec).toBe('libvpx-vp9');
    expect(webm.audioCodec).toBe('libopus');
    const audio = optionsForFormat(webm, 'flac');
    expect(audio.audioOnly).toBe(true);
    expect(audio.audioCodec).toBe('flac');
    expect(optionsForFormat(audio, 'mpeg').videoCodec).toBe('mpeg2video');
    expect(optionsForFormat({ ...defaultOptions, format: 'png', quality: 90 }, 'mp4').quality).toBe(
      23,
    );
    expect(optionsForFormat(defaultOptions, 'png').quality).toBe(90);
  });
  it('rejects unsafe filenames and incompatible media types', () => {
    expect(validateOptions({ ...defaultOptions, suffix: '../overwrite' }, 'video')).toMatch(
      /suffix/,
    );
    expect(validateOptions(defaultOptions, 'image')).toMatch(/image format/);
    expect(validateOptions({ ...defaultOptions, trimStart: 20, trimEnd: 10 }, 'video')).toMatch(
      /end time/,
    );
  });
  it('formats real media sizes and durations', () => {
    expect(formatBytes(1048576)).toBe('1.0 MB');
    expect(formatDuration(65.8)).toBe('1:05');
    expect(formatDuration(null)).toBe('—');
  });
});
