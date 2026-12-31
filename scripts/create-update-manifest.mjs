import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function notesForVersion(changelog, version) {
  const section = changelog
    .replaceAll('\r\n', '\n')
    .split(/^## /m)
    .find((entry) => entry.startsWith(version + '\n'));
  return section?.slice(version.length).trim() || `Forma Studio ${version}`;
}

export function updateManifest({
  version,
  repository,
  signature,
  filename,
  notes = '',
  date = new Date().toISOString(),
}) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version))
    throw new Error('Expected a release version.');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository))
    throw new Error('Expected owner/repository.');
  if (filename !== path.basename(filename) || !filename.endsWith('.exe'))
    throw new Error('Expected an installer filename.');
  if (!signature.trim() || !/^[A-Za-z0-9+/=\r\n]+$/.test(signature.trim()))
    throw new Error('Missing or invalid installer signature.');
  return {
    version,
    notes,
    pub_date: date,
    platforms: {
      'windows-x86_64': {
        signature: signature.trim(),
        url: `https://github.com/${repository}/releases/download/v${version}/${encodeURIComponent(filename)}`,
      },
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const directory = path.resolve(process.argv[2] || 'releases');
  const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
  const filename = `Forma_${config.version}_x64-setup.exe`;
  const installer = path.join(directory, filename);
  if (!existsSync(installer))
    throw new Error(`Missing ${filename}. Build and copy the signed installer first.`);
  const signature = readFileSync(installer + '.sig', 'utf8');
  const changelog = existsSync('CHANGELOG.md') ? readFileSync('CHANGELOG.md', 'utf8') : '';
  const notes = notesForVersion(changelog, config.version);
  const manifest = updateManifest({
    version: config.version,
    repository: process.env.GITHUB_REPOSITORY || 'DasunThathsara/Forma-Studio',
    signature,
    filename,
    notes: process.env.FORMA_RELEASE_NOTES || notes,
  });
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(installer)) hash.update(chunk);
  writeFileSync(installer + '.sha256', `${hash.digest('hex')}  ${filename}\n`);
  writeFileSync(path.join(directory, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Created latest.json and SHA-256 checksum for ${filename}.`);
}
