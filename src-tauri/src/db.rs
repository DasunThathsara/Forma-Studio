use crate::model::*;
use sqlx::{sqlite::SqliteConnectOptions, Row, SqlitePool};
use std::path::Path;

pub async fn connect(path: &Path) -> Result<SqlitePool, String> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal);
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(4)
        .connect_with(options)
        .await
        .map_err(err)?;
    sqlx::query("CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL, priority INTEGER NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL)").execute(&pool).await.map_err(err)?;
    sqlx::query("CREATE INDEX IF NOT EXISTS jobs_status_priority ON jobs(status, priority DESC, created_at)").execute(&pool).await.map_err(err)?;
    sqlx::query("CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL)").execute(&pool).await.map_err(err)?;
    sqlx::query("CREATE TABLE IF NOT EXISTS presets (id TEXT PRIMARY KEY, data TEXT NOT NULL)")
        .execute(&pool)
        .await
        .map_err(err)?;
    sqlx::query("CREATE TABLE IF NOT EXISTS watches (id TEXT PRIMARY KEY, data TEXT NOT NULL)")
        .execute(&pool)
        .await
        .map_err(err)?;
    sqlx::query("CREATE TABLE IF NOT EXISTS watch_seen (watch_id TEXT NOT NULL, signature TEXT NOT NULL, PRIMARY KEY(watch_id, signature))").execute(&pool).await.map_err(err)?;
    // A process cannot survive application shutdown. Preserve evidence and require an explicit retry.
    for mut job in list_jobs(&pool).await? {
        if job.status == "running" {
            job.status = "interrupted".into();
            job.error = Some("Application closed during conversion. Retry to start again.".into());
            save_job(&pool, &job).await?;
        }
    }
    Ok(pool)
}
pub fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
pub async fn save_job(pool: &SqlitePool, job: &Job) -> Result<(), String> {
    sqlx::query("INSERT INTO jobs(id,status,priority,created_at,data) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, priority=excluded.priority, data=excluded.data")
        .bind(&job.id).bind(&job.status).bind(job.priority).bind(&job.created_at).bind(serde_json::to_string(job).map_err(err)?).execute(pool).await.map_err(err)?;
    Ok(())
}
pub async fn list_jobs(pool: &SqlitePool) -> Result<Vec<Job>, String> {
    let rows = sqlx::query("SELECT data FROM jobs ORDER BY priority DESC, created_at DESC")
        .fetch_all(pool)
        .await
        .map_err(err)?;
    rows.iter()
        .map(|r| serde_json::from_str(r.get::<&str, _>("data")).map_err(err))
        .collect()
}
pub async fn get_job(pool: &SqlitePool, id: &str) -> Result<Job, String> {
    let row = sqlx::query("SELECT data FROM jobs WHERE id=?")
        .bind(id)
        .fetch_one(pool)
        .await
        .map_err(err)?;
    serde_json::from_str(row.get::<&str, _>("data")).map_err(err)
}
pub async fn load_settings(pool: &SqlitePool) -> Result<Settings, String> {
    let row = sqlx::query("SELECT data FROM settings WHERE id=1")
        .fetch_optional(pool)
        .await
        .map_err(err)?;
    row.map(|r| serde_json::from_str(r.get::<&str, _>("data")).map_err(err))
        .unwrap_or_else(|| Ok(Settings::default()))
}
pub async fn save_settings(pool: &SqlitePool, value: &Settings) -> Result<(), String> {
    sqlx::query("INSERT INTO settings(id,data) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data").bind(serde_json::to_string(value).map_err(err)?).execute(pool).await.map_err(err)?;
    Ok(())
}
pub async fn presets(pool: &SqlitePool) -> Result<Vec<Preset>, String> {
    let rows = sqlx::query("SELECT data FROM presets ORDER BY id")
        .fetch_all(pool)
        .await
        .map_err(err)?;
    rows.iter()
        .map(|r| serde_json::from_str(r.get::<&str, _>("data")).map_err(err))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn settings_survive_database_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.sqlite");
        let pool = connect(&path).await.unwrap();
        let mut settings = Settings::default();
        settings.concurrency = 4;
        settings.output_dir = "C:/exports".into();
        save_settings(&pool, &settings).await.unwrap();
        pool.close().await;
        let reopened = connect(&path).await.unwrap();
        let saved = load_settings(&reopened).await.unwrap();
        assert_eq!(saved.concurrency, 4);
        assert_eq!(saved.output_dir, "C:/exports");
        reopened.close().await;
    }
}
