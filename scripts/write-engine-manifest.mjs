import { createReadStream } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const root = path.resolve('src-tauri/engines');
const files = [];
async function collect(relative = '') {
  const entries = await readdir(path.join(root, relative), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    if (['manifest.json', '.gitkeep'].includes(name)) continue;
    if (entry.isSymbolicLink()) throw new Error(`Bundle resources must be regular files: ${name}`);
    if (entry.isDirectory()) {
      await collect(name);
      continue;
    }
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path.join(root, name))) hash.update(chunk);
    files.push({ path: name, sha256: hash.digest('hex') });
  }
}
await collect();
await writeFile(
  path.join(root, 'manifest.json'),
  JSON.stringify(
    {
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      platform: `${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`,
      files,
    },
    null,
    2,
  ),
);
console.log(`Recorded ${files.length} offline engine resources.`);
