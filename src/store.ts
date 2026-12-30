import { create } from 'zustand';
import type { Bootstrap, ConversionOptions, Page, StagedFile } from './types';
import { defaultOptions } from './lib/formats';

interface UIState {
  page: Page;
  data: Bootstrap | null;
  files: StagedFile[];
  options: ConversionOptions;
  optionsTouched: boolean;
  outputDir: string;
  toast: { message: string; error: boolean } | null;
  setPage: (page: Page) => void;
  setData: (data: Bootstrap) => void;
  addFiles: (files: StagedFile[]) => void;
  removeFile: (id: string) => void;
  clearFiles: () => void;
  updateOptions: (options: Partial<ConversionOptions>, explicit?: boolean) => void;
  setOutputDir: (path: string) => void;
  notify: (message: string, error?: boolean) => void;
}
let toastTimer: ReturnType<typeof setTimeout>;
export const useStore = create<UIState>((set) => ({
  page: 'convert',
  data: null,
  files: [],
  options: { ...defaultOptions },
  optionsTouched: false,
  outputDir: '',
  toast: null,
  setPage: (page) => set({ page }),
  setData: (data) =>
    set((state) => ({ data, outputDir: state.outputDir || data.settings.outputDir })),
  addFiles: (files) =>
    set((state) => ({
      files: [
        ...state.files,
        ...files.filter((f) => !state.files.some((old) => old.path === f.path)),
      ],
    })),
  removeFile: (id) =>
    set((state) => {
      const file = state.files.find((f) => f.id === id);
      if (file?.preview) URL.revokeObjectURL(file.preview);
      return { files: state.files.filter((f) => f.id !== id) };
    }),
  clearFiles: () =>
    set((state) => {
      state.files.forEach((f) => {
        if (f.preview) URL.revokeObjectURL(f.preview);
      });
      return { files: [] };
    }),
  updateOptions: (options, explicit = true) =>
    set((state) => ({
      options: { ...state.options, ...options },
      optionsTouched: state.optionsTouched || explicit,
    })),
  setOutputDir: (outputDir) => set({ outputDir }),
  notify: (message, error = false) => {
    clearTimeout(toastTimer);
    set({ toast: { message, error } });
    toastTimer = setTimeout(() => set({ toast: null }), 6000);
  },
}));
