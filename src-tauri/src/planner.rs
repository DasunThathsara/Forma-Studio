use crate::{engines, model::*};
use std::path::Path;

pub fn validate(
    input: &MediaInfo,
    o: &Options,
    formats: &[Format],
    available: &[Engine],
) -> Result<(), String> {
    let target = formats
        .iter()
        .find(|f| f.id == o.format)
        .ok_or("Unknown output format")?;
    if !target.available {
        return Err(target
            .reason
            .clone()
            .unwrap_or("Output format is unavailable".into()));
    }
    if (input.kind == "image" && target.kind != "image")
        || (input.kind == "audio" && target.kind != "audio")
        || (input.kind == "video"
            && target.kind == "image"
            && !["png", "jpg", "webp", "tiff", "bmp"].contains(&o.format.as_str()))
    {
        return Err("Input and output media types are incompatible".into());
    }
    if input.kind == "video" && target.kind == "image" {
        let encoder = match o.format.as_str() {
            "jpg" => "mjpeg",
            "webp" => "libwebp",
            other => other,
        };
        if !available
            .iter()
            .any(|e| e.id == "ffmpeg" && e.available && e.capabilities.contains(&encoder.into()))
        {
            return Err(format!("Frame extraction requires FFmpeg with {encoder}"));
        }
    }
    if o.quality > 100 {
        return Err("Quality must be between 0 and 100".into());
    }
    if ![0, 90, 180, 270].contains(&o.rotation) {
        return Err("Rotation must be 0, 90, 180, or 270 degrees".into());
    }
    if o.width.is_some_and(|x| x == 0 || x > 32768) || o.height.is_some_and(|x| x == 0 || x > 32768)
    {
        return Err("Dimensions must be 1–32768 pixels".into());
    }
    if o.fps
        .is_some_and(|x| !x.is_finite() || x <= 0.0 || x > 240.0)
    {
        return Err("Frame rate must be 0–240 fps".into());
    }
    if !o.trim_start.is_finite()
        || o.trim_start < 0.0
        || o.trim_end
            .is_some_and(|x| !x.is_finite() || x <= o.trim_start)
    {
        return Err("Invalid trim range".into());
    }
    if input
        .duration
        .is_some_and(|d| o.trim_start >= d || o.trim_end.is_some_and(|e| e > d + 0.1))
    {
        return Err("Trim range exceeds the input duration".into());
    }
    if o.suffix.len() > 80
        || o.suffix
            .chars()
            .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
    {
        return Err("Invalid output filename suffix".into());
    }
    if o.audio_bitrate < 16 || o.audio_bitrate > 1536 {
        return Err("Audio bitrate must be 16–1536 kbps".into());
    }
    if o.channels.is_some_and(|n| n == 0 || n > 8) {
        return Err("Audio channels must be 1–8".into());
    }
    if o.sample_rate.is_some_and(|n| !(8000..=192000).contains(&n)) {
        return Err("Sample rate must be 8000–192000 Hz".into());
    }
    if target.kind != "image" {
        let caps = available
            .iter()
            .find(|e| e.id == "ffmpeg")
            .ok_or("FFmpeg unavailable")?;
        if target.kind == "audio" && input.audio_tracks == 0 {
            return Err("This input has no audio track to extract".into());
        }
        if input.audio_tracks > 0 && o.audio_track >= input.audio_tracks {
            return Err("The selected audio track does not exist".into());
        }
        if target.kind == "video" {
            let allowed: &[&str] = match o.format.as_str() {
                "webm" => &["libvpx-vp9", "libaom-av1", "libsvtav1"],
                "mpeg" | "ts" => &["mpeg2video"],
                "avi" => &["mpeg4", "libx264"],
                "flv" => &["flv", "libx264"],
                "3gp" => &["mpeg4"],
                "gif" => &["gif"],
                "apng" => &["apng"],
                _ => &[
                    "libx264",
                    "libx265",
                    "libaom-av1",
                    "libsvtav1",
                    "h264_nvenc",
                    "hevc_nvenc",
                    "h264_qsv",
                    "hevc_qsv",
                    "h264_amf",
                    "hevc_amf",
                    "h264_videotoolbox",
                    "hevc_videotoolbox",
                    "mpeg4",
                ],
            };
            if !allowed.contains(&o.video_codec.as_str())
                || !caps.capabilities.contains(&o.video_codec)
            {
                return Err(
                    "Video encoder is unavailable or incompatible with the selected container"
                        .into(),
                );
            }
            if o.quality > 51 && !["gif", "apng"].contains(&o.format.as_str()) {
                return Err("Video quality must be between 0 and 51".into());
            }
        }
        let use_audio = target.kind == "audio"
            || (!o.remove_audio
                && input.audio_tracks > 0
                && !["gif", "apng"].contains(&o.format.as_str()));
        if use_audio {
            if !caps.capabilities.contains(&o.audio_codec) {
                return Err("Audio encoder is unavailable".into());
            }
            if let Some(required) = engines::required_audio(&o.format) {
                if o.audio_codec != required {
                    return Err(format!("{} requires the {} encoder", o.format, required));
                }
            }
            let allowed: &[&str] = match o.format.as_str() {
                "webm" => &["libopus", "libvorbis"],
                "mpeg" | "ts" => &["mp2", "ac3"],
                "flv" => &["libmp3lame", "aac"],
                "3gp" => &["aac"],
                "mp4" | "mov" | "m4v" => &["aac", "alac", "libmp3lame", "ac3"],
                "avi" => &["libmp3lame", "pcm_s16le", "ac3"],
                _ => &[
                    "aac",
                    "libmp3lame",
                    "flac",
                    "libopus",
                    "libvorbis",
                    "pcm_s16le",
                    "pcm_s16be",
                    "wmav2",
                    "ac3",
                    "mp2",
                    "alac",
                ],
            };
            if !allowed.contains(&o.audio_codec.as_str()) {
                return Err("Audio codec is incompatible with the selected format".into());
            }
        }
        if o.subtitle_mode != "none" && !(o.subtitle_mode == "copy" && o.format == "mkv") {
            return Err("Subtitle copying is currently supported for MKV output only".into());
        }
    }
    Ok(())
}
pub fn ffmpeg_args(input: &MediaInfo, o: &Options, output: &Path) -> Vec<String> {
    let mut a: Vec<String> = [
        "-hide_banner",
        "-nostdin",
        "-y",
        "-protocol_whitelist",
        "file,pipe",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    if o.trim_start > 0.0 {
        a.extend(["-ss".into(), o.trim_start.to_string()]);
    }
    a.extend(["-i".into(), input.path.clone()]);
    if let Some(end) = o.trim_end {
        a.extend(["-t".into(), (end - o.trim_start).to_string()]);
    }
    if ["png", "jpg", "webp", "tiff", "bmp"].contains(&o.format.as_str()) {
        a.extend([
            "-map".into(),
            "0:v:0".into(),
            "-an".into(),
            "-sn".into(),
            "-frames:v".into(),
            "1".into(),
        ]);
        let mut filters = Vec::new();
        match o.rotation {
            90 => filters.push("transpose=1".into()),
            180 => filters.extend(["hflip".into(), "vflip".into()]),
            270 => filters.push("transpose=2".into()),
            _ => {}
        }
        if o.flip_horizontal {
            filters.push("hflip".into());
        }
        if o.flip_vertical {
            filters.push("vflip".into());
        }
        if o.width.is_some() || o.height.is_some() {
            filters.push(format!(
                "scale={}:{}:force_original_aspect_ratio=decrease",
                o.width.map(|n| n.to_string()).unwrap_or("-1".into()),
                o.height.map(|n| n.to_string()).unwrap_or("-1".into())
            ));
        }
        if !filters.is_empty() {
            a.extend(["-vf".into(), filters.join(",")]);
        }
        let encoder = match o.format.as_str() {
            "jpg" => "mjpeg",
            "webp" => "libwebp",
            other => other,
        };
        a.extend(["-c:v".into(), encoder.into()]);
        if o.format == "jpg" {
            a.extend([
                "-q:v".into(),
                (2 + (100 - o.quality.min(100)) * 29 / 100).to_string(),
            ]);
        }
        if o.format == "webp" {
            a.extend(["-quality".into(), o.quality.to_string()]);
        }
        if o.strip_metadata {
            a.extend(["-map_metadata".into(), "-1".into()]);
        }
        a.extend([
            "-f".into(),
            "image2".into(),
            "-update".into(),
            "1".into(),
            "-progress".into(),
            "pipe:1".into(),
            "-nostats".into(),
            output.to_string_lossy().into_owned(),
        ]);
        return a;
    }
    let audio = engines::required_audio(&o.format).is_some();
    if audio {
        a.extend([
            "-vn".into(),
            "-map".into(),
            format!("0:a:{}", o.audio_track),
        ]);
    } else {
        a.extend([
            "-map".into(),
            "0:v:0".into(),
            "-c:v".into(),
            o.video_codec.clone(),
        ]);
        let mut filters = Vec::new();
        match o.rotation {
            90 => filters.push("transpose=1".into()),
            180 => filters.extend(["hflip".into(), "vflip".into()]),
            270 => filters.push("transpose=2".into()),
            _ => {}
        }
        if o.flip_horizontal {
            filters.push("hflip".into());
        }
        if o.flip_vertical {
            filters.push("vflip".into());
        }
        if o.width.is_some() || o.height.is_some() {
            let width = o.width.map(|n| n.to_string()).unwrap_or("-2".into());
            let height = o.height.map(|n| n.to_string()).unwrap_or("-2".into());
            filters.push(format!(
                "scale={}:{}:force_original_aspect_ratio=decrease",
                width, height
            ));
        }
        if !["gif", "apng"].contains(&o.format.as_str()) {
            filters.push("pad=ceil(iw/2)*2:ceil(ih/2)*2".into());
            a.extend(["-pix_fmt".into(), "yuv420p".into()]);
        }
        if let Some(fps) = o.fps {
            filters.push(format!("fps={fps}"));
        }
        if o.format == "gif" {
            filters.push("split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse".into());
        }
        if !filters.is_empty() {
            a.extend(["-vf".into(), filters.join(",")]);
        }
        match o.video_codec.as_str() {
            "libx264" | "libx265" => a.extend([
                "-crf".into(),
                o.quality.to_string(),
                "-preset".into(),
                "medium".into(),
            ]),
            "libvpx-vp9" | "libaom-av1" => a.extend([
                "-crf".into(),
                o.quality.to_string(),
                "-b:v".into(),
                "0".into(),
            ]),
            "libsvtav1" => a.extend(["-crf".into(), o.quality.to_string()]),
            x if x.ends_with("_nvenc") => a.extend([
                "-rc".into(),
                "vbr".into(),
                "-cq".into(),
                o.quality.to_string(),
                "-b:v".into(),
                "0".into(),
            ]),
            x if x.ends_with("_qsv") => a.extend(["-global_quality".into(), o.quality.to_string()]),
            x if x.ends_with("_amf") => a.extend([
                "-rc".into(),
                "cqp".into(),
                "-qp_i".into(),
                o.quality.to_string(),
                "-qp_p".into(),
                o.quality.to_string(),
            ]),
            x if x.ends_with("_videotoolbox") => a.extend([
                "-q:v".into(),
                (100 - o.quality.min(51) * 100 / 51).to_string(),
            ]),
            "mpeg2video" | "mpeg4" | "flv" => a.extend([
                "-q:v".into(),
                (2 + o.quality.min(51).pow(3) * 29 / 51u32.pow(3)).to_string(),
            ]),
            _ => {}
        }
        if o.remove_audio || ["gif", "apng"].contains(&o.format.as_str()) {
            a.push("-an".into());
        } else if input.audio_tracks > 0 {
            a.extend(["-map".into(), format!("0:a:{}", o.audio_track)]);
        }
    }
    if audio
        || (!o.remove_audio
            && input.audio_tracks > 0
            && !["gif", "apng"].contains(&o.format.as_str()))
    {
        a.extend(["-c:a".into(), o.audio_codec.clone()]);
        if o.normalize_audio {
            a.extend(["-af".into(), "loudnorm=I=-16:TP=-1.5:LRA=11".into()]);
        }
        if !["flac", "pcm_s16le", "pcm_s16be", "alac"].contains(&o.audio_codec.as_str()) {
            a.extend(["-b:a".into(), format!("{}k", o.audio_bitrate)]);
        }
        if let Some(n) = o.sample_rate {
            a.extend(["-ar".into(), n.to_string()]);
        }
        if let Some(n) = o.channels {
            a.extend(["-ac".into(), n.to_string()]);
        }
    }
    if o.subtitle_mode == "copy" {
        a.extend(["-map".into(), "0:s?".into(), "-c:s".into(), "copy".into()]);
    } else {
        a.push("-sn".into());
    }
    if o.strip_metadata {
        a.extend([
            "-map_metadata".into(),
            "-1".into(),
            "-map_chapters".into(),
            "-1".into(),
        ]);
    }
    if ["mp4", "mov", "m4v", "m4a"].contains(&o.format.as_str()) {
        a.extend(["-movflags".into(), "+faststart".into()]);
    }
    a.extend([
        "-f".into(),
        engines::muxer(&o.format).into(),
        "-progress".into(),
        "pipe:1".into(),
        "-nostats".into(),
        output.to_string_lossy().into_owned(),
    ]);
    a
}
pub fn magick_args(input: &str, o: &Options, output: &Path) -> Vec<String> {
    let mut a = vec![format!("{input}[0]"), "-auto-orient".into()];
    if o.rotation != 0 {
        a.extend(["-rotate".into(), o.rotation.to_string()]);
    }
    if o.flip_horizontal {
        a.push("-flop".into());
    }
    if o.flip_vertical {
        a.push("-flip".into());
    }
    if o.width.is_some() || o.height.is_some() {
        a.extend([
            "-resize".into(),
            format!(
                "{}x{}",
                o.width.map(|n| n.to_string()).unwrap_or_default(),
                o.height.map(|n| n.to_string()).unwrap_or_default()
            ),
        ]);
    }
    if o.strip_metadata {
        a.push("-strip".into());
    }
    if o.format == "jpg" {
        a.extend([
            "-background".into(),
            "white".into(),
            "-alpha".into(),
            "remove".into(),
            "-alpha".into(),
            "off".into(),
        ]);
    }
    a.extend([
        "-quality".into(),
        o.quality.to_string(),
        output.to_string_lossy().into_owned(),
    ]);
    a
}

#[cfg(test)]
mod tests {
    use super::*;
    fn setup() -> (MediaInfo, Options) {
        let i = MediaInfo {
            path: "C:/media/a file.mp4".into(),
            name: "a file.mp4".into(),
            kind: "video".into(),
            size: 10,
            duration: Some(30.0),
            width: Some(1920),
            height: Some(1080),
            codec: None,
            audio_tracks: 1,
            metadata: serde_json::json!({}),
        };
        let o = Options {
            format: "mp4".into(),
            video_codec: "libx264".into(),
            audio_codec: "aac".into(),
            quality: 23,
            audio_bitrate: 192,
            width: Some(1280),
            height: None,
            fps: None,
            sample_rate: None,
            channels: None,
            trim_start: 2.0,
            trim_end: Some(10.0),
            strip_metadata: true,
            audio_only: false,
            remove_audio: false,
            audio_track: 0,
            subtitle_mode: "none".into(),
            suffix: "_converted".into(),
            normalize_audio: false,
            rotation: 0,
            flip_horizontal: false,
            flip_vertical: false,
        };
        (i, o)
    }
    #[test]
    fn command_preserves_paths_and_trims_duration() {
        let (i, o) = setup();
        let a = ffmpeg_args(&i, &o, Path::new("out.mp4"));
        assert!(a.contains(&i.path));
        assert!(a.windows(2).any(|w| w == ["-t", "8"]));
        assert!(a.contains(&"-map_metadata".into()));
        assert!(a.contains(
            &"scale=1280:-2:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2"
                .into()
        ));
    }
    #[test]
    fn audio_extraction_has_no_video_encoding() {
        let (i, mut o) = setup();
        o.format = "flac".into();
        o.audio_codec = "flac".into();
        let a = ffmpeg_args(&i, &o, Path::new("out.flac"));
        assert!(a.contains(&"-vn".into()));
        assert!(!a.contains(&"-c:v".into()));
        assert!(!a.contains(&"-b:a".into()));
    }
    #[test]
    fn reject_incompatible_settings() {
        let (i, mut o) = setup();
        let e = Engine {
            id: "ffmpeg".into(),
            name: "ffmpeg".into(),
            available: true,
            path: None,
            version: None,
            capabilities: vec!["libx264".into(), "aac".into(), "mux:mp4".into()],
        };
        let f = engines::registry(&[e.clone()]);
        o.suffix = "../escape".into();
        assert!(validate(&i, &o, &f, &[e]).unwrap_err().contains("suffix"));
    }
    #[test]
    fn jpeg_flattens_transparency() {
        let (_, mut o) = setup();
        o.format = "jpg".into();
        let a = magick_args("in.png", &o, Path::new("out.jpg"));
        assert!(a.windows(2).any(|w| w == ["-background", "white"]));
    }
}
