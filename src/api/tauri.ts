import { invoke } from '@tauri-apps/api/core';
import type {
  AppSettings,
  CategoryCard,
  ChannelDetails,
  ChatSendResult,
  DeviceAuthPollResult,
  DeviceAuthStart,
  DownloadedUpdate,
  DropCampaign,
  DropsInventoryResponse,
  EmoteItem,
  FollowedChannelsResponse,
  PersistedState,
  PlaybackTarget,
  SearchResults,
  ShieldStats,
  SidebarRecommendations,
  StreamCard,
  UpdateInfo,
  WatchHistoryEntry,
} from '../types';

interface AndroidBridge {
  setFullscreen?: (enabled: boolean) => void;
  openUrl?: (url: string) => void;
  installApk?: (filePath: string) => string;
}

export const api = {
  getTopStreams: (limit = 24, category?: string) =>
    invoke<StreamCard[]>('get_top_streams', { limit, category: category || null }),

  getTopCategories: (limit = 20) =>
    invoke<CategoryCard[]>('get_top_categories', { limit }),

  getSidebarRecommendations: (
    preferredGames: string[] = [],
    excludeLogins: string[] = [],
    channelsLimit = 18,
    categoriesLimit = 18,
    acceptLanguage?: string,
  ) =>
    invoke<SidebarRecommendations>('get_sidebar_recommendations', {
      preferredGames,
      excludeLogins,
      channelsLimit,
      categoriesLimit,
      acceptLanguage: acceptLanguage || null,
    }),

  searchChannels: (query: string) =>
    invoke<StreamCard[]>('search_channels', { query }),

  searchTwitch: (query: string) =>
    invoke<SearchResults>('search_twitch', { query }),

  startTwitchLogin: () =>
    invoke<DeviceAuthStart>('start_twitch_login'),

  pollTwitchLogin: (deviceCode: string) =>
    invoke<DeviceAuthPollResult>('poll_twitch_login', { deviceCode }),

  logoutTwitch: () =>
    invoke<void>('logout_twitch'),

  getFollowedChannels: () =>
    invoke<FollowedChannelsResponse>('get_followed_channels'),

  openExternalUrl: async (url: string) => {
    const android = (window as unknown as { OpenTwitchAndroid?: AndroidBridge }).OpenTwitchAndroid;
    if (android?.openUrl) {
      android.openUrl(url);
      return;
    }
    try {
      await invoke<void>('open_external_url', { url });
    } catch {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  },

  getChannelDetails: (login: string) =>
    invoke<ChannelDetails>('get_channel_details', { login }),

  setChannelFollow: (broadcasterId: string, follow: boolean) =>
    invoke<void>('set_channel_follow', { broadcasterId, follow }),

  sendChatMessage: (channelLogin: string, broadcasterId: string | null, message: string) =>
    invoke<ChatSendResult>('send_chat_message', {
      channelLogin,
      broadcasterId: broadcasterId || null,
      message,
    }),

  getChannelDrops: (channelLogin: string) =>
    invoke<DropCampaign[]>('get_channel_drops', { channelLogin }),

  getDropsInventory: () =>
    invoke<DropsInventoryResponse>('get_drops_inventory'),

  claimDropReward: (dropInstanceId: string) =>
    invoke<string>('claim_drop_reward', { dropInstanceId }),

  getLivePlaybackUrl: (channel: string) =>
    invoke<PlaybackTarget>('get_live_playback_url', { channel }),

  getVodPlaybackUrl: (vodId: string) =>
    invoke<PlaybackTarget>('get_vod_playback_url', { vodId }),

  getChannelEmotes: (broadcasterId: string) =>
    invoke<EmoteItem[]>('get_channel_emotes', { broadcasterId }),

  getShieldStats: () =>
    invoke<ShieldStats>('get_shield_stats'),

  getPersistedState: () =>
    invoke<PersistedState>('get_persisted_state'),

  updateSettings: (settings: AppSettings) =>
    invoke<AppSettings>('update_settings', { settings }),

  recordWatchHistory: (entry: WatchHistoryEntry) =>
    invoke<WatchHistoryEntry[]>('record_watch_history', { entry }),

  clearWatchHistory: () =>
    invoke<void>('clear_watch_history'),

  checkForUpdate: () =>
    invoke<UpdateInfo>('check_for_update'),

  downloadAndInstallUpdate: (assetUrl: string, assetName: string) =>
    invoke<DownloadedUpdate>('download_and_install_update', { assetUrl, assetName }),

  installAndroidApk: (filePath: string): string => {
    const android = (window as unknown as { OpenTwitchAndroid?: AndroidBridge }).OpenTwitchAndroid;
    if (!android?.installApk) {
      return 'ERROR:Android installer bridge unavailable';
    }
    return android.installApk(filePath);
  },

  setFullscreen: (fullscreen: boolean) =>
    invoke<void>('set_fullscreen', { fullscreen }),
};
