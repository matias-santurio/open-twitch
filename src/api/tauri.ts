import { invoke } from '@tauri-apps/api/core';
import type {
  AppSettings,
  CategoryCard,
  ChannelDetails,
  DeviceAuthPollResult,
  DeviceAuthStart,
  EmoteItem,
  FavoriteChannel,
  FollowedChannelsResponse,
  PersistedState,
  PlaybackTarget,
  SearchResults,
  ShieldStats,
  StreamCard,
  WatchHistoryEntry,
} from '../types';

interface AndroidBridge {
  setFullscreen?: (enabled: boolean) => void;
  openUrl?: (url: string) => void;
}

export const api = {
  getTopStreams: (limit = 24, category?: string) =>
    invoke<StreamCard[]>('get_top_streams', { limit, category: category || null }),

  getTopCategories: (limit = 20) =>
    invoke<CategoryCard[]>('get_top_categories', { limit }),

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

  getFavoritesStatus: () =>
    invoke<StreamCard[]>('get_favorites_status'),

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

  toggleFavorite: (login: string, displayName: string, avatarUrl: string) =>
    invoke<FavoriteChannel[]>('toggle_favorite', { login, displayName, avatarUrl }),

  recordWatchHistory: (entry: WatchHistoryEntry) =>
    invoke<WatchHistoryEntry[]>('record_watch_history', { entry }),

  clearWatchHistory: () =>
    invoke<void>('clear_watch_history'),

  setFullscreen: (fullscreen: boolean) =>
    invoke<void>('set_fullscreen', { fullscreen }),
};
