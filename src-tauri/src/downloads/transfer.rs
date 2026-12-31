use super::{links, process, publish, Record, Source};
use crate::{db, engines, queue::AppState};
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncWriteExt, BufReader};
use tokio_util::sync::CancellationToken;

pub(super) fn safe_stem(title: &str) -> String {
    let name: String = title
        .chars()
        .filter(|c| c.is_alphanumeric() || [' ', '-', '_', '.'].contains(c))
        .take(100)
        .collect();
    let name = name.trim_matches([' ', '.']);
    let base = name.split('.').next().unwrap_or("").to_uppercase();
    if name.is_empty() {
        "Downloaded media".into()
    } else if [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ]
    .contains(&base.as_str())
    {
        format!("_{name}")
    } else {
        name.into()
    }
}
pub(super) fn commit_file(
    source: PathBuf,
    dir: &Path,
    title: &str,
    extension: &str,
) -> Result<PathBuf, String> {
    let media_extension = engines::is_image_extension(extension)
        || [
            "mp4", "mkv", "webm", "mov", "avi", "mpeg", "mpg", "m4v", "flv", "3gp", "wmv", "ts",
            "m2ts", "m2v", "vob", "ogv", "mp3", "m4a", "aac", "wav", "flac", "ogg", "opus", "aif",
            "aiff", "wma", "ac3", "mka", "weba", "ape", "alac", "amr", "asf", "mp2", "mpa", "mpe",
            "f4v",
        ]
        .contains(&extension);
    if extension.is_empty()
        || extension.len() > 12
        || !extension.chars().all(|c| c.is_ascii_alphanumeric())
        || !media_extension
    {
        return Err("The downloaded file has an unsupported extension.".into());
    }
    let stem = safe_stem(title);
    let mut temporary = tempfile::TempPath::try_from_path(source).map_err(db::err)?;
    for n in 0..10_000 {
        let filename = if n == 0 {
            format!("{stem}.{extension}")
        } else {
            format!("{stem} ({n}).{extension}")
        };
        let candidate = dir.join(filename);
        match temporary.persist_noclobber(&candidate) {
            Ok(()) => return Ok(candidate),
            Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                temporary = error.path
            }
            Err(error) => {
                return Err(format!(
                    "Could not save the downloaded file: {}",
                    error.error
                ))
            }
        }
    }
    Err("Too many files with the same name. Choose another download folder.".into())
}
pub(super) fn selector(quality: &str, kind: &str) -> Result<String, String> {
    if kind == "audio" && quality == "best" {
        return Ok("bestaudio/best".into());
    }
    if quality == "best" {
        return Ok("bv*+ba/b".into());
    }
    let height = quality
        .strip_suffix('p')
        .and_then(|h| h.parse::<u32>().ok())
        .filter(|h| *h > 0 && *h <= 8640)
        .ok_or("Invalid download quality.")?;
    Ok(format!("bv*[height<={height}]+ba/b[height<={height}]"))
}

pub(super) async fn execute(
    app: &AppHandle,
    state: &AppState,
    record: &mut Record,
    token: &CancellationToken,
) -> Result<String, String> {
    let dir = tokio::fs::canonicalize(&record.job.output_dir)
        .await
        .map_err(|_| "The download folder is no longer available.".to_string())?;
    let temporary = tempfile::Builder::new()
        .prefix(".forma-download-")
        .tempdir_in(&dir)
        .map_err(|_| {
            "Cannot create a temporary download. Check folder permissions and free space."
                .to_string()
        })?;
    let work = async {
        let result = match record.source.clone() {
            Source::Direct { url, extension } => {
                let path = temporary.path().join(format!("media.{extension}"));
                direct(app, state, record, &url, &path).await?;
                (path, extension)
            }
            Source::Website { url } => {
                website(app, state, record, &url, temporary.path(), token).await?
            }
        };
        if token.is_cancelled() {
            return Err("Download cancelled.".into());
        }
        record.job.status = "finalizing".into();
        publish(app, state, record).await?;
        // Local validation rejects disguised HTML/error pages and invalid media.
        let available = state.engines.read().await.clone();
        engines::inspect(&result.0.to_string_lossy(), &available, &state.policy)
            .await
            .map_err(|_| {
                "The server returned an invalid or unsupported media file. No file was saved."
                    .to_string()
            })?;
        let _guard = state.mutation.lock().await;
        if token.is_cancelled() {
            return Err("Download cancelled.".into());
        }
        let path = commit_file(result.0, &dir, &record.job.title, &result.1)?;
        Ok(path.to_string_lossy().into_owned())
    };
    // Dropping this future closes the direct request and its temporary files.
    // Website subprocesses additionally have kill_on_drop and a process-tree job.
    let outcome = tokio::select! {
        biased;
        _ = token.cancelled() => Err("Download cancelled.".into()),
        result = tokio::time::timeout(Duration::from_secs(24 * 3600), work) => result.unwrap_or_else(|_| Err("The download exceeded the 24-hour limit.".to_string())),
    };
    // The work future (and its supervised engine tree) has been dropped before
    // cleanup. Windows may need a moment to release terminated process handles.
    for _ in 0..20 {
        match tokio::fs::remove_dir_all(temporary.path()).await {
            Ok(()) => break,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
            Err(_) => tokio::time::sleep(Duration::from_millis(50)).await,
        }
    }
    outcome
}
async fn direct(
    app: &AppHandle,
    state: &AppState,
    record: &mut Record,
    url: &str,
    path: &Path,
) -> Result<(), String> {
    let http = links::client()?;
    let mut response = links::response(&http, url).await?;
    let (kind, _) = links::media_type(links::mime(&response), response.url())
        .ok_or("This link no longer returns a media file. Check the link again.")?;
    if kind != record.job.kind {
        return Err("The media type changed. Check this link again.".into());
    }
    record.job.total = response.content_length();
    let mut file = tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .await
        .map_err(db::err)?;
    let started = Instant::now();
    let mut last_emit = Instant::now();
    while let Some(chunk) = response.chunk().await.map_err(links::request_error)? {
        file.write_all(&chunk)
            .await
            .map_err(|_| "Could not write the download. Check free disk space.".to_string())?;
        record.job.received = record.job.received.saturating_add(chunk.len() as u64);
        if record.job.received > 100 * 1024 * 1024 * 1024 {
            return Err("This file exceeds the 100 GB download limit.".into());
        }
        record.job.progress = record
            .job
            .total
            .filter(|t| *t > 0)
            .map(|total| (record.job.received as f64 / total as f64 * 100.0).min(99.0))
            .unwrap_or(0.0);
        let speed = record.job.received as f64 / started.elapsed().as_secs_f64().max(0.001);
        record.job.speed = Some(speed);
        record.job.eta = record
            .job
            .total
            .map(|total| total.saturating_sub(record.job.received) as f64 / speed.max(1.0));
        if last_emit.elapsed() >= Duration::from_millis(400) {
            publish(app, state, record).await?;
            last_emit = Instant::now();
        }
    }
    file.sync_all().await.map_err(db::err)?;
    if record.job.received == 0 {
        return Err("The server returned an empty file.".into());
    }
    if record
        .job
        .total
        .is_some_and(|total| total != record.job.received)
    {
        return Err(
            "The download ended before the complete file arrived. Retry to start again.".into(),
        );
    }
    Ok(())
}
async fn website(
    app: &AppHandle,
    state: &AppState,
    record: &mut Record,
    url: &str,
    directory: &Path,
    token: &CancellationToken,
) -> Result<(PathBuf, String), String> {
    links::validate_url(url)?;
    let available = state.engines.read().await.clone();
    let engine = engines::engine_path(&available, "yt-dlp")?;
    let mut command = process::website_command(&engine, &available)?;
    let format = selector(&record.job.quality, &record.job.kind)?;
    command.current_dir(directory).args([
        "--no-simulate",
        "--no-continue",
        "--no-overwrites",
        "--windows-filenames",
        "--restrict-filenames",
        "--no-mtime",
        "--no-write-info-json",
        "--no-write-thumbnail",
        "--abort-on-unavailable-fragments",
        "--max-filesize",
        "100G",
        "--match-filter",
        "!is_live & !has_drm",
        "--merge-output-format",
        "mkv",
        "--format",
        &format,
        "--output",
        "media.%(ext)s",
        "--newline",
        "--progress",
        "--progress-delta",
        "0.4",
        "--progress-template",
        "download:FORMA_PROGRESS:%(progress)j",
        "--print",
        "after_move:FORMA_FILE:%(filepath)j",
        "--",
        url,
    ]);
    let mut child = command
        .spawn()
        .map_err(|_| "Could not start the download engine.".to_string())?;
    let _tree = process::ProcessTree::attach(&child)?;
    let stdout = child
        .stdout
        .take()
        .ok_or("Cannot read download progress.")?;
    let stderr = child.stderr.take().ok_or("Cannot read download errors.")?;
    let mut errors = tokio::spawn(process::bounded(stderr, 128 * 1024));
    let result = async {
        let mut reader = BufReader::new(stdout);
        let mut line = Vec::new();
        let mut path = None;
        let mut last_emit = Instant::now();
        loop {
            line.clear();
            // Bound each engine line independently without buffering unlimited output.
            let count = tokio::io::AsyncBufReadExt::read_until(
                &mut (&mut reader).take(64 * 1024),
                b'\n',
                &mut line,
            )
            .await
            .map_err(db::err)?;
            if count == 0 {
                break;
            }
            if line.len() >= 64 * 1024 {
                return Err("The download engine returned an oversized response.".into());
            }
            let text = String::from_utf8_lossy(&line);
            if let Some(raw) = text.trim().strip_prefix("FORMA_PROGRESS:") {
                if let Ok(progress) = serde_json::from_str::<Value>(raw) {
                    record.job.received = progress["downloaded_bytes"].as_u64().unwrap_or(0);
                    record.job.total = progress["total_bytes"]
                        .as_u64()
                        .or_else(|| progress["total_bytes_estimate"].as_u64());
                    record.job.progress = record
                        .job
                        .total
                        .filter(|t| *t > 0)
                        .map(|total| (record.job.received as f64 / total as f64 * 100.0).min(99.0))
                        .unwrap_or(0.0);
                    record.job.speed = progress["speed"].as_f64().filter(|v| v.is_finite());
                    record.job.eta = progress["eta"].as_f64().filter(|v| v.is_finite());
                    if last_emit.elapsed() >= Duration::from_millis(400) {
                        publish(app, state, record).await?;
                        last_emit = Instant::now();
                    }
                }
            }
            if let Some(raw) = text.trim().strip_prefix("FORMA_FILE:") {
                path = serde_json::from_str::<String>(raw).ok().map(PathBuf::from);
            }
        }
        let status = child.wait().await.map_err(db::err)?;
        let stderr = (&mut errors).await.map_err(db::err)??;
        if !status.success() {
            return Err(process::website_error(&String::from_utf8_lossy(&stderr)));
        }
        let path = path.ok_or(
            "The website did not provide a downloadable file. It may be protected or unavailable.",
        )?;
        let path = if path.is_absolute() {
            path
        } else {
            directory.join(path)
        };
        let path = tokio::fs::canonicalize(path).await.map_err(db::err)?;
        let root = tokio::fs::canonicalize(directory).await.map_err(db::err)?;
        if !path.starts_with(root) || !path.is_file() {
            return Err("The engine returned an invalid output location.".into());
        }
        let extension = path
            .extension()
            .and_then(|s| s.to_str())
            .ok_or("The downloaded file has no extension.")?
            .to_lowercase();
        Ok((path, extension))
    };
    let result = tokio::select! { biased; _ = token.cancelled() => Err("Download cancelled.".into()), result = result => result };
    errors.abort();
    result
}
