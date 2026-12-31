import { create } from 'zustand';
import type { AppUpdate, UpdateProgress } from '../types';
import { api, desktop } from './api';
import { errorMessage } from './utils';

type Phase = 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing';
interface UpdatesState {
  phase: Phase;
  update: AppUpdate | null;
  error: string;
  progress: UpdateProgress;
  lastChecked: string | null;
  open: boolean;
  cancelRequested: boolean;
  setOpen: (open: boolean) => void;
  setProgress: (progress: UpdateProgress) => void;
  check: () => Promise<void>;
  download: () => Promise<void>;
  cancel: () => Promise<void>;
  install: () => Promise<void>;
}
export function updateError(value: unknown) {
  const message = errorMessage(value);
  if (message.includes('404'))
    return 'The signed update feed has not been published yet. You can keep using Forma normally.';
  if (/timeout|timed out|network|connect|dns|request/i.test(message)) {
    return 'Could not reach the update service. Check your connection and try again. Local conversions still work offline.';
  }
  return message.slice(0, 700);
}
export const useUpdates = create<UpdatesState>((set, get) => ({
  phase: 'idle',
  update: null,
  error: '',
  progress: { downloaded: 0, total: null },
  lastChecked: null,
  open: false,
  cancelRequested: false,
  setOpen: (open) => set({ open }),
  setProgress: (progress) => set({ progress }),
  check: async () => {
    if (!desktop || ['checking', 'downloading', 'ready', 'installing'].includes(get().phase))
      return;
    set({ phase: 'checking', error: '', update: null });
    try {
      const update = await api.checkUpdate();
      set({
        update,
        phase: update ? 'available' : 'current',
        lastChecked: new Date().toISOString(),
      });
    } catch (error) {
      set({ phase: 'idle', error: updateError(error) });
    }
  },
  download: async () => {
    if (!desktop || get().phase !== 'available') return;
    set({
      phase: 'downloading',
      error: '',
      cancelRequested: false,
      progress: { downloaded: 0, total: null },
    });
    try {
      await api.downloadUpdate();
      set({ phase: 'ready', cancelRequested: false });
    } catch (error) {
      set({
        phase: 'available',
        error: get().cancelRequested ? '' : updateError(error),
        cancelRequested: false,
      });
    }
  },
  cancel: async () => {
    if (get().phase !== 'downloading' || get().cancelRequested) return;
    set({ cancelRequested: true });
    try {
      await api.cancelUpdate();
    } catch (error) {
      set({ cancelRequested: false, error: updateError(error) });
    }
  },
  install: async () => {
    if (!desktop || get().phase !== 'ready') return;
    set({ phase: 'installing', error: '' });
    try {
      await api.installUpdate();
    } catch (error) {
      // An active-job refusal preserves the verified download. Other installer
      // failures require a new download because the native cache was consumed.
      const message = updateError(error);
      set({ phase: /active conversions/.test(message) ? 'ready' : 'available', error: message });
    }
  },
}));
