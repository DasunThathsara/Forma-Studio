use crate::{db, queue::AppState};
use serde::Serialize;
use std::{
    sync::{atomic::Ordering, Arc},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

#[derive(Default)]
pub struct UpdateManager(Mutex<Session>);
#[derive(Default)]
struct Session {
    update: Option<Update>,
    bytes: Option<Vec<u8>>,
    busy: bool,
    cancel: CancellationToken,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    current_version: String,
    notes: String,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    downloaded: u64,
    total: Option<u64>,
}

fn validate_source(url: &str) -> Result<(), String> {
    // This app accepts update packages only from its own HTTPS GitHub releases.
    // Redirected asset downloads are still signature-verified by Tauri.
    if !url.starts_with("https://github.com/DasunThathsara/Forma-Studio/releases/download/") {
        return Err("The update package must come from Forma Studio's GitHub releases.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn check_app_update(
    app: AppHandle,
    manager: State<'_, UpdateManager>,
) -> Result<Option<UpdateInfo>, String> {
    {
        let mut session = manager.0.lock().await;
        if session.busy {
            return Err("An update operation is already in progress.".into());
        }
        session.busy = true;
        session.bytes = None;
        session.update = None;
    }
    let result = async {
        let updater = app
            .updater_builder()
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(db::err)?;
        let mut update = updater.check().await.map_err(db::err)?;
        if let Some(ref mut update) = update {
            validate_source(update.download_url.as_str())?;
            update.timeout = Some(Duration::from_secs(1800));
        }
        Ok::<_, String>(update)
    }
    .await;
    let mut session = manager.0.lock().await;
    session.busy = false;
    let update = result?;
    let info = update.as_ref().map(|update| UpdateInfo {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        notes: update.body.clone().unwrap_or_default(),
    });
    session.update = update;
    Ok(info)
}

#[tauri::command]
pub async fn download_app_update(
    app: AppHandle,
    manager: State<'_, UpdateManager>,
) -> Result<(), String> {
    let (update, token) = {
        let mut session = manager.0.lock().await;
        if session.busy {
            return Err("An update operation is already in progress.".into());
        }
        let update = session.update.clone().ok_or("Check for an update first.")?;
        validate_source(update.download_url.as_str())?;
        session.cancel = CancellationToken::new();
        session.bytes = None;
        session.busy = true;
        (update, session.cancel.clone())
    };
    let mut downloaded = 0u64;
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let result = tokio::select! {
        biased;
        _ = token.cancelled() => Err("Update download cancelled.".to_string()),
        result = update.download(|chunk, total| {
            downloaded = downloaded.saturating_add(chunk as u64);
            if last_emit.elapsed() >= Duration::from_millis(100) || total == Some(downloaded) {
                let _ = app.emit("app-update-progress", DownloadProgress { downloaded, total });
                last_emit = Instant::now();
            }
        }, || {}) => result.map_err(db::err),
    };
    let mut session = manager.0.lock().await;
    session.busy = false;
    let bytes = result?;
    // Update::download verifies the package before returning these bytes.
    session.bytes = Some(bytes);
    Ok(())
}

#[tauri::command]
pub async fn cancel_app_update(manager: State<'_, UpdateManager>) -> Result<(), String> {
    manager.0.lock().await.cancel.cancel();
    Ok(())
}

#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    manager: State<'_, UpdateManager>,
) -> Result<(), String> {
    let (update, bytes) = {
        let mut session = manager.0.lock().await;
        if session.busy {
            return Err("An update operation is already in progress.".into());
        }
        if session.bytes.is_none() {
            return Err("Download and verify the update first.".into());
        }
        let update = session.update.clone().ok_or("Check for an update first.")?;
        let _guard = state.mutation.lock().await;
        if !state.running.lock().await.is_empty()
            || state.watch_imports.load(Ordering::SeqCst) > 0
            || !state.downloading.lock().await.is_empty()
        {
            return Err(
                "Wait for active conversions, downloads, or watched-folder imports to finish before installing the update.".into(),
            );
        }
        // Dispatcher/enqueue/retry all check this flag under the same mutation lock.
        state.installing_update.store(true, Ordering::SeqCst);
        session.busy = true;
        (update, session.bytes.take().expect("download checked"))
    };
    let result = async {
        sqlx::query("PRAGMA wal_checkpoint(FULL)")
            .execute(&state.pool)
            .await
            .map_err(db::err)?;
        // Installation verifies the signature again. On Windows it launches the
        // installer and exits; on other supported platforms restart afterward.
        tokio::task::spawn_blocking(move || update.install(bytes))
            .await
            .map_err(db::err)?
            .map_err(db::err)
    }
    .await;
    if let Err(error) = result {
        state.installing_update.store(false, Ordering::SeqCst);
        manager.0.lock().await.busy = false;
        state.wake.notify_one();
        return Err(format!(
            "Unable to install the update. Download it again and retry. {error}"
        ));
    }
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn update_packages_require_the_exact_https_release_origin() {
        assert!(validate_source(
            "https://github.com/DasunThathsara/Forma-Studio/releases/download/v0.2.0/Forma.exe"
        )
        .is_ok());
        for url in [
            "http://github.com/DasunThathsara/Forma-Studio/releases/download/v0.2.0/Forma.exe",
            "https://github.com.evil.example/DasunThathsara/Forma-Studio/releases/download/v0.2.0/Forma.exe",
            "https://github.com/other/repo/releases/download/v0.2.0/Forma.exe",
            "file:///C:/Forma.exe",
        ] { assert!(validate_source(url).is_err(), "{url}"); }
    }
    #[test]
    fn old_preferences_remain_readable_after_upgrade() {
        let settings: crate::model::Settings = serde_json::from_str(r#"{"outputDir":"C:/out","concurrency":2,"theme":"dark","enginePaths":{},"autoStart":true}"#).unwrap();
        assert!(settings.auto_check_updates);
        assert_eq!(settings.output_dir, "C:/out");
    }
}
