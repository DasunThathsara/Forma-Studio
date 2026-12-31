import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import {
  ArrowRight,
  AudioLines,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  Clock3,
  Command,
  Download,
  FileImage,
  FileVideo,
  FolderOpen,
  Layers3,
  LayoutGrid,
  LoaderCircle,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Sparkles,
  WandSparkles,
  X,
  Zap,
} from 'lucide-react';
import { listen } from '@tauri-apps/api/event';
import { convertFileSrc } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import { api, desktop } from './lib/api';
import {
  builtinPresets,
  defaultOptions,
  formatBytes,
  formatDuration,
  optionsForFormat,
  validateOptions,
} from './lib/formats';
import { errorMessage } from './lib/utils';
import { useStore } from './store';
import type { Job, MediaKind, Page, StagedFile } from './types';
import { Modal } from './components/ui/dialog';
import { ConversionPanel } from './components/ConversionPanel';
import { JobsPage } from './components/JobsPage';
import { PresetsPage } from './components/PresetsPage';
import { SettingsPage } from './components/SettingsPage';
import { UpdateCenter } from './components/Updates';
import { DownloadsPage } from './components/DownloadsPage';
import { downloadActive, useDownloads, watchDownloads } from './lib/downloads';
import { version } from '../package.json';

const nav: { id: Page; label: string; icon: ComponentType<{ size?: number }> }[] = [
  { id: 'convert', label: 'Converter', icon: Layers3 },
  { id: 'downloads', label: 'Downloads', icon: Download },
  { id: 'queue', label: 'Job queue', icon: LayoutGrid },
  { id: 'presets', label: 'Presets', icon: WandSparkles },
  { id: 'history', label: 'History', icon: Clock3 },
];
export function MediaIcon({ kind, size = 22 }: { kind: MediaKind; size?: number }) {
  return kind === 'image' ? (
    <FileImage aria-hidden="true" size={size} />
  ) : kind === 'audio' ? (
    <AudioLines aria-hidden="true" size={size} />
  ) : (
    <FileVideo aria-hidden="true" size={size} />
  );
}
export function EmptyState({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      <p>{description}</p>
      {children}
    </div>
  );
}
export async function refreshData() {
  const data = await api.bootstrap();
  useStore.getState().setData(data);
}
export default function App() {
  const activeDownloads = useDownloads(
    (s) => s.jobs.filter((j) => downloadActive(j.status)).length,
  );
  useEffect(() => watchDownloads(), []);
  const {
    page,
    setPage,
    data,
    files,
    addFiles,
    removeFile,
    clearFiles,
    options,
    updateOptions,
    outputDir,
    notify,
    toast,
  } = useStore();
  const [loadError, setLoadError] = useState('');
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [help, setHelp] = useState(false);
  const [preview, setPreview] = useState<StagedFile | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  useEffect(() => setPreviewFailed(false), [preview?.id]);
  const [metadata, setMetadata] = useState<Record<string, unknown> | null>(null);
  const [launching, setLaunching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    try {
      setLoadError('');
      await refreshData();
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const theme = data?.settings.theme || 'dark';
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [data?.settings.theme]);
  useEffect(() => {
    if (!desktop) return;
    let stopped = false;
    let unlisten: (() => void) | undefined;
    void listen<Job>('job-update', ({ payload }) => {
      const state = useStore.getState();
      if (state.data)
        state.setData({
          ...state.data,
          jobs: [payload, ...state.data.jobs.filter((j) => j.id !== payload.id)],
        });
    }).then((fn) => {
      if (stopped) fn();
      else unlisten = fn;
    });
    const timer = setInterval(() => {
      void api
        .jobs()
        .then((jobs) => {
          const current = useStore.getState().data;
          if (!stopped && current) useStore.getState().setData({ ...current, jobs });
        })
        .catch(() => {});
    }, 2500);
    return () => {
      stopped = true;
      unlisten?.();
      clearInterval(timer);
    };
  }, []);
  const importPaths = useCallback(
    async (paths: string[]) => {
      if (!paths.length) return;
      setImporting(true);
      try {
        const imported = await api.inspect(paths);
        const current = useStore.getState();
        current.addFiles(
          imported.map((f) => ({ ...f, id: crypto.randomUUID(), preview: convertFileSrc(f.path) })),
        );
        if (!current.files.length && !current.optionsTouched && imported.length) {
          const kind = imported[0].kind;
          current.updateOptions(
            {
              ...defaultOptions,
              ...(kind === 'image'
                ? { format: 'png', quality: 90 }
                : kind === 'audio'
                  ? { format: 'mp3', audioOnly: true, audioCodec: 'libmp3lame' }
                  : {}),
            },
            false,
          );
        }
        setPage('convert');
        notify(
          `${imported.length} ${imported.length === 1 ? 'file' : 'files'} added to your workspace`,
        );
      } catch (e) {
        notify(errorMessage(e), true);
      } finally {
        setImporting(false);
        setDragging(false);
      }
    },
    [notify, setPage],
  );
  useEffect(() => {
    if (!desktop) return;
    let stopped = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === 'over' || event.payload.type === 'enter') setDragging(true);
        if (event.payload.type === 'leave') setDragging(false);
        if (event.payload.type === 'drop') void importPaths(event.payload.paths);
      })
      .then((fn) => {
        if (stopped) fn();
        else unlisten = fn;
      })
      .catch((e) => notify(errorMessage(e), true));
    return () => {
      stopped = true;
      unlisten?.();
    };
  }, [importPaths, notify]);
  const chooseFiles = useCallback(async () => {
    if (!desktop) {
      inputRef.current?.click();
      return;
    }
    try {
      const paths = await open({ multiple: true, directory: false, title: 'Add media to Forma' });
      if (paths) await importPaths(Array.isArray(paths) ? paths : [paths]);
    } catch (e) {
      notify(errorMessage(e), true);
    }
  }, [importPaths, notify]);
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'o') {
        event.preventDefault();
        void chooseFiles();
      }
      if (event.key === 'Escape') setDragging(false);
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [chooseFiles]);
  async function importBrowser(fileList: FileList | File[]) {
    setImporting(true);
    const list: StagedFile[] = [];
    for (const file of Array.from(fileList)) {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      const kind: MediaKind =
        file.type.startsWith('image/') || ['svg', 'heic', 'avif', 'raw', 'dng'].includes(ext)
          ? 'image'
          : file.type.startsWith('audio/') || ['flac', 'wav', 'mp3', 'opus', 'm4a'].includes(ext)
            ? 'audio'
            : 'video';
      const url = URL.createObjectURL(file);
      let width: number | null = null,
        height: number | null = null,
        duration: number | null = null;
      if (kind === 'image') {
        try {
          const img = new Image();
          img.src = url;
          await img.decode();
          width = img.width;
          height = img.height;
        } catch {
          /* Browser cannot decode every native image format. */
        }
      } else {
        await new Promise<void>((resolve) => {
          const media = document.createElement(kind);
          const timer = setTimeout(() => {
            media.removeAttribute('src');
            resolve();
          }, 1500);
          media.onloadedmetadata = () => {
            duration = Number.isFinite(media.duration) ? media.duration : null;
            if (media instanceof HTMLVideoElement) {
              width = media.videoWidth;
              height = media.videoHeight;
            }
            clearTimeout(timer);
            media.removeAttribute('src');
            resolve();
          };
          media.onerror = () => {
            clearTimeout(timer);
            resolve();
          };
          media.src = url;
        });
      }
      list.push({
        id: crypto.randomUUID(),
        path: file.name,
        name: file.name,
        kind,
        size: file.size,
        width,
        height,
        duration,
        codec: ext,
        audioTracks: kind === 'image' ? 0 : 1,
        metadata: {},
        preview: url,
      });
    }
    if (!files.length && !useStore.getState().optionsTouched && list.length) {
      const kind = list[0].kind;
      updateOptions(
        {
          ...defaultOptions,
          ...(kind === 'image'
            ? { format: 'png', quality: 90 }
            : kind === 'audio'
              ? { format: 'mp3', audioOnly: true, audioCodec: 'libmp3lame' }
              : {}),
        },
        false,
      );
    }
    addFiles(list);
    setImporting(false);
    setDragging(false);
    notify('Preview files added. Open the desktop app to convert.');
  }
  async function launch() {
    if (!desktop) {
      notify(
        'Conversions run in the desktop app. This browser window is an interface preview.',
        true,
      );
      return;
    }
    if (!files.length) {
      await chooseFiles();
      return;
    }
    for (const file of files) {
      const error = validateOptions(options, file.kind, data?.formats);
      if (error) {
        notify(`${file.name}: ${error}`, true);
        return;
      }
    }
    if (!outputDir) {
      notify('Choose an output folder before converting.', true);
      return;
    }
    setLaunching(true);
    try {
      await api.enqueue(files, options, outputDir);
      clearFiles();
      await refreshData();
      setPage('queue');
      notify('Your files have been added to the conversion queue.');
    } catch (e) {
      notify(errorMessage(e), true);
    } finally {
      setLaunching(false);
    }
  }
  const jobs = data?.jobs || [];
  const active = jobs.filter((j) => ['running', 'queued'].includes(j.status));
  const completed = jobs.filter((j) => j.status === 'completed');
  const totalSize = files.reduce((sum, f) => sum + f.size, 0);
  const engineCount = data?.engines.filter((e) => e.available).length || 0;
  const target = data?.formats.find((f) => f.id === options.format);
  function setKind(kind: MediaKind) {
    const next = kind === 'image' ? 'png' : kind === 'audio' ? 'mp3' : 'mp4';
    updateOptions({ ...optionsForFormat(options, next), quality: kind === 'image' ? 90 : 23 });
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="#"
          onClick={(event) => {
            event.preventDefault();
            setPage('convert');
          }}
          aria-label="Forma home"
        >
          <span className="brand-symbol">
            <span />
            <span />
            <span />
          </span>
          <span>
            forma<span className="brand-period">.</span>
          </span>
        </a>
        <div className="workspace-label">YOUR WORKSPACE</div>
        <nav aria-label="Main navigation">
          {nav.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${page === item.id ? 'active' : ''}`}
              onClick={() => setPage(item.id)}
            >
              <item.icon size={19} />
              <span>{item.label}</span>
              {item.id === 'queue' && active.length > 0 && (
                <span className="nav-count">{active.length}</span>
              )}
              {item.id === 'downloads' && activeDownloads > 0 && (
                <span className="nav-count">{activeDownloads}</span>
              )}
              {page === item.id && <span className="nav-active-dot" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-note">
          <div className="orbit-icon">
            <ShieldCheck aria-hidden="true" size={21} />
          </div>
          <strong>Your files stay yours.</strong>
          <p>
            On your device.
            <br />
            Private conversions.
          </p>
          <span className="tiny-label">
            <span className="status-dot" />
            100% LOCAL PROCESSING
          </span>
        </div>
        <div className="sidebar-bottom">
          <button
            className={`nav-item ${page === 'settings' ? 'active' : ''}`}
            onClick={() => setPage('settings')}
          >
            <Settings2 aria-hidden="true" size={19} />
            <span>Settings</span>
          </button>
          <button className="nav-item" onClick={() => setHelp(true)}>
            <CircleHelp aria-hidden="true" size={19} />
            <span>Help & shortcuts</span>
            <span className="shortcut">?</span>
          </button>
          <div className="sidebar-footer">
            <span className="mini-logo">f.</span>
            <div>
              <strong>Forma Studio</strong>
              <span>Version {version}</span>
            </div>
            <PanelLeftClose aria-hidden="true" size={15} className="muted" />
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumbs">
            Workspace
            <ChevronRight aria-hidden="true" size={13} />
            <span>
              {page === 'convert'
                ? 'Converter'
                : page === 'queue'
                  ? 'Job queue'
                  : page[0].toUpperCase() + page.slice(1)}
            </span>
          </div>
          <div className="topbar-right">
            <UpdateCenter />
            <span className="offline-pill">
              <span className="status-dot" />
              {desktop
                ? page === 'downloads'
                  ? 'Online downloads'
                  : 'Local conversions'
                : 'Browser preview'}
            </span>
            <span className="topbar-divider" />
            <button
              className="icon-button"
              aria-label="Help and keyboard shortcuts"
              onClick={() => setHelp(true)}
            >
              <CircleHelp aria-hidden="true" size={18} />
            </button>
          </div>
        </header>
        <main>
          {!data && !loadError ? (
            <div className="loading-screen">
              <LoaderCircle aria-hidden="true" className="spin" size={28} />
              <p>Opening your workspace…</p>
            </div>
          ) : loadError ? (
            <EmptyState
              icon={<Settings2 aria-hidden="true" />}
              title="Couldn’t open the workspace"
              description={loadError}
            >
              <button className="button primary" onClick={() => void load()}>
                <RefreshCw aria-hidden="true" size={16} />
                Try again
              </button>
            </EmptyState>
          ) : (
            <>
              {page === 'convert' && (
                <>
                  <div className="page-heading">
                    <div>
                      <div className="eyebrow">
                        <span /> A LITTLE CHANGE. A NEW POSSIBILITY.
                      </div>
                      <h1>
                        New format. <span>Same possibilities.</span>
                      </h1>
                      <p>Video, audio, images. Make your media work for you.</p>
                    </div>
                    <div className="heading-actions heading-add">
                      <button
                        className="icon-button bordered"
                        disabled={!desktop}
                        aria-label="Import a folder"
                        onClick={async () => {
                          try {
                            const path = await open({
                              directory: true,
                              multiple: false,
                              title: 'Import media folder',
                            });
                            if (path) await importPaths([path]);
                          } catch (e) {
                            notify(errorMessage(e), true);
                          }
                        }}
                      >
                        <FolderOpen aria-hidden="true" size={17} />
                      </button>
                      <button className="button secondary" onClick={() => void chooseFiles()}>
                        <Plus aria-hidden="true" size={17} />
                        Add files<span className="keyboard-hint">Ctrl O</span>
                      </button>
                    </div>
                  </div>
                  <div className="converter-layout">
                    <section className="converter-workspace" aria-label="Conversion workspace">
                      <div className="workspace-toolbar">
                        <div className="segmented" aria-label="Output media type">
                          {(['video', 'audio', 'image'] as MediaKind[]).map((kind) => (
                            <button
                              key={kind}
                              className={(target?.kind || 'video') === kind ? 'selected' : ''}
                              onClick={() => setKind(kind)}
                            >
                              <MediaIcon kind={kind} size={15} />
                              {kind === 'image' ? 'Images' : kind[0].toUpperCase() + kind.slice(1)}
                            </button>
                          ))}
                        </div>
                        <span className="toolbar-note">One workspace. Every medium.</span>
                      </div>
                      <div
                        className={`dropzone ${dragging ? 'dragging' : ''} ${files.length ? 'compact' : ''}`}
                        role="button"
                        tabIndex={0}
                        aria-label="Drop files or browse"
                        onClick={() => void chooseFiles()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void chooseFiles();
                          }
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (!desktop) setDragging(true);
                        }}
                        onDragLeave={() => {
                          if (!desktop) setDragging(false);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (!desktop) void importBrowser(e.dataTransfer.files);
                        }}
                      >
                        {importing ? (
                          <>
                            <LoaderCircle aria-hidden="true" size={36} className="spin" />
                            <h2>Getting your files ready…</h2>
                            <p>Reading media properties</p>
                          </>
                        ) : (
                          <>
                            <div className="drop-art" aria-hidden="true">
                              <div className="art-card art-image">
                                <FileImage aria-hidden="true" size={27} />
                                <span />
                                <span />
                              </div>
                              <div className="art-card art-video">
                                <div className="play-triangle" />
                                <i />
                                <i />
                              </div>
                              <div className="art-card art-audio">
                                <AudioLines aria-hidden="true" size={31} />
                                <span />
                              </div>
                              <span className="art-spark one">✦</span>
                              <span className="art-spark two">✧</span>
                            </div>
                            <h2>
                              {dragging
                                ? 'Right here. Drop your files.'
                                : files.length
                                  ? 'There’s room for more.'
                                  : 'A new beginning for your files.'}
                            </h2>
                            <p>
                              Drag & drop your media here, or{' '}
                              <span className="browse-text">
                                browse files <ArrowRight aria-hidden="true" size={13} />
                              </span>
                            </p>
                            <span className="drop-footnote">
                              VIDEO, AUDIO & IMAGES
                              <span />
                              BATCH CONVERSION WELCOME
                            </span>
                          </>
                        )}
                      </div>
                      {files.length > 0 && (
                        <div className="file-list">
                          <div className="section-row">
                            <h3>
                              Your files <span className="count-badge">{files.length}</span>
                            </h3>
                            <button className="text-button" onClick={clearFiles}>
                              Clear all
                            </button>
                          </div>
                          {files.map((file) => (
                            <div className="file-row" key={file.id}>
                              <button
                                className={`file-thumbnail ${file.kind}`}
                                onClick={() => {
                                  setMetadata(null);
                                  setPreview(file);
                                }}
                                aria-label={`Preview ${file.name}`}
                              >
                                <MediaIcon kind={file.kind} />
                                {file.kind === 'image' && file.preview && (
                                  <img
                                    src={file.preview}
                                    alt=""
                                    onError={(e) => {
                                      e.currentTarget.style.display = 'none';
                                    }}
                                  />
                                )}
                              </button>
                              <button
                                className="file-info"
                                onClick={() => {
                                  setMetadata(null);
                                  setPreview(file);
                                }}
                              >
                                <strong>{file.name}</strong>
                                <span>
                                  {formatBytes(file.size)}
                                  <i />
                                  {file.width
                                    ? `${file.width} × ${file.height}`
                                    : file.kind.toUpperCase()}
                                  {file.duration !== null && (
                                    <>
                                      <i />
                                      {formatDuration(file.duration)}
                                    </>
                                  )}
                                </span>
                              </button>
                              <span className="file-extension">
                                {file.name.split('.').pop()?.toUpperCase()}
                              </span>
                              <ArrowRight aria-hidden="true" size={14} className="muted" />
                              <span className="target-extension">
                                {options.format.toUpperCase()}
                              </span>
                              <button
                                className="icon-button"
                                aria-label={`Remove ${file.name}`}
                                onClick={() => removeFile(file.id)}
                              >
                                <X aria-hidden="true" size={16} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="section-row quick-title">
                        <h3>A head start, if you need one.</h3>
                        <button className="text-button" onClick={() => setPage('presets')}>
                          All presets
                          <ArrowRight aria-hidden="true" size={14} />
                        </button>
                      </div>
                      <div className="quick-presets">
                        {builtinPresets
                          .filter((p) => ['universal', 'audio', 'webimage'].includes(p.id))
                          .map((preset, index) => (
                            <button
                              key={preset.id}
                              className={`quick-preset preset-${index}`}
                              onClick={() => {
                                updateOptions(preset.options);
                                notify(`“${preset.name}” preset applied`);
                              }}
                            >
                              <span className="preset-icon">
                                <MediaIcon kind={preset.kind} size={21} />
                              </span>
                              <span>
                                <strong>{preset.name}</strong>
                                <small>
                                  {preset.id === 'universal'
                                    ? 'ANY VIDEO → MP4'
                                    : preset.id === 'audio'
                                      ? 'VIDEO → MP3'
                                      : 'ANY IMAGE → WEBP'}
                                </small>
                              </span>
                              <ArrowRight aria-hidden="true" size={16} />
                            </button>
                          ))}
                      </div>
                      <div className="workspace-benefits">
                        <div>
                          <ShieldCheck aria-hidden="true" size={17} />
                          <span>Private by design</span>
                        </div>
                        <div>
                          <Zap aria-hidden="true" size={17} />
                          <span>Powered by your device</span>
                        </div>
                        <div>
                          <Layers3 aria-hidden="true" size={17} />
                          <span>Built for the whole batch</span>
                        </div>
                      </div>
                      <div className="engine-strip">
                        <span className="engine-strip-icon">
                          <Command aria-hidden="true" size={17} />
                        </span>
                        <div>
                          <strong>A powerful engine. A simple experience.</strong>
                          <p>
                            {desktop
                              ? `${engineCount} local engines ready. Check Settings for format availability.`
                              : 'FFmpeg, ImageMagick, and specialist tools. Together, under one roof.'}
                          </p>
                        </div>
                        <button
                          className="icon-button"
                          aria-label="Manage conversion engines"
                          onClick={() => setPage('settings')}
                        >
                          <ArrowRight aria-hidden="true" size={17} />
                        </button>
                      </div>
                    </section>
                    <ConversionPanel onConvert={() => void launch()} launching={launching} />
                  </div>
                  <div className="workspace-status">
                    <span>
                      <span className="status-dot" />
                      {files.length
                        ? `${files.length} files · ${formatBytes(totalSize)} total`
                        : 'Your next project starts here'}
                    </span>
                    <span>
                      Thoughtfully converted. Entirely on your device.
                      <Sparkles aria-hidden="true" size={13} />
                    </span>
                  </div>
                </>
              )}
              {(page === 'queue' || page === 'history') && (
                <JobsPage history={page === 'history'} />
              )}
              {page === 'downloads' && (
                <DownloadsPage
                  onImport={async (id) => {
                    const media = await api.downloadToConverter(id);
                    await importPaths(media.map((file) => file.path));
                  }}
                />
              )}
              {page === 'presets' && <PresetsPage />}
              {page === 'settings' && <SettingsPage />}
            </>
          )}
        </main>
        <footer className="app-status">
          <span>
            <span className="status-dot" />
            {active.length ? `${active.length} active jobs` : 'All systems at ease'}
          </span>
          <span>
            {completed.length} completed<span className="footer-dot">·</span>Forma Studio{' '}
            <span className="version-tag">{version}</span>
          </span>
        </footer>
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple
        className="sr-only"
        aria-label="Choose media files"
        onChange={(event) => {
          if (event.target.files) void importBrowser(event.target.files);
          event.target.value = '';
        }}
      />
      {toast && (
        <div
          role={toast.error ? 'alert' : 'status'}
          className={`toast ${toast.error ? 'error' : ''}`}
        >
          {toast.error ? (
            <CircleHelp aria-hidden="true" size={18} />
          ) : (
            <CheckCircle2 aria-hidden="true" size={18} />
          )}
          <span>{toast.message}</span>
          <button
            className="icon-button"
            aria-label="Dismiss notification"
            onClick={() => useStore.setState({ toast: null })}
          >
            <X aria-hidden="true" size={15} />
          </button>
        </div>
      )}
      <Modal
        open={help}
        onOpenChange={setHelp}
        title="A little help, a lot of possibility."
        description="Your offline media studio, at a glance."
      >
        <div className="help-steps">
          <p>
            <span>01</span>Add files with drag-and-drop or <kbd>Ctrl O</kbd>.
          </p>
          <p>
            <span>02</span>Choose an output format or apply a preset.
          </p>
          <p>
            <span>03</span>Pick a destination and start your conversion.
          </p>
        </div>
        <div className="notice">
          <ShieldCheck aria-hidden="true" size={18} />
          <p>
            Forma processes your files locally. No uploads, accounts, or internet connection are
            required for conversion.
          </p>
        </div>
        <p className="muted help-detail">
          Formats depend on installed engine capabilities. Check Settings for engine status.
          Raster-to-SVG is tracing; camera RAW rendering depends on ImageMagick’s available
          decoders. Image conversion uses the first frame or page. Subtitle copying is available for
          MKV output.
        </p>
        <p className="muted help-detail">
          Cancelling removes temporary output. Completed files are never deleted by clearing
          history. Interrupted conversions can be retried after reopening Forma.
        </p>
      </Modal>
      <Modal
        open={!!preview}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
        title={preview?.name || 'Media preview'}
        description="Inspect the source before you convert."
        wide
      >
        {preview && (
          <>
            <div className="media-preview">
              {previewFailed ? (
                <div className="preview-unavailable">
                  <MediaIcon kind={preview.kind} size={36} />
                  <p>This format can’t be previewed by your system.</p>
                  <small>You can still inspect its properties and convert it.</small>
                </div>
              ) : preview.kind === 'image' ? (
                <img
                  src={preview.preview}
                  alt={preview.name}
                  onError={() => setPreviewFailed(true)}
                />
              ) : preview.kind === 'video' ? (
                <video
                  src={preview.preview}
                  controls
                  preload="metadata"
                  onError={() => setPreviewFailed(true)}
                />
              ) : (
                <div className="audio-preview">
                  <AudioLines aria-hidden="true" size={60} />
                  <audio
                    src={preview.preview}
                    controls
                    preload="metadata"
                    onError={() => setPreviewFailed(true)}
                  />
                </div>
              )}
            </div>
            <div className="preview-properties">
              <span>{formatBytes(preview.size)}</span>
              <span>{preview.width ? `${preview.width} × ${preview.height}` : preview.kind}</span>
              <span>{preview.codec}</span>
              {preview.duration !== null && <span>{formatDuration(preview.duration)}</span>}
            </div>
            <button
              className="button secondary"
              onClick={async () => {
                try {
                  setMetadata(
                    desktop
                      ? await api.metadata(preview.path)
                      : (preview as unknown as Record<string, unknown>),
                  );
                } catch (e) {
                  notify(errorMessage(e), true);
                }
              }}
            >
              <Settings2 aria-hidden="true" size={15} />
              Inspect metadata
            </button>
            {metadata && <pre className="log-view">{JSON.stringify(metadata, null, 2)}</pre>}
          </>
        )}
      </Modal>
    </div>
  );
}
