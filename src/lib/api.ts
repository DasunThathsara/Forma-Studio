import { invoke, isTauri } from '@tauri-apps/api/core';
import type {
  Bootstrap,
  AppUpdate,
  ConversionOptions,
  Job,
  MediaInfo,
  Preset,
  Settings,
  WatchFolder,
  DownloadJob,
  LinkPreview,
} from '../types';
import { formats } from './formats';

export const desktop = isTauri();
const previewSettings: Settings = {
  outputDir: '',
  concurrency: 2,
  theme: 'dark',
  enginePaths: {},
  autoStart: true,
  autoCheckUpdates: true,
};
export const api = {
  bootstrap: async (): Promise<Bootstrap> =>
    desktop
      ? invoke('bootstrap')
      : {
          settings: {
            ...previewSettings,
            ...JSON.parse(localStorage.getItem('forma-settings') || '{}'),
          },
          jobs: [],
          presets: [],
          queuePaused: false,
          engines: ['ffmpeg', 'ffprobe', 'magick', 'vtracer', 'exiftool'].map((id) => ({
            id,
            name: id === 'magick' ? 'ImageMagick' : id,
            available: false,
            path: null,
            version: null,
            capabilities: [],
          })),
          formats: formats.map((f) => ({
            ...f,
            available: false,
            reason: 'Open the desktop app to use local engines.',
          })),
        },
  inspect: (paths: string[]): Promise<MediaInfo[]> => invoke('inspect_files', { paths }),
  enqueue: (inputs: MediaInfo[], options: ConversionOptions, outputDir: string): Promise<Job[]> =>
    invoke('enqueue_jobs', { inputs, options, outputDir }),
  jobs: (): Promise<Job[]> => invoke('list_jobs'),
  cancel: (id: string): Promise<void> => invoke('cancel_job', { id }),
  retry: (id: string): Promise<void> => invoke('retry_job', { id }),
  remove: (id: string): Promise<void> => invoke('remove_job', { id }),
  priority: (id: string, priority: number): Promise<void> =>
    invoke('set_priority', { id, priority }),
  setPaused: (paused: boolean): Promise<void> => invoke('set_queue_paused', { paused }),
  saveSettings: async (settings: Settings): Promise<void> => {
    if (desktop) await invoke('save_settings', { settings });
    else localStorage.setItem('forma-settings', JSON.stringify(settings));
  },
  savePreset: (preset: Preset): Promise<void> => invoke('save_preset', { preset }),
  deletePreset: (id: string): Promise<void> => invoke('delete_preset', { id }),
  clearHistory: (): Promise<void> => invoke('clear_history'),
  metadata: (path: string): Promise<Record<string, unknown>> => invoke('read_metadata', { path }),
  watches: (): Promise<WatchFolder[]> => (desktop ? invoke('list_watches') : Promise.resolve([])),
  saveWatch: (watch: WatchFolder): Promise<void> => invoke('save_watch', { watch }),
  deleteWatch: (id: string): Promise<void> => invoke('delete_watch', { id }),
  checkUpdate: (): Promise<AppUpdate | null> => invoke('check_app_update'),
  downloadUpdate: (): Promise<void> => invoke('download_app_update'),
  cancelUpdate: (): Promise<void> => invoke('cancel_app_update'),
  installUpdate: (): Promise<void> => invoke('install_app_update'),
  inspectLink: (url: string, mode: 'media' | 'image'): Promise<LinkPreview> =>
    invoke('inspect_download_link', { url, mode }),
  downloads: (): Promise<DownloadJob[]> =>
    desktop ? invoke('list_downloads') : Promise.resolve([]),
  startDownload: (previewId: string, quality: string, outputDir: string): Promise<DownloadJob> =>
    invoke('start_download', { previewId, quality, outputDir }),
  cancelDownload: (id: string): Promise<void> => invoke('cancel_download', { id }),
  retryDownload: (id: string): Promise<void> => invoke('retry_download', { id }),
  removeDownload: (id: string): Promise<void> => invoke('remove_download', { id }),
  downloadToConverter: (id: string): Promise<MediaInfo[]> =>
    invoke('download_to_converter', { id }),
};
