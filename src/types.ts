export type MediaKind = 'video' | 'audio' | 'image';
export type Page = 'convert' | 'downloads' | 'queue' | 'presets' | 'history' | 'settings';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';

export interface ConversionOptions {
  format: string;
  videoCodec: string;
  audioCodec: string;
  quality: number;
  audioBitrate: number;
  width: number | null;
  height: number | null;
  fps: number | null;
  sampleRate: number | null;
  channels: number | null;
  trimStart: number;
  trimEnd: number | null;
  stripMetadata: boolean;
  audioOnly: boolean;
  removeAudio: boolean;
  audioTrack: number;
  subtitleMode: 'none' | 'copy';
  suffix: string;
  normalizeAudio: boolean;
  rotation: number;
  flipHorizontal: boolean;
  flipVertical: boolean;
}
export interface MediaInfo {
  path: string;
  name: string;
  kind: MediaKind;
  size: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  codec: string | null;
  audioTracks: number;
  metadata: Record<string, unknown>;
}
export interface StagedFile extends MediaInfo {
  id: string;
  preview?: string;
}
export interface Format {
  id: string;
  label: string;
  kind: MediaKind;
  description: string;
  engine: string;
  available?: boolean;
  reason?: string;
}
export interface Engine {
  id: string;
  name: string;
  available: boolean;
  path: string | null;
  version: string | null;
  capabilities: string[];
}
export interface Job {
  id: string;
  input: MediaInfo;
  options: ConversionOptions;
  outputDir: string;
  outputPath: string | null;
  status: JobStatus;
  progress: number;
  speed: string | null;
  error: string | null;
  log: string;
  outputSize: number | null;
  createdAt: string;
  finishedAt: string | null;
  priority: number;
}
export interface Settings {
  outputDir: string;
  concurrency: number;
  theme: 'dark' | 'light' | 'system';
  enginePaths: Record<string, string>;
  autoStart: boolean;
  autoCheckUpdates: boolean;
}
export interface AppUpdate {
  version: string;
  currentVersion: string;
  notes: string;
}
export interface UpdateProgress {
  downloaded: number;
  total: number | null;
}
export interface LinkPreview {
  id: string;
  url: string;
  title: string;
  site: string;
  kind: MediaKind;
  duration: number | null;
  size: number | null;
  qualities: { id: string; label: string }[];
}
export interface DownloadJob {
  id: string;
  url: string;
  title: string;
  site: string;
  kind: MediaKind;
  quality: string;
  qualityLabel: string;
  outputDir: string;
  outputPath: string | null;
  status:
    'queued' | 'downloading' | 'finalizing' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  received: number;
  total: number | null;
  progress: number;
  speed: number | null;
  eta: number | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}
export interface Preset {
  id: string;
  name: string;
  description: string;
  kind: MediaKind;
  options: ConversionOptions;
  builtin: boolean;
}
export interface WatchFolder {
  id: string;
  inputDir: string;
  outputDir: string;
  options: ConversionOptions;
  enabled: boolean;
  lastError: string | null;
}
export interface Bootstrap {
  settings: Settings;
  jobs: Job[];
  presets: Preset[];
  engines: Engine[];
  formats: Format[];
  queuePaused: boolean;
}
