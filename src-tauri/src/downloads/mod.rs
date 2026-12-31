mod links;
mod process;
#[cfg(test)]
mod tests;
mod transfer;

use crate::{db, queue::AppState};
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqlitePool};
use std::{
    collections::HashMap,
    sync::{atomic::Ordering, Arc},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Quality {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkPreview {
    pub id: String,
    pub url: String,
    pub title: String,
    pub site: String,
    pub kind: String,
    pub duration: Option<f64>,
    pub size: Option<u64>,
    pub qualities: Vec<Quality>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub(super) enum Source {
    Direct { url: String, extension: String },
    Website { url: String },
}

pub(super) struct PreviewEntry {
    pub info: LinkPreview,
    pub source: Source,
    pub expires: Instant,
}

#[derive(Default)]
pub struct DownloadManager {
    previews: Mutex<HashMap<String, PreviewEntry>>,
    inspecting: std::sync::atomic::AtomicBool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadJob {
    pub id: String,
    pub url: String,
    pub title: String,
    pub site: String,
    pub kind: String,
    pub quality: String,
    pub quality_label: String,
    pub output_dir: String,
    pub output_path: Option<String>,
    pub status: String,
    pub received: u64,
    pub total: Option<u64>,
    pub progress: f64,
    pub speed: Option<f64>,
    pub eta: Option<f64>,
    pub error: Option<String>,
    pub created_at: String,
    pub finished_at: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Record {
    pub job: DownloadJob,
    pub source: Source,
}

pub async fn initialize(pool: &SqlitePool) -> Result<(), String> {
    sqlx::query("CREATE TABLE IF NOT EXISTS downloads (id TEXT PRIMARY KEY, status TEXT NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL)").execute(pool).await.map_err(db::err)?;
    sqlx::query(
        "CREATE INDEX IF NOT EXISTS downloads_status_created ON downloads(status,created_at)",
    )
    .execute(pool)
    .await
    .map_err(db::err)?;
    for mut record in records(pool).await? {
        if ["downloading", "finalizing"].contains(&record.job.status.as_str()) {
            record.job.status = "interrupted".into();
            record.job.error =
                Some("Forma closed during this download. Retry to start again.".into());
            record.job.speed = None;
            record.job.eta = None;
            save(pool, &record).await?;
        }
    }
    Ok(())
}
pub(super) async fn save(pool: &SqlitePool, record: &Record) -> Result<(), String> {
    sqlx::query("INSERT INTO downloads(id,status,created_at,data) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,data=excluded.data")
        .bind(&record.job.id).bind(&record.job.status).bind(&record.job.created_at)
        .bind(serde_json::to_string(record).map_err(db::err)?)
        .execute(pool).await.map_err(db::err)?;
    Ok(())
}
async fn records(pool: &SqlitePool) -> Result<Vec<Record>, String> {
    sqlx::query("SELECT data FROM downloads ORDER BY created_at DESC")
        .fetch_all(pool)
        .await
        .map_err(db::err)?
        .iter()
        .map(|r| serde_json::from_str(r.get::<&str, _>("data")).map_err(db::err))
        .collect()
}
async fn pending_count(pool: &SqlitePool) -> Result<i64, String> {
    sqlx::query_scalar(
        "SELECT COUNT(*) FROM downloads WHERE status IN ('queued','downloading','finalizing')",
    )
    .fetch_one(pool)
    .await
    .map_err(db::err)
}
async fn get(pool: &SqlitePool, id: &str) -> Result<Record, String> {
    let row = sqlx::query("SELECT data FROM downloads WHERE id=?")
        .bind(id)
        .fetch_one(pool)
        .await
        .map_err(db::err)?;
    serde_json::from_str(row.get::<&str, _>("data")).map_err(db::err)
}
pub(super) async fn publish(
    app: &AppHandle,
    state: &AppState,
    record: &Record,
) -> Result<(), String> {
    save(&state.pool, record).await?;
    let _ = app.emit("download-update", &record.job);
    Ok(())
}

#[tauri::command]
pub async fn inspect_download_link(
    state: State<'_, Arc<AppState>>,
    manager: State<'_, DownloadManager>,
    url: String,
    mode: String,
) -> Result<LinkPreview, String> {
    if !["media", "image"].contains(&mode.as_str()) {
        return Err("Choose video/audio or image.".into());
    }
    if manager.inspecting.swap(true, Ordering::SeqCst) {
        return Err("Another link is being checked. Please wait.".into());
    }
    struct Reset<'a>(&'a std::sync::atomic::AtomicBool);
    impl Drop for Reset<'_> {
        fn drop(&mut self) {
            self.0.store(false, Ordering::SeqCst);
        }
    }
    let _reset = Reset(&manager.inspecting);
    let engines = state.engines.read().await.clone();
    let entry = tokio::time::timeout(
        Duration::from_secs(90),
        links::inspect(&url, &mode, &engines),
    )
    .await
    .map_err(|_| "The link check timed out. Try again or use a direct media link.".to_string())??;
    let info = entry.info.clone();
    let mut previews = manager.previews.lock().await;
    previews.retain(|_, p| p.expires > Instant::now());
    if previews.len() >= 32 {
        previews.clear();
    }
    previews.insert(info.id.clone(), entry);
    Ok(info)
}

#[tauri::command]
pub async fn start_download(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    manager: State<'_, DownloadManager>,
    preview_id: String,
    quality: String,
    output_dir: String,
) -> Result<DownloadJob, String> {
    let previews = manager.previews.lock().await;
    let preview = previews
        .get(&preview_id)
        .filter(|p| p.expires > Instant::now())
        .ok_or("This preview expired. Check the link again.")?;
    let choice = preview
        .info
        .qualities
        .iter()
        .find(|q| q.id == quality)
        .ok_or("Choose an available quality.")?;
    let dir = tokio::fs::canonicalize(output_dir)
        .await
        .map_err(|_| "Choose an existing download folder.".to_string())?;
    if !dir.is_dir() {
        return Err("The download destination must be a folder.".into());
    }
    let _write_check = tempfile::NamedTempFile::new_in(&dir)
        .map_err(|_| "Cannot write to this download folder.".to_string())?;
    let _guard = state.mutation.lock().await;
    if state.installing_update.load(Ordering::SeqCst) {
        return Err("An update is being installed. Try again after restarting.".into());
    }
    let pending = pending_count(&state.pool).await?;
    if pending >= 100 {
        return Err("The download queue is full. Wait for downloads to finish.".into());
    }
    let record = Record {
        job: DownloadJob {
            id: uuid::Uuid::new_v4().to_string(),
            url: preview.info.url.clone(),
            title: preview.info.title.clone(),
            site: preview.info.site.clone(),
            kind: preview.info.kind.clone(),
            quality,
            quality_label: choice.label.clone(),
            output_dir: dir.to_string_lossy().into_owned(),
            output_path: None,
            status: "queued".into(),
            received: 0,
            total: preview.info.size,
            progress: 0.0,
            speed: None,
            eta: None,
            error: None,
            created_at: chrono::Utc::now().to_rfc3339(),
            finished_at: None,
        },
        source: preview.source.clone(),
    };
    publish(&app, &state, &record).await?;
    state.download_wake.notify_one();
    Ok(record.job)
}
pub(super) fn active(status: &str) -> bool {
    ["queued", "downloading", "finalizing"].contains(&status)
}

#[tauri::command]
pub async fn list_downloads(state: State<'_, Arc<AppState>>) -> Result<Vec<DownloadJob>, String> {
    Ok(records(&state.pool)
        .await?
        .into_iter()
        .map(|r| r.job)
        .collect())
}
#[tauri::command]
pub async fn cancel_download(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    if let Some(token) = state.downloading.lock().await.get(&id) {
        token.cancel();
        return Ok(());
    }
    let mut record = get(&state.pool, &id).await?;
    if record.job.status == "queued" {
        record.job.status = "cancelled".into();
        record.job.finished_at = Some(chrono::Utc::now().to_rfc3339());
        publish(&app, &state, &record).await?;
    }
    Ok(())
}
#[tauri::command]
pub async fn retry_download(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    if state.installing_update.load(Ordering::SeqCst) {
        return Err("An update is being installed.".into());
    }
    let mut record = get(&state.pool, &id).await?;
    if !["failed", "cancelled", "interrupted"].contains(&record.job.status.as_str()) {
        return Err("Only unsuccessful downloads can be retried.".into());
    }
    if pending_count(&state.pool).await? >= 100 {
        return Err("The download queue is full.".into());
    }
    record.job.status = "queued".into();
    record.job.received = 0;
    record.job.progress = 0.0;
    record.job.speed = None;
    record.job.eta = None;
    record.job.error = None;
    record.job.finished_at = None;
    publish(&app, &state, &record).await?;
    state.download_wake.notify_one();
    Ok(())
}
#[tauri::command]
pub async fn remove_download(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    if active(&get(&state.pool, &id).await?.job.status) {
        return Err("Cancel this download before removing it.".into());
    }
    sqlx::query("DELETE FROM downloads WHERE id=?")
        .bind(id)
        .execute(&state.pool)
        .await
        .map_err(db::err)?;
    Ok(())
}
#[tauri::command]
pub async fn download_to_converter(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<Vec<crate::model::MediaInfo>, String> {
    let record = get(&state.pool, &id).await?;
    if record.job.status != "completed" {
        return Err("Finish the download before adding it to the converter.".into());
    }
    let path = record
        .job
        .output_path
        .ok_or("The downloaded file is unavailable.")?;
    crate::inspect_files(app, state, vec![path]).await
}

pub async fn dispatcher(app: AppHandle, state: Arc<AppState>) {
    loop {
        tokio::select! { _ = state.download_wake.notified() => {}, _ = tokio::time::sleep(Duration::from_millis(750)) => {} }
        let _guard = state.mutation.lock().await;
        if state.installing_update.load(Ordering::SeqCst) {
            continue;
        }
        let count = state.downloading.lock().await.len();
        if count >= 2 {
            continue;
        }
        let pending: Result<Vec<Record>, String> = async {
            sqlx::query(
                "SELECT data FROM downloads WHERE status='queued' ORDER BY created_at LIMIT ?",
            )
            .bind((2 - count) as i64)
            .fetch_all(&state.pool)
            .await
            .map_err(db::err)?
            .iter()
            .map(|r| serde_json::from_str(r.get::<&str, _>("data")).map_err(db::err))
            .collect()
        }
        .await;
        let pending = match pending {
            Ok(records) => records,
            Err(e) => {
                tracing::error!(%e, "Cannot load downloads");
                continue;
            }
        };
        for mut record in pending.into_iter().take(2 - count) {
            record.job.status = "downloading".into();
            if publish(&app, &state, &record).await.is_err() {
                continue;
            }
            let token = CancellationToken::new();
            state
                .downloading
                .lock()
                .await
                .insert(record.job.id.clone(), token.clone());
            let app = app.clone();
            let state = state.clone();
            tauri::async_runtime::spawn(async move {
                let result = transfer::execute(&app, &state, &mut record, &token).await;
                match result {
                    Ok(path) => {
                        record.job.output_path = Some(path);
                        record.job.status = "completed".into();
                        record.job.progress = 100.0;
                        record.job.error = None;
                    }
                    Err(error) => {
                        record.job.status = if token.is_cancelled() {
                            "cancelled"
                        } else {
                            "failed"
                        }
                        .into();
                        record.job.error = Some(error);
                    }
                }
                record.job.speed = None;
                record.job.eta = None;
                record.job.finished_at = Some(chrono::Utc::now().to_rfc3339());
                if let Err(error) = publish(&app, &state, &record).await {
                    tracing::error!(%error, "Cannot save download result");
                }
                state.downloading.lock().await.remove(&record.job.id);
                state.download_wake.notify_one();
            });
        }
    }
}
