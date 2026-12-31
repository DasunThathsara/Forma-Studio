import { useEffect, useState } from 'react';
import {
  Check,
  ChevronRight,
  Cpu,
  FolderOpen,
  LoaderCircle,
  Monitor,
  Moon,
  RefreshCw,
  Save,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { api, desktop } from '../lib/api';
import { useStore } from '../store';
import { errorMessage } from '../lib/utils';
import { refreshData } from '../App';
import { Field } from './ConversionPanel';
import type { Settings } from '../types';
import { WatchFolders } from './WatchFolders';
import { UpdatePanel } from './Updates';

export function SettingsPage() {
  const { data, notify } = useStore();
  const [draft, setDraft] = useState<Settings>(data!.settings);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState('general');
  useEffect(() => {
    if (data && !dirty) setDraft(data.settings);
  }, [data?.settings, dirty]);
  function update(patch: Partial<Settings>) {
    setDraft((s) => ({ ...s, ...patch }));
    setDirty(true);
  }
  async function save() {
    setSaving(true);
    try {
      await api.saveSettings(draft);
      setDirty(false);
      await refreshData();
      notify('Workspace preferences saved.');
    } catch (e) {
      notify(errorMessage(e), true);
    } finally {
      setSaving(false);
    }
  }
  async function chooseFolder() {
    if (!desktop) {
      notify('Folder selection is available in the desktop app.', true);
      return;
    }
    try {
      const path = await open({ directory: true, multiple: false });
      if (path) update({ outputDir: path });
    } catch (e) {
      notify(errorMessage(e), true);
    }
  }
  async function chooseEngine(id: string) {
    if (!desktop) {
      notify('Configure engines in the desktop app.', true);
      return;
    }
    try {
      const path = await open({
        directory: false,
        multiple: false,
        title: `Locate ${id} executable`,
      });
      if (path) update({ enginePaths: { ...draft.enginePaths, [id]: path } });
    } catch (e) {
      notify(errorMessage(e), true);
    }
  }
  const count = data?.formats.filter((f) => f.available).length || 0;
  return (
    <div className="full-page settings-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <span />A WORKSPACE THAT FEELS LIKE YOU
          </div>
          <h1>Settle into your studio.</h1>
          <p>A few preferences. A smoother creative flow.</p>
        </div>
        <button className="button primary" disabled={saving || !dirty} onClick={() => void save()}>
          {saving ? (
            <LoaderCircle aria-hidden="true" className="spin" size={16} />
          ) : (
            <Save aria-hidden="true" size={16} />
          )}
          Save changes
        </button>
      </div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings categories">
          {[
            ['general', 'General'],
            ['engines', 'Conversion engines'],
            ['formats', 'Format support'],
            ['watches', 'Watched folders'],
            ['updates', 'Updates'],
          ].map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} className={tab === id ? 'selected' : ''}>
              {label}
              <ChevronRight aria-hidden="true" size={15} />
            </button>
          ))}
          <div className="privacy-note">
            <ShieldCheck aria-hidden="true" size={22} />
            <strong>Local feels better.</strong>
            <p>No telemetry. No accounts. Your media never leaves your device.</p>
          </div>
        </nav>
        <div className="settings-content">
          {tab === 'general' && (
            <>
              <section className="settings-section">
                <h2>Make yourself at home.</h2>
                <p className="muted">Choose how Forma looks on your desktop.</p>
                <div className="theme-options">
                  {(
                    [
                      { id: 'dark', label: 'After hours', icon: Moon },
                      { id: 'light', label: 'Daylight', icon: Sun },
                      { id: 'system', label: 'Follow system', icon: Monitor },
                    ] as const
                  ).map((theme) => (
                    <button
                      key={theme.id}
                      className={`theme-option ${draft.theme === theme.id ? 'selected' : ''}`}
                      onClick={() => update({ theme: theme.id })}
                    >
                      <div className={`theme-mini ${theme.id}`}>
                        <span />
                        <i />
                        <i />
                        <i />
                      </div>
                      <span>
                        <theme.icon aria-hidden="true" size={15} />
                        {theme.label}
                        {draft.theme === theme.id && <Check aria-hidden="true" size={14} />}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
              <section className="settings-section">
                <h2>Your conversion workflow.</h2>
                <Field
                  label="Default output folder"
                  hint="You can change the destination for each batch."
                >
                  <div className="input-action">
                    <input
                      readOnly
                      value={draft.outputDir}
                      placeholder="Choose a default destination"
                    />
                    <button
                      className="icon-button"
                      aria-label="Choose default output folder"
                      onClick={() => void chooseFolder()}
                    >
                      <FolderOpen aria-hidden="true" size={18} />
                    </button>
                  </div>
                </Field>
                <Field
                  label="Concurrent conversions"
                  hint="More jobs use more CPU and memory. Two is a good starting point."
                >
                  <select
                    value={draft.concurrency}
                    onChange={(e) => update({ concurrency: Number(e.target.value) })}
                  >
                    {[1, 2, 3, 4, 6, 8].map((n) => (
                      <option value={n} key={n}>
                        {n} {n === 1 ? 'job' : 'jobs'} at a time
                      </option>
                    ))}
                  </select>
                </Field>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={draft.autoStart}
                    onChange={(e) => update({ autoStart: e.target.checked })}
                  />
                  <span>
                    Start queued jobs automatically
                    <small>Turn off to review the queue before processing.</small>
                  </span>
                </label>
              </section>
            </>
          )}
          {tab === 'engines' && (
            <>
              <section className="settings-section">
                <div className="section-row">
                  <h2>The tools behind the transformation.</h2>
                  <button
                    className="icon-button bordered"
                    aria-label="Refresh engine detection"
                    disabled={saving}
                    onClick={() => void save()}
                  >
                    <RefreshCw aria-hidden="true" size={16} className={saving ? 'spin' : ''} />
                  </button>
                </div>
                <p className="muted">
                  Conversion engines work offline; website downloads need internet access. Override
                  a path to use your own installation. Save changes to detect capabilities.
                </p>
                {!desktop && (
                  <div className="notice">
                    <Monitor aria-hidden="true" size={18} />
                    <p>
                      You’re viewing the browser preview. Engine detection and conversions run in
                      the native desktop application.
                    </p>
                  </div>
                )}
                <div className="engine-list">
                  {data?.engines.map((engine) => (
                    <div key={engine.id} className="engine-card">
                      <div className="engine-title">
                        <span className="engine-logo">
                          <Cpu aria-hidden="true" size={19} />
                        </span>
                        <strong>{engine.name}</strong>
                        <span className={`engine-badge ${engine.available ? 'ready' : ''}`}>
                          <span className="status-dot" />
                          {engine.available ? 'Ready' : 'Not installed'}
                        </span>
                      </div>
                      <p>
                        {engine.version ||
                          {
                            ffmpeg: 'Video and audio conversion',
                            ffprobe: 'Media inspection',
                            magick: 'Image conversion and RAW delegates',
                            vtracer: 'Raster-to-vector tracing',
                            exiftool: 'Advanced metadata inspection',
                            'yt-dlp': 'Video and audio from supported public websites',
                            deno: 'JavaScript runtime for supported website downloads',
                            resvg: 'Built-in SVG rasterization',
                          }[engine.id]}
                      </p>
                      {!['resvg', 'vtracer', 'libraw'].includes(engine.id) && (
                        <div className="input-action">
                          <input
                            aria-label={`${engine.name} executable path`}
                            placeholder={engine.path || 'Bundled engine or system PATH'}
                            value={draft.enginePaths[engine.id] || ''}
                            onChange={(e) =>
                              update({
                                enginePaths: { ...draft.enginePaths, [engine.id]: e.target.value },
                              })
                            }
                          />
                          <button
                            className="icon-button"
                            aria-label={`Locate ${engine.name}`}
                            onClick={() => void chooseEngine(engine.id)}
                          >
                            <FolderOpen aria-hidden="true" size={17} />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
          {tab === 'watches' && <WatchFolders />}
          {tab === 'updates' && (
            <section className="settings-section">
              <h2>A fresh Forma, when you’re ready.</h2>
              <p className="muted">
                Update checks need internet. Your local conversions continue working offline.
              </p>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={draft.autoCheckUpdates ?? true}
                  onChange={(event) => update({ autoCheckUpdates: event.target.checked })}
                />
                <span>
                  Check for updates when Forma starts
                  <small>
                    Contacts GitHub for release information. Downloads and installation start only
                    when you choose.
                  </small>
                </span>
              </label>
              <UpdatePanel />
            </section>
          )}
          {tab === 'formats' && (
            <section className="settings-section">
              <h2>Know what’s possible.</h2>
              <p className="muted">
                {count} output formats ready. Availability reflects your installed encoders and
                writers; individual files and settings may have additional constraints.
              </p>
              <div className="format-table">
                <div className="format-table-head">
                  <span>FORMAT</span>
                  <span>TYPE</span>
                  <span>STATUS</span>
                </div>
                {data?.formats.map((format) => (
                  <div className="format-table-row" key={format.id}>
                    <strong>
                      {format.label}
                      <small>.{format.id}</small>
                    </strong>
                    <span>{format.kind}</span>
                    <span
                      className={format.available ? 'available-text' : 'muted'}
                      title={format.reason || 'Available'}
                    >
                      {format.available ? (
                        <>
                          <Check aria-hidden="true" size={14} />
                          Ready
                        </>
                      ) : (
                        'Unavailable'
                      )}
                    </span>
                  </div>
                ))}
              </div>
              <p className="field-hint">
                Read support differs from write support. Camera RAW files depend on ImageMagick’s
                installed decoders. Encrypted or damaged files may be unreadable.
              </p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
