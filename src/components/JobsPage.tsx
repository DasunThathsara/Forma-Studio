import { useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUp,
  CheckCircle2,
  Clock3,
  FileText,
  FolderOpen,
  LayoutGrid,
  LoaderCircle,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { useStore } from '../store';
import { api, desktop } from '../lib/api';
import { formatBytes } from '../lib/formats';
import { errorMessage } from '../lib/utils';
import type { Job } from '../types';
import { EmptyState, MediaIcon, refreshData } from '../App';
import { Modal } from './ui/dialog';

export function JobsPage({ history }: { history: boolean }) {
  const { data, setPage, notify } = useStore();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const paused = data?.queuePaused || false;
  const [detail, setDetail] = useState<Job | null>(null);
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const all = data?.jobs || [];
  const jobs = all.filter((j) =>
    history ? !['running', 'queued'].includes(j.status) : ['running', 'queued'].includes(j.status),
  );
  const shown = jobs
    .filter(
      (j) =>
        (status === 'all' || j.status === status) &&
        j.input.name.toLowerCase().includes(search.toLowerCase()),
    )
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        (history ? b.createdAt.localeCompare(a.createdAt) : a.createdAt.localeCompare(b.createdAt)),
    );
  const completed = all.filter((j) => j.status === 'completed');
  const output = completed.reduce((n, j) => n + (j.outputSize || 0), 0);
  const running = all.filter((j) => j.status === 'running').length;
  async function action(id: string, fn: () => Promise<unknown>) {
    setBusy(id);
    try {
      await fn();
      await refreshData();
    } catch (e) {
      notify(errorMessage(e), true);
    } finally {
      setBusy(null);
    }
  }
  async function togglePause() {
    try {
      await api.setPaused(!paused);
      await refreshData();
      notify(paused ? 'Queue resumed.' : 'Waiting jobs paused. Running jobs will finish.');
    } catch (e) {
      notify(errorMessage(e), true);
    }
  }
  async function exportHistory() {
    const rows = [
      [
        'File',
        'Status',
        'Output format',
        'Output path',
        'Input bytes',
        'Output bytes',
        'Created',
        'Finished',
      ],
      ...jobs.map((j) => [
        j.input.name,
        j.status,
        j.options.format,
        j.outputPath || '',
        String(j.input.size),
        String(j.outputSize || ''),
        j.createdAt,
        j.finishedAt || '',
      ]),
    ];
    // Prefix spreadsheet formula characters so filenames cannot become executable formulas.
    const csv = rows
      .map((row) =>
        row
          .map((cell) => `"${(/^[=+@\-\t\r]/.test(cell) ? "'" : '') + cell.replaceAll('"', '""')}"`)
          .join(','),
      )
      .join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'forma-history.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="full-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <span />
            {history ? 'A RECORD OF GOOD TRANSFORMATIONS' : 'GOOD THINGS IN THE MAKING'}
          </div>
          <h1>{history ? 'Your media, transformed.' : 'Let your files take shape.'}</h1>
          <p>
            {history
              ? 'Every conversion, right where you left it.'
              : 'Keep an eye on your work. We’ll take care of the details.'}
          </p>
        </div>
        <div className="heading-actions">
          {history ? (
            <>
              <button
                className="button secondary"
                onClick={() => void exportHistory()}
                disabled={!jobs.length}
              >
                <ArrowDownToLine aria-hidden="true" size={16} />
                Export CSV
              </button>
              <button
                className="icon-button bordered"
                aria-label="Clear conversion history"
                disabled={!jobs.length}
                onClick={() => setClear(true)}
              >
                <Trash2 aria-hidden="true" size={17} />
              </button>
            </>
          ) : (
            <button
              className="button secondary"
              onClick={() => void togglePause()}
              disabled={!desktop}
            >
              {paused ? (
                <Play aria-hidden="true" size={16} />
              ) : (
                <Pause aria-hidden="true" size={16} />
              )}{' '}
              {paused ? 'Resume queue' : 'Pause queue'}
            </button>
          )}
        </div>
      </div>
      <div className="stats-grid">
        <div className="stat-card">
          <span>{history ? 'Completed conversions' : 'Converting now'}</span>
          <strong>
            {history ? completed.length : running}
            <span className="stat-icon">
              <CheckCircle2 aria-hidden="true" size={22} />
            </span>
          </strong>
          <small>
            {history ? 'A fresh format, every time' : 'Processing locally on your device'}
          </small>
        </div>
        <div className="stat-card">
          <span>{history ? 'Output created' : 'Waiting their turn'}</span>
          <strong>
            {history ? formatBytes(output) : all.filter((j) => j.status === 'queued').length}
            <span className="stat-icon peach">
              <Clock3 aria-hidden="true" size={22} />
            </span>
          </strong>
          <small>
            {history
              ? 'Your source files are preserved'
              : `Up to ${data?.settings.concurrency || 2} jobs at once`}
          </small>
        </div>
        <div className="stat-card">
          <span>{history ? 'Needs attention' : 'Queue status'}</span>
          <strong>
            {history
              ? jobs.filter((j) => ['failed', 'interrupted'].includes(j.status)).length
              : paused
                ? 'Paused'
                : 'Ready'}
            <span className="stat-icon lavender">
              <LayoutGrid aria-hidden="true" size={22} />
            </span>
          </strong>
          <small>
            {history
              ? 'Open a job for details and logs'
              : paused
                ? 'Running jobs continue until finished'
                : 'Your workspace is ready to go'}
          </small>
        </div>
      </div>
      <section className="jobs-container">
        <div className="list-toolbar">
          <div className="search-field">
            <Search aria-hidden="true" size={16} />
            <input
              aria-label="Search jobs"
              placeholder="Find a file…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="all">All statuses</option>
            {(history
              ? ['completed', 'failed', 'cancelled', 'interrupted']
              : ['running', 'queued']
            ).map((s) => (
              <option key={s} value={s}>
                {s[0].toUpperCase() + s.slice(1)}
              </option>
            ))}
          </select>
          <span className="muted">{shown.length} jobs</span>
        </div>
        {shown.length === 0 ? (
          <EmptyState
            icon={history ? <Clock3 aria-hidden="true" size={28} /> : <LayersIcon />}
            title={
              search || status !== 'all'
                ? 'No matching jobs'
                : history
                  ? 'A fresh history starts here.'
                  : 'A little quiet before the conversion.'
            }
            description={
              search || status !== 'all'
                ? 'Try a different filename or status.'
                : history
                  ? 'Completed and unsuccessful jobs will appear here.'
                  : 'Add some media, choose a format, and let’s make something happen.'
            }
          >
            <button className="button primary" onClick={() => setPage('convert')}>
              <Plus aria-hidden="true" size={16} />
              New conversion
            </button>
          </EmptyState>
        ) : (
          <div className="job-list">
            {shown.map((job) => (
              <article className="job-row" key={job.id}>
                <div className={`file-thumbnail ${job.input.kind}`}>
                  <MediaIcon kind={job.input.kind} />
                </div>
                <div className="job-content">
                  <div className="job-topline">
                    <button className="job-name" onClick={() => setDetail(job)}>
                      {job.input.name}
                    </button>
                    <span className={`job-status ${job.status}`}>
                      {job.status === 'running' && (
                        <LoaderCircle aria-hidden="true" size={12} className="spin" />
                      )}
                      {job.status}
                    </span>
                  </div>
                  <div className="job-meta">
                    <span>{job.options.format.toUpperCase()}</span>
                    <i />
                    <span>
                      {formatBytes(job.input.size)}
                      {job.outputSize ? ` → ${formatBytes(job.outputSize)}` : ''}
                    </span>
                    {job.speed && (
                      <>
                        <i />
                        <span>{job.speed}</span>
                      </>
                    )}
                    {job.priority > 0 && (
                      <>
                        <i />
                        <span>Priority</span>
                      </>
                    )}
                  </div>
                  {job.status === 'running' && (
                    <div className="job-progress">
                      <div
                        role="progressbar"
                        aria-label={`Converting ${job.input.name}`}
                        aria-valuenow={Math.round(job.progress)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <span style={{ width: `${Math.max(2, job.progress)}%` }} />
                      </div>
                      <span>{Math.round(job.progress)}%</span>
                    </div>
                  )}
                  {job.error && <p className="job-error">{job.error.split('\n')[0]}</p>}
                </div>
                <div className="job-actions">
                  {busy === job.id ? (
                    <LoaderCircle aria-hidden="true" className="spin" size={17} />
                  ) : (
                    <>
                      {job.status === 'queued' && (
                        <button
                          className="icon-button"
                          aria-label={`Prioritize ${job.input.name}`}
                          onClick={() =>
                            void action(job.id, () => api.priority(job.id, job.priority + 1))
                          }
                        >
                          <ArrowUp aria-hidden="true" size={17} />
                        </button>
                      )}
                      {['running', 'queued'].includes(job.status) && (
                        <button
                          className="icon-button"
                          aria-label={`Cancel ${job.input.name}`}
                          onClick={() => void action(job.id, () => api.cancel(job.id))}
                        >
                          <X aria-hidden="true" size={17} />
                        </button>
                      )}
                      {['failed', 'cancelled', 'interrupted'].includes(job.status) && (
                        <button
                          className="icon-button"
                          aria-label={`Retry ${job.input.name}`}
                          onClick={() => void action(job.id, () => api.retry(job.id))}
                        >
                          <RotateCcw aria-hidden="true" size={17} />
                        </button>
                      )}
                      {job.outputPath && (
                        <button
                          className="icon-button"
                          aria-label={`Show output for ${job.input.name}`}
                          onClick={() =>
                            void action(job.id, () => revealItemInDir(job.outputPath!))
                          }
                        >
                          <FolderOpen aria-hidden="true" size={17} />
                        </button>
                      )}
                      <button
                        className="icon-button"
                        aria-label={`Details for ${job.input.name}`}
                        onClick={() => setDetail(job)}
                      >
                        <FileText aria-hidden="true" size={17} />
                      </button>
                      {!['running', 'queued'].includes(job.status) && (
                        <button
                          className="icon-button"
                          aria-label={`Remove ${job.input.name} from history`}
                          onClick={() => void action(job.id, () => api.remove(job.id))}
                        >
                          <Trash2 aria-hidden="true" size={16} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <Modal
        open={!!detail}
        onOpenChange={(open) => {
          if (!open) setDetail(null);
        }}
        title={detail?.input.name || 'Job details'}
        description="Conversion settings and engine diagnostics."
        wide
      >
        {detail && (
          <>
            <div className="preview-properties">
              <span className={`job-status ${detail.status}`}>{detail.status}</span>
              <span>{detail.options.format.toUpperCase()}</span>
              <span>{new Date(detail.createdAt).toLocaleString()}</span>
            </div>
            <FieldValue label="Source" value={detail.input.path} />
            <FieldValue label="Output" value={detail.outputPath || detail.outputDir} />
            {detail.error && <div className="inline-warning">{detail.error}</div>}
            <details>
              <summary>Conversion settings</summary>
              <pre className="log-view">{JSON.stringify(detail.options, null, 2)}</pre>
            </details>
            <h3 className="log-title">Engine log</h3>
            <pre className="log-view">{detail.log || 'No engine output recorded yet.'}</pre>
          </>
        )}
      </Modal>
      <Modal
        open={clear}
        onOpenChange={setClear}
        title="Clear your conversion history?"
        description="This removes finished job records and logs. Your media files stay on disk."
      >
        <div className="modal-actions">
          <button className="button secondary" onClick={() => setClear(false)}>
            Keep history
          </button>
          <button
            className="button danger"
            onClick={() =>
              void action('clear', async () => {
                await api.clearHistory();
                setClear(false);
              })
            }
          >
            Clear history
          </button>
        </div>
      </Modal>
    </div>
  );
}
function LayersIcon() {
  return <LayoutGrid aria-hidden="true" size={28} />;
}
function FieldValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="detail-value">
      <span>{label}</span>
      <p>{value}</p>
    </div>
  );
}
