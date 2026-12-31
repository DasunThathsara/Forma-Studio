import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  chmodSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const configPath = path.resolve('src-tauri/tauri.conf.json');
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const directory = path.resolve('.forma-signing');
const privatePath = path.join(directory, 'updater.key');
const publicPath = privatePath + '.pub';
function restrictDirectory() {
  if (process.platform !== 'win32') return;
  const identity = spawnSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  const sid = identity.stdout?.match(/S-1-\d+(?:-\d+)+/)?.[0];
  if (!sid) throw new Error('Unable to identify the signing directory owner.');
  const restricted = spawnSync(
    'icacls.exe',
    [directory, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F'],
    { encoding: 'utf8', windowsHide: true },
  );
  if (restricted.status !== 0)
    throw new Error('Unable to restrict the signing directory to its owner and SYSTEM.');
  const existing = new Set(readdirSync(directory));
  for (const file of [privatePath, publicPath]) {
    if (!existing.has(path.basename(file))) continue;
    const result = spawnSync(
      'icacls.exe',
      [file, '/inheritance:r', '/grant:r', `*${sid}:F`, '*S-1-5-18:F'],
      { encoding: 'utf8', windowsHide: true },
    );
    if (result.status !== 0) throw new Error('Unable to set signing-file permissions.');
  }
}
if (existsSync(directory)) restrictDirectory();
if (!existsSync(privatePath)) {
  if (config.plugins.updater.pubkey) {
    throw new Error(
      'An updater public key is already configured. Restore the original private key from your backup; generating a different key would break updates for installed copies.',
    );
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  restrictDirectory();
  const generated = spawnSync(
    process.execPath,
    [
      'node_modules/@tauri-apps/cli/tauri.js',
      'signer',
      'generate',
      '--ci',
      '--password',
      '',
      '--write-keys',
      privatePath,
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  // The signer prints key material. Never forward its output to logs.
  if (generated.status !== 0) throw new Error('Unable to generate the updater signing key.');
  chmodSync(privatePath, 0o600);
}
if (!existsSync(publicPath))
  throw new Error('The public key file is missing. Restore the key pair.');
const publicKey = readFileSync(publicPath, 'utf8').trim();
if (config.plugins.updater.pubkey && config.plugins.updater.pubkey !== publicKey) {
  throw new Error(
    'Local signing key differs from the configured updater public key. No files changed.',
  );
}
restrictDirectory();
if (config.plugins.updater.pubkey !== publicKey) {
  config.plugins.updater.pubkey = publicKey;
  writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');
}
console.log(
  'Updater public key configured. The private key stays in the ignored .forma-signing directory. Back it up securely; keep the same key for future releases.',
);
