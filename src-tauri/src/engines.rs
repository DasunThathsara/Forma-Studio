use crate::{db::err, model::*};
use serde_json::Value;
use std::{path::Path, process::Stdio, time::Duration};
use tokio::process::Command;

pub fn command(path: &str) -> Command {
    let mut cmd = Command::new(path);
    cmd.kill_on_drop(true).stdin(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd
}
pub async fn capture(path: &str, args: &[&str]) -> Result<String, String> {
    let output = tokio::time::timeout(Duration::from_secs(30), command(path).args(args).output())
        .await
        .map_err(|_| "Engine timed out".to_string())?
        .map_err(err)?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr)
            .chars()
            .take(4000)
            .collect());
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}
pub async fn discover(settings: &Settings, resources: &Path) -> Vec<Engine> {
    let mut result = Vec::new();
    for (id, name, flag) in [
        ("ffmpeg", "FFmpeg", "-version"),
        ("ffprobe", "ffprobe", "-version"),
        ("magick", "ImageMagick", "-version"),
        ("exiftool", "ExifTool", "-ver"),
        ("yt-dlp", "yt-dlp", "--version"),
        ("deno", "Deno", "--version"),
    ] {
        let exe = format!("{}{}", id, if cfg!(windows) { ".exe" } else { "" });
        let mut candidates = Vec::new();
        if let Some(path) = settings.engine_paths.get(id).filter(|p| !p.is_empty()) {
            candidates.push(path.clone());
        }
        // A configured override is authoritative: report a broken override instead of silently changing engines.
        if candidates.is_empty() {
            candidates.push(
                resources
                    .join("engines")
                    .join(&exe)
                    .to_string_lossy()
                    .into_owned(),
            );
            #[cfg(debug_assertions)]
            candidates.push(
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("engines")
                    .join(&exe)
                    .to_string_lossy()
                    .into_owned(),
            );
            candidates.push(exe);
        }
        let mut engine = Engine {
            id: id.into(),
            name: name.into(),
            available: false,
            path: None,
            version: None,
            capabilities: vec![],
        };
        for path in candidates {
            if let Ok(version) = capture(&path, &[flag]).await {
                engine.available = true;
                engine.path = Some(path.clone());
                engine.version = version.lines().next().map(str::to_string);
                if id == "ffmpeg" {
                    if let Ok(text) = capture(&path, &["-hide_banner", "-encoders"]).await {
                        engine.capabilities.extend(text.lines().filter_map(|l| {
                            let p: Vec<_> = l.split_whitespace().collect();
                            if p.len() > 1
                                && p[0].len() == 6
                                && p[0] != "------"
                                && !p[0].contains('=')
                                && p[1] != "="
                            {
                                Some(p[1].into())
                            } else {
                                None
                            }
                        }));
                    }
                    if let Ok(text) = capture(&path, &["-hide_banner", "-muxers"]).await {
                        engine.capabilities.extend(text.lines().filter_map(|l| {
                            let p: Vec<_> = l.split_whitespace().collect();
                            if p.len() > 1 && p[0] == "E" && p[1] != "=" {
                                Some(format!("mux:{}", p[1]))
                            } else {
                                None
                            }
                        }));
                    }
                } else if id == "magick" {
                    if let Ok(text) = capture(&path, &["-list", "format"]).await {
                        engine.capabilities = magick_capabilities(&text);
                    }
                }
                break;
            }
        }
        result.push(engine);
    }
    result.push(Engine {
        id: "resvg".into(),
        name: "resvg".into(),
        available: true,
        path: None,
        version: Some("Built-in SVG renderer".into()),
        capabilities: vec!["svg".into()],
    });
    result.push(Engine {
        id: "vtracer".into(),
        name: "VTracer".into(),
        available: true,
        path: None,
        version: Some("Built-in raster-to-vector tracing".into()),
        capabilities: vec!["svg".into()],
    });
    let raw = result
        .iter()
        .find(|e| e.id == "magick")
        .is_some_and(|e| e.capabilities.contains(&"read:dng".into()));
    result.push(Engine {
        id: "libraw".into(),
        name: "Camera RAW / LibRaw".into(),
        available: raw,
        path: None,
        version: Some(
            if raw {
                "RAW decoding through the bundled ImageMagick build"
            } else {
                "Requires an ImageMagick build with RAW decoding"
            }
            .into(),
        ),
        capabilities: vec![],
    });
    result
}
pub fn engine_path(engines: &[Engine], id: &str) -> Result<String, String> {
    engines
        .iter()
        .find(|e| e.id == id && e.available)
        .and_then(|e| e.path.clone())
        .ok_or_else(|| {
            format!(
                "{} is unavailable. Configure it in Settings → Conversion engines.",
                id
            )
        })
}
fn magick_capabilities(text: &str) -> Vec<String> {
    let mut capabilities = Vec::new();
    for line in text.lines() {
        let columns: Vec<_> = line.split_whitespace().collect();
        if columns.len() < 3 {
            continue;
        }
        let mode = columns
            .iter()
            .skip(1)
            .take(2)
            .find(|c| c.len() >= 3 && c.chars().all(|ch| "rw-+".contains(ch)));
        if let Some(mode) = mode {
            let format = columns[0].trim_end_matches('*').to_lowercase();
            if mode.contains('w') {
                capabilities.push(format.clone());
            }
            if mode.contains('r') {
                capabilities.push(format!("read:{format}"));
            }
        }
    }
    capabilities
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn supports_both_imagemagick_format_list_layouts() {
        let modern = magick_capabilities("PNG* rw- Portable Network Graphics\nDNG r-- Camera RAW");
        let classic =
            magick_capabilities("PNG* PNG rw- Portable Network Graphics\nDNG DNG r-- Camera RAW");
        assert_eq!(modern, classic);
        assert!(modern.contains(&"png".into()));
        assert!(modern.contains(&"read:dng".into()));
        assert!(!modern.contains(&"dng".into()));
    }
}
pub fn muxer(format: &str) -> &str {
    match format {
        "mkv" => "matroska",
        "m4a" => "ipod",
        "m4v" => "ipod",
        "ts" => "mpegts",
        "wma" => "asf",
        "aac" => "adts",
        "jpg" => "mjpeg",
        other => other,
    }
}
pub fn required_audio(format: &str) -> Option<&str> {
    Some(match format {
        "mp3" => "libmp3lame",
        "wav" => "pcm_s16le",
        "flac" => "flac",
        "m4a" | "aac" => "aac",
        "ogg" => "libvorbis",
        "opus" => "libopus",
        "aiff" => "pcm_s16be",
        "wma" => "wmav2",
        "ac3" => "ac3",
        _ => return None,
    })
}
pub fn registry(engines: &[Engine]) -> Vec<Format> {
    let video = [
        ("mp4", "MP4", "Universal compatibility", "libx264"),
        ("mkv", "MKV", "Flexible media container", "libx264"),
        ("mov", "MOV", "QuickTime video", "libx264"),
        ("webm", "WebM", "Video for the web", "libvpx-vp9"),
        ("avi", "AVI", "Legacy compatibility", "mpeg4"),
        ("mpeg", "MPEG", "MPEG-2 video", "mpeg2video"),
        ("ts", "MPEG-TS", "Transport stream", "mpeg2video"),
        ("m4v", "M4V", "MPEG-4 video", "libx264"),
        ("flv", "FLV", "Flash video", "flv"),
        ("3gp", "3GP", "Mobile video", "mpeg4"),
        ("gif", "GIF", "Animated image", "gif"),
        ("apng", "APNG", "Animated PNG", "apng"),
    ];
    let audio = [
        ("mp3", "MP3"),
        ("wav", "WAV"),
        ("flac", "FLAC"),
        ("m4a", "M4A"),
        ("aac", "AAC"),
        ("ogg", "OGG"),
        ("opus", "Opus"),
        ("aiff", "AIFF"),
        ("wma", "WMA"),
        ("ac3", "AC3"),
    ];
    let images = [
        ("png", "PNG"),
        ("jpg", "JPEG"),
        ("webp", "WebP"),
        ("avif", "AVIF"),
        ("heic", "HEIC"),
        ("tiff", "TIFF"),
        ("bmp", "BMP"),
        ("ico", "ICO"),
        ("jxl", "JPEG XL"),
        ("jp2", "JPEG 2000"),
        ("tga", "TGA"),
        ("exr", "OpenEXR"),
        ("pdf", "PDF"),
    ];
    let mut result = Vec::new();
    let ff = engines.iter().find(|e| e.id == "ffmpeg");
    for (id, label, desc, encoder) in video {
        let m = if id == "mkv" { "matroska" } else { muxer(id) };
        let available = ff.is_some_and(|e| {
            e.available
                && e.capabilities.contains(&encoder.into())
                && e.capabilities.contains(&format!("mux:{m}"))
        });
        result.push(Format {
            id: id.into(),
            label: label.into(),
            kind: "video".into(),
            description: desc.into(),
            engine: "ffmpeg".into(),
            available,
            reason: if available {
                None
            } else {
                Some(format!("Requires FFmpeg with {encoder} and {m} support"))
            },
        });
    }
    for (id, label) in audio {
        let encoder = required_audio(id).unwrap();
        let available = ff.is_some_and(|e| {
            e.available
                && e.capabilities.contains(&encoder.into())
                && e.capabilities.contains(&format!("mux:{}", muxer(id)))
        });
        result.push(Format {
            id: id.into(),
            label: label.into(),
            kind: "audio".into(),
            description: "Audio conversion".into(),
            engine: "ffmpeg".into(),
            available,
            reason: if available {
                None
            } else {
                Some(format!("Requires FFmpeg with {encoder} support"))
            },
        });
    }
    let magick = engines.iter().find(|e| e.id == "magick");
    for (id, label) in images {
        let coder = match id {
            "jpg" => "jpeg",
            "tiff" => "tiff",
            other => other,
        };
        let available =
            magick.is_some_and(|e| e.available && e.capabilities.contains(&coder.into()));
        result.push(Format {
            id: id.into(),
            label: label.into(),
            kind: "image".into(),
            description: "Image conversion".into(),
            engine: "magick".into(),
            available,
            reason: if available {
                None
            } else {
                Some(format!("Requires ImageMagick with {coder} write support"))
            },
        });
    }
    // Extend the curated core with writable, file-based image coders. Exclude
    // pseudo-images, streams, executable/document interpreters, and network coders.
    let extra_images = [
        "dds", "dib", "dpx", "farbfeld", "fits", "hdr", "hrz", "j2c", "j2k", "jng", "jpm", "jpt",
        "jxl", "miff", "mng", "otb", "palm", "pam", "pbm", "pcd", "pcds", "pct", "pcx", "pdb",
        "pfm", "pgm", "pgx", "pict", "pjpeg", "pnm", "ppm", "psb", "psd", "qoi", "ras", "sgi",
        "sun", "tga", "tim", "vicar", "viff", "wbmp", "xbm", "xpm", "xwd",
    ];
    if let Some(engine) = magick.filter(|e| e.available) {
        for id in extra_images {
            if engine.capabilities.contains(&id.into()) && !result.iter().any(|f| f.id == id) {
                result.push(Format {
                    id: id.into(),
                    label: id.to_uppercase(),
                    kind: "image".into(),
                    description: "Extended image format".into(),
                    engine: "magick".into(),
                    available: true,
                    reason: None,
                });
            }
        }
    }
    let available = engines.iter().any(|e| e.id == "vtracer" && e.available)
        && magick.is_some_and(|e| e.available);
    result.push(Format {
        id: "svg".into(),
        label: "SVG".into(),
        kind: "image".into(),
        description: "Raster to vector tracing".into(),
        engine: "vtracer".into(),
        available,
        reason: if available {
            None
        } else {
            Some("Requires VTracer and ImageMagick".into())
        },
    });
    result
}
pub fn is_image_extension(ext: &str) -> bool {
    [
        "jpg", "jpeg", "png", "webp", "gif", "avif", "heic", "heif", "tif", "tiff", "bmp", "ico",
        "jxl", "jp2", "tga", "exr", "svg", "dng", "cr2", "cr3", "nef", "arw", "raf", "orf", "rw2",
        "pef", "3fr", "ari", "bay", "cap", "crw", "cs1", "dc2", "dcr", "drf", "eip", "erf", "fff",
        "gpr", "iiq", "k25", "kdc", "mdc", "mef", "mos", "mrw", "nrw", "obm", "ptx", "pxn", "r3d",
        "raw", "rwl", "rwz", "sr2", "srf", "srw", "sti", "x3f", "ppm", "pgm", "pnm", "psd", "dds",
        "dib", "dpx", "farbfeld", "fits", "hdr", "hrz", "j2c", "j2k", "jng", "jpm", "jpt", "miff",
        "mng", "otb", "palm", "pam", "pbm", "pcd", "pcds", "pct", "pcx", "pdb", "pfm", "pgx",
        "pict", "pjpeg", "psb", "qoi", "ras", "sgi", "sun", "tim", "vicar", "viff", "wbmp", "xbm",
        "xpm", "xwd",
    ]
    .contains(&ext)
}
pub async fn inspect(path: &str, engines: &[Engine], policy: &Path) -> Result<MediaInfo, String> {
    let canonical = tokio::fs::canonicalize(path).await.map_err(err)?;
    let metadata = tokio::fs::metadata(&canonical).await.map_err(err)?;
    if !metadata.is_file() {
        return Err("Only regular media files can be imported".into());
    }
    let name = canonical
        .file_name()
        .ok_or("Invalid filename")?
        .to_string_lossy()
        .into_owned();
    let ext = canonical
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    let path = canonical.to_string_lossy().into_owned();
    let mut info = MediaInfo {
        path: path.clone(),
        name,
        kind: "video".into(),
        size: metadata.len(),
        duration: None,
        width: None,
        height: None,
        codec: None,
        audio_tracks: 0,
        metadata: Value::Object(Default::default()),
    };
    if is_image_extension(&ext) {
        info.kind = "image".into();
        info.codec = Some(ext.clone());
        if ext == "svg" {
            let bytes = tokio::fs::read(&path).await.map_err(err)?;
            if bytes.len() > 32 * 1024 * 1024 {
                return Err("SVG exceeds the 32 MB safety limit".into());
            }
            let mut options = resvg::usvg::Options::default();
            options.image_href_resolver.resolve_string = Box::new(|_, _| None);
            let tree = resvg::usvg::Tree::from_data(&bytes, &options).map_err(err)?;
            info.width = Some(tree.size().width() as u32);
            info.height = Some(tree.size().height() as u32);
        } else if let Ok((w, h)) = image::image_dimensions(&canonical) {
            info.width = Some(w);
            info.height = Some(h);
        } else {
            let engine = engine_path(engines, "magick")?;
            let out = tokio::time::timeout(
                Duration::from_secs(30),
                command(&engine)
                    .env("MAGICK_CONFIGURE_PATH", policy)
                    .args([
                        "identify",
                        "-ping",
                        "-format",
                        "%w %h",
                        &format!("{}[0]", path),
                    ])
                    .output(),
            )
            .await
            .map_err(err)?
            .map_err(err)?;
            if !out.status.success() {
                return Err(format!(
                    "Cannot read image: {}",
                    String::from_utf8_lossy(&out.stderr)
                ));
            }
            let text = String::from_utf8_lossy(&out.stdout);
            let mut parts = text.split_whitespace();
            info.width = parts.next().and_then(|x| x.parse().ok());
            info.height = parts.next().and_then(|x| x.parse().ok());
        }
    } else {
        let probe = engine_path(engines, "ffprobe")?;
        let text = capture(
            &probe,
            &[
                "-v",
                "error",
                "-protocol_whitelist",
                "file,pipe",
                "-show_format",
                "-show_streams",
                "-of",
                "json",
                &path,
            ],
        )
        .await?;
        let json: Value = serde_json::from_str(&text).map_err(err)?;
        let streams = json["streams"]
            .as_array()
            .ok_or("No readable media streams")?;
        let video = streams
            .iter()
            .find(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"] != 1);
        let audio = streams.iter().find(|s| s["codec_type"] == "audio");
        if video.is_none() && audio.is_none() {
            return Err("The file contains no supported video or audio streams".into());
        }
        info.kind = if video.is_some() { "video" } else { "audio" }.into();
        info.duration = json["format"]["duration"]
            .as_str()
            .and_then(|s| s.parse().ok());
        if let Some(v) = video {
            info.width = v["width"].as_u64().map(|x| x as u32);
            info.height = v["height"].as_u64().map(|x| x as u32);
        }
        info.codec = video
            .or(audio)
            .and_then(|s| s["codec_name"].as_str())
            .map(str::to_string);
        info.audio_tracks = streams
            .iter()
            .filter(|s| s["codec_type"] == "audio")
            .count() as u32;
        info.metadata = json;
    }
    Ok(info)
}
pub async fn metadata(path: &str, engines: &[Engine], policy: &Path) -> Result<Value, String> {
    let info = inspect(path, engines, policy).await?;
    if let Ok(exif) = engine_path(engines, "exiftool") {
        let text = capture(&exif, &["-json", "-G", "-n", &info.path]).await?;
        let value: Value = serde_json::from_str(&text).map_err(err)?;
        return Ok(value[0].clone());
    }
    Ok(serde_json::to_value(info).map_err(err)?)
}
