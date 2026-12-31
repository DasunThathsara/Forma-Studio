use crate::{db, engines, model::*, planner};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, BufReader},
    sync::{Mutex, Notify, RwLock},
};
use tokio_util::sync::CancellationToken;

pub struct AppState {
    pub pool: sqlx::SqlitePool,
    pub settings: RwLock<Settings>,
    pub engines: RwLock<Vec<Engine>>,
    pub resources: PathBuf,
    pub policy: PathBuf,
    pub running: Mutex<HashMap<String, CancellationToken>>,
    pub mutation: Mutex<()>,
    pub paused: AtomicBool,
    pub installing_update: AtomicBool,
    pub watch_imports: AtomicUsize,
    pub downloading: Mutex<HashMap<String, CancellationToken>>,
    pub download_wake: Notify,
    pub wake: Notify,
}
pub async fn publish(app: &AppHandle, state: &AppState, job: &Job) -> Result<(), String> {
    db::save_job(&state.pool, job).await?;
    if let Err(error) = app.emit("job-update", job) {
        tracing::warn!(%error,"Unable to emit job update");
    }
    Ok(())
}
pub async fn dispatcher(app: AppHandle, state: Arc<AppState>) {
    loop {
        tokio::select! {_=state.wake.notified()=>{},_=tokio::time::sleep(Duration::from_millis(600))=>{}}
        if state.paused.load(Ordering::SeqCst) {
            continue;
        }
        let _guard = state.mutation.lock().await;
        if state.installing_update.load(Ordering::SeqCst) {
            continue;
        }
        let capacity = state.settings.read().await.concurrency;
        let count = state.running.lock().await.len();
        if count >= capacity {
            continue;
        }
        let jobs = match db::list_jobs(&state.pool).await {
            Ok(jobs) => jobs,
            Err(e) => {
                tracing::error!(%e,"Queue load failed");
                continue;
            }
        };
        let mut pending: Vec<_> = jobs.into_iter().filter(|j| j.status == "queued").collect();
        pending.sort_by(|a, b| {
            b.priority
                .cmp(&a.priority)
                .then(a.created_at.cmp(&b.created_at))
        });
        for mut job in pending.into_iter().take(capacity - count) {
            let token = CancellationToken::new();
            job.status = "running".into();
            if let Err(e) = publish(&app, &state, &job).await {
                tracing::error!(%e,"Cannot claim job");
                continue;
            }
            state
                .running
                .lock()
                .await
                .insert(job.id.clone(), token.clone());
            let app = app.clone();
            let state = state.clone();
            tauri::async_runtime::spawn(async move {
                let result = execute(&app, &state, &mut job, &token).await;
                match result {
                    Ok(()) => {
                        job.status = "completed".into();
                        job.progress = 100.0;
                        job.error = None;
                    }
                    Err(e) => {
                        job.status = if token.is_cancelled() {
                            "cancelled"
                        } else {
                            "failed"
                        }
                        .into();
                        job.error = Some(e);
                    }
                }
                job.speed = None;
                job.finished_at = Some(chrono::Utc::now().to_rfc3339());
                if let Err(e) = publish(&app, &state, &job).await {
                    tracing::error!(%e,"Cannot persist completed job");
                }
                state.running.lock().await.remove(&job.id);
                state.wake.notify_one();
            });
        }
    }
}
async fn execute(
    app: &AppHandle,
    state: &AppState,
    job: &mut Job,
    token: &CancellationToken,
) -> Result<(), String> {
    let available = state.engines.read().await.clone();
    let formats = engines::registry(&available);
    planner::validate(&job.input, &job.options, &formats, &available)?;
    let output_dir = job.output_dir.clone();
    let dir = Path::new(&output_dir);
    let temp = tempfile::Builder::new()
        .prefix(".forma-")
        .suffix(&format!(".{}", job.options.format))
        .tempfile_in(dir)
        .map_err(db::err)?;
    let mut source = job.input.path.clone();
    let mut rendered_svg = None;
    if job.input.kind == "image"
        && Path::new(&source)
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("svg"))
    {
        let raster = tempfile::Builder::new()
            .prefix(".forma-svg-")
            .suffix(".png")
            .tempfile_in(dir)
            .map_err(db::err)?;
        let source_path = source.clone();
        let raster_path = raster.path().to_path_buf();
        let width = job.options.width;
        let height = job.options.height;
        tokio::task::spawn_blocking(move || render_svg(&source_path, &raster_path, width, height))
            .await
            .map_err(db::err)??;
        if token.is_cancelled() {
            return Err("Cancelled".into());
        }
        source = raster.path().to_string_lossy().into_owned();
        rendered_svg = Some(raster);
    }
    if job.input.kind == "image" && job.options.format == "svg" {
        let raster = tempfile::Builder::new()
            .prefix(".forma-trace-")
            .suffix(".png")
            .tempfile_in(dir)
            .map_err(db::err)?;
        let mut image_options = job.options.clone();
        image_options.format = "png".into();
        let args = planner::magick_args(&source, &image_options, raster.path());
        run_process(
            app,
            state,
            job,
            token,
            &engines::engine_path(&available, "magick")?,
            &args,
            false,
        )
        .await?;
        let (w, h) = image::image_dimensions(raster.path()).map_err(db::err)?;
        if w as u64 * h as u64 > 16_000_000 {
            return Err(
                "Vector tracing is limited to 16 megapixels. Choose smaller output dimensions."
                    .into(),
            );
        }
        let raster_path = raster.path().to_path_buf();
        let output_path = temp.path().to_path_buf();
        let quality = job.options.quality.min(100);
        tokio::task::spawn_blocking(move || {
            let mut config = vtracer::Config::default();
            config.color_precision = (2 + quality * 6 / 100) as i32;
            config.filter_speckle = ((100 - quality) / 5).max(1) as usize;
            vtracer::convert_image_to_svg(&raster_path, &output_path, config)
        })
        .await
        .map_err(db::err)??;
    } else if job.input.kind == "image" {
        let args = planner::magick_args(&source, &job.options, temp.path());
        run_process(
            app,
            state,
            job,
            token,
            &engines::engine_path(&available, "magick")?,
            &args,
            false,
        )
        .await?;
    } else {
        let args = planner::ffmpeg_args(&job.input, &job.options, temp.path());
        run_process(
            app,
            state,
            job,
            token,
            &engines::engine_path(&available, "ffmpeg")?,
            &args,
            true,
        )
        .await?;
    }
    drop(rendered_svg);
    if token.is_cancelled() {
        return Err("Cancelled".into());
    }
    let size = tokio::fs::metadata(temp.path())
        .await
        .map_err(db::err)?
        .len();
    if size == 0 {
        return Err("The conversion engine produced an empty file".into());
    }
    // Validate output before publishing it. PDF/SVG have no raster decoder in our safety profile.
    if !["svg", "pdf"].contains(&job.options.format.as_str()) {
        let check =
            engines::inspect(&temp.path().to_string_lossy(), &available, &state.policy).await?;
        if check.size == 0 {
            return Err("Output validation failed".into());
        }
    }
    if token.is_cancelled() {
        return Err("Cancelled".into());
    }
    let stem = Path::new(&job.input.path)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy();
    let base = format!("{}{}", stem, job.options.suffix);
    let mut pending = Some(temp);
    for n in 0..10000 {
        let name = if n == 0 {
            format!("{base}.{}", job.options.format)
        } else {
            format!("{base} ({n}).{}", job.options.format)
        };
        let dest = dir.join(name);
        let file = pending.take().ok_or("Output reservation failed")?;
        match file.persist_noclobber(&dest) {
            Ok(_) => {
                job.output_path = Some(dest.to_string_lossy().into_owned());
                job.output_size = Some(size);
                return Ok(());
            }
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => {
                pending = Some(e.file);
            }
            Err(e) => return Err(e.error.to_string()),
        }
    }
    Err("Could not choose an unused output filename".into())
}
fn render_svg(
    input: &str,
    output: &Path,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<(), String> {
    let data = std::fs::read(input).map_err(db::err)?;
    if data.len() > 32 * 1024 * 1024 {
        return Err("SVG exceeds 32 MB".into());
    }
    let mut options = resvg::usvg::Options::default();
    options.fontdb_mut().load_system_fonts();
    options.image_href_resolver.resolve_string = Box::new(|_, _| None);
    // Embedded data is supported; external file and URL references are not loaded.
    let tree = resvg::usvg::Tree::from_data(&data, &options).map_err(db::err)?;
    let original = tree.size();
    let scale = match (width, height) {
        (Some(w), Some(h)) => (w as f32 / original.width()).min(h as f32 / original.height()),
        (Some(w), None) => w as f32 / original.width(),
        (None, Some(h)) => h as f32 / original.height(),
        _ => 1.0,
    };
    let w = (original.width() * scale).ceil() as u32;
    let h = (original.height() * scale).ceil() as u32;
    if w == 0 || h == 0 || w > 32768 || h > 32768 || w as u64 * h as u64 > 64_000_000 {
        return Err(
            "SVG raster size exceeds the 64 megapixel limit. Choose smaller dimensions.".into(),
        );
    }
    let mut pixmap = resvg::tiny_skia::Pixmap::new(w, h).ok_or("Cannot allocate SVG raster")?;
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::from_scale(scale, scale),
        &mut pixmap.as_mut(),
    );
    pixmap.save_png(output).map_err(db::err)
}
async fn run_process(
    app: &AppHandle,
    state: &AppState,
    job: &mut Job,
    token: &CancellationToken,
    path: &str,
    args: &[String],
    progress: bool,
) -> Result<(), String> {
    let mut child = engines::command(path)
        .args(args)
        .env("MAGICK_CONFIGURE_PATH", &state.policy)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(db::err)?;
    let stderr = child
        .stderr
        .take()
        .ok_or("Cannot capture engine diagnostics")?;
    let stderr_task = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr);
        let mut retained = Vec::new();
        let mut chunk = [0u8; 8192];
        loop {
            match reader.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    retained.extend_from_slice(&chunk[..n]);
                    if retained.len() > 32768 {
                        retained.drain(..retained.len() - 32768);
                    }
                }
            }
        }
        String::from_utf8_lossy(&retained).into_owned()
    });
    let stdout = child.stdout.take().ok_or("Cannot capture progress")?;
    let mut lines = BufReader::new(stdout).lines();
    let mut last = Instant::now();
    let duration = job
        .options
        .trim_end
        .or(job.input.duration)
        .map(|d| d - job.options.trim_start)
        .unwrap_or(0.0);
    let mut cancelled = false;
    loop {
        tokio::select! {
            _=token.cancelled()=>{let _=child.kill().await;cancelled=true;break;},
            line=lines.next_line()=>{
                match line.map_err(db::err)? {
                    None=>break,
                    Some(line)=>{
                        if progress {if let Some(value)=line.strip_prefix("out_time_us=").and_then(|s|s.parse::<f64>().ok()){if duration>0.0{job.progress=(value/1_000_000.0/duration*100.0).clamp(0.0,99.0);}}
                            if let Some(value)=line.strip_prefix("speed="){job.speed=Some(value.into());}
                        }
                        if last.elapsed()>Duration::from_millis(400){publish(app,state,job).await?;last=Instant::now();}
                    }
                }
            }
        }
    }
    let status = tokio::select! {_=token.cancelled()=>{let _=child.kill().await;cancelled=true;child.wait().await.map_err(db::err)?},s=child.wait()=>s.map_err(db::err)?};
    let stderr = stderr_task.await.map_err(db::err)?;
    job.log.push_str(&stderr);
    if job.log.len() > 65536 {
        job.log = job
            .log
            .chars()
            .rev()
            .take(32768)
            .collect::<String>()
            .chars()
            .rev()
            .collect();
    }
    if cancelled {
        return Err("Conversion cancelled. Temporary output removed.".into());
    }
    if !status.success() {
        return Err(format!(
            "Engine exited with {}. {}",
            status,
            stderr
                .lines()
                .rev()
                .take(5)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<Vec<_>>()
                .join("\n")
        ));
    }
    Ok(())
}
