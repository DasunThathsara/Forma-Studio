import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const action = process.argv[2];
if (!['build', 'bundle'].includes(action)) throw new Error('Expected build or bundle.');
const packageVersion = JSON.parse(readFileSync('package.json', 'utf8')).version;
const configVersion = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).version;
const cargoVersion = readFileSync('src-tauri/Cargo.toml', 'utf8').match(
  /^version\s*=\s*"([^"]+)"/m,
)?.[1];
if (new Set([packageVersion, configVersion, cargoVersion]).size !== 1) {
  throw new Error('Release versions must match in package.json, Cargo.toml, and tauri.conf.json.');
}
const environment = { ...process.env };
const localKey = path.resolve('.forma-signing/updater.key');
if (!environment.TAURI_SIGNING_PRIVATE_KEY && existsSync(localKey)) {
  environment.TAURI_SIGNING_PRIVATE_KEY = localKey;
  environment.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= '';
}
if (!environment.TAURI_SIGNING_PRIVATE_KEY) {
  throw new Error(
    'Signed release builds require TAURI_SIGNING_PRIVATE_KEY. Restore the original key or configure it as a GitHub Actions secret.',
  );
}
const result = spawnSync(
  process.execPath,
  [
    'node_modules/@tauri-apps/cli/tauri.js',
    action,
    ...(action === 'bundle' ? ['--bundles', 'nsis'] : []),
    ...process.argv.slice(3),
  ],
  { env: environment, stdio: 'inherit', windowsHide: true },
);
if (result.error) throw new Error('Unable to start the Tauri release builder.');
process.exit(result.status ?? 1);
