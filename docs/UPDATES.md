# Automatic app updates

Forma 0.2.0 and newer check the latest stable GitHub release when starting. Disable this in **Settings → Updates** and save changes to keep update checks manual. Local conversions remain offline. Downloading an app update and installing it always require an explicit click.

Checks use `https://github.com/DasunThathsara/Forma-Studio/releases/latest/download/latest.json`. Packages must be HTTPS assets from this repository, signed with the configured updater key, and signed for the same version announced in the feed. Release notes are displayed as plain text.

App update downloads show progress and can be cancelled. A verified update stays in memory until you install it or close Forma. Installation waits for active conversions and media downloads to finish; waiting jobs, settings, presets, download history, and conversion history are retained in the existing application-data directory. The app blocks dispatching and enqueueing work during installation. Windows runs the installer in passive mode, closes Forma, and restarts it.

## Upgrading the existing 0.1.0 installation

Version 0.1.0 has no updater. Install the new 0.2.0 setup file once, over the existing installation. Keep the application identifier `studio.forma.converter` and the current-user installer mode unchanged. Future signed versions can then be installed from **Settings → Updates**.

## Keep the signing key

The initial updater key pair is in the ignored `.forma-signing/` directory. The public key is embedded in `src-tauri/tauri.conf.json`. The private file is `.forma-signing/updater.key`. It is never included in an installer or release asset. Back up the private key securely and use it for every future update. Do not commit or upload the private key as a release attachment.

`npm run updater:setup` refuses to generate a replacement if this project already has a public key configured. Cloning the repository does not give another builder the private key. Restore it from your backup or provide `TAURI_SIGNING_PRIVATE_KEY` in the build environment. `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` is optional; the initially generated local key has no password.

Updater signatures are separate from Windows Authenticode publisher signing. These builds still have no Windows publisher certificate.

## Publish a version manually

1. Set the same new version in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`. Cargo updates its lockfile during the next build. Use a version newer than the installed release.
2. Run `npm run desktop:build`, or `scripts/native.ps1 build` with the local toolchain. The release wrapper loads the existing local signing key when environment credentials are absent.
3. Verify the resulting installer:

   ```powershell
   scripts/native.ps1 verify-update -Installer .tools/native-target/release/bundle/nsis/Forma_0.3.0_x64-setup.exe
   ```

4. Create release metadata beside it:

   ```powershell
   node scripts/create-update-manifest.mjs .tools/native-target/release/bundle/nsis
   ```

5. Create a stable GitHub release tagged `v0.3.0` (or your new version). Attach the matching installer `.exe`, `.exe.sig`, `.exe.sha256`, and **`latest.json`**. Set the release as latest. Pre-releases and drafts are not selected by GitHub's `/releases/latest/` endpoint.

The manifest contains the signature's contents, not a URL to the signature file. Its installer URL points to that exact version tag. A release without `latest.json` is not available through the in-app updater. If the feed is unavailable, Forma shows an actionable error and continues converting locally.

## GitHub Actions

Add the private key's contents to the repository Actions secret **`TAURI_SIGNING_PRIVATE_KEY`**. Set **`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`** only if you later use an encrypted private key. Keep these values in GitHub Secrets, never workflow YAML or logs.

Run **Build signed Windows update** manually. By default it extracts conversion engines from the checksum-pinned 0.1.0 installer already published in this repository, then stages the verified website download engines from `scripts/download-engines.json`. Optional input fields accept a vetted replacement engine ZIP and its SHA-256. The workflow builds and verifies the signed installer, generates `latest.json`, and uploads an Actions artifact containing the four release assets. It does not publish a GitHub release automatically.

Upload that artifact's files to the matching stable release as described above. Updating engines requires updating their manifest, notices, and provenance too.
