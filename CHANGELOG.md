# Changelog

## 0.3.0

- Add a Downloads page for direct video, audio, and image links and supported public video pages.
- Inspect links before downloading and choose an available video quality.
- Retrieve shared images from supported picture pages with the Image from page option.
- Queue downloads with progress, speed, cancellation, retries, and persistent history.
- Save files without overwriting existing downloads and send completed files to the converter.
- Bundle verified yt-dlp and Deno engines; no separate runtime installation is required.
- Wait for active media downloads before installing app updates.

Downloads require internet. Media conversion continues to work offline. Website and post availability varies; private posts, playlists, live streams, and protected media are unavailable.

## 0.2.0

- Check for app updates automatically at startup or manually in Settings → Updates.
- Download updates with progress and cancellation, then choose when to install and restart.
- Verify installer signatures and the signed release version before installation.
- Keep active conversions and watched-folder imports safe during updates.
- Preserve existing settings, presets, waiting jobs, and conversion history.
- Build signed installers, checksums, and a GitHub-compatible update feed together.

Users of 0.1.0 must install the 0.2.0 setup file once to gain the updater. Local conversion remains available offline.

## 0.1.0

- Initial Windows x64 release with offline video, audio, and image conversion, batch queues, presets, history, and watched folders.
