//! Live cross-stack smoke test verifying `bug-smasher-rust` against the actual
//! Node/Fastify `@bug-smasher/api` server bound to `127.0.0.1`.
//!
//! When `BUG_SMASHER_LIVE_API_URL` and `BUG_SMASHER_LIVE_INGEST_KEY` are set,
//! this test executes the real 2-step signed upload + magic-byte finalize flow.
//! When unset (e.g. standalone `cargo test` without Node running), it exits cleanly.

use std::env;
use std::fs;

use bug_smasher_rust::{
    BugDraft, BugPlatform, BugSeverity, BugSmasherClient, BugSmasherConfig, BugStatus, LogLevel,
    encode_rgba_to_png,
};

#[test]
fn uploads_real_png_and_logs_to_live_fastify_api() {
    let Ok(api_url) = env::var("BUG_SMASHER_LIVE_API_URL") else {
        return;
    };
    let Ok(ingest_key) = env::var("BUG_SMASHER_LIVE_INGEST_KEY") else {
        return;
    };
    if api_url.trim().is_empty() || ingest_key.trim().is_empty() {
        return;
    }

    assert!(
        api_url.starts_with("http://127.0.0.1:"),
        "Live Fastify smoke test must connect strictly to 127.0.0.1"
    );

    let mut cfg = BugSmasherConfig::new(&api_url, &ingest_key);
    cfg.project_id = env::var("BUG_SMASHER_LIVE_PROJECT_ID").ok();
    cfg.app_version = Some("1.4.2-native".to_owned());
    cfg.commit_sha = Some("f00dbabe".to_owned());
    cfg.platform = BugPlatform::Windows;
    cfg.default_tags = vec!["rust-native".to_owned(), "wgpu".to_owned()];

    let client = BugSmasherClient::new(cfg).expect("create BugSmasherClient");
    client.update_environment(|env_info| {
        env_info.gpu_renderer = Some("Vulkan / NVIDIA RTX".to_owned());
        env_info.viewport_width = Some(2560);
        env_info.viewport_height = Some(1440);
    });

    client.log(
        LogLevel::Info,
        "wgpu_swapchain",
        "Swapchain configured for engineer@gravitation.space",
    );
    client.log(
        LogLevel::Error,
        "telemetry_uplink",
        "Upstream rejected header Authorization: Bearer synthetic_rust_live_jwt_token",
    );
    client.set_custom_state("solver_mode", "barnes_hut_simd");
    client.set_custom_state("active_bodies", 8192);
    client.set_custom_state("api_key", "must_be_redacted_by_rust_sdk");

    // 4x4 RGBA checkerboard encoded to a real PNG with valid magic bytes + IHDR/IDAT/IEND chunks
    let mut rgba = Vec::with_capacity(4 * 4 * 4);
    for y in 0..4u8 {
        for x in 0..4u8 {
            if (x + y) % 2 == 0 {
                rgba.extend_from_slice(&[37, 99, 235, 255]);
            } else {
                rgba.extend_from_slice(&[245, 158, 11, 255]);
            }
        }
    }
    let png_bytes = encode_rgba_to_png(4, 4, &rgba).expect("encode 4x4 RGBA PNG");
    assert_eq!(
        &png_bytes[..8],
        &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    );

    let mut draft = BugDraft::new(
        "Native wgpu device lost near singularity for ops@gravitation.space",
        "Reproduced with ?token=synthetic_query_secret_777",
    );
    draft.severity = BugSeverity::Critical;
    draft.screenshot_png = Some(png_bytes);

    let result = client
        .submit_sync(draft)
        .expect("live 2-step signed upload and magic-byte finalize against Fastify succeeded");

    assert_ne!(result.bug_id, "");
    assert_eq!(result.status, BugStatus::Open);
    assert_eq!(
        result.uploaded_artifact_ids,
        vec![
            "screenshot".to_owned(),
            "app_logs".to_owned(),
            "custom_state".to_owned(),
        ]
    );

    if let Ok(out_file) = env::var("BUG_SMASHER_LIVE_RESULT_FILE") {
        fs::write(out_file, &result.bug_id).expect("write non-secret bug_id result");
    }
}
