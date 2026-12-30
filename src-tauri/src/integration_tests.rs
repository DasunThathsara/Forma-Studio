//! Opt-in engine integration tests. No external media or audible audio is used.
use crate::{engines, model::*, planner};
use std::path::Path;

fn options(format: &str) -> Options {
    Options {
        format: format.into(),
        video_codec: "mpeg2video".into(),
        audio_codec: "mp2".into(),
        quality: 23,
        audio_bitrate: 192,
        width: Some(160),
        height: None,
        fps: None,
        sample_rate: None,
        channels: None,
        trim_start: 0.0,
        trim_end: None,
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
    }
}
fn paths() -> std::path::PathBuf {
    std::env::var_os("FORMA_TEST_ENGINES")
        .map(Into::into)
        .unwrap_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("engines"))
}
fn binary(name: &str) -> String {
    paths()
        .join(format!("{name}{}", if cfg!(windows) { ".exe" } else { "" }))
        .to_string_lossy()
        .into_owned()
}

#[tokio::test]
#[ignore = "Requires staged FFmpeg, ffprobe, and ImageMagick engines"]
async fn video_transcode_and_audio_extraction() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("source with spaces.mp4");
    let status = engines::command(&binary("ffmpeg"))
        .args([
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=green:s=320x240:d=1",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=48000:cl=stereo",
            "-shortest",
            "-c:v",
            "libx264",
            "-c:a",
            "aac",
        ])
        .arg(&source)
        .status()
        .await
        .unwrap();
    assert!(status.success());
    let mut settings = Settings::default();
    for id in ["ffmpeg", "ffprobe", "magick"] {
        settings.engine_paths.insert(id.into(), binary(id));
    }
    let available = engines::discover(&settings, dir.path()).await;
    let policy = Path::new(env!("CARGO_MANIFEST_DIR")).join("policies");
    let input = engines::inspect(&source.to_string_lossy(), &available, &policy)
        .await
        .unwrap();
    assert_eq!(input.kind, "video");
    assert_eq!(input.audio_tracks, 1);
    let o = options("mpeg");
    planner::validate(&input, &o, &engines::registry(&available), &available).unwrap();
    let output = dir.path().join("output.mpeg");
    let status = engines::command(&binary("ffmpeg"))
        .args(planner::ffmpeg_args(&input, &o, &output))
        .status()
        .await
        .unwrap();
    assert!(status.success());
    let output_info = engines::inspect(&output.to_string_lossy(), &available, &policy)
        .await
        .unwrap();
    assert_eq!(output_info.width, Some(160));
    assert!(output_info.duration.unwrap() > 0.0);
    let mut audio = options("flac");
    audio.audio_codec = "flac".into();
    audio.audio_only = true;
    let output = dir.path().join("audio.flac");
    planner::validate(&input, &audio, &engines::registry(&available), &available).unwrap();
    assert!(engines::command(&binary("ffmpeg"))
        .args(planner::ffmpeg_args(&input, &audio, &output))
        .status()
        .await
        .unwrap()
        .success());
    let extracted = engines::inspect(&output.to_string_lossy(), &available, &policy)
        .await
        .unwrap();
    assert_eq!(extracted.kind, "audio");
    assert_eq!(extracted.codec.as_deref(), Some("flac"));
    assert!(source.exists());
}
#[tokio::test]
#[ignore = "Requires staged ImageMagick engine"]
async fn image_conversion_flattens_alpha_and_resizes() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("transparent.png");
    image::RgbaImage::from_pixel(100, 80, image::Rgba([200, 240, 155, 0]))
        .save(&source)
        .unwrap();
    let mut o = options("jpg");
    o.width = Some(50);
    o.quality = 90;
    let output = dir.path().join("out.jpg");
    let policy = Path::new(env!("CARGO_MANIFEST_DIR")).join("policies");
    assert!(engines::command(&binary("magick"))
        .env("MAGICK_CONFIGURE_PATH", policy)
        .args(planner::magick_args(&source.to_string_lossy(), &o, &output))
        .status()
        .await
        .unwrap()
        .success());
    let result = image::open(&output).unwrap().to_rgb8();
    assert_eq!(result.dimensions(), (50, 40));
    assert!(result.get_pixel(0, 0)[0] > 245);
}
#[test]
fn vector_tracing_creates_svg() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("source.png");
    let output = dir.path().join("out.svg");
    image::RgbImage::from_pixel(24, 24, image::Rgb([100, 180, 40]))
        .save(&source)
        .unwrap();
    vtracer::convert_image_to_svg(&source, &output, vtracer::Config::default()).unwrap();
    assert!(std::fs::read_to_string(output).unwrap().contains("<svg"));
}
