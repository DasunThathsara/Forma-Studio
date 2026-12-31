import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
const directory = path.resolve('src-tauri/engines');
const extension = process.platform === 'win32' ? '.exe' : '';
const errors = [];
for (const name of ['ffmpeg', 'ffprobe', 'magick', 'yt-dlp', 'deno']) {
  if (!existsSync(path.join(directory, name + extension)))
    errors.push(`Missing bundled ${name + extension}`);
}
if (process.platform === 'win32' && !existsSync(path.join(directory, 'vcomp140.dll')))
  errors.push(
    'Missing Microsoft OpenMP runtime (vcomp140.dll) required by the portable ImageMagick build.',
  );
const manifestPath = path.join(directory, 'manifest.json');
if (!existsSync(manifestPath))
  errors.push('Missing engine manifest. Run scripts/prepare-engines.ps1 after staging engines.');
else {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  for (const engine of manifest.files || []) {
    const file = path.resolve(directory, engine.path);
    if (!file.startsWith(directory + path.sep)) errors.push(`Unsafe manifest path: ${engine.path}`);
    else if (!existsSync(file)) errors.push(`Missing engine resource: ${engine.path}`);
    else if (createHash('sha256').update(readFileSync(file)).digest('hex') !== engine.sha256)
      errors.push(`Engine changed since manifest was generated: ${engine.path}`);
  }
  const actual = readdirSync(directory, { recursive: true }).filter(
    (p) => !['manifest.json', '.gitkeep'].includes(p) && statSync(path.join(directory, p)).isFile(),
  );
  for (const file of actual) {
    if (!manifest.files?.some((f) => f.path === file.replaceAll('\\', '/')))
      errors.push(`Untracked bundle resource: ${file}`);
  }
  if (!manifest.files?.length) errors.push('Engine manifest is empty.');
}
if (!existsSync(path.join(directory, 'licenses')))
  errors.push('Include upstream engine license and source information in engines/licenses/.');
if (errors.length) {
  console.error('Offline bundle is not ready:\n' + errors.map((e) => `  • ${e}`).join('\n'));
  process.exit(1);
}
console.log('Offline engine bundle verified.');
