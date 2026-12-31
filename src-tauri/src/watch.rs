use crate::{db, engines, model::*, queue::AppState};
use sqlx::Row;
use std::{
    collections::{HashMap, HashSet},
    sync::{atomic::Ordering, Arc},
    time::Duration,
};
use tauri::{AppHandle, Manager, State};

struct WatchImport(Arc<AppState>);
impl Drop for WatchImport {
    fn drop(&mut self) {
        self.0.watch_imports.fetch_sub(1, Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn list_watches(state: State<'_, Arc<AppState>>) -> Result<Vec<WatchFolder>, String> {
    list(&state.pool).await
}
async fn list(pool: &sqlx::SqlitePool) -> Result<Vec<WatchFolder>, String> {
    let rows = sqlx::query("SELECT data FROM watches ORDER BY id")
        .fetch_all(pool)
        .await
        .map_err(db::err)?;
    rows.iter()
        .map(|r| serde_json::from_str(r.get::<&str, _>("data")).map_err(db::err))
        .collect()
}
async fn store(pool: &sqlx::SqlitePool, watch: &WatchFolder) -> Result<(), String> {
    sqlx::query(
        "INSERT INTO watches(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
    )
    .bind(&watch.id)
    .bind(serde_json::to_string(watch).map_err(db::err)?)
    .execute(pool)
    .await
    .map_err(db::err)?;
    Ok(())
}
async fn update_snapshot(
    pool: &sqlx::SqlitePool,
    watch: &WatchFolder,
    original: &str,
) -> Result<(), String> {
    sqlx::query("UPDATE watches SET data=? WHERE id=? AND data=?")
        .bind(serde_json::to_string(watch).map_err(db::err)?)
        .bind(&watch.id)
        .bind(original)
        .execute(pool)
        .await
        .map_err(db::err)?;
    Ok(())
}
#[tauri::command]
pub async fn save_watch(
    state: State<'_, Arc<AppState>>,
    mut watch: WatchFolder,
) -> Result<(), String> {
    uuid::Uuid::parse_str(&watch.id).map_err(db::err)?;
    let input = tokio::fs::canonicalize(&watch.input_dir)
        .await
        .map_err(db::err)?;
    let output = tokio::fs::canonicalize(&watch.output_dir)
        .await
        .map_err(db::err)?;
    if !input.is_dir() || !output.is_dir() {
        return Err("Choose existing input and output folders".into());
    }
    if output.starts_with(&input) {
        return Err(
            "The output folder must be outside the watched folder to prevent conversion loops"
                .into(),
        );
    }
    if !engines::registry(&state.engines.read().await)
        .iter()
        .any(|f| f.id == watch.options.format && f.available)
    {
        return Err("The watch preset requires an unavailable output format".into());
    }
    watch.input_dir = input.to_string_lossy().into_owned();
    watch.output_dir = output.to_string_lossy().into_owned();
    watch.last_error = None;
    store(&state.pool, &watch).await
}
#[tauri::command]
pub async fn delete_watch(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    let mut tx = state.pool.begin().await.map_err(db::err)?;
    sqlx::query("DELETE FROM watches WHERE id=?")
        .bind(&id)
        .execute(&mut *tx)
        .await
        .map_err(db::err)?;
    sqlx::query("DELETE FROM watch_seen WHERE watch_id=?")
        .bind(&id)
        .execute(&mut *tx)
        .await
        .map_err(db::err)?;
    tx.commit().await.map_err(db::err)?;
    Ok(())
}
pub async fn run(app: AppHandle, state: Arc<AppState>) {
    let mut previous: HashMap<String, HashSet<String>> = HashMap::new();
    loop {
        tokio::time::sleep(Duration::from_secs(5)).await;
        let watches = match list(&state.pool).await {
            Ok(w) => w,
            Err(e) => {
                tracing::warn!(%e,"Cannot load folder watches");
                continue;
            }
        };
        let ids: HashSet<_> = watches.iter().map(|w| w.id.clone()).collect();
        previous.retain(|id, _| ids.contains(id));
        for mut watch in watches.into_iter().filter(|w| w.enabled) {
            let snapshot = serde_json::to_string(&watch).unwrap_or_default();
            let mut directory = match tokio::fs::read_dir(&watch.input_dir).await {
                Ok(d) => d,
                Err(e) => {
                    watch.last_error = Some(e.to_string());
                    let _ = update_snapshot(&state.pool, &watch, &snapshot).await;
                    continue;
                }
            };
            let mut current = HashSet::new();
            let mut accepted = 0;
            while let Ok(Some(entry)) = directory.next_entry().await {
                if accepted >= 500 {
                    break;
                }
                let path = entry.path();
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with('.') {
                    continue;
                }
                let extension = path
                    .extension()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_lowercase();
                let kind = if engines::is_image_extension(&extension) {
                    "image"
                } else if [
                    "mp3", "wav", "flac", "aac", "m4a", "ogg", "opus", "aiff", "wma", "ac3",
                ]
                .contains(&extension.as_str())
                {
                    "audio"
                } else if [
                    "mp4", "mkv", "mov", "avi", "webm", "mpeg", "mpg", "ts", "m4v", "flv", "3gp",
                    "m2ts", "vob", "wmv",
                ]
                .contains(&extension.as_str())
                {
                    "video"
                } else {
                    continue;
                };
                let format = engines::registry(&state.engines.read().await)
                    .into_iter()
                    .find(|f| f.id == watch.options.format);
                if format.is_none_or(|f| {
                    if kind == "image" {
                        f.kind != "image"
                    } else if kind == "audio" {
                        f.kind != "audio"
                    } else {
                        f.kind == "image"
                    }
                }) {
                    continue;
                }
                let meta = match entry.metadata().await {
                    Ok(m) if m.is_file() && m.len() > 0 => m,
                    _ => continue,
                };
                let modified = meta
                    .modified()
                    .ok()
                    .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_nanos())
                    .unwrap_or(0);
                let signature = format!("{}:{}:{}", path.to_string_lossy(), meta.len(), modified);
                current.insert(signature.clone());
                if !previous
                    .get(&watch.id)
                    .is_some_and(|set| set.contains(&signature))
                {
                    continue;
                }
                // Reserve and enqueue under an installation lease. The installer
                // must not exit after a file is marked seen but before it is queued.
                let _activity = {
                    let _guard = state.mutation.lock().await;
                    if state.installing_update.load(Ordering::SeqCst) {
                        continue;
                    }
                    state.watch_imports.fetch_add(1, Ordering::SeqCst);
                    WatchImport(state.clone())
                };
                let reserved =
                    sqlx::query("INSERT OR IGNORE INTO watch_seen(watch_id,signature) VALUES(?,?)")
                        .bind(&watch.id)
                        .bind(&signature)
                        .execute(&state.pool)
                        .await;
                if !reserved.is_ok_and(|r| r.rows_affected() > 0) {
                    continue;
                }
                accepted += 1;
                let available = state.engines.read().await.clone();
                let outcome = async {
                    let input =
                        engines::inspect(&path.to_string_lossy(), &available, &state.policy)
                            .await?;
                    crate::enqueue_jobs(
                        app.clone(),
                        app.state::<Arc<AppState>>(),
                        vec![input],
                        watch.options.clone(),
                        watch.output_dir.clone(),
                    )
                    .await
                    .map(|_| ())
                }
                .await;
                if let Err(e) = outcome {
                    watch.last_error = Some(format!("{name}: {e}"));
                } else {
                    watch.last_error = None;
                }
            }
            previous.insert(watch.id.clone(), current);
            // Do not resurrect a watch deleted while scanning.
            let _ = update_snapshot(&state.pool, &watch, &snapshot).await;
        }
    }
}
