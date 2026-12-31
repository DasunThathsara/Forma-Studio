# Media downloads

Forma 0.3.0 adds **Downloads** to the sidebar. Downloading needs internet access; conversions continue to run locally and work offline.

1. Paste an HTTP or HTTPS link and select **Check link**.
2. For a picture post, select **Image from page** first. Direct image links work in either mode.
3. Choose a folder and an available quality, then select **Download file**.
4. Track progress in Downloads. Up to two transfers run at once; the rest wait in the download queue. You can leave this page while downloading.
5. Select **Send to converter** on a completed file to choose an output format and convert it. **Show in folder** reveals the saved file.

## Supported links

- Direct video, audio, and image files returned over HTTP/HTTPS, with a recognized media type or media extension.
- Public video/audio pages supported by the bundled [yt-dlp engine](https://github.com/yt-dlp/yt-dlp#readme), including supported YouTube, Facebook, Instagram, and Pinterest video posts. Availability depends on the individual post, region, website restrictions, and the engine version.
- Shared images exposed in a page's Open Graph or Twitter image metadata, including supported public picture posts. This retrieves the shared image exposed by the page, which can be a preview rather than the full-resolution original. Use a direct image link when the original resolution matters.

Quality choices reflect formats reported by the website. Video downloads retain their original codecs; separate video/audio streams are combined into MKV when necessary. Use the converter for MP4, MP3, or other output formats. Audio-only links keep the available audio format. Image links keep their original file.

The app handles one video or shared image per link. Profiles, playlists, galleries, live/upcoming streams, private posts, sign-in-only links, and DRM-protected media are not supported. No browser cookies, passwords, or sessions are imported. A website may block automated access even for a public post; the app reports this without pretending the download succeeded.

## Files, history, and cancellation

Downloads are streamed to a temporary directory inside the selected folder, inspected locally, then published without overwriting existing files. Duplicate names receive `(1)`, `(2)`, etc. Names are sanitized for Windows. Each download is limited to 100 GB and 24 hours. Requests have connection/read timeouts; website inspections also have an overall timeout.

Cancel stops the request or supervised engine process tree and removes partial files during normal shutdown. Retry starts a fresh transfer. If the app or computer terminates unexpectedly, active records become **Interrupted** on the next launch and require a retry. A forced shutdown may leave a `.forma-download-*` temporary directory in the destination; completed files are not affected. Queued downloads resume when Forma starts. Removing a history entry preserves the saved file.

Download records and source links are stored locally in the existing SQLite database. The selected destination is remembered on this device. Links are sent only to the relevant websites and their media servers. Signed URL parameters are not included in displayed engine diagnostics. No proxy service or media upload is used. App update installation waits for active media downloads to finish or be cancelled.

## Building and maintaining website support

Windows installers include yt-dlp and Deno, alongside FFmpeg/ffprobe. Users do not need Python, Node.js, or a separate downloader installation. Official executable distributions include the components required by yt-dlp; remote component installation and user yt-dlp configuration/plugins are disabled.

Run the following after staging the conversion engines:

```powershell
npm run engines:downloads
npm run engines:check
```

`scripts/download-engines.json` pins upstream versions, archive URLs, and published SHA-256 digests. The staging script verifies each archive, installs the executables and licenses, records provenance, and refreshes the engine manifest. GitHub Actions runs the same step before building a release. Engine binaries remain ignored by Git and are included as installer resources.

To accommodate website changes, update the pinned versions/digests from the official upstream releases, stage and test the engines, then ship a new signed Forma release. yt-dlp does not update itself inside an installed Forma package. Developers can override yt-dlp and Deno paths in **Settings → Conversion engines**.

Automated download tests use only locally served fixtures and generated media. They do not fetch third-party music or video recordings.
