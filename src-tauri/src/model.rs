use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    pub format: String,
    pub video_codec: String,
    pub audio_codec: String,
    pub quality: u32,
    pub audio_bitrate: u32,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    pub sample_rate: Option<u32>,
    pub channels: Option<u32>,
    pub trim_start: f64,
    pub trim_end: Option<f64>,
    pub strip_metadata: bool,
    pub audio_only: bool,
    pub remove_audio: bool,
    pub audio_track: u32,
    pub subtitle_mode: String,
    pub suffix: String,
    #[serde(default)]
    pub normalize_audio: bool,
    #[serde(default)]
    pub rotation: u32,
    #[serde(default)]
    pub flip_horizontal: bool,
    #[serde(default)]
    pub flip_vertical: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub path: String,
    pub name: String,
    pub kind: String,
    pub size: u64,
    pub duration: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub codec: Option<String>,
    pub audio_tracks: u32,
    pub metadata: serde_json::Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub input: MediaInfo,
    pub options: Options,
    pub output_dir: String,
    pub output_path: Option<String>,
    pub status: String,
    pub progress: f64,
    pub speed: Option<String>,
    pub error: Option<String>,
    pub log: String,
    pub output_size: Option<u64>,
    pub created_at: String,
    pub finished_at: Option<String>,
    pub priority: i32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub output_dir: String,
    pub concurrency: usize,
    pub theme: String,
    pub engine_paths: HashMap<String, String>,
    pub auto_start: bool,
    #[serde(default = "default_auto_check_updates")]
    pub auto_check_updates: bool,
}
fn default_auto_check_updates() -> bool {
    true
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            output_dir: String::new(),
            concurrency: 2,
            theme: "dark".into(),
            engine_paths: HashMap::new(),
            auto_start: true,
            auto_check_updates: true,
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Engine {
    pub id: String,
    pub name: String,
    pub available: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub capabilities: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Format {
    pub id: String,
    pub label: String,
    pub kind: String,
    pub description: String,
    pub engine: String,
    pub available: bool,
    pub reason: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Preset {
    pub id: String,
    pub name: String,
    pub description: String,
    pub kind: String,
    pub options: Options,
    pub builtin: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchFolder {
    pub id: String,
    pub input_dir: String,
    pub output_dir: String,
    pub options: Options,
    pub enabled: bool,
    pub last_error: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    pub settings: Settings,
    pub jobs: Vec<Job>,
    pub presets: Vec<Preset>,
    pub engines: Vec<Engine>,
    pub formats: Vec<Format>,
    pub queue_paused: bool,
}
