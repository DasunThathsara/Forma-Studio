# Forma Studio

An offline desktop media converter built with Tauri 2, React, TypeScript, and Rust. Windows x64 is the first packaging target. The UI also runs in a browser for development; **browser mode previews the interface and local files, but does not perform native conversions**.

![Forma converter interface](docs/interface.png)

## What is implemented

- Video-to-video, video-to-audio, audio-to-audio, image conversion, video-to-GIF/APNG, video-frame extraction, SVG rasterization, and raster-to-SVG tracing.
- Batch file/folder import, native drag-and-drop, source previews, media inspection, and metadata inspection.
- Output presets, custom saved presets, quality controls, codec selection, resize, rotation, flipping, trim ranges, audio track selection, sample rate/channels, loudness normalization, metadata stripping, and MKV subtitle copying.
- Persistent SQLite queue, bounded concurrency, progress, speed, cancellation, priority, retries, interrupted-job recovery, and diagnostic logs.
- Conversion history, output reveal, CSV export, and history cleanup that preserves media files.
- Persistent watched folders that queue stable files while the app is open. Watches are nonrecursive, process unchanged files once, and keep outputs outside the watched folder.
- Dark/light/system themes, keyboard file import, accessible dialogs, reduced-motion support, and layouts for desktop windows of at least 1000 × 700.
- Engine discovery, explicit executable overrides, capability-based output availability, and bundled offline resources.
- Windows NSIS/MSI packaging configuration with the WebView2 **offline** installer, verification CI, and a manual installer artifact workflow.

## Install the Windows build

This workspace includes [Forma 0.1.0 for Windows x64](releases/Forma_0.1.0_x64-setup.exe) and its [SHA-256 checksum](releases/Forma_0.1.0_x64-setup.exe.sha256). Run the setup file to install. The 364 MiB package contains the conversion engines and WebView2 offline runtime; installation and built-in conversion do not require internet. This build is unsigned.

The packaged production executable was smoke-tested using its own bundled engines: all seven engines and 75 available output formats were detected, and conversion, queue controls, retries, output collisions, and source preservation passed.

## Start the interface

Requires Node.js 22+.

```powershell
npm ci
npm run dev
```

Open the address printed by Vite. Interface preview does not pretend to convert files or show fabricated jobs.

## Start the desktop app

Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/): Rust stable MSVC, Microsoft C++ build tools with a Windows SDK, and WebView2. Then:

```powershell
npm ci
npm run desktop
```

If this workspace has a project-local toolchain under `.tools`, use:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/native.ps1 dev
```

For development, configure FFmpeg, ffprobe, ImageMagick, and optionally ExifTool in **Settings → Conversion engines**, or place their complete portable distributions in `src-tauri/engines`. The app also searches the system PATH. resvg and VTracer are built into Rust. Camera RAW support depends on the ImageMagick build and its RAW decoder; it is not a full photographic development pipeline.

## Build an offline installer

1. Obtain vetted Windows x64 portable FFmpeg and ImageMagick distributions, with their notices and corresponding source/build information.
2. Extract them, retaining ImageMagick's DLLs, modules, and configuration files.
3. Stage the bundle:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/prepare-engines.ps1 `
  -FFmpegDirectory .tools/ffmpeg `
  -ImageMagickDirectory .tools/imagemagick
```

4. Add exact engine source/build provenance to `src-tauri/engines/licenses/SOURCES.txt`, then rerun staging to refresh the manifest if necessary.
5. Verify and build:

```powershell
npm run engines:check
npm run desktop:build
# Or, with the project-local toolchain:
powershell -ExecutionPolicy Bypass -File scripts/native.ps1 build
```

The default Windows installer is written to `src-tauri/target/release/bundle/nsis/`. MSI packaging is also configured and can be selected explicitly with Tauri's `--bundles msi` option. Project-local toolchain builds use `.tools/native-target/release/bundle/` to keep large artifacts off the workspace drive. The build machine needs internet to obtain dependencies and the WebView2 offline package. Once packaged, installation and conversion use local components. The default build is unsigned. Signing certificates and OS/architecture-specific packages are separate release inputs.

To package an already compiled release again, run `npm run desktop:bundle`, or `scripts/native.ps1 bundle` with the project-local toolchain. This avoids rebuilding the frontend and native executable.

The release workflow accepts a vetted engine bundle ZIP URL and its SHA-256, verifies it, builds the installer, and uploads an Actions artifact. It does not publish a public release automatically.

## Verify

```powershell
npm test
npm run build
npm run test:e2e
cargo test --manifest-path src-tauri/Cargo.toml
# Real-engine tests use only generated solid-color video and silence:
cargo test --manifest-path src-tauri/Cargo.toml -- --include-ignored
```

Browser tests use installed Microsoft Edge by default. Set `PLAYWRIGHT_CHANNEL=chrome` for Chrome, or install a Playwright browser and adjust the test configuration. Native tests expect engines in `src-tauri/engines`; override with `FORMA_TEST_ENGINES`.

The delivered build passed 9 Rust tests (including real-engine tests), 5 browser tests, 3 frontend unit tests, the Node engine integration suite, TypeScript checks, and source formatting checks. The installer archive also passed extraction integrity checks. Browser tests exercise interface behavior; the packaged native smoke test verifies actual IPC and conversion execution.

## Structure

```text
src/
  components/             Converter settings, queue, presets, preferences, watches
  components/ui/          Accessible Radix dialog primitive (shadcn-style)
  lib/                    Typed native bridge, format choices, validation
  store.ts                Zustand UI state
src-tauri/src/
  model.rs                IPC/domain types
  db.rs                   SQLite persistence and crash recovery
  engines.rs              Engine discovery, capabilities, inspection
  planner.rs              Validation and argument planning
  queue.rs                Dispatcher, process lifecycle, output publication
  watch.rs                Persistent folder watchers
  lib.rs                  Tauri application and native commands
src-tauri/policies/        ImageMagick resource/delegate restrictions
scripts/                  Local toolchain and offline bundle utilities
.github/workflows/        Verification and installer artifact generation
```

## Data and conversion behavior

- Settings, jobs, presets, and watches live in `forma.sqlite` in Tauri's application-data directory, outside the installation folder. No account or backend server is involved.
- Each queued job stores a settings snapshot. Changing the panel does not mutate already queued jobs.
- Converters run as child processes with argument arrays, without a shell. FFmpeg input protocols are limited to local file/pipe access. ImageMagick delegates and network/document interpreters are restricted. SVG external resource references are disabled.
- Outputs are written to temporary files in the destination, checked, and published without overwriting existing files. Collisions receive `(1)`, `(2)`, etc. Input files are preserved.
- Cancellation removes temporary output after the worker stops. Built-in SVG/vector CPU work checks cancellation after its current processing step.
- On restart, jobs previously marked running become interrupted and require an explicit retry. Waiting jobs respect the automatic-start preference. Pause stops dispatching new jobs; running jobs finish.
- Watched files must have identical size and modification time across two scans. This is a practical settling heuristic, not an operating-system guarantee that another application has finished writing.
- Job engine logs are retained in the database and capped. No telemetry, remote fonts, update checks, or media uploads are implemented.

## Practical boundaries

No application supports every conceivable input/output pairing. Forma validates known routes and discovers capabilities from the actual bundled engines. Support is directional: reading a format does not imply writing it. Availability of an encoder does not prove compatible GPU hardware/drivers are present; hardware failures are reported with engine logs.

This release handles a single image frame/page per image job. Video-frame extraction exports one PNG, JPEG, WebP, TIFF, or BMP at the trim-start timestamp. SVG export is vector tracing. Camera RAW rendering, HDR/color fidelity, animation, transparency, and metadata behavior vary by format. There is no DRM removal, generative upscaling, video editor timeline, cloud service, automatic updater, or subtitle burn-in. Image-sequence assembly and clip merging are not currently exposed. These are separate product features, not implied by output format support.

Before distributing commercially, retain and satisfy the exact bundled engines' and codecs' redistribution requirements. See [THIRD_PARTY.md](THIRD_PARTY.md).
