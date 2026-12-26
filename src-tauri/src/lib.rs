pub mod emotes;
pub mod hls_proxy;
pub mod models;
pub mod storage;
pub mod twitch;
pub mod updater;

use emotes::EmoteCache;
use hls_proxy::ProxyState;
use models::{
    AppSettings, AuthAccount, CategoryCard, ChannelDetails, ChatSendResult, DeviceAuthPollResult,
    DeviceAuthStart, DownloadedUpdate, DropCampaign, DropsInventoryResponse, EmoteItem,
    FollowedChannelsResponse, PersistedState, PersistedStateView, PlaybackTarget, SearchResults,
    ShieldStats, SidebarRecommendations, StreamCard, UpdateInfo, WatchHistoryEntry,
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
    pub cache_dir: PathBuf,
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
async fn get_sidebar_recommendations(
    state: State<'_, AppState>,
    preferred_games: Option<Vec<String>>,
    exclude_logins: Option<Vec<String>>,
    channels_limit: Option<u32>,
    categories_limit: Option<u32>,
    accept_language: Option<String>,
) -> Result<SidebarRecommendations, String> {
    let auth = {
        let guard = state.persisted.read().await;
        guard.auth.clone()
    };
    let games = preferred_games.unwrap_or_default();
    let excluded = exclude_logins.unwrap_or_default();
    let lang = accept_language.unwrap_or_default();
    let (recs, refreshed_auth) = twitch::fetch_sidebar_recommendations(
        &state.client,
        auth.as_ref(),
        &lang,
        &games,
        &excluded,
        channels_limit.unwrap_or(18),
        categories_limit.unwrap_or(18),
    )
    .await?;
    if let Some(updated) = refreshed_auth {
        let snapshot = {
            let mut guard = state.persisted.write().await;
            guard.auth = Some(updated);
            guard.clone()
        };
        let _ = storage::save_state(&state.data_dir, &snapshot);
    }
    Ok(recs)
}

#[tauri::command]
async fn search_channels(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<StreamCard>, String> {
    twitch::search_channels(&state.client, &query).await
}

#[tauri::command]
async fn search_twitch(
    state: State<'_, AppState>,
    query: String,
) -> Result<SearchResults, String> {
    twitch::search_twitch(&state.client, &query).await
}

#[tauri::command]
async fn start_twitch_login(state: State<'_, AppState>) -> Result<DeviceAuthStart, String> {
    twitch::start_device_auth(&state.client).await
}

#[tauri::command]
async fn poll_twitch_login(
    state: State<'_, AppState>,
    device_code: String,
) -> Result<DeviceAuthPollResult, String> {
    match twitch::poll_device_auth(&state.client, &device_code).await {
        Ok(twitch::DevicePollOutcome::Pending) => Ok(DeviceAuthPollResult {
            status: "pending".to_string(),
            account: None,
            message: None,
        }),
        Ok(twitch::DevicePollOutcome::SlowDown) => Ok(DeviceAuthPollResult {
            status: "slow_down".to_string(),
            account: None,
            message: None,
        }),
        Ok(twitch::DevicePollOutcome::Expired(msg)) => Ok(DeviceAuthPollResult {
            status: "expired".to_string(),
            account: None,
            message: Some(msg),
        }),
        Ok(twitch::DevicePollOutcome::Authorized(auth)) => {
            let account = AuthAccount::from(&auth);
            let snapshot = {
                let mut guard = state.persisted.write().await;
                guard.auth = Some(auth);
                guard.clone()
            };
            storage::save_state(&state.data_dir, &snapshot)?;
            Ok(DeviceAuthPollResult {
                status: "authorized".to_string(),
                account: Some(account),
                message: None,
            })
        }
        Err(err) if err.starts_with("NETWORK_ERROR:") => Ok(DeviceAuthPollResult {
            status: "network_error".to_string(),
            account: None,
            message: Some(err.trim_start_matches("NETWORK_ERROR:").trim().to_string()),
        }),
        Err(err) => Ok(DeviceAuthPollResult {
            status: "error".to_string(),
            account: None,
            message: Some(err),
        }),
    }
}

#[tauri::command]
async fn logout_twitch(state: State<'_, AppState>) -> Result<(), String> {
    let (token, snapshot) = {
        let mut guard = state.persisted.write().await;
        let token = guard.auth.take().map(|a| a.access_token);
        (token, guard.clone())
    };
    storage::save_state(&state.data_dir, &snapshot)?;
    if let Some(tok) = token {
        twitch::revoke_auth_token(&state.client, &tok).await;
    }
    Ok(())
}

#[tauri::command]
async fn get_followed_channels(
    state: State<'_, AppState>,
) -> Result<FollowedChannelsResponse, String> {
    let auth = {
        let guard = state.persisted.read().await;
        guard.auth.clone()
    };
    let Some(auth) = auth else {
        return Ok(FollowedChannelsResponse::default());
    };
    let (response, refreshed_auth) = twitch::fetch_followed_channels(&state.client, &auth).await?;
    if let Some(updated) = refreshed_auth {
        let snapshot = {
            let mut guard = state.persisted.write().await;
            guard.auth = Some(updated);
            guard.clone()
        };
        let _ = storage::save_state(&state.data_dir, &snapshot);
    }
    Ok(response)
}

#[tauri::command]
async fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err("Only https:// URLs can be opened externally".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", trimmed])
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
async fn get_channel_details(
    state: State<'_, AppState>,
    login: String,
) -> Result<ChannelDetails, String> {
    let auth = {
        let guard = state.persisted.read().await;
        guard.auth.clone()
    };
    let (details, refreshed_auth) =
        twitch::fetch_channel_details(&state.client, &login, auth.as_ref()).await?;
    if let Some(updated) = refreshed_auth {
        let snapshot = {
            let mut guard = state.persisted.write().await;
            guard.auth = Some(updated);
            guard.clone()
        };
        let _ = storage::save_state(&state.data_dir, &snapshot);
    }
    Ok(details)
}

#[tauri::command]
async fn set_channel_follow(
    state: State<'_, AppState>,
    broadcaster_id: String,
    follow: bool,
) -> Result<(), String> {
    let auth = {
        let guard = state.persisted.read().await;
        guard.auth.clone()
    };
    let Some(auth) = auth else {
        return Err("AUTH_REQUIRED: Sign in with Twitch to follow channels.".to_string());
    };
    let refreshed_auth =
        twitch::set_channel_follow(&state.client, &auth, &broadcaster_id, follow).await?;
    if let Some(updated) = refreshed_auth {
        let snapshot = {
            let mut guard = state.persisted.write().await;
            guard.auth = Some(updated);
            guard.clone()
        };
        let _ = storage::save_state(&state.data_dir, &snapshot);
    }
    Ok(())
}

#[tauri::command]
async fn send_chat_message(
    state: State<'_, AppState>,
    channel_login: String,
    broadcaster_id: Option<String>,
    message: String,
) -> Result<ChatSendResult, String> {
    let auth = {
        let guard = state.persisted.read().await;
        guard.auth.clone()
    };
    let Some(auth) = auth else {
        return Err("AUTH_REQUIRED: Sign in with Twitch to send chat messages.".to_string());
    };
    let (res, refreshed_auth) = twitch::send_chat_message(
        &state.client,
        &auth,
        &channel_login,
        broadcaster_id.as_deref(),
        &message,
    )
    .await?;
    if let Some(updated) = refreshed_auth {
        let snapshot = {
            let mut guard = state.persisted.write().await;
            guard.auth = Some(updated);
            guard.clone()
        };
        let _ = storage::save_state(&state.data_dir, &snapshot);
    }
    Ok(res)
}

#[tauri::command]
async fn get_channel_drops(
    state: State<'_, AppState>,
    channel_login: String,
) -> Result<Vec<DropCampaign>, String> {
    let auth = {
        let guard = state.persisted.read().await;
        guard.auth.clone()
    };
    let (campaigns, refreshed_auth) =
        twitch::fetch_channel_drops(&state.client, &channel_login, auth.as_ref()).await?;
    if let Some(updated) = refreshed_auth {
        let snapshot = {
            let mut guard = state.persisted.write().await;
            guard.auth = Some(updated);
            guard.clone()
        };
        let _ = storage::save_state(&state.data_dir, &snapshot);
    }
    Ok(campaigns)
}

#[tauri::command]
async fn get_drops_inventory(
    state: State<'_, AppState>,
) -> Result<DropsInventoryResponse, String> {
    let auth = {
        let guard = state.persisted.read().await;
        guard.auth.clone()
    };
    let Some(auth) = auth else {
        return Ok(DropsInventoryResponse::default());
    };
    let (inventory, refreshed_auth) = twitch::fetch_drops_inventory(&state.client, &auth).await?;
    if let Some(updated) = refreshed_auth {
        let snapshot = {
            let mut guard = state.persisted.write().await;
            guard.auth = Some(updated);
            guard.clone()
        };
        let _ = storage::save_state(&state.data_dir, &snapshot);
    }
    Ok(inventory)
}

#[tauri::command]
async fn claim_drop_reward(
    state: State<'_, AppState>,
    drop_instance_id: String,
) -> Result<String, String> {
    let auth = {
        let guard = state.persisted.read().await;
        guard.auth.clone()
    };
    let Some(auth) = auth else {
        return Err("AUTH_REQUIRED: Sign in with Twitch to claim drops.".to_string());
    };
    let (status, refreshed_auth) =
        twitch::claim_drop_reward(&state.client, &auth, &drop_instance_id).await?;
    if let Some(updated) = refreshed_auth {
        let snapshot = {
            let mut guard = state.persisted.write().await;
            guard.auth = Some(updated);
            guard.clone()
        };
        let _ = storage::save_state(&state.data_dir, &snapshot);
    }
    Ok(status)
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
async fn get_persisted_state(state: State<'_, AppState>) -> Result<PersistedStateView, String> {
    let guard = state.persisted.read().await;
    Ok(PersistedStateView::from(&*guard))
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
async fn check_for_update(state: State<'_, AppState>) -> Result<UpdateInfo, String> {
    updater::check_for_update(&state.client).await
}

#[tauri::command]
async fn download_and_install_update(
    state: State<'_, AppState>,
    asset_url: String,
    asset_name: String,
) -> Result<DownloadedUpdate, String> {
    updater::download_and_launch_update(&state.cache_dir, &asset_url, &asset_name).await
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
            let cache_dir = app
                .path()
                .app_cache_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("open-twitch-cache"));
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
                cache_dir,
                persisted,
                stats,
                emotes: EmoteCache::default(),
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_top_streams,
            get_top_categories,
            get_sidebar_recommendations,
            search_channels,
            search_twitch,
            get_channel_details,
            set_channel_follow,
            send_chat_message,
            get_channel_drops,
            get_drops_inventory,
            claim_drop_reward,
            start_twitch_login,
            poll_twitch_login,
            logout_twitch,
            get_followed_channels,
            open_external_url,
            get_live_playback_url,
            get_vod_playback_url,
            get_channel_emotes,
            get_shield_stats,
            get_persisted_state,
            update_settings,
            record_watch_history,
            clear_watch_history,
            check_for_update,
            download_and_install_update,
            set_fullscreen,
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenTwitch");
}
