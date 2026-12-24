use crate::models::{PersistedState, ShieldStats};
use crate::twitch;
use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderName, HeaderValue, StatusCode},
    middleware::{self, Next},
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

async fn add_pna_header(req: axum::extract::Request, next: Next) -> Response {
    let mut res = next.run(req).await;
    res.headers_mut().insert(
        HeaderName::from_static("access-control-allow-private-network"),
        HeaderValue::from_static("true"),
    );
    res
}

/// Build the Axum router for the local HLS proxy with CORS and Private Network Access headers
/// applied to both OPTIONS preflights and GET responses.
pub fn build_proxy_router(state: ProxyState) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any)
        .allow_private_network(true);

    Router::new()
        .route("/live/{channel}", get(handle_live_master))
        .route("/vod/{vod_id}", get(handle_vod_master))
        .route("/proxy", get(handle_proxy))
        .layer(cors)
        .layer(middleware::from_fn(add_pna_header))
        .with_state(state)
}

/// Start the local loopback-only HLS proxy server on 127.0.0.1:0 and return its bound port.
pub async fn start_hls_proxy(state: ProxyState) -> Result<u16, String> {
    let app = build_proxy_router(state);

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

    // Never return an empty 0-segment playlist to hls.js, otherwise playback stalls on a black screen.
    let final_playlist = if analysis.remaining_segments == 0 {
        resolve_media_playlist_urls(&body, &query.url)
    } else {
        analysis.playlist
    };

    (
        status,
        [(
            header::CONTENT_TYPE,
            "application/vnd.apple.mpegurl; charset=utf-8",
        )],
        final_playlist,
    )
        .into_response()
}

async fn try_fetch_clean_backup(state: &ProxyState, channel: &str) -> Option<String> {
    // First try cached backup variant if available
    let cached_url = {
        let map = state.backup_variants.read().await;
        map.get(channel).cloned()
    };
    if let Some(variant_url) = cached_url {
        if let Ok(resp) = state.client.get(&variant_url).send().await {
            if resp.status().is_success() {
                if let Ok(text) = resp.text().await {
                    let backup_analysis = analyze_and_filter_media_playlist(&text, &variant_url);
                    if !backup_analysis.has_stitched_ad && backup_analysis.remaining_segments > 0 {
                        return Some(backup_analysis.playlist);
                    }
                }
            } else {
                let mut map = state.backup_variants.write().await;
                map.remove(channel);
            }
        }
    }

    // Try alternate player types in descending quality order
    for player_type in ["embed", "popout", "autoplay"] {
        let Ok(master) =
            twitch::fetch_live_master_playlist(&state.client, channel, player_type, None).await
        else {
            continue;
        };
        let Some(variant_url) = extract_first_variant_url(&master) else {
            continue;
        };
        let Ok(resp) = state.client.get(&variant_url).send().await else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(text) = resp.text().await else {
            continue;
        };
        let backup_analysis = analyze_and_filter_media_playlist(&text, &variant_url);
        if !backup_analysis.has_stitched_ad && backup_analysis.remaining_segments > 0 {
            let mut map = state.backup_variants.write().await;
            map.insert(channel.to_string(), variant_url);
            return Some(backup_analysis.playlist);
        }
    }

    None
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
    pub remaining_segments: usize,
}

/// Resolve relative segment/prefetch/map URLs without filtering out segments (used as safe fallback
/// when a media playlist contains only pre-roll ad segments and no clean backup is available).
pub fn resolve_media_playlist_urls(m3u8: &str, playlist_url: &str) -> String {
    let base = Url::parse(playlist_url).ok();
    m3u8.lines()
        .map(|line| {
            let trimmed = line.trim();
            if !trimmed.is_empty() && !trimmed.starts_with('#') {
                resolve_url(&base, trimmed).unwrap_or_else(|| line.to_string())
            } else if trimmed.starts_with("#EXT-X-TWITCH-PREFETCH:") {
                let uri = trimmed.trim_start_matches("#EXT-X-TWITCH-PREFETCH:").trim();
                resolve_url(&base, uri)
                    .map(|r| format!("#EXT-X-TWITCH-PREFETCH:{r}"))
                    .unwrap_or_else(|| line.to_string())
            } else if trimmed.starts_with("#EXT-X-MAP:") {
                resolve_quoted_uri_attribute(&base, trimmed).unwrap_or_else(|| line.to_string())
            } else {
                line.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Inspect a media HLS playlist for Twitch stitched ad markers (`twitch-stitched-ad`, `Amazon`, etc.),
/// resolve relative segment URLs against the playlist's base URL, and strip ad date-range markers.
pub fn analyze_and_filter_media_playlist(m3u8: &str, playlist_url: &str) -> MediaPlaylistAnalysis {
    let base = Url::parse(playlist_url).ok();
    let lines: Vec<&str> = m3u8.lines().collect();
    let mut out: Vec<String> = Vec::with_capacity(lines.len());
    let mut has_stitched_ad = false;
    let mut filtered_segments = 0usize;
    let mut remaining_segments = 0usize;
    let mut skip_next_uri = false;

    for line in &lines {
        let trimmed = line.trim();

        if trimmed.starts_with("#EXT-X-DATERANGE")
            && (trimmed.contains("twitch-stitched-ad")
                || trimmed.contains("stitched-ad")
                || trimmed.contains("twitch-ad-quartile")
                || trimmed.contains("SCTE35-OUT"))
        {
            has_stitched_ad = true;
            // Strip ad date-range metadata from the playlist delivered to the player.
            continue;
        }

        if trimmed.starts_with("#EXT-X-MAP:") {
            out.push(
                resolve_quoted_uri_attribute(&base, trimmed).unwrap_or_else(|| (*line).to_string()),
            );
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
            remaining_segments += 1;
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
        remaining_segments,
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

fn resolve_quoted_uri_attribute(base: &Option<Url>, tag_line: &str) -> Option<String> {
    let uri_key = "URI=\"";
    let start = tag_line.find(uri_key)? + uri_key.len();
    let rest = &tag_line[start..];
    let end = rest.find('"')?;
    let raw_uri = &rest[..end];
    let resolved = resolve_url(base, raw_uri)?;
    Some(format!(
        "{}{}{}",
        &tag_line[..start],
        resolved,
        &rest[end..]
    ))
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

    #[test]
    fn resolves_relative_ext_x_map_uri_in_fmp4_playlists() {
        let playlist = "\
#EXTM3U
#EXT-X-VERSION:6
#EXT-X-MAP:URI=\"init.mp4\"
#EXTINF:2.000,live
seg_1.mp4
";
        let res = analyze_and_filter_media_playlist(
            playlist,
            "https://ae6efad49b8a.j.cloudfront.hls.ttvnw.net/v1/segment/index.m3u8",
        );
        assert!(res.playlist.contains(
            "#EXT-X-MAP:URI=\"https://ae6efad49b8a.j.cloudfront.hls.ttvnw.net/v1/segment/init.mp4\""
        ));
        assert!(res.playlist.contains(
            "https://ae6efad49b8a.j.cloudfront.hls.ttvnw.net/v1/segment/seg_1.mp4"
        ));
    }

    #[tokio::test]
    async fn options_preflight_includes_private_network_header() {
        let client = twitch::build_http_client();
        let state = ProxyState {
            client: client.clone(),
            persisted: Arc::new(RwLock::new(PersistedState::default())),
            stats: Arc::new(RwLock::new(ShieldStats::default())),
            backup_variants: Arc::new(RwLock::new(HashMap::new())),
        };
        let port = start_hls_proxy(state).await.unwrap();
        let resp = client
            .request(
                reqwest::Method::OPTIONS,
                format!("http://127.0.0.1:{port}/live/test.m3u8"),
            )
            .header("Origin", "http://tauri.localhost")
            .header("Access-Control-Request-Method", "GET")
            .header("Access-Control-Request-Private-Network", "true")
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(
            resp.headers()
                .get("access-control-allow-private-network")
                .and_then(|v| v.to_str().ok()),
            Some("true")
        );
    }

    #[tokio::test]
    #[ignore = "hits live Twitch via local hls_proxy"]
    async fn live_proxy_e2e() {
        let client = twitch::build_http_client();
        let streams = twitch::fetch_top_streams(&client, 3, None).await.unwrap();
        let ch = &streams[0].login;
        let state = ProxyState {
            client: client.clone(),
            persisted: Arc::new(RwLock::new(PersistedState::default())),
            stats: Arc::new(RwLock::new(ShieldStats::default())),
            backup_variants: Arc::new(RwLock::new(HashMap::new())),
        };
        let port = start_hls_proxy(state).await.unwrap();
        let master_url = format!("http://127.0.0.1:{port}/live/{ch}.m3u8?r=0");
        let resp = client.get(&master_url).send().await.unwrap();
        println!("MASTER status={} ct={:?}", resp.status(), resp.headers().get("content-type"));
        let master = resp.text().await.unwrap();
        println!("MASTER head:\n{}", master.lines().take(12).collect::<Vec<_>>().join("\n"));
        let first_proxy_line = master.lines().find(|l| l.starts_with("/proxy?")).expect("no rewritten /proxy line");
        let media_url = format!("http://127.0.0.1:{port}{first_proxy_line}");
        let mresp = client.get(&media_url).send().await.unwrap();
        println!("MEDIA status={} ct={:?}", mresp.status(), mresp.headers().get("content-type"));
        let media = mresp.text().await.unwrap();
        println!("MEDIA len={} lines={}\nHEAD:\n{}", media.len(), media.lines().count(), media.lines().take(20).collect::<Vec<_>>().join("\n"));
        assert!(media.contains("#EXTINF:"), "Media playlist has NO EXTINF segments!");
    }
}
