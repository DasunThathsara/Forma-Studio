import { useEffect, useState } from 'react';
import { Eye, FolderOpen, Plus, Trash2 } from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { useStore } from '../store';
import { api, desktop } from '../lib/api';
import { builtinPresets } from '../lib/formats';
import { errorMessage } from '../lib/utils';
import type { WatchFolder } from '../types';
import { Field } from './ConversionPanel';
import { Modal } from './ui/dialog';

export function WatchFolders() {
  const { data, notify } = useStore();
  const [watches, setWatches] = useState<WatchFolder[]>([]);
  const [adding, setAdding] = useState(false);
  const [inputDir, setInput] = useState('');
  const [outputDir, setOutput] = useState('');
  const [presetId, setPreset] = useState('universal');
  const [saving, setSaving] = useState(false);
  const presets = [...builtinPresets, ...(data?.presets || [])];
  useEffect(() => {
    let live = true;
    const load = () =>
      void api
        .watches()
        .then((w) => {
          if (live) setWatches(w);
        })
        .catch((e) => {
          if (live) notify(errorMessage(e), true);
        });
    load();
    const timer = setInterval(load, 6000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [notify]);
  async function choose(which: 'input' | 'output') {
    if (!desktop) return;
    try {
      const path = await open({ directory: true, multiple: false });
      if (path) (which === 'input' ? setInput : setOutput)(path);
    } catch (e) {
      notify(errorMessage(e), true);
    }
  }
  async function save(watch: WatchFolder) {
    setSaving(true);
    try {
      await api.saveWatch(watch);
      setWatches(await api.watches());
      setAdding(false);
      notify('Folder watch saved. Keep Forma open to process files.');
    } catch (e) {
      notify(errorMessage(e), true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="settings-section">
      <div className="section-row">
        <h2>A little help on repeat.</h2>
        <button className="button secondary" disabled={!desktop} onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" size={15} />
          Watch a folder
        </button>
      </div>
      <p className="muted">
        Automatically queue matching media when files settle in a folder. Watches run every five
        seconds while Forma is open, including existing files. Subfolders are excluded.
      </p>
      <div className="notice">
        <Eye aria-hidden="true" size={18} />
        <p>
          Each unchanged file is processed once per watch. Choose an output folder outside the
          watched folder. Failed jobs can be retried from History.
        </p>
      </div>
      {watches.length === 0 ? (
        <p className="field-hint">
          No watched folders yet. Create a watch to automate your regular conversions.
        </p>
      ) : (
        watches.map((watch) => (
          <div className="engine-card" key={watch.id}>
            <div className="section-row">
              <strong className="watch-name">
                {watch.inputDir.split(/[\\/]/).filter(Boolean).pop()}
              </strong>
              <span className="subtle-pill">{watch.options.format.toUpperCase()}</span>
              <button
                className="icon-button"
                aria-label="Delete folder watch"
                onClick={async () => {
                  try {
                    await api.deleteWatch(watch.id);
                    setWatches(await api.watches());
                  } catch (e) {
                    notify(errorMessage(e), true);
                  }
                }}
              >
                <Trash2 aria-hidden="true" size={16} />
              </button>
            </div>
            <p>
              {watch.inputDir}
              <br />→ {watch.outputDir}
            </p>
            <label className="check-row">
              <input
                type="checkbox"
                disabled={saving}
                checked={watch.enabled}
                onChange={(e) => void save({ ...watch, enabled: e.target.checked })}
              />
              <span>Watch enabled</span>
            </label>
            {watch.lastError && <div className="inline-warning">{watch.lastError}</div>}
          </div>
        ))
      )}
      <Modal
        open={adding}
        onOpenChange={setAdding}
        title="Put a folder to work."
        description="Forma will queue files using a snapshot of your chosen preset."
      >
        <Field label="Watch this folder">
          <div className="input-action">
            <input readOnly placeholder="Choose input folder" value={inputDir} />
            <button
              className="icon-button"
              aria-label="Select watch input folder"
              onClick={() => void choose('input')}
            >
              <FolderOpen aria-hidden="true" size={17} />
            </button>
          </div>
        </Field>
        <Field label="Save converted files here">
          <div className="input-action">
            <input readOnly placeholder="Choose output folder" value={outputDir} />
            <button
              className="icon-button"
              aria-label="Select watch output folder"
              onClick={() => void choose('output')}
            >
              <FolderOpen aria-hidden="true" size={17} />
            </button>
          </div>
        </Field>
        <Field label="Conversion preset">
          <select value={presetId} onChange={(e) => setPreset(e.target.value)}>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.options.format.toUpperCase()}
              </option>
            ))}
          </select>
        </Field>
        <button
          className="button primary"
          disabled={saving || !inputDir || !outputDir}
          onClick={() => {
            const preset = presets.find((p) => p.id === presetId);
            if (preset)
              void save({
                id: crypto.randomUUID(),
                inputDir,
                outputDir,
                options: preset.options,
                enabled: true,
                lastError: null,
              });
          }}
        >
          Create watch
        </button>
      </Modal>
    </section>
  );
}
