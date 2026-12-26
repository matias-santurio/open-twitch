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
  tags?: string[];
}

export interface ChannelDetails {
  id: string;
  login: string;
  displayName: string;
  description: string;
  avatarUrl: string;
  followersCount: number;
  isLive: boolean;
  isFollowing: boolean;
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
  autoCheckUpdates: boolean;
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

export interface AuthAccount {
  userId: string;
  login: string;
  displayName: string;
  avatarUrl: string;
}

export interface DeviceAuthStart {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  expiresIn: number;
  interval: number;
}

export interface DeviceAuthPollResult {
  status: 'pending' | 'authorized' | 'slow_down' | 'expired' | 'network_error' | 'error' | string;
  account: AuthAccount | null;
  message: string | null;
}

export interface FollowedChannel {
  broadcasterId: string;
  login: string;
  displayName: string;
  avatarUrl: string;
}

export interface FollowedChannelsResponse {
  live: StreamCard[];
  offline: FollowedChannel[];
}

export interface SearchResults {
  categories: CategoryCard[];
  matchedCategory: CategoryCard | null;
  categoryStreams: StreamCard[];
  channels: StreamCard[];
}

export interface SidebarRecommendations {
  channels: StreamCard[];
  categories: CategoryCard[];
}

export interface PersistedState {
  settings: AppSettings;
  history: WatchHistoryEntry[];
  account: AuthAccount | null;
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

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt: string;
  platform: 'android' | 'windows' | 'macos' | 'linux' | string;
  assetName: string | null;
  assetUrl: string | null;
  assetSize: number;
  canInstallInApp: boolean;
}

export interface DownloadedUpdate {
  filePath: string;
  platform: string;
  launched: boolean;
}

export type AppView = 'browse' | 'following' | 'watch' | 'multistream' | 'history' | 'settings';

export interface ActiveWatchTarget {
  kind: 'live' | 'vod';
  channelLogin: string;
  vodId?: string;
  vodTitle?: string;
  resumeAt?: number;
}
