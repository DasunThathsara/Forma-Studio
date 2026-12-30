import { useState } from 'react';
import { ArrowRight, Bookmark, Plus, Search, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import { builtinPresets } from '../lib/formats';
import { api } from '../lib/api';
import { errorMessage } from '../lib/utils';
import { EmptyState, MediaIcon, refreshData } from '../App';
import type { Preset } from '../types';

export function PresetsPage() {
  const { data, updateOptions, setPage, notify } = useStore();
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const presets = [...builtinPresets, ...(data?.presets || [])].filter(
    (p) =>
      (filter === 'all' || (filter === 'custom' ? !p.builtin : p.kind === filter)) &&
      p.name.toLowerCase().includes(search.toLowerCase()),
  );
  function apply(preset: Preset) {
    updateOptions({ ...preset.options });
    setPage('convert');
    notify(`“${preset.name}” is ready. Add your files to begin.`);
  }
  async function remove(id: string) {
    try {
      await api.deletePreset(id);
      await refreshData();
      notify('Preset removed.');
    } catch (e) {
      notify(errorMessage(e), true);
    }
  }
  return (
    <div className="full-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <span />
            LESS SETUP. MORE CREATING.
          </div>
          <h1>Your favorite starting points.</h1>
          <p>Thoughtful defaults for everyday conversions. Make them your own.</p>
        </div>
        <button
          className="button secondary"
          onClick={() => {
            setPage('convert');
            notify('Adjust your output settings, then choose “Save settings as a preset”.');
          }}
        >
          <Plus aria-hidden="true" size={16} />
          Create a preset
        </button>
      </div>
      <div className="presets-toolbar">
        <div className="segmented">
          {['all', 'video', 'audio', 'image', 'custom'].map((item) => (
            <button
              className={filter === item ? 'selected' : ''}
              onClick={() => setFilter(item)}
              key={item}
            >
              {item === 'all'
                ? 'All presets'
                : item === 'custom'
                  ? 'My presets'
                  : item[0].toUpperCase() + item.slice(1)}
            </button>
          ))}
        </div>
        <div className="search-field">
          <Search aria-hidden="true" size={16} />
          <input
            aria-label="Search presets"
            placeholder="Find your starting point…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>
      <div className="preset-grid">
        {presets.map((preset, index) => (
          <article className={`preset-card preset-tone-${index % 3}`} key={preset.id}>
            <div className="preset-card-top">
              <span className={`large-preset-icon ${preset.kind}`}>
                <MediaIcon kind={preset.kind} size={28} />
              </span>
              <span className="subtle-pill">{preset.builtin ? 'FORMA PICK' : 'YOUR PRESET'}</span>
              {!preset.builtin && (
                <button
                  className="icon-button"
                  aria-label={`Delete ${preset.name}`}
                  onClick={() => void remove(preset.id)}
                >
                  <Trash2 aria-hidden="true" size={16} />
                </button>
              )}
            </div>
            <h2>{preset.name}</h2>
            <p>{preset.description}</p>
            <div className="preset-tags">
              <span>{preset.options.format.toUpperCase()}</span>
              <span>
                {preset.options.width ? `${preset.options.width}px wide` : 'Original resolution'}
              </span>
            </div>
            <button className="preset-apply" onClick={() => apply(preset)}>
              Use this preset
              <ArrowRight aria-hidden="true" size={17} />
            </button>
          </article>
        ))}
      </div>
      {!presets.length && (
        <EmptyState
          icon={<Bookmark aria-hidden="true" size={26} />}
          title="Make room for your favorites."
          description={
            filter === 'custom'
              ? 'Save output settings in the converter to create your own presets.'
              : 'Try another category or search.'
          }
        />
      )}
    </div>
  );
}
