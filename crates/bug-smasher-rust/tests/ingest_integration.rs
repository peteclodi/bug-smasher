//! End-to-end HTTP integration test for the 2-step signed-URL ingest protocol
//! against a local `127.0.0.1:0` mock server.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use bug_smasher_rust::{
    ArtifactKind, ArtifactMimeType, ArtifactUploadGrant, BugDraft, BugPlatform, BugSeverity,
    BugSmasherClient, BugSmasherConfig, BugStatus, FinalizeBugRequest, IngestBugRequest,
    IngestBugResponse, LogLevel, UploadStatus, encode_rgba_to_png, sha256_hex,
};

#[derive(Debug, Default)]
struct RecordedServerState {
    ingest_key_header: Option<String>,
    ingest_request: Option<IngestBugRequest>,
    uploaded_artifacts: BTreeMap<String, (String, Vec<u8>)>,
    finalize_key_header: Option<String>,
    finalize_request: Option<FinalizeBugRequest>,
}

struct ParsedHttpRequest {
    method: String,
    path: String,
    headers: BTreeMap<String, String>,
    body: Vec<u8>,
}

fn read_http_request(stream: &mut TcpStream) -> ParsedHttpRequest {
    let mut reader = BufReader::new(stream.try_clone().expect("clone tcp stream"));
    let mut request_line = String::new();
    reader
        .read_line(&mut request_line)
        .expect("read request line");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().expect("http method").to_owned();
    let path = parts.next().expect("http path").to_owned();

    let mut headers = BTreeMap::new();
    let mut content_length: usize = 0;
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).expect("read header line");
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            let key = name.trim().to_ascii_lowercase();
            let val = value.trim().to_owned();
            if key == "content-length" {
                content_length = val.parse().expect("valid content-length");
            }
            headers.insert(key, val);
        }
    }

    let mut body = vec![0u8; content_length];
    reader.read_exact(&mut body).expect("read request body");

    ParsedHttpRequest {
        method,
        path,
        headers,
        body,
    }
}

fn write_http_response(stream: &mut TcpStream, status_line: &str, content_type: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {status_line}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream
        .write_all(header.as_bytes())
        .expect("write response headers");
    stream.write_all(body).expect("write response body");
    stream.flush().expect("flush response");
}

fn spawn_mock_ingest_server(
    expected_requests: usize,
    bug_id: &'static str,
) -> (
    String,
    Arc<Mutex<RecordedServerState>>,
    thread::JoinHandle<()>,
) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback 127.0.0.1:0");
    let addr = listener.local_addr().expect("local addr");
    let base_url = format!("http://{addr}");
    let state = Arc::new(Mutex::new(RecordedServerState::default()));
    let state_clone = Arc::clone(&state);
    let base_url_clone = base_url.clone();

    let handle = thread::spawn(move || {
        for _ in 0..expected_requests {
            let (mut stream, _) = listener.accept().expect("accept connection");
            let req = read_http_request(&mut stream);

            if req.method == "POST" && req.path == "/api/v1/ingest/bugs" {
                let parsed: IngestBugRequest =
                    serde_json::from_slice(&req.body).expect("valid IngestBugRequest JSON");
                let grants: Vec<ArtifactUploadGrant> = parsed
                    .artifacts
                    .iter()
                    .map(|item| ArtifactUploadGrant {
                        artifact_id: item.artifact_id.clone(),
                        upload_url: format!("{base_url_clone}/upload/{}", item.artifact_id),
                        gcs_path: format!("bugs/{bug_id}/{}", item.filename),
                        expires_at: "2026-12-23T22:00:00.000Z".to_owned(),
                    })
                    .collect();

                {
                    let mut guard = state_clone.lock().expect("lock state");
                    guard.ingest_key_header = req.headers.get("x-bug-smasher-key").cloned();
                    guard.ingest_request = Some(parsed);
                }

                let response = IngestBugResponse {
                    bug_id: bug_id.to_owned(),
                    status: BugStatus::Open,
                    upload_grants: grants,
                    created_at: "2026-12-23T21:18:17.000Z".to_owned(),
                };
                let body = serde_json::to_vec(&response).expect("serialize IngestBugResponse");
                write_http_response(&mut stream, "201 Created", "application/json", &body);
            } else if req.method == "PUT"
                && let Some(artifact_id) = req.path.strip_prefix("/upload/")
            {
                let content_type = req.headers.get("content-type").cloned().unwrap_or_default();
                {
                    let mut guard = state_clone.lock().expect("lock state");
                    guard
                        .uploaded_artifacts
                        .insert(artifact_id.to_owned(), (content_type, req.body));
                }
                write_http_response(&mut stream, "200 OK", "text/plain", b"uploaded");
            } else if req.method == "POST"
                && req.path == format!("/api/v1/ingest/bugs/{bug_id}/finalize")
            {
                let parsed: FinalizeBugRequest =
                    serde_json::from_slice(&req.body).expect("valid FinalizeBugRequest JSON");
                {
                    let mut guard = state_clone.lock().expect("lock state");
                    guard.finalize_key_header = req.headers.get("x-bug-smasher-key").cloned();
                    guard.finalize_request = Some(parsed);
                }
                write_http_response(&mut stream, "200 OK", "application/json", br#"{"ok":true}"#);
            } else {
                write_http_response(&mut stream, "404 Not Found", "text/plain", b"not found");
            }
        }
    });

    (base_url, state, handle)
}

#[test]
fn complete_two_step_ingest_protocol_sync() {
    // Expect: 1 POST /bugs + 3 PUT /upload/<id> (screenshot, app_logs, custom_state) + 1 POST /finalize
    let (base_url, state, server_thread) = spawn_mock_ingest_server(5, "bug_int_001");

    let mut cfg = BugSmasherConfig::new(&base_url, "bsk_integration_test_key");
    cfg.project_id = Some("proj_gravitation".to_owned());
    cfg.app_version = Some("0.9.4".to_owned());
    cfg.commit_sha = Some("abc1234".to_owned());
    cfg.platform = BugPlatform::Windows;
    cfg.default_tags = vec!["native".to_owned()];

    let client = BugSmasherClient::new(cfg).expect("create client");
    client.update_environment(|env| {
        env.gpu_renderer = Some("Direct3D 12".to_owned());
        env.viewport_width = Some(1920);
        env.viewport_height = Some(1080);
    });
    client.log(
        LogLevel::Info,
        "renderer",
        "Initialized swapchain for alice@example.com",
    );
    client.log(
        LogLevel::Error,
        "sync",
        "Auth failed: Bearer secret_jwt_token_999",
    );
    client.set_custom_state("scenario", "binary_pulsar");
    client.set_custom_state("fps", 120);
    client.set_custom_state("api_key", "should_be_redacted");

    let rgba = vec![
        255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255,
    ];
    let png_bytes = encode_rgba_to_png(2, 2, &rgba).expect("encode png");

    let mut draft = BugDraft::new(
        "Crash near periapsis for bob@example.com",
        "Triggered with ?token=topsecret123",
    );
    draft.severity = BugSeverity::Critical;
    draft.screenshot_png = Some(png_bytes.clone());

    let result = client.submit_sync(draft).expect("submit_sync succeeded");
    server_thread.join().expect("server thread joined");

    assert_eq!(result.bug_id, "bug_int_001");
    assert_eq!(result.status, BugStatus::Open);
    assert_eq!(result.uploaded_artifact_ids.len(), 3);

    let recorded = state.lock().expect("lock recorded state");
    assert_eq!(
        recorded.ingest_key_header.as_deref(),
        Some("bsk_integration_test_key")
    );
    assert_eq!(
        recorded.finalize_key_header.as_deref(),
        Some("bsk_integration_test_key")
    );

    assert_recorded_ingest_and_artifacts(&recorded, &png_bytes);
}

fn assert_recorded_ingest_and_artifacts(recorded: &RecordedServerState, png_bytes: &[u8]) {
    let ingest_req = recorded
        .ingest_request
        .as_ref()
        .expect("ingest request recorded");
    assert_eq!(ingest_req.project_id.as_deref(), Some("proj_gravitation"));
    assert_eq!(ingest_req.title, "Crash near periapsis for [REDACTED]");
    assert_eq!(ingest_req.description, "Triggered with ?token=[REDACTED]");
    assert_eq!(ingest_req.severity, BugSeverity::Critical);
    assert_eq!(ingest_req.platform, BugPlatform::Windows);
    assert_eq!(
        ingest_req.environment.gpu_renderer.as_deref(),
        Some("Direct3D 12")
    );
    assert_eq!(
        ingest_req.tags.as_deref(),
        Some(&["native".to_owned(), "commit:abc1234".to_owned()][..])
    );

    // Verify screenshot PNG upload bytes, MIME type, PNG magic, and SHA-256 parity
    let (png_ct, uploaded_png) = recorded
        .uploaded_artifacts
        .get("screenshot")
        .expect("screenshot uploaded");
    assert_eq!(png_ct, ArtifactMimeType::Png.as_str());
    assert_eq!(uploaded_png.as_slice(), png_bytes);
    assert_eq!(
        &uploaded_png[..8],
        &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    );
    let png_manifest = ingest_req
        .artifacts
        .iter()
        .find(|a| a.artifact_id == "screenshot")
        .expect("screenshot in manifest");
    assert_eq!(png_manifest.kind, ArtifactKind::Screenshot);
    assert_eq!(png_manifest.sha256, sha256_hex(uploaded_png));

    // Verify app_logs JSON upload bytes, MIME type, redaction, and SHA-256 parity
    let (logs_ct, uploaded_logs) = recorded
        .uploaded_artifacts
        .get("app_logs")
        .expect("app_logs uploaded");
    assert_eq!(logs_ct, ArtifactMimeType::Json.as_str());
    let logs_text = String::from_utf8(uploaded_logs.clone()).expect("valid utf8 logs json");
    assert!(logs_text.contains("Initialized swapchain for [REDACTED]"));
    assert!(logs_text.contains("Auth failed: Bearer [REDACTED]"));
    let logs_manifest = ingest_req
        .artifacts
        .iter()
        .find(|a| a.artifact_id == "app_logs")
        .expect("app_logs in manifest");
    assert_eq!(logs_manifest.sha256, sha256_hex(uploaded_logs));

    // Verify custom_state JSON upload and key redaction
    let (state_ct, uploaded_state) = recorded
        .uploaded_artifacts
        .get("custom_state")
        .expect("custom_state uploaded");
    assert_eq!(state_ct, ArtifactMimeType::Json.as_str());
    let parsed_state: serde_json::Value =
        serde_json::from_slice(uploaded_state).expect("valid custom state json");
    assert_eq!(parsed_state["scenario"], "binary_pulsar");
    assert_eq!(parsed_state["fps"], 120);
    assert_eq!(parsed_state["api_key"], "[REDACTED]");

    // Verify Step 3 finalize payload
    let fin = recorded
        .finalize_request
        .as_ref()
        .expect("finalize request recorded");
    assert_eq!(fin.bug_id, "bug_int_001");
    assert_eq!(
        fin.uploaded_artifact_ids,
        vec![
            "screenshot".to_owned(),
            "app_logs".to_owned(),
            "custom_state".to_owned()
        ]
    );
}

#[test]
fn non_blocking_async_upload_completes_via_poll() {
    // Expect: 1 POST /bugs + 1 PUT /upload/screenshot + 1 POST /finalize
    let (base_url, _state, server_thread) = spawn_mock_ingest_server(3, "bug_async_002");

    let client = BugSmasherClient::new(BugSmasherConfig::new(&base_url, "bsk_async_key"))
        .expect("create client");
    let png = encode_rgba_to_png(1, 1, &[12, 34, 56, 255]).expect("encode 1x1 png");

    let mut draft = BugDraft::new("Async render loop submission", "Should not block frames");
    draft.include_logs = false;
    draft.include_custom_state = false;
    draft.screenshot_png = Some(png);

    let mut handle = client.submit_async(draft);
    let deadline = Instant::now() + Duration::from_secs(5);
    let final_status = loop {
        let status = handle.poll();
        if status != UploadStatus::InProgress {
            break status;
        }
        assert!(Instant::now() < deadline, "async upload timed out");
        thread::sleep(Duration::from_millis(5));
    };

    server_thread.join().expect("server thread joined");

    match final_status {
        UploadStatus::Succeeded(res) => {
            assert_eq!(res.bug_id, "bug_async_002");
            assert_eq!(res.uploaded_artifact_ids, vec!["screenshot".to_owned()]);
        }
        other => panic!("expected UploadStatus::Succeeded, got {other:?}"),
    }
}
