use crate::{db, engines, model::Engine};
use std::{process::Stdio, time::Duration};
use tokio::{
    io::AsyncReadExt,
    process::{Child, Command},
};

pub(super) fn website_command(path: &str, available: &[Engine]) -> Result<Command, String> {
    let mut command = engines::command(path);
    command.args([
        "--ignore-config",
        "--no-plugin-dirs",
        "--no-remote-components",
        "--no-js-runtimes",
        "--no-cache-dir",
        "--no-playlist",
        "--playlist-items",
        "1",
        "--no-warnings",
        "--no-color",
        "--socket-timeout",
        "20",
        "--retries",
        "2",
        "--extractor-retries",
        "1",
    ]);
    if let Ok(deno) = engines::engine_path(available, "deno") {
        command.args(["--js-runtimes", &format!("deno:{deno}")]);
    }
    if let Ok(ffmpeg) = engines::engine_path(available, "ffmpeg") {
        command.args(["--ffmpeg-location", &ffmpeg]);
    }
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    Ok(command)
}

// A Windows job closes the entire engine process tree on cancellation, timeout,
// or app exit, including FFmpeg and the optional JavaScript runtime.
pub(super) struct ProcessTree {
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
}
impl ProcessTree {
    pub fn attach(child: &Child) -> Result<Self, String> {
        #[cfg(windows)]
        {
            use std::os::windows::io::{AsRawHandle, FromRawHandle};
            use windows_sys::Win32::System::JobObjects::*;
            let raw = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
            if raw.is_null() {
                return Err("Could not supervise the download engine.".into());
            }
            let job = unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(raw) };
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let process = child
                .raw_handle()
                .ok_or("The download engine exited unexpectedly.")?;
            if unsafe {
                SetInformationJobObject(
                    job.as_raw_handle(),
                    JobObjectExtendedLimitInformation,
                    &limits as *const _ as *const _,
                    std::mem::size_of_val(&limits) as u32,
                )
            } == 0
                || unsafe { AssignProcessToJobObject(job.as_raw_handle(), process) } == 0
            {
                return Err("Could not supervise the download engine process tree.".into());
            }
            Ok(Self { _job: job })
        }
        #[cfg(not(windows))]
        {
            let _ = child;
            Ok(Self {})
        }
    }
}
pub(super) fn website_error(text: &str) -> String {
    let text = text.to_lowercase();
    if text.contains("unsupported url") || text.contains("no video") {
        "This link is not supported as video/audio. For a picture post, choose Image from page, or use a direct media link.".into()
    } else if text.contains("sign in")
        || text.contains("login")
        || text.contains("private")
        || text.contains("403")
        || text.contains("cookies")
        || text.contains("bot")
    {
        "This website requires sign-in or blocked the request. Use a public direct media link; browser sessions are not imported.".into()
    } else if text.contains("drm") || text.contains("protected") {
        "This media is protected and cannot be downloaded.".into()
    } else if text.contains("format") && text.contains("available") {
        "That quality is no longer available. Check the link again and choose another quality."
            .into()
    } else {
        "The website download failed. Check your connection and link, then retry. Website changes may require a newer Forma release.".into()
    }
}
pub(super) async fn bounded(
    mut reader: impl tokio::io::AsyncRead + Unpin,
    limit: u64,
) -> Result<Vec<u8>, String> {
    let mut data = Vec::new();
    (&mut reader)
        .take(limit + 1)
        .read_to_end(&mut data)
        .await
        .map_err(db::err)?;
    if data.len() as u64 > limit {
        return Err("The website response exceeded the size limit.".into());
    }
    Ok(data)
}
pub(super) async fn capture(mut command: Command) -> Result<Vec<u8>, String> {
    let mut child = command
        .spawn()
        .map_err(|_| "Could not start yt-dlp. Check the bundled engines.".to_string())?;
    let _tree = ProcessTree::attach(&child)?;
    let stdout = child
        .stdout
        .take()
        .ok_or("No media information was returned.")?;
    let stderr = child.stderr.take().ok_or("Could not read engine output.")?;
    let result = tokio::time::timeout(Duration::from_secs(75), async {
        let (output, errors, status) = tokio::try_join!(
            bounded(stdout, 16 * 1024 * 1024),
            bounded(stderr, 128 * 1024),
            async { child.wait().await.map_err(db::err) }
        )?;
        if !status.success() {
            return Err(website_error(&String::from_utf8_lossy(&errors)));
        }
        Ok(output)
    })
    .await
    .map_err(|_| "The website check timed out. Try again.".to_string())?;
    result
}
