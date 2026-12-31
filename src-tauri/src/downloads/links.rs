use super::{process, LinkPreview, PreviewEntry, Quality, Source};
use crate::{db, engines, model::Engine};
use reqwest::{Client, Response};
use scraper::{Html, Selector};
use serde_json::Value;
use std::time::{Duration, Instant};
use url::Url;

pub(super) fn validate_url(input: &str) -> Result<Url, String> {
    let input = input.trim();
    if input.len() > 8192 {
        return Err("This link is too long.".into());
    }
    let mut url =
        Url::parse(input).map_err(|_| "Paste a complete http:// or https:// link.".to_string())?;
    if !["https", "http"].contains(&url.scheme())
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Use an HTTP or HTTPS link without embedded login credentials.".into());
    }
    url.set_fragment(None);
    Ok(url)
}
pub(super) fn client() -> Result<Client, String> {
    // reqwest's no-provider build shares the existing updater's TLS dependency.
    // Install its established provider once; concurrent clients reuse it.
    #[allow(deprecated)] // Match the updater's existing ring provider and dependency set.
    let _ = rustls::crypto::ring::default_provider().install_default();
    Client::builder()
        .user_agent("Mozilla/5.0 (compatible; FormaStudio/0.3)")
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(45))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 8 || validate_url(attempt.url().as_str()).is_err() {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(db::err)
}
pub(super) fn request_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "The server stopped responding. Try again.".into()
    } else if error.is_status() {
        format!(
            "The server returned HTTP {}. The link may have expired or require sign-in.",
            error.status().map(|s| s.as_u16()).unwrap_or(0)
        )
    } else {
        "Could not reach this link. Check your connection and try again.".into()
    }
}
pub(super) async fn response(client: &Client, url: &str) -> Result<Response, String> {
    client
        .get(validate_url(url)?)
        .send()
        .await
        .map_err(request_error)?
        .error_for_status()
        .map_err(request_error)
}

// Accept media MIME types or a known extension with a generic binary MIME type.
// An HTML error/login page is never classified as a media file from its filename.
pub(super) fn media_type(mime: &str, url: &Url) -> Option<(String, String)> {
    let mime = mime.split(';').next().unwrap_or("").trim().to_lowercase();
    let ext = url.path().rsplit('.').next().unwrap_or("").to_lowercase();
    let known = match ext.as_str() {
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "avif" | "heic" | "heif" | "tif" | "tiff"
        | "bmp" | "ico" | "svg" | "jxl" => Some("image"),
        "mp4" | "mkv" | "webm" | "mov" | "avi" | "mpeg" | "mpg" | "m4v" | "flv" | "3gp" | "wmv"
        | "ts" => Some("video"),
        "mp3" | "m4a" | "aac" | "wav" | "flac" | "ogg" | "opus" | "aif" | "aiff" | "wma" => {
            Some("audio")
        }
        _ => None,
    };
    let fallback = match mime.as_str() {
        "image/jpeg" => Some(("image", "jpg")),
        "image/png" => Some(("image", "png")),
        "image/webp" => Some(("image", "webp")),
        "image/gif" => Some(("image", "gif")),
        "image/avif" => Some(("image", "avif")),
        "image/svg+xml" => Some(("image", "svg")),
        "image/tiff" => Some(("image", "tiff")),
        "image/bmp" => Some(("image", "bmp")),
        "image/heic" | "image/heif" => Some(("image", "heic")),
        "image/jxl" => Some(("image", "jxl")),
        "image/x-icon" | "image/vnd.microsoft.icon" => Some(("image", "ico")),
        "video/mp4" => Some(("video", "mp4")),
        "video/webm" => Some(("video", "webm")),
        "video/quicktime" => Some(("video", "mov")),
        "video/x-matroska" => Some(("video", "mkv")),
        "video/mpeg" => Some(("video", "mpeg")),
        "video/x-msvideo" => Some(("video", "avi")),
        "video/mp2t" => Some(("video", "ts")),
        "audio/mpeg" => Some(("audio", "mp3")),
        "audio/mp4" | "audio/x-m4a" => Some(("audio", "m4a")),
        "audio/aac" => Some(("audio", "aac")),
        "audio/wav" | "audio/x-wav" => Some(("audio", "wav")),
        "audio/flac" | "audio/x-flac" => Some(("audio", "flac")),
        "audio/ogg" => Some(("audio", "ogg")),
        "audio/opus" => Some(("audio", "opus")),
        _ => None,
    };
    if let Some((kind, extension)) = fallback {
        return Some((
            kind.into(),
            if known == Some(kind) {
                ext
            } else {
                extension.into()
            },
        ));
    }
    if ["", "application/octet-stream", "binary/octet-stream"].contains(&mime.as_str()) {
        return known.map(|kind| (kind.into(), ext));
    }
    None
}
pub(super) fn mime(response: &Response) -> &str {
    response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
}
fn direct_entry(
    original: &Url,
    response: &Response,
    kind: String,
    extension: String,
    title: Option<String>,
) -> PreviewEntry {
    let name = original
        .path_segments()
        .and_then(|mut p| p.next_back())
        .filter(|s| !s.is_empty())
        .unwrap_or("Downloaded media");
    let title = title.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| {
        name.rsplit_once('.')
            .map(|(s, _)| s)
            .unwrap_or(name)
            .to_string()
    });
    PreviewEntry {
        info: LinkPreview {
            id: uuid::Uuid::new_v4().to_string(),
            url: original.to_string(),
            title: title.chars().take(200).collect(),
            site: original.host_str().unwrap_or("Direct link").into(),
            kind,
            duration: None,
            size: response.content_length(),
            qualities: vec![Quality {
                id: "original".into(),
                label: "Original file".into(),
            }],
        },
        source: Source::Direct {
            url: response.url().to_string(),
            extension,
        },
        expires: Instant::now() + Duration::from_secs(1800),
    }
}
fn page_image(html: &str, base: &Url) -> Result<(String, Option<String>), String> {
    let document = Html::parse_document(html);
    let selector = Selector::parse("meta").expect("constant selector");
    let mut image = None;
    let mut title = None;
    for meta in document.select(&selector) {
        let key = meta
            .value()
            .attr("property")
            .or_else(|| meta.value().attr("name"))
            .unwrap_or("")
            .to_lowercase();
        let content = meta.value().attr("content").unwrap_or("");
        if [
            "og:image",
            "og:image:secure_url",
            "twitter:image",
            "twitter:image:src",
        ]
        .contains(&key.as_str())
            && image.is_none()
        {
            image = base
                .join(content)
                .ok()
                .filter(|u| validate_url(u.as_str()).is_ok())
                .map(|u| u.to_string());
        }
        if key == "og:title" {
            title = Some(content.chars().take(200).collect());
        }
    }
    image.map(|image| (image, title)).ok_or_else(|| "This page does not expose a downloadable shared image. Use a direct image link instead.".into())
}

pub(super) async fn inspect(
    input: &str,
    mode: &str,
    available: &[Engine],
) -> Result<PreviewEntry, String> {
    let url = validate_url(input)?;
    let http = client()?;
    let first = response(&http, url.as_str()).await;
    if let Ok(mut initial) = first {
        if let Some((kind, extension)) = media_type(mime(&initial), initial.url()) {
            return Ok(direct_entry(&url, &initial, kind, extension, None));
        }
        if mode == "image" {
            let mut html = Vec::new();
            while let Some(chunk) = initial.chunk().await.map_err(request_error)? {
                if html.len() + chunk.len() > 2 * 1024 * 1024 {
                    return Err(
                        "This page is too large to inspect. Use a direct image link.".into(),
                    );
                }
                html.extend_from_slice(&chunk);
            }
            let (image, title) = page_image(&String::from_utf8_lossy(&html), initial.url())?;
            let image_response = response(&http, &image).await?;
            let (kind, ext) = media_type(mime(&image_response), image_response.url())
                .filter(|(kind, _)| kind == "image")
                .ok_or("The shared image link did not return an image.")?;
            return Ok(direct_entry(&url, &image_response, kind, ext, title));
        }
    } else if mode == "image" {
        return Err(first.err().unwrap_or_default());
    }
    let path = engines::engine_path(available, "yt-dlp").map_err(|_| "Website downloads need the bundled yt-dlp engine. Check Settings → Conversion engines. Direct media links work without it.".to_string())?;
    let mut command = process::website_command(&path, available)?;
    command.args(["--dump-single-json", "--skip-download", "--", url.as_str()]);
    let output = process::capture(command).await?;
    let data: Value = serde_json::from_slice(&output)
        .map_err(|_| "The website returned invalid media information.".to_string())?;
    website_entry(&url, &data)
}
pub(super) fn website_entry(url: &Url, data: &Value) -> Result<PreviewEntry, String> {
    // Generic HTML5 pages can wrap a single video in a playlist-shaped result.
    // Unwrap only that specific shape; profiles and real multi-item results stay unsupported.
    if data["extractor_key"] == "Generic" || data["extractor"] == "generic" {
        if let Some(entries) = data["entries"]
            .as_array()
            .filter(|entries| entries.len() == 1)
        {
            return website_entry(url, &entries[0]);
        }
    }
    if data["entries"].is_array() || data["_type"] == "playlist" {
        return Err("Use a link to one video or post, rather than a playlist or profile.".into());
    }
    if data["is_live"].as_bool() == Some(true)
        || ["is_live", "is_upcoming", "post_live"]
            .contains(&data["live_status"].as_str().unwrap_or(""))
    {
        return Err("Live and upcoming streams are not supported. Use a finished video.".into());
    }
    if data["has_drm"].as_bool() == Some(true) {
        return Err("This media is protected and cannot be downloaded.".into());
    }
    let formats = data["formats"].as_array().cloned().unwrap_or_default();
    let usable = formats
        .iter()
        .filter(|f| f["has_drm"].as_bool() != Some(true) && f["url"].as_str().is_some())
        .collect::<Vec<_>>();
    if usable.is_empty() {
        return Err("No publicly downloadable formats were found for this link.".into());
    }
    let is_video = |format: &&Value| match format["vcodec"].as_str() {
        Some(codec) => codec != "none",
        None => [
            "mp4", "webm", "mkv", "mov", "avi", "mpeg", "mpg", "m4v", "flv", "3gp", "ts",
        ]
        .contains(&format["ext"].as_str().unwrap_or("")),
    };
    let video = usable.iter().any(is_video);
    let mut heights = usable
        .iter()
        .filter(|f| is_video(f))
        .filter_map(|f| f["height"].as_u64())
        .filter(|h| *h > 0 && *h <= 8640)
        .collect::<Vec<_>>();
    heights.sort_unstable();
    heights.dedup();
    heights.reverse();
    let mut qualities = vec![Quality {
        id: "best".into(),
        label: if video {
            "Best available"
        } else {
            "Best audio"
        }
        .into(),
    }];
    if video {
        qualities.extend(heights.into_iter().take(16).map(|h| Quality {
            id: format!("{h}p"),
            label: format!("Up to {h}p"),
        }));
    }
    Ok(PreviewEntry {
        info: LinkPreview {
            id: uuid::Uuid::new_v4().to_string(),
            url: url.to_string(),
            title: data["title"]
                .as_str()
                .unwrap_or("Untitled media")
                .chars()
                .take(200)
                .collect(),
            site: data["extractor_key"]
                .as_str()
                .unwrap_or_else(|| url.host_str().unwrap_or("Website"))
                .chars()
                .take(80)
                .collect(),
            kind: if video { "video" } else { "audio" }.into(),
            duration: data["duration"]
                .as_f64()
                .filter(|d| d.is_finite() && *d >= 0.0),
            size: data["filesize"]
                .as_u64()
                .or_else(|| data["filesize_approx"].as_u64()),
            qualities,
        },
        source: Source::Website {
            url: url.to_string(),
        },
        expires: Instant::now() + Duration::from_secs(1800),
    })
}
