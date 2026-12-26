use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamCard {
    pub broadcaster_id: String,
    pub login: String,
    pub display_name: String,
    pub title: String,
    pub game_name: String,
    pub viewer_count: u64,
    pub thumbnail_url: String,
    pub avatar_url: String,
    pub started_at: String,
    pub is_live: bool,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VodCard {
    pub id: String,
    pub title: String,
    pub channel_login: String,
    pub channel_display_name: String,
    pub thumbnail_url: String,
    pub duration_seconds: u64,
    pub view_count: u64,
    pub created_at: String,
    pub game_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryCard {
    pub id: String,
    pub name: String,
    pub display_name: String,
    pub viewers_count: u64,
    pub box_art_url: String,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelDetails {
    pub id: String,
    pub login: String,
    pub display_name: String,
    pub description: String,
    pub avatar_url: String,
    pub followers_count: u64,
    pub is_live: bool,
    #[serde(default)]
    pub is_following: bool,
    pub stream: Option<StreamCard>,
    pub vods: Vec<VodCard>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmoteItem {
    pub code: String,
    pub url: String,
    pub provider: String,
    pub zero_width: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    /// "direct" | "clean_fallback" | "custom_proxy"
    pub shield_mode: String,
    /// Optional user-supplied HLS playlist proxy prefix (e.g. "https://eu.luminous.dev/live/")
    /// Never receives any Twitch auth cookies or credentials.
    pub custom_proxy_url: String,
    pub low_latency: bool,
    pub show_chat: bool,
    pub chat_font_size: u8,
    pub auto_resume_vod: bool,
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            shield_mode: "clean_fallback".to_string(),
            custom_proxy_url: String::new(),
            low_latency: true,
            show_chat: true,
            chat_font_size: 13,
            auto_resume_vod: true,
            auto_check_updates: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchHistoryEntry {
    /// "live" | "vod"
    pub kind: String,
    pub id: String,
    pub channel_login: String,
    pub channel_display_name: String,
    pub title: String,
    pub thumbnail_url: String,
    pub position_seconds: f64,
    pub duration_seconds: f64,
    pub last_watched_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TwitchAuth {
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: String,
    pub user_id: String,
    pub login: String,
    pub display_name: String,
    #[serde(default)]
    pub avatar_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthAccount {
    pub user_id: String,
    pub login: String,
    pub display_name: String,
    pub avatar_url: String,
}

impl From<&TwitchAuth> for AuthAccount {
    fn from(auth: &TwitchAuth) -> Self {
        Self {
            user_id: auth.user_id.clone(),
            login: auth.login.clone(),
            display_name: auth.display_name.clone(),
            avatar_url: auth.avatar_url.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersistedState {
    pub settings: AppSettings,
    pub history: Vec<WatchHistoryEntry>,
    #[serde(default)]
    pub auth: Option<TwitchAuth>,
}

/// Safe projection of PersistedState returned to the WebView (never exposes OAuth tokens).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedStateView {
    pub settings: AppSettings,
    pub history: Vec<WatchHistoryEntry>,
    pub account: Option<AuthAccount>,
}

impl From<&PersistedState> for PersistedStateView {
    fn from(state: &PersistedState) -> Self {
        Self {
            settings: state.settings.clone(),
            history: state.history.clone(),
            account: state.auth.as_ref().map(AuthAccount::from),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceAuthStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub verification_uri_complete: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceAuthPollResult {
    /// "pending" | "authorized" | "slow_down" | "expired" | "error"
    pub status: String,
    pub account: Option<AuthAccount>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowedChannel {
    pub broadcaster_id: String,
    pub login: String,
    pub display_name: String,
    pub avatar_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FollowedChannelsResponse {
    pub live: Vec<StreamCard>,
    pub offline: Vec<FollowedChannel>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchResults {
    pub categories: Vec<CategoryCard>,
    pub matched_category: Option<CategoryCard>,
    pub category_streams: Vec<StreamCard>,
    pub channels: Vec<StreamCard>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SidebarRecommendations {
    pub channels: Vec<StreamCard>,
    pub categories: Vec<CategoryCard>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ShieldStats {
    pub ads_detected: u64,
    pub ads_filtered: u64,
    pub fallback_switches: u64,
    pub active_mode: String,
    pub last_ad_at: Option<i64>,
    pub proxy_port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackTarget {
    pub playlist_url: String,
    pub proxy_port: u16,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSendResult {
    pub sent: bool,
    pub message_id: String,
    pub drop_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DropBenefit {
    pub id: String,
    pub name: String,
    pub image_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeBasedDrop {
    pub id: String,
    pub name: String,
    pub required_minutes_watched: u64,
    pub current_minutes_watched: u64,
    pub is_claimed: bool,
    pub drop_instance_id: Option<String>,
    pub benefits: Vec<DropBenefit>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DropCampaign {
    pub id: String,
    pub name: String,
    pub status: String,
    pub game_name: String,
    pub game_box_art_url: String,
    pub start_at: String,
    pub end_at: String,
    pub details_url: String,
    pub is_account_connected: bool,
    pub drops: Vec<TimeBasedDrop>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimedDropItem {
    pub id: String,
    pub name: String,
    pub game_name: String,
    pub image_url: String,
    pub total_count: u64,
    pub last_awarded_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DropsInventoryResponse {
    pub in_progress: Vec<DropCampaign>,
    pub active_campaigns: Vec<DropCampaign>,
    pub claimed: Vec<ClaimedDropItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub release_notes: String,
    pub published_at: String,
    pub platform: String,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: u64,
    pub can_install_in_app: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedUpdate {
    pub file_path: String,
    pub platform: String,
    pub launched: bool,
}
