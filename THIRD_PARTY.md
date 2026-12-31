# Third-party components

The application uses dependencies recorded in `package-lock.json` and `src-tauri/Cargo.lock`. Preserve the applicable upstream licenses and notices when distributing builds.

External conversion engines are not downloaded by the installed application. Release builders supply the portable engine bundle and record its exact contents in `engines/manifest.json`.

| Component           | Role                                    | Upstream                                   |
| ------------------- | --------------------------------------- | ------------------------------------------ |
| Tauri               | Desktop runtime                         | https://github.com/tauri-apps/tauri        |
| FFmpeg / ffprobe    | Video/audio and inspection              | https://ffmpeg.org/legal.html              |
| ImageMagick         | Raster images and optional RAW decoding | https://imagemagick.org/script/license.php |
| resvg               | Built-in SVG rasterization              | https://github.com/linebender/resvg        |
| VTracer             | Built-in raster-to-vector tracing       | https://github.com/visioncortex/vtracer    |
| ExifTool (optional) | Metadata                                | https://exiftool.org/                      |
| yt-dlp              | Public website media downloads          | https://github.com/yt-dlp/yt-dlp           |
| Deno                | Website download JavaScript runtime     | https://github.com/denoland/deno           |
| scraper             | Shared-image HTML metadata parsing      | https://github.com/causal-agent/scraper    |
| React               | UI                                      | https://github.com/facebook/react          |
| Radix UI            | Accessible dialogs                      | https://github.com/radix-ui/primitives     |
| Lucide              | Icons                                   | https://lucide.dev/license                 |

FFmpeg's license depends on its build flags and linked libraries. For example, Gyan's Windows builds are GPL builds. Running an executable as a separate process does not remove that executable's redistribution obligations. Keep the binary distribution's notices, build configuration, exact version/source references, and any required corresponding source/source offer. ImageMagick delegates have their own licenses. Codec patent requirements, when applicable, are separate from source-code licenses.

Do not treat this file as a replacement for upstream license texts. Include those actual texts and build provenance under `src-tauri/engines/licenses/` in the release bundle.
