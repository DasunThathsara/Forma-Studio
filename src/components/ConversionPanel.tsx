import { useState } from 'react';
import {
  ArrowRight,
  BookmarkPlus,
  ChevronDown,
  FolderOpen,
  Info,
  LoaderCircle,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { useStore } from '../store';
import { api, desktop } from '../lib/api';
import { formats, optionsForFormat } from '../lib/formats';
import { errorMessage } from '../lib/utils';
import { Modal } from './ui/dialog';
import { refreshData } from '../App';
import type { MediaKind } from '../types';

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function ConversionPanel({
  onConvert,
  launching,
}: {
  onConvert: () => void;
  launching: boolean;
}) {
  const { data, options, updateOptions, files, outputDir, setOutputDir, notify } = useStore();
  const [advanced, setAdvanced] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [saving, setSaving] = useState(false);
  const availableFormats = data?.formats || formats;
  const target = availableFormats.find((f) => f.id === options.format);
  const kind = target?.kind || 'video';
  const isImage = kind === 'image';
  const isAudio = kind === 'audio';
  const videoEncoders = data?.engines.find((e) => e.id === 'ffmpeg')?.capabilities || [];
  const allowedVideo =
    options.format === 'webm'
      ? ['libvpx-vp9', 'libaom-av1', 'libsvtav1']
      : options.format === 'mpeg' || options.format === 'ts'
        ? ['mpeg2video']
        : options.format === 'gif'
          ? ['gif']
          : options.format === 'apng'
            ? ['apng']
            : options.format === '3gp'
              ? ['mpeg4']
              : options.format === 'flv'
                ? ['flv', 'libx264']
                : options.format === 'avi'
                  ? ['mpeg4', 'libx264']
                  : [
                      'libx264',
                      'libx265',
                      'libaom-av1',
                      'libsvtav1',
                      'h264_nvenc',
                      'hevc_nvenc',
                      'h264_qsv',
                      'hevc_qsv',
                      'h264_amf',
                      'hevc_amf',
                      'h264_videotoolbox',
                      'hevc_videotoolbox',
                    ];
  const codecNames: Record<string, string> = {
    libx264: 'H.264 · software',
    libx265: 'H.265 / HEVC · software',
    'libvpx-vp9': 'VP9 · software',
    'libaom-av1': 'AV1 · AOM',
    libsvtav1: 'AV1 · SVT',
    mpeg2video: 'MPEG-2',
    mpeg4: 'MPEG-4',
    h264_nvenc: 'H.264 · NVIDIA',
    hevc_nvenc: 'HEVC · NVIDIA',
    h264_qsv: 'H.264 · Intel',
    hevc_qsv: 'HEVC · Intel',
    h264_amf: 'H.264 · AMD',
    hevc_amf: 'HEVC · AMD',
    h264_videotoolbox: 'H.264 · Apple',
    hevc_videotoolbox: 'HEVC · Apple',
  };
  const allowedAudio =
    options.format === 'webm'
      ? ['libopus', 'libvorbis']
      : ['mpeg', 'ts'].includes(options.format)
        ? ['mp2', 'ac3']
        : options.format === 'flv'
          ? ['libmp3lame', 'aac']
          : options.format === '3gp'
            ? ['aac']
            : ['mp4', 'mov', 'm4v'].includes(options.format)
              ? ['aac', 'alac', 'libmp3lame', 'ac3']
              : options.format === 'avi'
                ? ['libmp3lame', 'pcm_s16le', 'ac3']
                : ['aac', 'libmp3lame', 'flac', 'libopus', 'libvorbis', 'pcm_s16le', 'ac3'];
  async function chooseFolder() {
    if (!desktop) {
      notify('Choose output folders in the desktop application.', true);
      return;
    }
    try {
      const path = await open({ directory: true, multiple: false, title: 'Choose output folder' });
      if (path) setOutputDir(path);
    } catch (e) {
      notify(errorMessage(e), true);
    }
  }
  async function savePreset() {
    if (!desktop) {
      notify('Save presets in the desktop app.', true);
      return;
    }
    if (!presetName.trim()) return;
    setSaving(true);
    try {
      await api.savePreset({
        id: crypto.randomUUID(),
        name: presetName.trim(),
        description: `Custom ${options.format.toUpperCase()} conversion settings`,
        kind: kind as MediaKind,
        options: { ...options },
        builtin: false,
      });
      await refreshData();
      setSaveOpen(false);
      setPresetName('');
      notify('Your preset is ready for next time.');
    } catch (e) {
      notify(errorMessage(e), true);
    } finally {
      setSaving(false);
    }
  }
  const qualityText = isImage
    ? options.quality >= 90
      ? 'Maximum detail'
      : options.quality >= 75
        ? 'Balanced'
        : 'Smaller files'
    : options.quality <= 18
      ? 'Maximum detail'
      : options.quality <= 26
        ? 'Balanced'
        : 'Smaller files';
  return (
    <aside className="conversion-panel" aria-label="Output settings">
      <div className="panel-header">
        <div>
          <SlidersHorizontal aria-hidden="true" size={17} />
          <h2>Make it yours</h2>
        </div>
        <span className="subtle-pill">OUTPUT</span>
      </div>
      <div className="panel-content">
        <Field label="Convert to">
          <div className="select-wrap format-select">
            <span className={`format-mark ${kind}`}>
              {options.format.slice(0, 4).toUpperCase()}
            </span>
            <select
              aria-label="Output format"
              value={options.format}
              onChange={(e) =>
                updateOptions(optionsForFormat(options, e.target.value, availableFormats))
              }
            >
              {(['video', 'audio', 'image'] as MediaKind[]).map((group) => (
                <optgroup label={group[0].toUpperCase() + group.slice(1)} key={group}>
                  {availableFormats
                    .filter((f) => f.kind === group)
                    .map((f) => (
                      <option value={f.id} key={f.id}>
                        {f.label}
                        {desktop && !f.available ? ' · unavailable' : ''}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <ChevronDown aria-hidden="true" size={15} />
          </div>
        </Field>
        <div className="format-description">
          <Info aria-hidden="true" size={13} />
          <span>
            {formats.find((f) => f.id === options.format)?.description || target?.description}
          </span>
        </div>
        {desktop && target && !target.available && (
          <div className="inline-warning">{target.reason}. Configure engines in Settings.</div>
        )}
        {!isAudio && !['gif', 'apng'].includes(options.format) && (
          <div className="quality-section">
            <div className="section-row">
              <label htmlFor="quality">
                {options.format === 'svg'
                  ? 'Trace detail'
                  : isImage
                    ? 'Image quality'
                    : 'Video quality'}
              </label>
              <span className="quality-value">{qualityText}</span>
            </div>
            <input
              id="quality"
              type="range"
              min={isImage ? 1 : 0}
              max={isImage ? 100 : 51}
              value={isImage ? options.quality : 51 - Math.min(options.quality, 51)}
              onChange={(e) =>
                updateOptions({
                  quality: isImage ? Number(e.target.value) : 51 - Number(e.target.value),
                })
              }
              aria-valuetext={
                isImage ? `${options.quality} percent` : `Quality factor ${options.quality}`
              }
            />
            <div className="range-labels">
              <span>Smaller file</span>
              <span>Higher quality</span>
            </div>
          </div>
        )}
        {!isImage &&
          !['wav', 'flac', 'aiff', 'gif', 'apng'].includes(options.format) &&
          !options.removeAudio && (
            <Field label="Audio bitrate">
              <select
                value={options.audioBitrate}
                onChange={(e) => updateOptions({ audioBitrate: Number(e.target.value) })}
              >
                {[64, 96, 128, 160, 192, 256, 320].map((n) => (
                  <option key={n} value={n}>
                    {n} kbps{n === 192 ? ' · recommended' : ''}
                  </option>
                ))}
              </select>
            </Field>
          )}
        {!isAudio && (
          <Field label="Resolution">
            <select
              value={
                options.width === null && options.height === null
                  ? 'original'
                  : options.height === null && [640, 1280, 1920, 3840].includes(options.width || 0)
                    ? String(options.width)
                    : 'custom'
              }
              onChange={(e) => {
                if (e.target.value === 'original') updateOptions({ width: null, height: null });
                else if (e.target.value === 'custom') {
                  setAdvanced(true);
                  updateOptions({
                    width: options.width ?? files[0]?.width ?? 1920,
                    height: options.height ?? files[0]?.height ?? 1080,
                  });
                } else updateOptions({ width: Number(e.target.value), height: null });
              }}
            >
              <option value="original">Keep original</option>
              <option value="3840">4K · 3840 px wide</option>
              <option value="1920">Full HD · 1920 px wide</option>
              <option value="1280">HD · 1280 px wide</option>
              <option value="640">Compact · 640 px wide</option>
              <option value="custom">Custom dimensions…</option>
            </select>
          </Field>
        )}
        <button
          className={`advanced-toggle ${advanced ? 'expanded' : ''}`}
          aria-expanded={advanced}
          onClick={() => setAdvanced(!advanced)}
        >
          <span>
            <Settings2 aria-hidden="true" size={15} />
            Advanced settings
          </span>
          <ChevronDown aria-hidden="true" size={15} />
        </button>
        {advanced && (
          <div className="advanced-fields">
            {isImage && files.some((f) => f.kind === 'video') && (
              <Field
                label="Extract frame at (seconds)"
                hint="Video inputs produce one image at this timestamp."
              >
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={options.trimStart}
                  onChange={(e) => updateOptions({ trimStart: Number(e.target.value) })}
                />
              </Field>
            )}
            {!isAudio && (
              <>
                <Field label="Rotate">
                  <select
                    value={options.rotation}
                    onChange={(e) => updateOptions({ rotation: Number(e.target.value) })}
                  >
                    <option value="0">Keep orientation</option>
                    <option value="90">90° clockwise</option>
                    <option value="180">180°</option>
                    <option value="270">90° counterclockwise</option>
                  </select>
                </Field>
                <div className="field-grid">
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={options.flipHorizontal}
                      onChange={(e) => updateOptions({ flipHorizontal: e.target.checked })}
                    />
                    <span>Flip horizontal</span>
                  </label>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={options.flipVertical}
                      onChange={(e) => updateOptions({ flipVertical: e.target.checked })}
                    />
                    <span>Flip vertical</span>
                  </label>
                </div>
              </>
            )}
            {!isImage && !isAudio && (
              <Field
                label="Video encoder"
                hint="Hardware encoders also require compatible hardware and drivers."
              >
                <select
                  value={options.videoCodec}
                  onChange={(e) => updateOptions({ videoCodec: e.target.value })}
                >
                  {allowedVideo.map((codec) => (
                    <option
                      key={codec}
                      value={codec}
                      disabled={desktop && !videoEncoders.includes(codec)}
                    >
                      {codecNames[codec] || codec}
                      {desktop && !videoEncoders.includes(codec) ? ' · unavailable' : ''}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {!isImage &&
              !isAudio &&
              !options.removeAudio &&
              !['gif', 'apng'].includes(options.format) && (
                <Field label="Audio encoder">
                  <select
                    value={options.audioCodec}
                    onChange={(e) => updateOptions({ audioCodec: e.target.value })}
                  >
                    {allowedAudio.map((codec) => (
                      <option
                        value={codec}
                        key={codec}
                        disabled={desktop && !videoEncoders.includes(codec)}
                      >
                        {codec}
                        {desktop && !videoEncoders.includes(codec) ? ' · unavailable' : ''}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            {!isAudio && (
              <div className="field-grid">
                <Field label="Width (px)">
                  <input
                    type="number"
                    min="1"
                    max="32768"
                    placeholder="Auto"
                    value={options.width ?? ''}
                    onChange={(e) =>
                      updateOptions({ width: e.target.value ? Number(e.target.value) : null })
                    }
                  />
                </Field>
                <Field label="Height (px)">
                  <input
                    type="number"
                    min="1"
                    max="32768"
                    placeholder="Auto"
                    value={options.height ?? ''}
                    onChange={(e) =>
                      updateOptions({ height: e.target.value ? Number(e.target.value) : null })
                    }
                  />
                </Field>
              </div>
            )}
            {!isImage && (
              <>
                <div className="field-grid">
                  <Field label="Trim start (s)">
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      value={options.trimStart}
                      onChange={(e) => updateOptions({ trimStart: Number(e.target.value) })}
                    />
                  </Field>
                  <Field label="Trim end (s)">
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      placeholder="Full length"
                      value={options.trimEnd ?? ''}
                      onChange={(e) =>
                        updateOptions({ trimEnd: e.target.value ? Number(e.target.value) : null })
                      }
                    />
                  </Field>
                </div>
                {!isAudio && (
                  <Field label="Frame rate">
                    <select
                      value={options.fps ?? ''}
                      onChange={(e) =>
                        updateOptions({ fps: e.target.value ? Number(e.target.value) : null })
                      }
                    >
                      <option value="">Keep original</option>
                      {[15, 24, 25, 30, 50, 60, 120].map((n) => (
                        <option key={n} value={n}>
                          {n} fps
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <div className="field-grid">
                  <Field label="Sample rate">
                    <select
                      value={options.sampleRate ?? ''}
                      onChange={(e) =>
                        updateOptions({
                          sampleRate: e.target.value ? Number(e.target.value) : null,
                        })
                      }
                    >
                      <option value="">Original</option>
                      {[22050, 44100, 48000, 96000].map((n) => (
                        <option key={n} value={n}>
                          {n} Hz
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Channels">
                    <select
                      value={options.channels ?? ''}
                      onChange={(e) =>
                        updateOptions({ channels: e.target.value ? Number(e.target.value) : null })
                      }
                    >
                      <option value="">Original</option>
                      <option value="1">Mono</option>
                      <option value="2">Stereo</option>
                      <option value="6">5.1</option>
                    </select>
                  </Field>
                </div>
                <Field label="Audio track" hint="Zero is the first audio track.">
                  <input
                    type="number"
                    min="0"
                    max="99"
                    value={options.audioTrack}
                    onChange={(e) => updateOptions({ audioTrack: Number(e.target.value) })}
                  />
                </Field>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={options.normalizeAudio}
                    onChange={(e) => updateOptions({ normalizeAudio: e.target.checked })}
                  />
                  <span>
                    Normalize audio loudness<small>Single-pass normalization to −16 LUFS</small>
                  </span>
                </label>
                {!isAudio && (
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={options.removeAudio}
                      onChange={(e) => updateOptions({ removeAudio: e.target.checked })}
                    />
                    <span>Remove audio track</span>
                  </label>
                )}
                {options.format === 'mkv' && (
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={options.subtitleMode === 'copy'}
                      onChange={(e) =>
                        updateOptions({ subtitleMode: e.target.checked ? 'copy' : 'none' })
                      }
                    />
                    <span>Copy subtitle tracks</span>
                  </label>
                )}
              </>
            )}
            <Field label="Filename suffix">
              <input
                value={options.suffix}
                maxLength={80}
                onChange={(e) => updateOptions({ suffix: e.target.value })}
              />
            </Field>
            {options.format === 'svg' && (
              <div className="inline-warning">
                SVG output traces pixels into vector shapes. It approximates the original image.
              </div>
            )}
            {isImage && (
              <p className="field-hint">
                Images use the first frame or page. JPEG transparency is flattened onto white.
              </p>
            )}
          </div>
        )}
        <div className="panel-divider" />
        <div className="section-row">
          <label>Save to</label>
          <span className="subtle-label">OUTPUT FOLDER</span>
        </div>
        <button className="folder-picker" onClick={() => void chooseFolder()}>
          <FolderOpen aria-hidden="true" size={18} />
          <span title={outputDir}>
            {outputDir ? outputDir.split(/[\\/]/).filter(Boolean).pop() : 'Choose a folder'}
          </span>
          <ChevronDown aria-hidden="true" size={14} />
        </button>
        <p className="field-hint">{outputDir || 'Your originals always stay untouched.'}</p>
        <label className="check-row metadata-check">
          <input
            type="checkbox"
            checked={options.stripMetadata}
            onChange={(e) => updateOptions({ stripMetadata: e.target.checked })}
          />
          <span>
            Remove metadata<small>Strip embedded tags where supported</small>
          </span>
        </label>
        <button className="save-preset" onClick={() => setSaveOpen(true)}>
          <BookmarkPlus aria-hidden="true" size={15} />
          Save settings as a preset
        </button>
      </div>
      <div className="panel-bottom">
        <div className="conversion-summary">
          <span>
            {files.length
              ? `${files.length} ${files.length === 1 ? 'file' : 'files'} ready`
              : 'Ready when you are'}
          </span>
          <span>{options.format.toUpperCase()}</span>
        </div>
        <button
          className="button primary convert-button"
          disabled={launching || !!(desktop && target && !target.available)}
          onClick={onConvert}
        >
          {launching ? (
            <LoaderCircle aria-hidden="true" size={18} className="spin" />
          ) : (
            <>
              <span>{files.length ? 'Start conversion' : 'Let’s convert'}</span>
              <ArrowRight aria-hidden="true" size={18} />
            </>
          )}
        </button>
        <p>
          <ShieldCheck aria-hidden="true" size={12} />
          No uploads. Entirely on your device.
        </p>
      </div>
      <Modal
        open={saveOpen}
        onOpenChange={setSaveOpen}
        title="Keep a good thing."
        description="Save these settings for your next conversion."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void savePreset();
          }}
        >
          <Field label="Preset name">
            <input
              autoFocus
              value={presetName}
              maxLength={80}
              placeholder="My favorite export"
              onChange={(e) => setPresetName(e.target.value)}
              required
            />
          </Field>
          <button type="submit" className="button primary" disabled={saving || !presetName.trim()}>
            {saving ? (
              <LoaderCircle aria-hidden="true" size={16} className="spin" />
            ) : (
              <BookmarkPlus aria-hidden="true" size={16} />
            )}
            Save preset
          </button>
        </form>
      </Modal>
    </aside>
  );
}
