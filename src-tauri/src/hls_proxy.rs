use crate::models::{PersistedState, ShieldStats};
use crate::twitch;
use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use chrono::Utc;
use reqwest::Client;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use tower_http::cors::{Any, CorsLayer};
use url::Url;

#[derive(Clone)]
pub struct ProxyState {
    pub client: Client,
    pub persisted: Arc<RwLock<PersistedState>>,
    pub stats: Arc<RwLock<ShieldStats>>,
    /// Cache of clean backup variant URLs per channel for fallback switching.
    pub backup_variants: Arc<RwLock<HashMap<String, String>>>,
}

#[derive(Deserialize)]
pub struct ProxyQuery {
    pub url: String,
    pub channel: Option<String>,
}

/// Start the local loopback-only HLS proxy server on 127.0.0.1:0 and return its bound port.
pub async fn start_hls_proxy(state: ProxyState) -> Result<u16, String> {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/live/{channel}", get(handle_live_master))
        .route("/vod/{vod_id}", get(handle_vod_master))
        .route("/proxy", get(handle_proxy))
        .layer(cors)
        .with_state(state);

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("Failed to bind local HLS proxy: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to get proxy local addr: {e}"))?
        .port();

    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app).await {
            eprintln!("[OpenTwitch HLS Proxy] server error: {e}");
        }
    });

    Ok(port)
}

async fn handle_live_master(
    State(state): State<ProxyState>,
    Path(raw_channel): Path<String>,
) -> Response {
    let channel = raw_channel
        .trim_end_matches(".m3u8")
        .trim()
        .to_lowercase();

    let (mode, custom_proxy) = {
        let guard = state.persisted.read().await;
        (
            guard.settings.shield_mode.clone(),
            guard.settings.custom_proxy_url.clone(),
        )
    };

    {
        let mut stats = state.stats.write().await;
        stats.active_mode = mode.clone();
    }

    let proxy_opt = if mode == "custom_proxy" && !custom_proxy.trim().is_empty() {
        Some(custom_proxy.as_str())
    } else {
        None
    };

    let primary_player_type = if mode == "clean_fallback" {
        "site"
    } else {
        "embed"
    };

    let master = match twitch::fetch_live_master_playlist(
        &state.client,
        &channel,
        primary_player_type,
        proxy_opt,
    )
    .await
    {
        Ok(m) => m,
        Err(e) => return (StatusCode::BAD_GATEWAY, e).into_response(),
    };

    // Pre-fetch a clean backup variant URL using `embed` playerType in background if in clean_fallback mode.
    if mode == "clean_fallback" {
        let bg_client = state.client.clone();
        let bg_channel = channel.clone();
        let bg_backups = state.backup_variants.clone();
        tokio::spawn(async move {
            if let Ok(backup_master) =
                twitch::fetch_live_master_playlist(&bg_client, &bg_channel, "embed", None).await
            {
                if let Some(best_url) = extract_first_variant_url(&backup_master) {
                    let mut map = bg_backups.write().await;
                    map.insert(bg_channel, best_url);
                }
            }
        });
    }

    let rewritten = rewrite_master_playlist(&master, Some(&channel));
    (
        StatusCode::OK,
        [(
            header::CONTENT_TYPE,
            "application/vnd.apple.mpegurl; charset=utf-8",
        )],
        rewritten,
    )
        .into_response()
}

async fn handle_vod_master(
    State(state): State<ProxyState>,
    Path(raw_vod_id): Path<String>,
) -> Response {
    let vod_id = raw_vod_id.trim_end_matches(".m3u8").trim().to_string();

    let master = match twitch::fetch_vod_master_playlist(&state.client, &vod_id).await {
        Ok(m) => m,
        Err(e) => return (StatusCode::BAD_GATEWAY, e).into_response(),
    };

    let rewritten = rewrite_master_playlist(&master, None);
    (
        StatusCode::OK,
        [(
            header::CONTENT_TYPE,
            "application/vnd.apple.mpegurl; charset=utf-8",
        )],
        rewritten,
    )
        .into_response()
}

async fn handle_proxy(
    State(state): State<ProxyState>,
    Query(query): Query<ProxyQuery>,
) -> Response {
    let custom_proxy = {
        let guard = state.persisted.read().await;
        guard.settings.custom_proxy_url.clone()
    };

    if !is_allowed_upstream_url(&query.url, &custom_proxy) {
        return (
            StatusCode::FORBIDDEN,
            "Blocked upstream host (not on Twitch/CDN allowlist)",
        )
            .into_response();
    }

    let resp = match state.client.get(&query.url).send().await {
        Ok(r) => r,
        Err(e) => return (StatusCode::BAD_GATEWAY, format!("Upstream fetch failed: {e}")).into_response(),
    };

    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();

    let is_playlist = query.url.contains(".m3u8")
        || content_type.contains("mpegurl")
        || content_type.contains("m3u");

    if !is_playlist {
        let bytes = match resp.bytes().await {
            Ok(b) => b,
            Err(e) => return (StatusCode::BAD_GATEWAY, format!("Failed to read segment: {e}")).into_response(),
        };
        return (status, [(header::CONTENT_TYPE, content_type)], bytes).into_response();
    }

    let body = match resp.text().await {
        Ok(t) => t,
        Err(e) => return (StatusCode::BAD_GATEWAY, format!("Failed to read playlist: {e}")).into_response(),
    };

    let mode = {
        let guard = state.persisted.read().await;
        guard.settings.shield_mode.clone()
    };

    let analysis = analyze_and_filter_media_playlist(&body, &query.url);

    if analysis.has_stitched_ad {
        let mut stats = state.stats.write().await;
        stats.ads_detected += 1;
        stats.ads_filtered += analysis.filtered_segments as u64;
        stats.last_ad_at = Some(Utc::now().timestamp());
        drop(stats);

        // Attempt clean backup playlist fallback if configured and we have a channel.
        if mode == "clean_fallback" {
            if let Some(ch) = query.channel.as_deref() {
                if let Some(clean_playlist) = try_fetch_clean_backup(&state, ch).await {
                    let mut stats = state.stats.write().await;
                    stats.fallback_switches += 1;
                    return (
                        StatusCode::OK,
                        [(
                            header::CONTENT_TYPE,
                            "application/vnd.apple.mpegurl; charset=utf-8",
                        )],
                        clean_playlist,
                    )
                        .into_response();
                }
            }
        }
    }

    (
        status,
        [(
            header::CONTENT_TYPE,
            "application/vnd.apple.mpegurl; charset=utf-8",
        )],
        analysis.playlist,
    )
        .into_response()
}

async fn try_fetch_clean_backup(state: &ProxyState, channel: &str) -> Option<String> {
    let backup_url = {
        let map = state.backup_variants.read().await;
        map.get(channel).cloned()
    };

    let variant_url = match backup_url {
        Some(u) => u,
        None => {
            let master =
                twitch::fetch_live_master_playlist(&state.client, channel, "embed", None)
                    .await
                    .ok()?;
            let first = extract_first_variant_url(&master)?;
            let mut map = state.backup_variants.write().await;
            map.insert(channel.to_string(), first.clone());
            first
        }
    };

    let resp = state.client.get(&variant_url).send().await.ok()?;
    if !resp.status().is_success() {
        let mut map = state.backup_variants.write().await;
        map.remove(channel);
        return None;
    }

    let text = resp.text().await.ok()?;
    let backup_analysis = analyze_and_filter_media_playlist(&text, &variant_url);
    if backup_analysis.has_stitched_ad {
        return None;
    }

    Some(backup_analysis.playlist)
}

/// SSRF guard: only allow upstream requests to known Twitch/CDN hosts or the user's configured proxy host.
pub fn is_allowed_upstream_url(raw_url: &str, custom_proxy_url: &str) -> bool {
    let Ok(parsed) = Url::parse(raw_url) else {
        return false;
    };
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let host_lower = host.to_lowercase();

    let allowed_suffixes = [
        ".ttvnw.net",
        ".twitch.tv",
        ".jtvnw.net",
        ".cloudfront.net",
        ".akamaihd.net",
        ".akamaized.net",
        ".fastly.net",
        ".llnwd.net",
    ];

    if allowed_suffixes
        .iter()
        .any(|s| host_lower.ends_with(s) || host_lower == &s[1..])
    {
        return true;
    }

    if !custom_proxy_url.trim().is_empty() {
        if let Ok(proxy_parsed) = Url::parse(custom_proxy_url.trim()) {
            if let Some(proxy_host) = proxy_parsed.host_str() {
                if host_lower == proxy_host.to_lowercase() {
                    return true;
                }
            }
        }
    }

    false
}

pub fn extract_first_variant_url(master_m3u8: &str) -> Option<String> {
    for line in master_m3u8.lines() {
        let trimmed = line.trim();
        if !trimmed.is_empty() && !trimmed.starts_with('#') && trimmed.starts_with("http") {
            return Some(trimmed.to_string());
        }
    }
    None
}

/// Rewrite variant stream URLs in a master HLS playlist to route through `/proxy`.
pub fn rewrite_master_playlist(master_m3u8: &str, channel: Option<&str>) -> String {
    let mut out = Vec::new();
    for line in master_m3u8.lines() {
        let trimmed = line.trim();
        if !trimmed.is_empty() && !trimmed.starts_with('#') {
            let mut proxied = format!("/proxy?url={}", urlencoding::encode(trimmed));
            if let Some(ch) = channel {
                proxied.push_str("&channel=");
                proxied.push_str(&urlencoding::encode(ch));
            }
            out.push(proxied);
        } else {
            out.push(line.to_string());
        }
    }
    out.join("\n")
}

#[derive(Debug)]
pub struct MediaPlaylistAnalysis {
    pub playlist: String,
    pub has_stitched_ad: bool,
    pub filtered_segments: usize,
}

/// Inspect a media HLS playlist for Twitch stitched ad markers (`twitch-stitched-ad`, `Amazon`, etc.),
/// resolve relative segment URLs against the playlist's base URL, and strip ad date-range markers.
pub fn analyze_and_filter_media_playlist(m3u8: &str, playlist_url: &str) -> MediaPlaylistAnalysis {
    let base = Url::parse(playlist_url).ok();
    let lines: Vec<&str> = m3u8.lines().collect();
    let mut out: Vec<String> = Vec::with_capacity(lines.len());
    let mut has_stitched_ad = false;
    let mut filtered_segments = 0usize;
    let mut skip_next_uri = false;

    for line in &lines {
        let trimmed = line.trim();

        if trimmed.starts_with("#EXT-X-DATERANGE")
            && (trimmed.contains("twitch-stitched-ad")
                || trimmed.contains("stitched-ad")
                || trimmed.contains("SCTE35-OUT"))
        {
            has_stitched_ad = true;
            // Strip ad date-range metadata from the playlist delivered to the player.
            continue;
        }

        if trimmed.starts_with("#EXT-X-TWITCH-PREFETCH:") {
            let uri = trimmed.trim_start_matches("#EXT-X-TWITCH-PREFETCH:").trim();
            if uri.contains("stitched") {
                has_stitched_ad = true;
                continue;
            }
            if let Some(resolved) = resolve_url(&base, uri) {
                out.push(format!("#EXT-X-TWITCH-PREFETCH:{}", resolved));
            } else {
                out.push((*line).to_string());
            }
            continue;
        }

        if trimmed.starts_with("#EXTINF:") {
            let lower = trimmed.to_lowercase();
            // Twitch marks stitched ad segments with non-"live" EXTINF titles such as "Amazon" or "stitched".
            let is_ad_extinf = lower.contains("amazon")
                || lower.contains("stitched")
                || lower.contains("twitch-ad");
            if is_ad_extinf {
                has_stitched_ad = true;
                filtered_segments += 1;
                skip_next_uri = true;
                continue;
            }
            out.push((*line).to_string());
            continue;
        }

        if !trimmed.is_empty() && !trimmed.starts_with('#') {
            if skip_next_uri {
                skip_next_uri = false;
                continue;
            }
            if let Some(resolved) = resolve_url(&base, trimmed) {
                out.push(resolved);
            } else {
                out.push((*line).to_string());
            }
            continue;
        }

        out.push((*line).to_string());
    }

    MediaPlaylistAnalysis {
        playlist: out.join("\n"),
        has_stitched_ad,
        filtered_segments,
    }
}

fn resolve_url(base: &Option<Url>, candidate: &str) -> Option<String> {
    if candidate.starts_with("http://") || candidate.starts_with("https://") {
        return Some(candidate.to_string());
    }
    base.as_ref()
        .and_then(|b| b.join(candidate).ok())
        .map(|u| u.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_twitch_cdn_hosts_and_blocks_arbitrary_hosts() {
        assert!(is_allowed_upstream_url(
            "https://video-weaver.jfk04.hls.ttvnw.net/v1/playlist/abc.m3u8",
            ""
        ));
        assert!(is_allowed_upstream_url(
            "https://d2vjef5jvl6bfs.cloudfront.net/abc/chunked/index-dvr.m3u8",
            ""
        ));
        assert!(!is_allowed_upstream_url("http://127.0.0.1:8080/secret", ""));
        assert!(!is_allowed_upstream_url("https://evil.example.com/foo.m3u8", ""));
        assert!(is_allowed_upstream_url(
            "https://my-proxy.example.org/live/channel.m3u8",
            "https://my-proxy.example.org/live/"
        ));
    }

    #[test]
    fn rewrites_master_playlist_variants_to_local_proxy() {
        let sample = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080\nhttps://video-weaver.sjc05.hls.ttvnw.net/v1/playlist/123.m3u8";
        let out = rewrite_master_playlist(sample, Some("shroud"));
        assert!(out.contains("/proxy?url=https%3A%2F%2Fvideo-weaver.sjc05.hls.ttvnw.net"));
        assert!(out.contains("&channel=shroud"));
    }

    #[test]
    fn detects_and_filters_stitched_ads_in_media_playlist() {
        let playlist = "\
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:2
#EXT-X-DATERANGE:ID=\"stitched-ad-123\",CLASS=\"twitch-stitched-ad\",DURATION=30.0
#EXTINF:2.000,Amazon|12345
https://d2nvs31859zcd8.cloudfront.net/ad_seg_1.ts
#EXTINF:2.000,live
seg_live_100.ts
";
        let res = analyze_and_filter_media_playlist(
            playlist,
            "https://video-weaver.jfk04.hls.ttvnw.net/v1/playlist/index.m3u8",
        );
        assert!(res.has_stitched_ad);
        assert_eq!(res.filtered_segments, 1);
        assert!(!res.playlist.contains("twitch-stitched-ad"));
        assert!(!res.playlist.contains("ad_seg_1.ts"));
        assert!(res
            .playlist
            .contains("https://video-weaver.jfk04.hls.ttvnw.net/v1/playlist/seg_live_100.ts"));
    }
}
