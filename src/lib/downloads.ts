import { create } from 'zustand';
import { listen } from '@tauri-apps/api/event';
import { api, desktop } from './api';
import { errorMessage } from './utils';
import type { DownloadJob, LinkPreview } from '../types';

export const downloadActive = (status: DownloadJob['status']) =>
  ['queued', 'downloading', 'finalizing'].includes(status);

export function linkError(input: string): string | null {
  try {
    const url = new URL(input.trim());
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      !url.hostname
    )
      return 'Use an HTTP or HTTPS link without embedded login credentials.';
    if (input.length > 8192) return 'This link is too long.';
    return null;
  } catch {
    return 'Paste a complete http:// or https:// link.';
  }
}

interface DownloadState {
  jobs: DownloadJob[];
  loaded: boolean;
  listError: string;
  url: string;
  mode: 'media' | 'image';
  preview: LinkPreview | null;
  quality: string;
  destination: string;
  checking: boolean;
  starting: boolean;
  error: string;
  setUrl: (url: string) => void;
  setMode: (mode: 'media' | 'image') => void;
  setQuality: (quality: string) => void;
  setDestination: (destination: string) => void;
  upsert: (job: DownloadJob) => void;
  refresh: () => Promise<void>;
  inspect: () => Promise<void>;
  start: () => Promise<boolean>;
}
export const useDownloads = create<DownloadState>((set, get) => ({
  jobs: [],
  loaded: false,
  listError: '',
  url: '',
  mode: 'media',
  preview: null,
  quality: '',
  destination:
    typeof localStorage === 'undefined' ? '' : localStorage.getItem('forma-download-folder') || '',
  checking: false,
  starting: false,
  error: '',
  setUrl: (url) => set({ url, preview: null, quality: '', error: '' }),
  setMode: (mode) => set({ mode, preview: null, quality: '', error: '' }),
  setQuality: (quality) => set({ quality }),
  setDestination: (destination) => {
    localStorage.setItem('forma-download-folder', destination);
    set({ destination });
  },
  upsert: (job) =>
    set((state) => ({
      jobs: [job, ...state.jobs.filter((j) => j.id !== job.id)].sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      ),
    })),
  refresh: async () => {
    try {
      set({ jobs: await api.downloads(), loaded: true, listError: '' });
    } catch (e) {
      set({ loaded: true, listError: errorMessage(e) });
    }
  },
  inspect: async () => {
    if (get().checking || get().starting) return;
    const { url, mode } = get();
    const error = linkError(url);
    if (error) {
      set({ error, preview: null });
      return;
    }
    if (!desktop) {
      set({ error: 'Open the desktop app to inspect and download links.' });
      return;
    }
    set({ checking: true, error: '', preview: null });
    try {
      const preview = await api.inspectLink(url.trim(), mode);
      if (get().url === url && get().mode === mode)
        set({ preview, quality: preview.qualities[0]?.id || '' });
    } catch (e) {
      set({ error: errorMessage(e) });
    } finally {
      set({ checking: false });
    }
  },
  start: async () => {
    const { preview, quality, destination, starting } = get();
    if (starting || !preview) return false;
    if (!destination.trim()) {
      set({ error: 'Choose a download folder first.' });
      return false;
    }
    set({ starting: true, error: '' });
    try {
      get().upsert(await api.startDownload(preview.id, quality, destination));
      set({ preview: null, url: '', quality: '' });
      return true;
    } catch (e) {
      set({ error: errorMessage(e) });
      return false;
    } finally {
      set({ starting: false });
    }
  },
}));

// Mounted at the app level: leaving the Downloads page never stops a download.
export function watchDownloads(): () => void {
  let stopped = false;
  let unlisten: (() => void) | undefined;
  void useDownloads.getState().refresh();
  if (desktop)
    void listen<DownloadJob>('download-update', ({ payload }) => {
      if (!stopped) useDownloads.getState().upsert(payload);
    })
      .then((fn) => {
        if (stopped) fn();
        else unlisten = fn;
      })
      .catch(() => {});
  const timer = desktop
    ? setInterval(() => {
        void useDownloads.getState().refresh();
      }, 2000)
    : undefined;
  return () => {
    stopped = true;
    unlisten?.();
    if (timer) clearInterval(timer);
  };
}
