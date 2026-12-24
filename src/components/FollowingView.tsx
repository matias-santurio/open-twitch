import React, { useMemo, useState } from 'react';
import { Heart, Layers, LogIn, RefreshCw, Search, Users } from 'lucide-react';
import type { AuthAccount, FollowedChannelsResponse } from '../types';
import { formatViewers } from '../utils/format';

interface FollowingViewProps {
  account: AuthAccount | null;
  followed: FollowedChannelsResponse;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onOpenLogin: () => void;
  onSelectChannel: (login: string) => void;
  onAddToMultistream: (login: string) => void;
}

export const FollowingView: React.FC<FollowingViewProps> = ({
  account,
  followed,
  loading,
  error,
  onRefresh,
  onOpenLogin,
  onSelectChannel,
  onAddToMultistream,
}) => {
  const [filter, setFilter] = useState('');

  const filteredLive = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return followed.live;
    return followed.live.filter(
      (s) =>
        s.displayName.toLowerCase().includes(q) ||
        s.login.toLowerCase().includes(q) ||
        s.gameName.toLowerCase().includes(q) ||
        s.title.toLowerCase().includes(q),
    );
  }, [followed.live, filter]);

  const filteredOffline = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return followed.offline;
    return followed.offline.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        c.login.toLowerCase().includes(q),
    );
  }, [followed.offline, filter]);

  if (!account) {
    return (
      <div className="page-container">
        <div className="page-header">
          <h1 className="page-title">Following</h1>
        </div>
        <div className="settings-card" style={{ maxWidth: 520 }}>
          <h3>
            <Heart size={17} color="var(--accent-hover)" /> Sign in to see your followed channels
          </h3>
          <p style={{ color: 'var(--text-secondary)', fontSize: 13.5, lineHeight: 1.5 }}>
            Link your Twitch account via a quick activation code to see all your live and offline
            followed channels right in the sidebar and home screen.
          </p>
          <div>
            <button className="btn-primary" onClick={onOpenLogin}>
              <LogIn size={15} /> Sign in with Twitch
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container">
      <div className="page-header" style={{ flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h1 className="page-title">Following</h1>
          <span className="tag-pill" style={{ background: 'rgba(235, 4, 0, 0.18)', color: '#ff7b7b', fontWeight: 700 }}>
            {followed.live.length} live
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="inline-filter-box">
            <Search size={14} color="var(--text-muted)" />
            <input
              placeholder="Filter followed..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <button className="btn-secondary" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="settings-card" style={{ borderColor: 'rgba(235,4,0,0.45)', marginBottom: 16 }}>
          <div style={{ color: '#ff8a8a', fontWeight: 600 }}>Could not refresh followed channels</div>
          <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>{error}</div>
        </div>
      )}

      {loading && followed.live.length === 0 && followed.offline.length === 0 ? (
        <div className="empty-state">
          <div className="spinner" />
          <div>Loading your followed channels...</div>
        </div>
      ) : (
        <>
          <div style={{ marginBottom: 26 }}>
            <div className="search-section-header">
              <h2>Live Channels</h2>
              <span>{filteredLive.length}</span>
            </div>

            {filteredLive.length === 0 ? (
              <div className="empty-state" style={{ padding: '28px 16px' }}>
                <Users size={22} color="var(--text-muted)" />
                <div>
                  {filter.trim()
                    ? `No live followed channels match "${filter.trim()}".`
                    : 'None of your followed channels are live right now.'}
                </div>
              </div>
            ) : (
              <div className="stream-grid">
                {filteredLive.map((s) => (
                  <div
                    key={`${s.login}-${s.broadcasterId}`}
                    className="stream-card"
                    onClick={() => onSelectChannel(s.login)}
                  >
                    <div className="thumb-wrap">
                      {s.thumbnailUrl && <img src={s.thumbnailUrl} alt={s.title} loading="lazy" />}
                      <span className="badge-live">LIVE</span>
                      <span className="badge-viewers">{formatViewers(s.viewerCount)} viewers</span>
                    </div>
                    <div className="card-body">
                      {s.avatarUrl && (
                        <img src={s.avatarUrl} alt={s.displayName} className="card-avatar" loading="lazy" />
                      )}
                      <div className="card-meta">
                        <div className="card-title" title={s.title}>
                          {s.title || s.displayName}
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                          }}
                        >
                          <span className="card-channel">{s.displayName}</span>
                          <button
                            className="btn-icon"
                            style={{ width: 24, height: 24 }}
                            title="Add to Multistream"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAddToMultistream(s.login);
                            }}
                          >
                            <Layers size={13} />
                          </button>
                        </div>
                        {s.gameName && <div className="card-game">{s.gameName}</div>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {filteredOffline.length > 0 && (
            <div>
              <div className="search-section-header">
                <h2>Offline Channels</h2>
                <span>{filteredOffline.length}</span>
              </div>
              <div className="offline-follow-grid">
                {filteredOffline.map((ch) => (
                  <button
                    key={ch.login}
                    className="offline-follow-card"
                    onClick={() => onSelectChannel(ch.login)}
                    title={`Open ${ch.displayName}'s channel & VODs`}
                  >
                    {ch.avatarUrl ? (
                      <img src={ch.avatarUrl} alt={ch.displayName} className="fav-avatar" loading="lazy" />
                    ) : (
                      <div className="fav-avatar avatar-fallback">
                        {ch.displayName.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="fav-info">
                      <div className="fav-name">{ch.displayName}</div>
                      <div className="fav-game">Offline · View VODs</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
