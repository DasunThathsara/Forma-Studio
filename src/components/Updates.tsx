import { Download, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { listen } from '@tauri-apps/api/event';
import { useEffect, useRef } from 'react';
import { version } from '../../package.json';
import { desktop } from '../lib/api';
import { formatBytes } from '../lib/formats';
import { useUpdates } from '../lib/updates';
import { useStore } from '../store';
import { useDownloads } from '../lib/downloads';
import type { UpdateProgress } from '../types';
import { Modal } from './ui/dialog';

export function UpdatePanel() {
  const {
    phase,
    update,
    error,
    progress,
    lastChecked,
    cancelRequested,
    check,
    download,
    cancel,
    install,
  } = useUpdates();
  const running = useStore((state) => state.data?.jobs.some((job) => job.status === 'running'));
  const downloading = useDownloads((state) =>
    state.jobs.some((job) => ['downloading', 'finalizing'].includes(job.status)),
  );
  const busy = ['checking', 'downloading', 'installing'].includes(phase);
  const percentage = progress.total
    ? Math.min(100, (progress.downloaded / progress.total) * 100)
    : undefined;
  return (
    <div className="update-panel">
      <div className="update-heading">
        <span className="engine-logo">
          <RefreshCw aria-hidden="true" size={21} />
        </span>
        <div>
          <strong>Forma Studio</strong>
          <p className="muted">Installed version {version} · Windows x64</p>
        </div>
      </div>
      {!desktop ? (
        <div className="notice">
          <p>Update checks are available in the installed desktop app.</p>
        </div>
      ) : (
        <>
          <div role="status" aria-live="polite" className="update-status">
            {phase === 'checking' && 'Checking GitHub releases…'}
            {phase === 'idle' && !error && 'Check for the latest signed release of Forma.'}
            {phase === 'current' && 'You are using the latest available version.'}
            {phase === 'available' && update && `Forma ${update.version} is available.`}
            {phase === 'downloading' &&
              (cancelRequested ? 'Cancelling download…' : 'Downloading update…')}
            {phase === 'ready' && 'Download complete. The update signature has been verified.'}
            {phase === 'installing' && 'Opening the installer. Forma will close and restart.'}
          </div>
          {update && (
            <div className="update-release">
              <strong>Version {update.version}</strong>
              <div className="update-notes">
                {update.notes || 'No release notes were provided.'}
              </div>
            </div>
          )}
          {phase === 'downloading' && (
            <div className="update-progress">
              <progress aria-label="Update download progress" max={100} value={percentage} />
              <span>
                {formatBytes(progress.downloaded)}
                {progress.total ? ` / ${formatBytes(progress.total)}` : ''}
              </span>
            </div>
          )}
          {error && (
            <p className="update-error" role="alert">
              {error}
            </p>
          )}
          {phase === 'ready' && (
            <p className="field-hint">
              Installation closes Forma. Your settings, presets, conversion history, and waiting
              jobs are kept.
              {running || downloading
                ? ' Finish or cancel active conversions and downloads first.'
                : ''}
            </p>
          )}
          <div className="update-actions">
            {!['ready', 'downloading', 'installing'].includes(phase) && (
              <button className="button secondary" disabled={busy} onClick={() => void check()}>
                {phase === 'checking' ? (
                  <LoaderCircle aria-hidden="true" className="spin" size={16} />
                ) : (
                  <RefreshCw aria-hidden="true" size={16} />
                )}
                Check for updates
              </button>
            )}
            {phase === 'available' && (
              <button className="button primary" onClick={() => void download()}>
                <Download aria-hidden="true" size={16} />
                Download update
              </button>
            )}
            {phase === 'downloading' && (
              <button
                className="button secondary"
                disabled={cancelRequested}
                onClick={() => void cancel()}
              >
                Cancel download
              </button>
            )}
            {phase === 'ready' && (
              <button
                className="button primary"
                disabled={running || downloading}
                onClick={() => void install()}
              >
                Install and restart
              </button>
            )}
            {phase === 'installing' && (
              <span>
                <LoaderCircle aria-hidden="true" className="spin" size={16} /> Installing update…
              </span>
            )}
          </div>
          {lastChecked && (
            <p className="field-hint">Last checked: {new Date(lastChecked).toLocaleString()}</p>
          )}
        </>
      )}
      <p className="update-trust">
        <ShieldCheck aria-hidden="true" size={16} />
        Updates come from Forma’s GitHub releases and must pass signature verification. Media
        conversion stays on your device.
      </p>
    </div>
  );
}

export function UpdateCenter() {
  const { phase, update, open, setOpen, setProgress } = useUpdates();
  const autoCheck = useStore((state) => state.data?.settings.autoCheckUpdates);
  const started = useRef(false);
  useEffect(() => {
    if (!desktop || !autoCheck || started.current) return;
    const timer = setTimeout(() => {
      started.current = true;
      void useUpdates.getState().check();
    }, 3000);
    return () => clearTimeout(timer);
  }, [autoCheck]);
  useEffect(() => {
    if (!desktop) return;
    let stopped = false;
    let unlisten: (() => void) | undefined;
    void listen<UpdateProgress>('app-update-progress', ({ payload }) => setProgress(payload))
      .then((fn) => {
        if (stopped) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      stopped = true;
      unlisten?.();
    };
  }, [setProgress]);
  return (
    <>
      {update && ['available', 'downloading', 'ready', 'installing'].includes(phase) && (
        <button className="update-notice" onClick={() => setOpen(true)}>
          <Download aria-hidden="true" size={15} />
          {phase === 'ready'
            ? 'Update ready to install'
            : phase === 'downloading'
              ? 'Downloading update'
              : phase === 'installing'
                ? 'Installing update'
                : `Forma ${update.version} available`}
        </button>
      )}
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Keep your studio up to date."
        description="Download a verified update, then choose when to install it."
      >
        <UpdatePanel />
      </Modal>
    </>
  );
}
