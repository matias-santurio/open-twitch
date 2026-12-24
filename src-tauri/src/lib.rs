pub mod emotes;
pub mod hls_proxy;
pub mod models;
pub mod storage;
pub mod twitch;

use chrono::Utc;
use emotes::EmoteCache;
use hls_proxy::ProxyState;
use models::{
    AppSettings, CategoryCard, ChannelDetails, EmoteItem, FavoriteChannel, PersistedState,
    PlaybackTarget, ShieldStats, StreamCard, WatchHistoryEntry,
};
use reqwest::Client;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Manager, State};
use tokio::sync::RwLock;

pub struct AppState {
    pub client: Client,
    pub proxy_port: u16,
    pub data_dir: PathBuf,
    pub persisted: Arc<RwLock<PersistedState>>,
    pub stats: Arc<RwLock<ShieldStats>>,
    pub emotes: EmoteCache,
}

#[tauri::command]
async fn get_top_streams(
    state: State<'_, AppState>,
    limit: Option<u32>,
    category: Option<String>,
) -> Result<Vec<StreamCard>, String> {
    twitch::fetch_top_streams(&state.client, limit.unwrap_or(24), category).await
}

#[tauri::command]
async fn get_top_categories(
    state: State<'_, AppState>,
    limit: Option<u32>,
) -> Result<Vec<CategoryCard>, String> {
    twitch::fetch_top_categories(&state.client, limit.unwrap_or(20)).await
}

#[tauri::command]
async fn search_channels(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<StreamCard>, String> {
    twitch::search_channels(&state.client, &query).await
}

#[tauri::command]
async fn get_channel_details(
    state: State<'_, AppState>,
    login: String,
) -> Result<ChannelDetails, String> {
    twitch::fetch_channel_details(&state.client, &login).await
}

#[tauri::command]
async fn get_favorites_status(state: State<'_, AppState>) -> Result<Vec<StreamCard>, String> {
    let logins: Vec<String> = {
        let guard = state.persisted.read().await;
        guard.favorites.iter().map(|f| f.login.clone()).collect()
    };
    twitch::fetch_favorites_live_status(&state.client, &logins).await
}

#[tauri::command]
async fn get_live_playback_url(
    state: State<'_, AppState>,
    channel: String,
) -> Result<PlaybackTarget, String> {
    let clean = channel.trim().to_lowercase();
    if clean.is_empty() {
        return Err("Channel name is empty".to_string());
    }
    let mode = {
        let guard = state.persisted.read().await;
        guard.settings.shield_mode.clone()
    };
    Ok(PlaybackTarget {
        playlist_url: format!(
            "http://127.0.0.1:{}/live/{}.m3u8",
            state.proxy_port,
            urlencoding::encode(&clean)
        ),
        proxy_port: state.proxy_port,
        mode,
    })
}

#[tauri::command]
async fn get_vod_playback_url(
    state: State<'_, AppState>,
    vod_id: String,
) -> Result<PlaybackTarget, String> {
    let clean = vod_id.trim().to_string();
    if clean.is_empty() {
        return Err("VOD ID is empty".to_string());
    }
    let mode = {
        let guard = state.persisted.read().await;
        guard.settings.shield_mode.clone()
    };
    Ok(PlaybackTarget {
        playlist_url: format!(
            "http://127.0.0.1:{}/vod/{}.m3u8",
            state.proxy_port,
            urlencoding::encode(&clean)
        ),
        proxy_port: state.proxy_port,
        mode,
    })
}

#[tauri::command]
async fn get_channel_emotes(
    state: State<'_, AppState>,
    broadcaster_id: String,
) -> Result<Vec<EmoteItem>, String> {
    Ok(state
        .emotes
        .get_channel_emotes(&state.client, &broadcaster_id)
        .await)
}

#[tauri::command]
async fn get_shield_stats(state: State<'_, AppState>) -> Result<ShieldStats, String> {
    let mut stats = state.stats.read().await.clone();
    stats.proxy_port = state.proxy_port;
    Ok(stats)
}

#[tauri::command]
async fn get_persisted_state(state: State<'_, AppState>) -> Result<PersistedState, String> {
    Ok(state.persisted.read().await.clone())
}

#[tauri::command]
async fn update_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    let snapshot = {
        let mut guard = state.persisted.write().await;
        guard.settings = settings.clone();
        guard.clone()
    };
    storage::save_state(&state.data_dir, &snapshot)?;
    Ok(settings)
}

#[tauri::command]
async fn toggle_favorite(
    state: State<'_, AppState>,
    login: String,
    display_name: String,
    avatar_url: String,
) -> Result<Vec<FavoriteChannel>, String> {
    let clean = login.trim().to_lowercase();
    let snapshot = {
        let mut guard = state.persisted.write().await;
        if let Some(idx) = guard.favorites.iter().position(|f| f.login == clean) {
            guard.favorites.remove(idx);
        } else {
            guard.favorites.insert(
                0,
                FavoriteChannel {
                    login: clean,
                    display_name,
                    avatar_url,
                    added_at: Utc::now().timestamp(),
                },
            );
        }
        guard.clone()
    };
    storage::save_state(&state.data_dir, &snapshot)?;
    Ok(snapshot.favorites)
}

#[tauri::command]
async fn record_watch_history(
    state: State<'_, AppState>,
    entry: WatchHistoryEntry,
) -> Result<Vec<WatchHistoryEntry>, String> {
    let snapshot = {
        let mut guard = state.persisted.write().await;
        guard
            .history
            .retain(|h| !(h.kind == entry.kind && h.id == entry.id));
        guard.history.insert(0, entry);
        guard.history.truncate(80);
        guard.clone()
    };
    storage::save_state(&state.data_dir, &snapshot)?;
    Ok(snapshot.history)
}

#[tauri::command]
async fn clear_watch_history(state: State<'_, AppState>) -> Result<(), String> {
    let snapshot = {
        let mut guard = state.persisted.write().await;
        guard.history.clear();
        guard.clone()
    };
    storage::save_state(&state.data_dir, &snapshot)?;
    Ok(())
}

#[tauri::command]
async fn set_fullscreen(window: tauri::WebviewWindow, fullscreen: bool) -> Result<(), String> {
    #[cfg(desktop)]
    {
        window
            .set_fullscreen(fullscreen)
            .map_err(|e| format!("Failed to toggle fullscreen: {e}"))?;
    }
    #[cfg(not(desktop))]
    {
        let _ = (window, fullscreen);
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("open-twitch"));
            let initial_state = storage::load_state(&data_dir);
            let active_mode = initial_state.settings.shield_mode.clone();

            let client = twitch::build_http_client();
            let persisted = Arc::new(RwLock::new(initial_state));
            let stats = Arc::new(RwLock::new(ShieldStats {
                active_mode,
                ..Default::default()
            }));

            let proxy_state = ProxyState {
                client: client.clone(),
                persisted: persisted.clone(),
                stats: stats.clone(),
                backup_variants: Arc::new(RwLock::new(HashMap::new())),
            };

            let proxy_port = tauri::async_runtime::block_on(async move {
                hls_proxy::start_hls_proxy(proxy_state).await
            })
            .expect("failed to start local HLS proxy");

            app.manage(AppState {
                client,
                proxy_port,
                data_dir,
                persisted,
                stats,
                emotes: EmoteCache::default(),
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_top_streams,
            get_top_categories,
            search_channels,
            get_channel_details,
            get_favorites_status,
            get_live_playback_url,
            get_vod_playback_url,
            get_channel_emotes,
            get_shield_stats,
            get_persisted_state,
            update_settings,
            toggle_favorite,
            record_watch_history,
            clear_watch_history,
            set_fullscreen,
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenTwitch");
}
