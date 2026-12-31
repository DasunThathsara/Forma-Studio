use super::*;
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[test]
fn links_accept_only_http_without_credentials() {
    for url in [
        "file:///C:/secret",
        "ftp://example.org/a",
        "https://user:pass@example.org/a",
        "javascript:alert(1)",
        "--exec calc",
        "not a url",
    ] {
        assert!(links::validate_url(url).is_err(), "{url}");
    }
    assert_eq!(
        links::validate_url(" https://example.org/image.png#ignored ")
            .unwrap()
            .as_str(),
        "https://example.org/image.png"
    );
}
#[test]
fn html_cannot_masquerade_as_downloadable_media() {
    let url = url::Url::parse("https://example.org/video.mp4").unwrap();
    assert!(links::media_type("text/html", &url).is_none());
    assert_eq!(
        links::media_type("video/mp4", &url),
        Some(("video".into(), "mp4".into()))
    );
    assert!(links::media_type(
        "application/octet-stream",
        &url::Url::parse("https://example.org/payload.exe").unwrap()
    )
    .is_none());
    assert_eq!(
        links::media_type("image/png", &url),
        Some(("image".into(), "png".into()))
    );
}
#[test]
fn metadata_exposes_only_real_qualities_and_rejects_protected_or_live_media() {
    let url = url::Url::parse("https://example.org/post/1").unwrap();
    let data = json!({ "title": "My video", "extractor_key": "Example", "formats": [
        {"height":720,"vcodec":"h264","url":"https://cdn.example.org/720"},
        {"height":720,"vcodec":"vp9","url":"https://cdn.example.org/720webm"},
        {"height":1080,"vcodec":"h264","url":"https://cdn.example.org/protected","has_drm":true},
        {"vcodec":"none","acodec":"aac","url":"https://cdn.example.org/audio"}
    ] });
    let preview = links::website_entry(&url, &data).unwrap();
    assert_eq!(
        preview
            .info
            .qualities
            .iter()
            .map(|q| q.id.as_str())
            .collect::<Vec<_>>(),
        vec!["best", "720p"]
    );
    let public = serde_json::to_string(&preview.info).unwrap();
    assert!(!public.contains("cdn.example.org"));
    for field in ["is_live", "has_drm"] {
        let mut rejected = data.clone();
        rejected[field] = json!(true);
        assert!(links::website_entry(&url, &rejected).is_err());
    }
    let mut playlist = data;
    playlist["entries"] = json!([]);
    assert!(links::website_entry(&url, &playlist).is_err());
}
#[test]
fn qualities_never_become_arbitrary_engine_arguments() {
    assert!(transfer::selector("720p", "video")
        .unwrap()
        .contains("height<=720"));
    assert_eq!(
        transfer::selector("best", "audio").unwrap(),
        "bestaudio/best"
    );
    for bad in ["--exec calc", "-1p", "0p", "99999p", "720p;rm", "bv*+ba"] {
        assert!(transfer::selector(bad, "video").is_err());
    }
}
#[test]
fn generic_html_video_is_detected_when_the_site_omits_codec_metadata() {
    let url = url::Url::parse("https://example.org/page").unwrap();
    let data = json!({ "extractor_key":"Generic", "entries":[{ "title":"Local clip", "formats":[{ "ext":"mp4", "vcodec":null, "url":"https://example.org/clip.mp4" }] }] });
    let preview = links::website_entry(&url, &data).unwrap();
    assert_eq!(preview.info.kind, "video");
    assert_eq!(preview.info.qualities[0].id, "best");
}
#[test]
fn publishing_is_atomic_and_preserves_existing_files() {
    let root = tempfile::tempdir().unwrap();
    std::fs::write(root.path().join("My clip.mp4"), b"original").unwrap();
    let part = root.path().join("partial");
    std::fs::write(&part, b"download").unwrap();
    let path = transfer::commit_file(part, root.path(), "My clip", "mp4").unwrap();
    assert_eq!(path.file_name().unwrap(), "My clip (1).mp4");
    assert_eq!(
        std::fs::read(root.path().join("My clip.mp4")).unwrap(),
        b"original"
    );
    assert_eq!(std::fs::read(path).unwrap(), b"download");
    let invalid = root.path().join("executable");
    std::fs::write(&invalid, b"payload").unwrap();
    assert!(transfer::commit_file(invalid, root.path(), "Never executable", "exe").is_err());
    assert_eq!(transfer::safe_stem("../../CON"), "_CON");
    assert!(!transfer::safe_stem("../a\\b:c\n").contains(['/', '\\', ':', '\n']));
}
#[tokio::test]
async fn interrupted_download_history_survives_reopening() {
    let root = tempfile::tempdir().unwrap();
    let db_path = root.path().join("downloads.sqlite");
    let pool = db::connect(&db_path).await.unwrap();
    initialize(&pool).await.unwrap();
    let record = Record {
        job: DownloadJob {
            id: "test".into(),
            url: "https://example.org/image.png".into(),
            title: "My image".into(),
            site: "example.org".into(),
            kind: "image".into(),
            quality: "original".into(),
            quality_label: "Original file".into(),
            output_dir: root.path().to_string_lossy().into_owned(),
            output_path: None,
            status: "downloading".into(),
            received: 42,
            total: Some(100),
            progress: 42.0,
            speed: Some(10.0),
            eta: None,
            error: None,
            created_at: chrono::Utc::now().to_rfc3339(),
            finished_at: None,
        },
        source: Source::Direct {
            url: "https://example.org/image.png".into(),
            extension: "png".into(),
        },
    };
    save(&pool, &record).await.unwrap();
    pool.close().await;
    let pool = db::connect(&db_path).await.unwrap();
    initialize(&pool).await.unwrap();
    let saved = get(&pool, "test").await.unwrap();
    assert_eq!(saved.job.status, "interrupted");
    assert!(saved.job.speed.is_none());
    assert_eq!(saved.job.received, 42);
    pool.close().await;
}
#[tokio::test]
async fn direct_and_shared_image_links_are_inspected_without_external_media() {
    let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = server.local_addr().unwrap();
    let task = tokio::spawn(async move {
        loop {
            let (mut socket, _) = server.accept().await.unwrap();
            tokio::spawn(async move {
                let mut request = [0u8; 4096];
                let n = socket.read(&mut request).await.unwrap();
                let page = String::from_utf8_lossy(&request[..n]).contains("GET /post ");
                let (mime, body) = if page {
                    ("text/html", "<meta content='My &amp; image' property='og:title'><meta content='/image.png' property='og:image'>")
                } else {
                    ("image/png", "local test fixture")
                };
                let response = format!("HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = socket.write_all(response.as_bytes()).await;
            });
        }
    });
    let direct = links::inspect(&format!("http://{address}/image.png"), "media", &[])
        .await
        .unwrap();
    assert_eq!(direct.info.kind, "image");
    assert_eq!(direct.info.qualities[0].id, "original");
    let shared = links::inspect(&format!("http://{address}/post"), "image", &[])
        .await
        .unwrap();
    assert_eq!(shared.info.title, "My & image");
    assert_eq!(shared.info.kind, "image");
    task.abort();
}
