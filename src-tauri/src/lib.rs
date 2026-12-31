mod db;
mod downloads;
mod engines;
#[cfg(test)]
mod integration_tests;
mod model;
mod planner;
mod queue;
mod updates;
mod watch;

use model::*;
use queue::AppState;
use std::sync::{atomic::Ordering, Arc};
use tauri::{Manager, State};

type Shared<'a> = State<'a, Arc<AppState>>;

#[tauri::command]
async fn bootstrap(state: Shared<'_>) -> Result<Bootstrap, String> {
    let engines = state.engines.read().await.clone();
    Ok(Bootstrap {
        settings: state.settings.read().await.clone(),
        jobs: db::list_jobs(&state.pool).await?,
        presets: db::presets(&state.pool).await?,
        formats: engines::registry(&engines),
        engines,
        queue_paused: state.paused.load(Ordering::SeqCst),
    })
}
#[tauri::command]
async fn inspect_files(
    app: tauri::AppHandle,
    state: Shared<'_>,
    paths: Vec<String>,
) -> Result<Vec<MediaInfo>, String> {
    if paths.len() > 500 {
        return Err("Import up to 500 files at a time".into());
    }
    let engines = state.engines.read().await.clone();
    let mut result = Vec::new();
    let mut pending: Vec<_> = paths
        .into_iter()
        .map(|p| (std::path::PathBuf::from(p), 0usize))
        .collect();
    while let Some((path, depth)) = pending.pop() {
        let meta = tokio::fs::symlink_metadata(&path).await.map_err(db::err)?;
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            if depth >= 16 {
                return Err("Folder nesting exceeds 16 levels".into());
            }
            let mut entries = tokio::fs::read_dir(&path).await.map_err(db::err)?;
            while let Some(entry) = entries.next_entry().await.map_err(db::err)? {
                if entry.file_name().to_string_lossy().starts_with('.') {
                    continue;
                }
                let file_type = entry.file_type().await.map_err(db::err)?;
                let p = entry.path();
                let ext = p
                    .extension()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_lowercase();
                if file_type.is_dir()
                    || engines::is_image_extension(&ext)
                    || [
                        "mp4", "mkv", "mov", "avi", "webm", "mpeg", "mpg", "ts", "m4v", "flv",
                        "3gp", "m2ts", "vob", "wmv", "mp3", "wav", "flac", "aac", "m4a", "ogg",
                        "opus", "aiff", "wma", "ac3",
                    ]
                    .contains(&ext.as_str())
                {
                    pending.push((p, depth + 1));
                }
                if pending.len() + result.len() > 500 {
                    return Err("Import up to 500 files at a time. Choose a smaller folder.".into());
                }
            }
        } else {
            let info = engines::inspect(&path.to_string_lossy(), &engines, &state.policy)
                .await
                .map_err(|e| format!("{}: {e}", path.display()))?;
            app.asset_protocol_scope()
                .allow_file(&info.path)
                .map_err(db::err)?;
            result.push(info);
        }
    }
    Ok(result)
}
#[tauri::command]
async fn enqueue_jobs(
    app: tauri::AppHandle,
    state: Shared<'_>,
    inputs: Vec<MediaInfo>,
    options: Options,
    output_dir: String,
) -> Result<Vec<Job>, String> {
    if inputs.is_empty() || inputs.len() > 500 {
        return Err("Choose between 1 and 500 files".into());
    }
    let dir = tokio::fs::canonicalize(&output_dir)
        .await
        .map_err(|_| "Choose an existing output folder".to_string())?;
    if !dir.is_dir() {
        return Err("Output destination must be a folder".into());
    }
    let engines = state.engines.read().await.clone();
    let formats = engines::registry(&engines);
    let mut jobs = Vec::new();
    // Re-inspect paths: the frontend's media properties are never trusted.
    for input in inputs {
        let input = engines::inspect(&input.path, &engines, &state.policy).await?;
        planner::validate(&input, &options, &formats, &engines)?;
        jobs.push(Job {
            id: uuid::Uuid::new_v4().to_string(),
            input,
            options: options.clone(),
            output_dir: dir.to_string_lossy().into_owned(),
            output_path: None,
            status: "queued".into(),
            progress: 0.0,
            speed: None,
            error: None,
            log: String::new(),
            output_size: None,
            created_at: chrono::Utc::now().to_rfc3339(),
            finished_at: None,
            priority: 0,
        });
    }
    // Verify write permission before adding any jobs.
    let _write_check = tempfile::NamedTempFile::new_in(&dir).map_err(db::err)?;
    let _guard = state.mutation.lock().await;
    if state.installing_update.load(Ordering::SeqCst) {
        return Err("Forma is preparing to install an update. Try again after restarting.".into());
    }
    let mut tx = state.pool.begin().await.map_err(db::err)?;
    for job in &jobs {
        sqlx::query("INSERT INTO jobs(id,status,priority,created_at,data) VALUES(?,?,?,?,?)")
            .bind(&job.id)
            .bind(&job.status)
            .bind(job.priority)
            .bind(&job.created_at)
            .bind(serde_json::to_string(job).map_err(db::err)?)
            .execute(&mut *tx)
            .await
            .map_err(db::err)?;
    }
    tx.commit().await.map_err(db::err)?;
    if !state.settings.read().await.auto_start {
        state.paused.store(true, Ordering::SeqCst);
    }
    for job in &jobs {
        use tauri::Emitter;
        let _ = app.emit("job-update", job);
    }
    state.wake.notify_one();
    Ok(jobs)
}
#[tauri::command]
async fn list_jobs(state: Shared<'_>) -> Result<Vec<Job>, String> {
    db::list_jobs(&state.pool).await
}
#[tauri::command]
async fn cancel_job(app: tauri::AppHandle, state: Shared<'_>, id: String) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    if let Some(token) = state.running.lock().await.get(&id) {
        token.cancel();
        return Ok(());
    }
    let mut job = db::get_job(&state.pool, &id).await?;
    if job.status == "queued" {
        job.status = "cancelled".into();
        job.finished_at = Some(chrono::Utc::now().to_rfc3339());
        queue::publish(&app, &state, &job).await?;
    }
    Ok(())
}
#[tauri::command]
async fn retry_job(app: tauri::AppHandle, state: Shared<'_>, id: String) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    if state.installing_update.load(Ordering::SeqCst) {
        return Err("Forma is preparing to install an update. Try again after restarting.".into());
    }
    let mut job = db::get_job(&state.pool, &id).await?;
    if !["failed", "cancelled", "interrupted"].contains(&job.status.as_str()) {
        return Err("Only unsuccessful jobs can be retried".into());
    }
    job.status = "queued".into();
    job.progress = 0.0;
    job.error = None;
    job.log.clear();
    job.finished_at = None;
    queue::publish(&app, &state, &job).await?;
    state.wake.notify_one();
    Ok(())
}
#[tauri::command]
async fn remove_job(state: Shared<'_>, id: String) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    let job = db::get_job(&state.pool, &id).await?;
    if ["running", "queued"].contains(&job.status.as_str()) {
        return Err("Cancel the job before removing it".into());
    }
    sqlx::query("DELETE FROM jobs WHERE id=?")
        .bind(id)
        .execute(&state.pool)
        .await
        .map_err(db::err)?;
    Ok(())
}
#[tauri::command]
async fn set_priority(
    app: tauri::AppHandle,
    state: Shared<'_>,
    id: String,
    priority: i32,
) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    let mut job = db::get_job(&state.pool, &id).await?;
    if job.status != "queued" {
        return Err("Only waiting jobs can be reordered".into());
    }
    job.priority = priority.clamp(-100, 100);
    queue::publish(&app, &state, &job).await?;
    Ok(())
}
#[tauri::command]
async fn set_queue_paused(state: Shared<'_>, paused: bool) -> Result<(), String> {
    state.paused.store(paused, Ordering::SeqCst);
    state.wake.notify_one();
    Ok(())
}
#[tauri::command]
async fn save_settings(state: Shared<'_>, settings: Settings) -> Result<(), String> {
    if !(1..=8).contains(&settings.concurrency) {
        return Err("Concurrent jobs must be between 1 and 8".into());
    }
    if !["dark", "light", "system"].contains(&settings.theme.as_str()) {
        return Err("Unknown appearance".into());
    }
    let engines = engines::discover(&settings, &state.resources).await;
    db::save_settings(&state.pool, &settings).await?;
    *state.settings.write().await = settings;
    *state.engines.write().await = engines;
    state.wake.notify_one();
    Ok(())
}
#[tauri::command]
async fn save_preset(state: Shared<'_>, mut preset: Preset) -> Result<(), String> {
    if preset.name.trim().is_empty() || preset.name.len() > 80 {
        return Err("Preset name must be 1–80 characters".into());
    }
    uuid::Uuid::parse_str(&preset.id).map_err(db::err)?;
    preset.builtin = false;
    sqlx::query(
        "INSERT INTO presets(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
    )
    .bind(&preset.id)
    .bind(serde_json::to_string(&preset).map_err(db::err)?)
    .execute(&state.pool)
    .await
    .map_err(db::err)?;
    Ok(())
}
#[tauri::command]
async fn delete_preset(state: Shared<'_>, id: String) -> Result<(), String> {
    sqlx::query("DELETE FROM presets WHERE id=?")
        .bind(id)
        .execute(&state.pool)
        .await
        .map_err(db::err)?;
    Ok(())
}
#[tauri::command]
async fn clear_history(state: Shared<'_>) -> Result<(), String> {
    let _guard = state.mutation.lock().await;
    sqlx::query("DELETE FROM jobs WHERE status NOT IN ('queued','running')")
        .execute(&state.pool)
        .await
        .map_err(db::err)?;
    Ok(())
}
#[tauri::command]
async fn read_metadata(state: Shared<'_>, path: String) -> Result<serde_json::Value, String> {
    let engines = state.engines.read().await.clone();
    engines::metadata(&path, &engines, &state.policy).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::UpdateManager::default())
        .manage(downloads::DownloadManager::default())
        .setup(|app| {
            let app_dir = app.path().app_data_dir()?;
            #[cfg(debug_assertions)]
            let app_dir = std::env::var_os("FORMA_TEST_DATA_DIR")
                .map(std::path::PathBuf::from)
                .unwrap_or(app_dir);
            std::fs::create_dir_all(&app_dir)?;
            let resources = app.path().resource_dir()?;
            let policy = resources.join("policies");
            #[cfg(debug_assertions)]
            let policy = if policy.exists() {
                policy
            } else {
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("policies")
            };
            if !policy.join("policy.xml").is_file() {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    "The bundled image-conversion policy is missing. Reinstall Forma.",
                )
                .into());
            }
            let state = tauri::async_runtime::block_on(async {
                let pool = db::connect(&app_dir.join("forma.sqlite")).await?;
                downloads::initialize(&pool).await?;
                let settings = db::load_settings(&pool).await?;
                let engines = engines::discover(&settings, &resources).await;
                let paused = !settings.auto_start;
                Ok::<_, String>(Arc::new(AppState {
                    pool,
                    settings: tokio::sync::RwLock::new(settings),
                    engines: tokio::sync::RwLock::new(engines),
                    resources,
                    policy,
                    running: Default::default(),
                    mutation: Default::default(),
                    paused: std::sync::atomic::AtomicBool::new(paused),
                    installing_update: Default::default(),
                    watch_imports: Default::default(),
                    downloading: Default::default(),
                    download_wake: Default::default(),
                    wake: Default::default(),
                }))
            })
            .map_err(std::io::Error::other)?;
            app.manage(state.clone());
            #[cfg(debug_assertions)]
            if std::env::var_os("FORMA_TEST_HIDDEN").is_some() {
                if let Some(window) = app.get_webview_window("main") {
                    window.hide()?;
                }
            }
            tauri::async_runtime::spawn(queue::dispatcher(app.handle().clone(), state.clone()));
            tauri::async_runtime::spawn(downloads::dispatcher(app.handle().clone(), state.clone()));
            tauri::async_runtime::spawn(watch::run(app.handle().clone(), state));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            inspect_files,
            enqueue_jobs,
            list_jobs,
            cancel_job,
            retry_job,
            remove_job,
            set_priority,
            set_queue_paused,
            save_settings,
            save_preset,
            delete_preset,
            clear_history,
            read_metadata,
            watch::list_watches,
            watch::save_watch,
            watch::delete_watch,
            updates::check_app_update,
            updates::download_app_update,
            updates::cancel_app_update,
            updates::install_app_update,
            downloads::inspect_download_link,
            downloads::start_download,
            downloads::list_downloads,
            downloads::cancel_download,
            downloads::retry_download,
            downloads::remove_download,
            downloads::download_to_converter
        ])
        .build(tauri::generate_context!())
        .expect("Failed to initialize Forma")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                let state = app.state::<Arc<AppState>>();
                tauri::async_runtime::block_on(async {
                    {
                        let _guard = state.mutation.lock().await;
                        state.installing_update.store(true, Ordering::SeqCst);
                    }
                    for token in state.running.lock().await.values() {
                        token.cancel();
                    }
                    for token in state.downloading.lock().await.values() {
                        token.cancel();
                    }
                    // Let cancelled downloads close subprocesses and remove partial files.
                    let _ = tokio::time::timeout(std::time::Duration::from_secs(3), async {
                        while !state.downloading.lock().await.is_empty() {
                            tokio::time::sleep(std::time::Duration::from_millis(30)).await;
                        }
                    })
                    .await;
                });
            }
        });
}
