import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('./api', () => ({
  desktop: true,
  api: {
    checkUpdate: vi.fn(),
    downloadUpdate: vi.fn(),
    cancelUpdate: vi.fn(),
    installUpdate: vi.fn(),
  },
}));
import { api } from './api';
import { updateError, useUpdates } from './updates';
const available = { version: '0.3.0', currentVersion: '0.2.0', notes: 'A fresh release' };
afterEach(() => {
  vi.resetAllMocks();
  useUpdates.setState({
    phase: 'idle',
    update: null,
    error: '',
    lastChecked: null,
    cancelRequested: false,
  });
});
describe('signed update workflow', () => {
  it('keeps failed checks distinct from a successful up-to-date result', async () => {
    vi.mocked(api.checkUpdate).mockRejectedValueOnce(new Error('network request failed'));
    await useUpdates.getState().check();
    expect(useUpdates.getState().phase).toBe('idle');
    expect(useUpdates.getState().error).toContain('offline');
    vi.mocked(api.checkUpdate).mockResolvedValueOnce(null);
    await useUpdates.getState().check();
    expect(useUpdates.getState().phase).toBe('current');
    expect(useUpdates.getState().error).toBe('');
  });
  it('installs only after download verification succeeds and preserves ready state for active jobs', async () => {
    vi.mocked(api.checkUpdate).mockResolvedValue(available);
    await useUpdates.getState().check();
    await useUpdates.getState().install();
    expect(api.installUpdate).not.toHaveBeenCalled();
    vi.mocked(api.downloadUpdate).mockRejectedValueOnce(new Error('invalid signature'));
    await useUpdates.getState().download();
    expect(useUpdates.getState().phase).toBe('available');
    expect(useUpdates.getState().error).toContain('signature');
    vi.mocked(api.downloadUpdate).mockResolvedValueOnce();
    await useUpdates.getState().download();
    expect(useUpdates.getState().phase).toBe('ready');
    vi.mocked(api.installUpdate).mockRejectedValueOnce(
      new Error('Wait for active conversions to finish'),
    );
    await useUpdates.getState().install();
    expect(useUpdates.getState().phase).toBe('ready');
  });
  it('blocks duplicate checks while an update check is in flight', async () => {
    let finish!: (value: null) => void;
    vi.mocked(api.checkUpdate).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = useUpdates.getState().check();
    await useUpdates.getState().check();
    expect(api.checkUpdate).toHaveBeenCalledTimes(1);
    finish(null);
    await pending;
  });
  it('distinguishes an unpublished feed from the latest installed version', () => {
    expect(updateError('HTTP status 404')).toContain('not been published');
  });
});
