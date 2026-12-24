export interface StreamCard {
  broadcasterId: string;
  login: string;
  displayName: string;
  title: string;
  gameName: string;
  viewerCount: number;
  thumbnailUrl: string;
  avatarUrl: string;
  startedAt: string;
  isLive: boolean;
  tags: string[];
}

export interface VodCard {
  id: string;
  title: string;
  channelLogin: string;
  channelDisplayName: string;
  thumbnailUrl: string;
  durationSeconds: number;
  viewCount: number;
  createdAt: string;
  gameName: string;
}

export interface CategoryCard {
  id: string;
  name: string;
  displayName: string;
  viewersCount: number;
  boxArtUrl: string;
}

export interface ChannelDetails {
  id: string;
  login: string;
  displayName: string;
  description: string;
  avatarUrl: string;
  followersCount: number;
  isLive: boolean;
  stream: StreamCard | null;
  vods: VodCard[];
}

export interface EmoteItem {
  code: string;
  url: string;
  provider: '7tv' | 'bttv' | 'ffz' | string;
  zeroWidth: boolean;
}

export type ShieldMode = 'clean_fallback' | 'direct' | 'custom_proxy';

export interface AppSettings {
  shieldMode: ShieldMode;
  customProxyUrl: string;
  lowLatency: boolean;
  showChat: boolean;
  chatFontSize: number;
  autoResumeVod: boolean;
}

export interface WatchHistoryEntry {
  kind: 'live' | 'vod';
  id: string;
  channelLogin: string;
  channelDisplayName: string;
  title: string;
  thumbnailUrl: string;
  positionSeconds: number;
  durationSeconds: number;
  lastWatchedAt: number;
}

export interface FavoriteChannel {
  login: string;
  displayName: string;
  avatarUrl: string;
  addedAt: number;
}

export interface PersistedState {
  settings: AppSettings;
  favorites: FavoriteChannel[];
  history: WatchHistoryEntry[];
}

export interface ShieldStats {
  adsDetected: number;
  adsFiltered: number;
  fallbackSwitches: number;
  activeMode: string;
  lastAdAt: number | null;
  proxyPort: number;
}

export interface PlaybackTarget {
  playlistUrl: string;
  proxyPort: number;
  mode: string;
}

export type AppView = 'browse' | 'watch' | 'multistream' | 'history' | 'settings';

export interface ActiveWatchTarget {
  kind: 'live' | 'vod';
  channelLogin: string;
  vodId?: string;
  vodTitle?: string;
  resumeAt?: number;
}
