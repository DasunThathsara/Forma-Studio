import { useState } from 'react';
import {
  ArrowDownToLine,
  ArrowRight,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FolderOpen,
  Globe2,
  Image,
  Link2,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { api, desktop } from '../lib/api';
import { downloadActive, useDownloads } from '../lib/downloads';
import { formatBytes, formatDuration } from '../lib/formats';
import { errorMessage } from '../lib/utils';
import { useStore } from '../store';
import { EmptyState, MediaIcon } from '../App';
import type { DownloadJob } from '../types';

const labels: Record<DownloadJob['status'], string> = {
  queued: 'Waiting',
  downloading: 'Downloading',
  finalizing: 'Checking file',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
};

export function DownloadsPage({ onImport }: { onImport: (id: string) => Promise<void> }) {
  const state = useDownloads();
  const notify = useStore((s) => s.notify);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [cancelling, setCancelling] = useState<Record<string, boolean>>({});
  const active = state.jobs.filter((j) => downloadActive(j.status));
  const shown = state.jobs.filter(
    (job) =>
      (filter === 'all' ||
        (filter === 'active'
          ? downloadActive(job.status)
          : filter === 'completed'
            ? job.status === 'completed'
            : ['failed', 'cancelled', 'interrupted'].includes(job.status))) &&
      `${job.title} ${job.site}`.toLowerCase().includes(search.toLowerCase()),
  );
  async function folder() {
    if (!desktop) {
      notify('Choose a download folder in the desktop app.', true);
      return;
    }
    try {
      const path = await open({
        directory: true,
        multiple: false,
        title: 'Save downloads to',
        defaultPath: state.destination || undefined,
      });
      if (path) state.setDestination(path);
    } catch (e) {
      notify(errorMessage(e), true);
    }
  }
  async function action(job: DownloadJob, fn: () => Promise<unknown>, cancel = false) {
    setBusy((s) => ({ ...s, [job.id]: true }));
    try {
      await fn();
      if (cancel) setCancelling((s) => ({ ...s, [job.id]: true }));
      await state.refresh();
    } catch (e) {
      notify(errorMessage(e), true);
    } finally {
      setBusy((s) => ({ ...s, [job.id]: false }));
    }
  }
  const checking = state.checking || state.starting;
  return (
    <div className="full-page downloads-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <span /> FROM THE WEB TO YOUR WORKSPACE
          </div>
          <h1>
            Your next file. <span>One link away.</span>
          </h1>
          <p>Download media, then make it your own in the converter.</p>
        </div>
        <span className="download-network">
          <Globe2 size={15} aria-hidden="true" /> Internet required
        </span>
      </div>

      <section className="download-composer" aria-label="Download a link">
        <div className="download-composer-top">
          <div className="download-mark">
            <Link2 size={22} aria-hidden="true" />
          </div>
          <div>
            <h2>Bring a link. Take a file.</h2>
            <p>Public video pages, direct media links, and shared images.</p>
          </div>
          <span className="tiny-label">SAVED ON YOUR DEVICE</span>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void state.inspect();
          }}
        >
          <label className="field-label" htmlFor="download-link">
            Media link
          </label>
          <div className="download-link-input">
            <Link2 size={18} aria-hidden="true" />
            <input
              id="download-link"
              type="url"
              placeholder="https://… Paste a video, audio, or image link"
              value={state.url}
              disabled={checking}
              onChange={(e) => state.setUrl(e.target.value)}
              required
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="icon-button"
              aria-label="Paste link"
              disabled={checking}
              onClick={() => {
                void navigator.clipboard
                  .readText()
                  .then(state.setUrl)
                  .catch(() => notify('Use Ctrl+V to paste your link.', true));
              }}
            >
              <ClipboardPaste size={17} aria-hidden="true" />
            </button>
            <button
              className="button primary"
              type="submit"
              disabled={checking || !state.url.trim()}
            >
              {state.checking ? (
                <LoaderCircle className="spin" size={16} aria-hidden="true" />
              ) : (
                <Search size={16} aria-hidden="true" />
              )}
              {state.checking ? 'Checking link…' : 'Check link'}
            </button>
          </div>
          <div className="download-composer-options">
            <div className="segmented" aria-label="Link type">
              <button
                type="button"
                className={state.mode === 'media' ? 'selected' : ''}
                disabled={checking}
                onClick={() => state.setMode('media')}
              >
                Video / audio
              </button>
              <button
                type="button"
                className={state.mode === 'image' ? 'selected' : ''}
                disabled={checking}
                onClick={() => state.setMode('image')}
              >
                <Image size={14} aria-hidden="true" /> Image from page
              </button>
            </div>
            <span>Direct image links work in either mode.</span>
          </div>
        </form>
        <div className="download-destination">
          <FolderOpen size={17} aria-hidden="true" />
          <div>
            <span>Save downloads to</span>
            <strong title={state.destination}>
              {state.destination || 'Choose a folder on your device'}
            </strong>
          </div>
          <button
            className="button secondary small"
            disabled={checking}
            onClick={() => void folder()}
          >
            {state.destination ? 'Change folder' : 'Choose folder'}
          </button>
        </div>
        {state.error && (
          <div className="download-error" role="alert">
            {state.error}
          </div>
        )}
        {state.preview && (
          <div className="download-preview" aria-label="Link preview">
            <div className={`file-icon ${state.preview.kind}`}>
              <MediaIcon kind={state.preview.kind} size={30} />
            </div>
            <div className="download-preview-info">
              <span className="download-source">
                {state.preview.site} · {state.preview.kind}
              </span>
              <h3>{state.preview.title}</h3>
              <p>
                {state.preview.duration ? `${formatDuration(state.preview.duration)} · ` : ''}
                {state.preview.size
                  ? `${formatBytes(state.preview.size)} estimated`
                  : 'File size available during download'}
              </p>
            </div>
            <div className="download-quality">
              <label htmlFor="download-quality">Quality</label>
              <select
                id="download-quality"
                value={state.quality}
                disabled={state.starting}
                onChange={(e) => state.setQuality(e.target.value)}
              >
                {state.preview.qualities.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.label}
                  </option>
                ))}
              </select>
            </div>
            <button
              className="button primary"
              disabled={state.starting || !state.quality}
              onClick={() => {
                void state.start().then((ok) => {
                  if (ok) notify('Added to your download queue.');
                });
              }}
            >
              {state.starting ? (
                <LoaderCircle className="spin" size={16} aria-hidden="true" />
              ) : (
                <ArrowDownToLine size={17} aria-hidden="true" />
              )}
              Download file
            </button>
          </div>
        )}
        <p className="download-support">
          YouTube, Facebook, Instagram, Pinterest, and other supported public pages. Availability
          varies by site. For picture posts, choose “Image from page.” Private posts and live
          streams are unavailable.
        </p>
        {!desktop && (
          <div className="notice">
            <p>This is the browser preview. Downloads run in the installed desktop app.</p>
          </div>
        )}
      </section>

      <div className="download-history-heading">
        <div>
          <h2>
            Your downloads <span className="count-pill">{state.jobs.length}</span>
          </h2>
          <p>
            {active.length
              ? `${active.length} active · Up to 2 downloads at a time`
              : 'Ready for your next idea.'}
          </p>
        </div>
        <div className="download-history-tools">
          <label className="download-search">
            <Search size={15} aria-hidden="true" />
            <input
              aria-label="Search downloads"
              placeholder="Search downloads"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <button
            className="icon-button bordered"
            aria-label="Refresh downloads"
            onClick={() => void state.refresh()}
          >
            <RefreshCw size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="download-tabs" aria-label="Filter downloads">
        {[
          ['all', 'All files'],
          ['active', 'Active'],
          ['completed', 'Completed'],
          ['issues', 'Needs attention'],
        ].map(([id, label]) => (
          <button
            key={id}
            aria-pressed={filter === id}
            className={filter === id ? 'selected' : ''}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {state.listError && (
        <div className="download-error" role="alert">
          Could not refresh downloads: {state.listError}
        </div>
      )}
      {!state.loaded ? (
        <div className="download-loading" role="status">
          <LoaderCircle className="spin" size={20} aria-hidden="true" /> Loading your downloads…
        </div>
      ) : shown.length === 0 ? (
        <div className="download-empty">
          <EmptyState
            icon={<Download size={25} aria-hidden="true" />}
            title={state.jobs.length ? 'No matching downloads' : 'A new home for your finds.'}
            description={
              state.jobs.length
                ? 'Try another filter or search.'
                : 'Paste a link above. Your downloaded files and progress will appear here.'
            }
          />
        </div>
      ) : (
        <div className="download-list">
          {shown.map((job) => {
            const running = downloadActive(job.status);
            const cancelRequested = cancelling[job.id] && running;
            return (
              <article
                className={`download-card ${job.status}`}
                key={job.id}
                aria-label={`Download: ${job.title}`}
              >
                <div className={`file-icon ${job.kind}`}>
                  <MediaIcon kind={job.kind} size={23} />
                </div>
                <div className="download-card-main">
                  <div className="download-card-title">
                    <h3 title={job.title}>{job.title}</h3>
                    <span className={`download-status ${job.status}`}>
                      {job.status === 'completed' && <CheckCircle2 size={13} aria-hidden="true" />}
                      {['downloading', 'finalizing'].includes(job.status) && (
                        <LoaderCircle className="spin" size={12} aria-hidden="true" />
                      )}
                      {cancelRequested ? 'Cancelling…' : labels[job.status]}
                    </span>
                  </div>
                  <div className="download-card-meta">
                    <span>{job.site}</span>
                    <span>{job.qualityLabel}</span>
                    <span>{new Date(job.createdAt).toLocaleDateString()}</span>
                  </div>
                  {running && (
                    <div className="download-transfer">
                      <progress
                        aria-label={`Download progress for ${job.title}`}
                        max={100}
                        value={
                          job.status === 'finalizing'
                            ? undefined
                            : job.total
                              ? job.progress
                              : undefined
                        }
                      />
                      <div>
                        <span>
                          {formatBytes(job.received)}
                          {job.total ? ` / ${formatBytes(job.total)}` : ''}
                        </span>
                        <span>
                          {job.speed ? `${formatBytes(job.speed)}/s` : ''}
                          {job.eta && job.speed ? ` · ${formatDuration(job.eta)} remaining` : ''}
                        </span>
                      </div>
                    </div>
                  )}
                  {job.error && (
                    <p
                      className="download-job-error"
                      role={job.status === 'failed' ? 'alert' : undefined}
                    >
                      {job.error}
                    </p>
                  )}
                  {job.outputPath && (
                    <p className="download-output" title={job.outputPath}>
                      {job.outputPath}
                    </p>
                  )}
                </div>
                <div className="download-card-actions">
                  {running ? (
                    <button
                      className="icon-button bordered"
                      aria-label={`Cancel ${job.title}`}
                      disabled={busy[job.id] || !!cancelRequested}
                      onClick={() => void action(job, () => api.cancelDownload(job.id), true)}
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  ) : (
                    <>
                      {job.status === 'completed' ? (
                        <>
                          <button
                            className="icon-button bordered"
                            aria-label={`Show ${job.title} in folder`}
                            disabled={busy[job.id] || !job.outputPath}
                            onClick={() => void action(job, () => revealItemInDir(job.outputPath!))}
                          >
                            <FolderOpen size={16} aria-hidden="true" />
                          </button>
                          <button
                            className="button secondary small"
                            disabled={busy[job.id]}
                            onClick={() => void action(job, () => onImport(job.id))}
                          >
                            Send to converter
                            <ArrowRight size={14} aria-hidden="true" />
                          </button>
                        </>
                      ) : (
                        <button
                          className="button secondary small"
                          disabled={busy[job.id]}
                          onClick={() => {
                            setCancelling((s) => ({ ...s, [job.id]: false }));
                            void action(job, () => api.retryDownload(job.id));
                          }}
                        >
                          <RotateCcw size={14} aria-hidden="true" />
                          Retry
                        </button>
                      )}
                      <button
                        className="icon-button"
                        aria-label={`Remove ${job.title} from history`}
                        title="Remove history entry (keeps the file)"
                        disabled={busy[job.id]}
                        onClick={() => void action(job, () => api.removeDownload(job.id))}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      <p className="download-footer-note">
        Removing an entry keeps the saved file. Downloads continue while you use other pages.
      </p>
    </div>
  );
}
