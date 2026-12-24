import React, { useEffect, useState } from 'react';
import { RefreshCw, Radio, Layers, X } from 'lucide-react';
import { api } from '../api/tauri';
import type { CategoryCard, StreamCard } from '../types';
import { formatViewers } from '../utils/format';

interface BrowseViewProps {
  searchQuery: string;
  onClearSearch: () => void;
  onSelectChannel: (login: string) => void;
  onAddToMultistream: (login: string) => void;
}

export const BrowseView: React.FC<BrowseViewProps> = ({
  searchQuery,
  onClearSearch,
  onSelectChannel,
  onAddToMultistream,
}) => {
  const [streams, setStreams] = useState<StreamCard[]>([]);
  const [categories, setCategories] = useState<CategoryCard[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = async (cat: string | null, query: string) => {
    setLoading(true);
    setError(null);
    try {
      if (query.trim()) {
        const res = await api.searchChannels(query.trim());
        setStreams(res);
      } else {
        const [streamList, catList] = await Promise.all([
          api.getTopStreams(24, cat || undefined),
          categories.length > 0 ? Promise.resolve(categories) : api.getTopCategories(18),
        ]);
        setStreams(streamList);
        if (categories.length === 0) setCategories(catList);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadData(selectedCategory, searchQuery);
    }, searchQuery.trim() ? 280 : 0);
    return () => window.clearTimeout(timer);
  }, [selectedCategory, searchQuery]);

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">
            {searchQuery.trim()
              ? `Search results for "${searchQuery.trim()}"`
              : selectedCategory
                ? selectedCategory
                : 'Top Live Channels'}
          </h1>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {searchQuery.trim() && (
            <>
              <button
                className="btn-primary"
                onClick={() => onSelectChannel(searchQuery.trim().toLowerCase())}
              >
                <Radio size={14} /> Open "{searchQuery.trim().toLowerCase()}" directly
              </button>
              <button className="btn-secondary" onClick={onClearSearch}>
                <X size={14} /> Clear
              </button>
            </>
          )}
          <button
            className="btn-secondary"
            onClick={() => loadData(selectedCategory, searchQuery)}
            disabled={loading}
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {!searchQuery.trim() && categories.length > 0 && (
        <div className="category-strip">
          <button
            className={`category-chip ${selectedCategory === null ? 'active' : ''}`}
            onClick={() => setSelectedCategory(null)}
            style={{ paddingLeft: 12 }}
          >
            <span style={{ fontWeight: 600 }}>All Live</span>
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              className={`category-chip ${selectedCategory === cat.name ? 'active' : ''}`}
              onClick={() =>
                setSelectedCategory((prev) => (prev === cat.name ? null : cat.name))
              }
            >
              {cat.boxArtUrl && <img src={cat.boxArtUrl} alt="" loading="lazy" />}
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontWeight: 600, fontSize: 12.5 }}>{cat.displayName}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {formatViewers(cat.viewersCount)} viewers
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="settings-card" style={{ borderColor: 'rgba(235,4,0,0.45)', marginBottom: 16 }}>
          <div style={{ color: '#ff8a8a', fontWeight: 600 }}>Failed to load Twitch directory</div>
          <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>{error}</div>
        </div>
      )}

      {loading ? (
        <div className="empty-state">
          <div className="spinner" />
          <div>Loading live streams...</div>
        </div>
      ) : streams.length === 0 ? (
        <div className="empty-state">
          <div>No channels found.</div>
          {searchQuery.trim() && (
            <button
              className="btn-primary"
              onClick={() => onSelectChannel(searchQuery.trim().toLowerCase())}
            >
              Try opening channel "{searchQuery.trim().toLowerCase()}"
            </button>
          )}
        </div>
      ) : (
        <div className="stream-grid">
          {streams.map((s) => (
            <div
              key={`${s.login}-${s.broadcasterId}`}
              className="stream-card"
              onClick={() => onSelectChannel(s.login)}
            >
              <div className="thumb-wrap">
                {s.thumbnailUrl && <img src={s.thumbnailUrl} alt={s.title} loading="lazy" />}
                {s.isLive && <span className="badge-live">LIVE</span>}
                {s.isLive && (
                  <span className="badge-viewers">{formatViewers(s.viewerCount)} viewers</span>
                )}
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
                    {s.isLive && (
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
                    )}
                  </div>
                  {s.gameName && <div className="card-game">{s.gameName}</div>}
                  {s.tags.length > 0 && (
                    <div className="tag-row">
                      {s.tags.slice(0, 3).map((tag) => (
                        <span key={tag} className="tag-pill">
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
