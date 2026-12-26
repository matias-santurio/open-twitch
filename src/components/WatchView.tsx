import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Film,
  Heart,
  Layers,
  PanelRightOpen,
  Radio,
  Tv,
  Users,
} from 'lucide-react';
import { api } from '../api/tauri';
import type {
  ActiveWatchTarget,
  AppSettings,
  AuthAccount,
  ChannelDetails,
  FollowedChannelsResponse,
  ShieldStats,
  VodCard,
} from '../types';
import { formatDuration, formatRelativeDate, formatViewers } from '../utils/format';
import { VideoPlayer } from './VideoPlayer';
import { ChatPanel } from './ChatPanel';

interface WatchViewProps {
  target: ActiveWatchTarget;
  settings: AppSettings;
  account: AuthAccount | null;
  followed: FollowedChannelsResponse;
  shieldStats: ShieldStats | null;
  onBack: () => void;
  onToggleFollow: (broadcasterId: string, follow: boolean) => Promise<void>;
  onOpenLogin: () => void;
  onSelectTarget: (target: ActiveWatchTarget) => void;
  onAddToMultistream: (login: string) => void;
  onHistoryUpdated: () => void;
}

export const WatchView: React.FC<WatchViewProps> = ({
  target,
  settings,
  account,
  followed,
  shieldStats,
  onBack,
  onToggleFollow,
  onOpenLogin,
  onSelectTarget,
  onAddToMultistream,
  onHistoryUpdated,
}) => {
  const [details, setDetails] = useState<ChannelDetails | null>(null);
  const [playlistUrl, setPlaylistUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cinemaMode, setCinemaMode] = useState(false);
  const [chatOpen, setChatOpen] = useState(settings.showChat);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [followBusy, setFollowBusy] = useState(false);
  const [followNotice, setFollowNotice] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);

  const loginLower = target.channelLogin.toLowerCase();
  const inFollowedList =
    followed.live.some((c) => c.login.toLowerCase() === loginLower) ||
    followed.offline.some((c) => c.login.toLowerCase() === loginLower);
  const isFollowing = Boolean(account && (details ? details.isFollowing : inFollowedList));

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    setPlaylistUrl(null);
    setFollowNotice(null);
    setNeedsReauth(false);

    const init = async () => {
      try {
        const ch = await api.getChannelDetails(target.channelLogin);
        if (cancelled) return;
        setDetails(ch);

        if (target.kind === 'vod' && target.vodId) {
          const playback = await api.getVodPlaybackUrl(target.vodId);
          if (!cancelled) setPlaylistUrl(`${playback.playlistUrl}?r=${reloadNonce}`);
        } else if (ch.isLive) {
          const playback = await api.getLivePlaybackUrl(ch.login);
          if (!cancelled) setPlaylistUrl(`${playback.playlistUrl}?r=${reloadNonce}`);
          await api.recordWatchHistory({
            kind: 'live',
            id: ch.login,
            channelLogin: ch.login,
            channelDisplayName: ch.displayName,
            title: ch.stream?.title || `${ch.displayName} Live`,
            thumbnailUrl: ch.stream?.thumbnailUrl || ch.avatarUrl,
            positionSeconds: 0,
            durationSeconds: 0,
            lastWatchedAt: Math.floor(Date.now() / 1000),
          });
          onHistoryUpdated();
        } else {
          setLoadError(`${ch.displayName} is currently offline. Pick a past broadcast (VOD) below.`);
        }
      } catch (err) {
        if (!cancelled) setLoadError(String(err));
      }
    };

    init();
    return () => {
      cancelled = true;
    };
  }, [target.kind, target.channelLogin, target.vodId, reloadNonce, account?.userId]);

  const handleFollowClick = async () => {
    if (!account) {
      onOpenLogin();
      return;
    }
    if (!details?.id || followBusy) return;
    const nextFollow = !isFollowing;
    setFollowBusy(true);
    setFollowNotice(null);
    setNeedsReauth(false);
    try {
      await onToggleFollow(details.id, nextFollow);
      setDetails((prev) =>
        prev
          ? {
              ...prev,
              isFollowing: nextFollow,
              followersCount: Math.max(0, prev.followersCount + (nextFollow ? 1 : -1)),
            }
          : prev,
      );
    } catch (err) {
      const msg = String(err);
      if (msg.includes('REAUTH_REQUIRED')) {
        setNeedsReauth(true);
        setFollowNotice('Sign in again to grant Twitch follow/unfollow permission.');
      } else {
        setFollowNotice(msg);
      }
    } finally {
      setFollowBusy(false);
    }
  };

  const handleVodProgress = useCallback(
    (pos: number, dur: number) => {
      if (target.kind !== 'vod' || !target.vodId || !details) return;
      api
        .recordWatchHistory({
          kind: 'vod',
          id: target.vodId,
          channelLogin: details.login,
          channelDisplayName: details.displayName,
          title: target.vodTitle || `VOD #${target.vodId}`,
          thumbnailUrl:
            details.vods.find((v) => v.id === target.vodId)?.thumbnailUrl || details.avatarUrl,
          positionSeconds: pos,
          durationSeconds: dur,
          lastWatchedAt: Math.floor(Date.now() / 1000),
        })
        .then(onHistoryUpdated)
        .catch(() => {});
    },
    [target, details, onHistoryUpdated],
  );

  const playVod = (vod: VodCard) => {
    onSelectTarget({
      kind: 'vod',
      channelLogin: vod.channelLogin,
      vodId: vod.id,
      vodTitle: vod.title,
      resumeAt: 0,
    });
  };

  const shieldLabel =
    settings.shieldMode === 'clean_fallback'
      ? `Shield: Clean Fallback${shieldStats && shieldStats.adsDetected > 0 ? ` (${shieldStats.adsDetected} caught)` : ''}`
      : settings.shieldMode === 'custom_proxy'
        ? 'Shield: Custom Proxy'
        : 'Shield: Direct Filter';

  return (
    <div className={`watch-layout ${cinemaMode ? 'cinema' : ''}`}>
      <div className="watch-main">
        {loadError && !playlistUrl ? (
          <div className="player-stage controls-visible">
            <div className="player-center-msg">
              <Radio size={32} color="var(--text-muted)" />
              <div style={{ fontSize: 16, fontWeight: 600 }}>{loadError}</div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button className="btn-secondary" onClick={onBack}>
                  <ArrowLeft size={14} /> Back to Browse
                </button>
                <button className="btn-primary" onClick={() => setReloadNonce((n) => n + 1)}>
                  Retry
                </button>
              </div>
            </div>
          </div>
        ) : (
          <VideoPlayer
            playlistUrl={playlistUrl}
            isVod={target.kind === 'vod'}
            initialPosition={settings.autoResumeVod ? target.resumeAt || 0 : 0}
            lowLatency={settings.lowLatency}
            shieldLabel={shieldLabel}
            onProgress={handleVodProgress}
            onReloadRequest={() => setReloadNonce((n) => n + 1)}
          />
        )}

        <div className="channel-info-bar">
          <div className="channel-info-left">
            <button className="btn-icon" onClick={onBack} title="Back to Browse">
              <ArrowLeft size={18} />
            </button>
            {details?.avatarUrl && (
              <img
                src={details.avatarUrl}
                alt={details.displayName}
                className="channel-avatar-lg"
              />
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h2 style={{ fontSize: 18, fontWeight: 700 }}>
                  {details?.displayName || target.channelLogin}
                </h2>
                {target.kind === 'vod' ? (
                  <span className="tag-pill" style={{ background: 'var(--accent-soft)', color: 'var(--accent-hover)' }}>
                    VOD
                  </span>
                ) : details?.isLive ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5, color: '#ff6b6b', fontWeight: 600 }}>
                    <Users size={13} /> {formatViewers(details.stream?.viewerCount || 0)} watching
                  </span>
                ) : null}
              </div>
              <div style={{ fontWeight: 600, marginTop: 2 }}>
                {target.kind === 'vod'
                  ? target.vodTitle || `Broadcast #${target.vodId}`
                  : details?.stream?.title || details?.description || 'Offline channel'}
              </div>
              <div style={{ color: 'var(--accent-hover)', fontSize: 12.5, marginTop: 2 }}>
                {details?.stream?.gameName}
                {details && details.followersCount > 0 && (
                  <span style={{ color: 'var(--text-muted)', marginLeft: 10 }}>
                    {formatViewers(details.followersCount)} followers
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="channel-actions">
            {target.kind === 'vod' && details?.isLive && (
              <button
                className="btn-primary"
                onClick={() =>
                  onSelectTarget({ kind: 'live', channelLogin: details.login })
                }
              >
                <Radio size={14} /> Watch Live
              </button>
            )}
            <button
              className={isFollowing ? 'btn-primary' : 'btn-secondary'}
              onClick={handleFollowClick}
              disabled={followBusy || (Boolean(account) && !details?.id)}
              title={
                !account
                  ? 'Sign in with Twitch to follow channels'
                  : isFollowing
                    ? 'Click to unfollow on Twitch'
                    : 'Follow this channel on Twitch'
              }
            >
              <Heart size={14} fill={isFollowing ? 'currentColor' : 'none'} />
              {followBusy ? '...' : isFollowing ? 'Following' : 'Follow'}
            </button>
            <button
              className="btn-secondary"
              onClick={() => onAddToMultistream(details?.login || target.channelLogin)}
              title="Open in Multistream grid"
            >
              <Layers size={14} /> Multistream
            </button>
            <button
              className="btn-secondary"
              onClick={() => setCinemaMode((c) => !c)}
              title="Toggle Cinema Mode"
            >
              <Tv size={14} /> {cinemaMode ? 'Exit Cinema' : 'Cinema'}
            </button>
            {!chatOpen && (
              <button className="btn-secondary" onClick={() => setChatOpen(true)}>
                <PanelRightOpen size={14} /> Show Chat
              </button>
            )}
          </div>
        </div>

        {followNotice && (
          <div className="follow-notice-bar">
            <span>{followNotice}</span>
            {needsReauth && (
              <button className="btn-primary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={onOpenLogin}>
                Sign in again
              </button>
            )}
          </div>
        )}

        {details && details.vods.length > 0 && (
          <div className="page-container" style={{ paddingTop: 18 }}>
            <div className="page-header" style={{ marginBottom: 12 }}>
              <h3 style={{ fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Film size={16} color="var(--accent-hover)" /> Recent Past Broadcasts (VODs)
              </h3>
            </div>
            <div className="stream-grid">
              {details.vods.map((vod) => (
                <div
                  key={vod.id}
                  className="stream-card"
                  style={
                    target.kind === 'vod' && target.vodId === vod.id
                      ? { borderColor: 'var(--accent)' }
                      : undefined
                  }
                  onClick={() => playVod(vod)}
                >
                  <div className="thumb-wrap">
                    {vod.thumbnailUrl && <img src={vod.thumbnailUrl} alt={vod.title} loading="lazy" />}
                    <span className="badge-viewers">{formatDuration(vod.durationSeconds)}</span>
                  </div>
                  <div className="card-body">
                    <div className="card-meta">
                      <div className="card-title" title={vod.title}>
                        {vod.title}
                      </div>
                      <div className="card-game">
                        {formatViewers(vod.viewCount)} views · {formatRelativeDate(vod.createdAt)}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {chatOpen && (
        <ChatPanel
          channelLogin={details?.login || target.channelLogin}
          broadcasterId={details?.id || ''}
          fontSize={settings.chatFontSize}
          onClose={() => setChatOpen(false)}
        />
      )}
    </div>
  );
};
