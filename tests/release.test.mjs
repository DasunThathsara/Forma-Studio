import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notesForVersion, updateManifest } from '../scripts/create-update-manifest.mjs';

test('release notes select the matching section with Windows or Unix line endings', () => {
  const changelog = '# Changelog\n\n## 0.2.0\n\nSigned updates.\n\n## 0.1.0\n\nOlder release.\n';
  assert.equal(notesForVersion(changelog, '0.2.0'), 'Signed updates.');
  assert.equal(notesForVersion(changelog.replaceAll('\n', '\r\n'), '0.2.0'), 'Signed updates.');
  assert.equal(notesForVersion(changelog, '0.4.0'), 'Forma Studio 0.4.0');
});

test('update feed embeds the signature content and exact versioned Windows asset URL', () => {
  const manifest = updateManifest({
    version: '0.2.0',
    repository: 'DasunThathsara/Forma-Studio',
    filename: 'Forma_0.2.0_x64-setup.exe',
    signature: 'c2lnbmF0dXJl\n',
    notes: 'New release',
    date: '2026-12-31T00:00:00Z',
  });
  assert.equal(manifest.version, '0.2.0');
  assert.equal(manifest.platforms['windows-x86_64'].signature, 'c2lnbmF0dXJl');
  assert.equal(
    manifest.platforms['windows-x86_64'].url,
    'https://github.com/DasunThathsara/Forma-Studio/releases/download/v0.2.0/Forma_0.2.0_x64-setup.exe',
  );
  assert.equal(manifest.pub_date, '2026-12-31T00:00:00Z');
});
test('release metadata refuses missing signatures, path traversal, and invalid destinations', () => {
  const valid = {
    version: '0.2.0',
    repository: 'owner/repo',
    filename: 'Forma.exe',
    signature: 'c2lnbmF0dXJl',
  };
  for (const patch of [
    { signature: '' },
    { signature: 'https://site/signature.sig' },
    { version: '../../main' },
    { repository: 'owner/repo/evil' },
    { filename: '../Forma.exe' },
    { filename: 'Forma.msi' },
  ]) {
    assert.throws(() => updateManifest({ ...valid, ...patch }));
  }
});
