import type { ConversionOptions, Format, MediaKind, Preset } from '../types';

export const defaultOptions: ConversionOptions = {
  format: 'mp4',
  videoCodec: 'libx264',
  audioCodec: 'aac',
  quality: 23,
  audioBitrate: 192,
  width: null,
  height: null,
  fps: null,
  sampleRate: null,
  channels: null,
  trimStart: 0,
  trimEnd: null,
  stripMetadata: false,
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
const group = (kind: MediaKind, engine: string, entries: [string, string, string][]): Format[] =>
  entries.map(([id, label, description]) => ({ id, label, description, kind, engine }));
export const formats: Format[] = [
  ...group('video', 'ffmpeg', [
    ['mp4', 'MP4', 'Universal compatibility'],
    ['mkv', 'MKV', 'Flexible media container'],
    ['mov', 'MOV', 'QuickTime video'],
    ['webm', 'WebM', 'Video for the web'],
    ['avi', 'AVI', 'Legacy compatibility'],
    ['mpeg', 'MPEG', 'MPEG-2 video'],
    ['ts', 'MPEG-TS', 'Transport stream'],
    ['m4v', 'M4V', 'MPEG-4 video'],
    ['flv', 'FLV', 'Flash video'],
    ['3gp', '3GP', 'Mobile video'],
    ['gif', 'GIF', 'Animated image'],
    ['apng', 'APNG', 'Animated PNG'],
  ]),
  ...group('audio', 'ffmpeg', [
    ['mp3', 'MP3', 'Plays almost anywhere'],
    ['wav', 'WAV', 'Uncompressed audio'],
    ['flac', 'FLAC', 'Lossless compression'],
    ['m4a', 'M4A', 'AAC audio'],
    ['aac', 'AAC', 'Raw AAC audio'],
    ['ogg', 'OGG', 'Vorbis audio'],
    ['opus', 'Opus', 'Efficient modern audio'],
    ['aiff', 'AIFF', 'Uncompressed audio'],
    ['wma', 'WMA', 'Windows Media Audio'],
    ['ac3', 'AC3', 'Dolby Digital audio'],
  ]),
  ...group('image', 'magick', [
    ['png', 'PNG', 'Lossless with transparency'],
    ['jpg', 'JPEG', 'Compact photographs'],
    ['webp', 'WebP', 'Modern web images'],
    ['avif', 'AVIF', 'High-efficiency images'],
    ['heic', 'HEIC', 'High-efficiency photographs'],
    ['tiff', 'TIFF', 'High-quality image storage'],
    ['bmp', 'BMP', 'Uncompressed bitmap'],
    ['ico', 'ICO', 'Application icons'],
    ['jxl', 'JPEG XL', 'Modern image compression'],
    ['jp2', 'JPEG 2000', 'Wavelet image compression'],
    ['tga', 'TGA', 'Truevision image'],
    ['exr', 'OpenEXR', 'High dynamic range'],
    ['pdf', 'PDF', 'Image as a PDF page'],
  ]),
  {
    id: 'svg',
    label: 'SVG',
    kind: 'image',
    engine: 'vtracer',
    description: 'Trace pixels into vector paths',
  },
];
export const builtinPresets: Preset[] = [
  {
    id: 'universal',
    name: 'Universal video',
    description: 'A dependable MP4 for just about any screen.',
    kind: 'video',
    builtin: true,
    options: { ...defaultOptions },
  },
  {
    id: 'web',
    name: 'Made for the web',
    description: 'Compact WebM with VP9 and Opus audio.',
    kind: 'video',
    builtin: true,
    options: {
      ...defaultOptions,
      format: 'webm',
      videoCodec: 'libvpx-vp9',
      audioCodec: 'libopus',
      quality: 30,
    },
  },
  {
    id: 'small',
    name: 'Small, still beautiful',
    description: '720p H.264 with a smaller footprint.',
    kind: 'video',
    builtin: true,
    options: { ...defaultOptions, width: 1280, quality: 28, audioBitrate: 128 },
  },
  {
    id: 'audio',
    name: 'Just the audio',
    description: 'Extract an audio track as a 192 kbps MP3.',
    kind: 'audio',
    builtin: true,
    options: { ...defaultOptions, format: 'mp3', audioOnly: true, audioCodec: 'libmp3lame' },
  },
  {
    id: 'lossless',
    name: 'Every little detail',
    description: 'Preserve decoded audio with lossless FLAC.',
    kind: 'audio',
    builtin: true,
    options: { ...defaultOptions, format: 'flac', audioOnly: true, audioCodec: 'flac' },
  },
  {
    id: 'image',
    name: 'Picture perfect',
    description: 'Lossless PNG, with transparency preserved.',
    kind: 'image',
    builtin: true,
    options: { ...defaultOptions, format: 'png', quality: 90 },
  },
  {
    id: 'webimage',
    name: 'Lighter images',
    description: 'WebP at 80% quality, ready for your website.',
    kind: 'image',
    builtin: true,
    options: { ...defaultOptions, format: 'webp', quality: 80, stripMetadata: true },
  },
];
export function optionsForFormat(
  current: ConversionOptions,
  format: string,
  catalog: Format[] = formats,
): ConversionOptions {
  const kind = catalog.find((f) => f.id === format)?.kind;
  const previousKind = catalog.find((f) => f.id === current.format)?.kind;
  const quality =
    kind !== previousKind
      ? kind === 'image'
        ? 90
        : kind === 'video'
          ? 23
          : current.quality
      : current.quality;
  const next = { ...current, format, quality };
  const audio: Record<string, string> = {
    mp3: 'libmp3lame',
    wav: 'pcm_s16le',
    flac: 'flac',
    m4a: 'aac',
    aac: 'aac',
    ogg: 'libvorbis',
    opus: 'libopus',
    aiff: 'pcm_s16be',
    wma: 'wmav2',
    ac3: 'ac3',
  };
  if (audio[format])
    return {
      ...next,
      audioOnly: true,
      removeAudio: false,
      audioCodec: audio[format],
      subtitleMode: 'none',
    };
  next.audioOnly = false;
  if (format === 'webm')
    return {
      ...next,
      videoCodec: 'libvpx-vp9',
      audioCodec: 'libopus',
      quality: 30,
      subtitleMode: 'none',
    };
  if (format === 'mpeg' || format === 'ts')
    return { ...next, videoCodec: 'mpeg2video', audioCodec: 'mp2', subtitleMode: 'none' };
  if (format === 'avi')
    return { ...next, videoCodec: 'mpeg4', audioCodec: 'libmp3lame', subtitleMode: 'none' };
  if (format === 'flv')
    return { ...next, videoCodec: 'flv', audioCodec: 'libmp3lame', subtitleMode: 'none' };
  if (format === '3gp')
    return { ...next, videoCodec: 'mpeg4', audioCodec: 'aac', subtitleMode: 'none' };
  if (format === 'gif' || format === 'apng')
    return { ...next, videoCodec: format, removeAudio: true, subtitleMode: 'none' };
  return { ...next, videoCodec: 'libx264', audioCodec: 'aac' };
}
export function formatBytes(value: number): string {
  if (!value) return '0 B';
  const unit = Math.min(Math.floor(Math.log(value) / Math.log(1024)), 3);
  return `${(value / 1024 ** unit).toFixed(unit ? 1 : 0)} ${['B', 'KB', 'MB', 'GB'][unit]}`;
}
export function formatDuration(value: number | null): string {
  if (value === null) return '—';
  const seconds = Math.floor(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
export function validateOptions(
  options: ConversionOptions,
  kind: MediaKind,
  catalog: Format[] = formats,
): string | null {
  const target = catalog.find((f) => f.id === options.format);
  if (!target) return 'Choose a supported output format.';
  if (kind === 'image' && target.kind !== 'image')
    return 'Choose an image format for image inputs.';
  if (kind === 'audio' && target.kind !== 'audio')
    return 'Choose an audio format for audio inputs.';
  if (
    kind === 'video' &&
    target.kind === 'image' &&
    !['png', 'jpg', 'webp', 'tiff', 'bmp'].includes(options.format)
  )
    return 'Extract a frame as PNG, JPEG, WebP, TIFF, or BMP, or use GIF/APNG for animation.';
  if (options.trimStart < 0 || (options.trimEnd !== null && options.trimEnd <= options.trimStart))
    return 'The end time must be after the start time.';
  if (
    [options.width, options.height].some(
      (n) => n !== null && (!Number.isFinite(n) || n < 1 || n > 32768),
    )
  )
    return 'Dimensions must be between 1 and 32,768 pixels.';
  if (/[<>:"/\\|?*\x00-\x1f]/.test(options.suffix))
    return 'The filename suffix contains an unsupported character.';
  return null;
}
