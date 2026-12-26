import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Gamepad2, Heart, Layers, Radio, RefreshCw, Users, X } from 'lucide-react';
import { api } from '../api/tauri';
import type { AuthAccount, CategoryCard, SearchResults, StreamCard } from '../types';
import { formatViewers } from '../utils/format';

interface BrowseViewProps {
  searchQuery: string;
  selectedCategory: string | null;
  onSelectCategory: (category: string | null) => void;
  account: AuthAccount | null;
  followedLive: StreamCard[];
  onOpenLogin: () => void;
  onViewAllFollowing: () => void;
  onClearSearch: () => void;
  onSelectChannel: (login: string) => void;
  onAddToMultistream: (login: string) => void;
}

export const BrowseView: React.FC<BrowseViewProps> = ({
  searchQuery,
  selectedCategory,
  onSelectCategory,
  account,
  followedLive,
  onViewAllFollowing,
  onClearSearch,
  onSelectChannel,
  onAddToMultistream,
}) => {
  const [streams, setStreams] = useState<StreamCard[]>([]);
  const [categories, setCategories] = useState<CategoryCard[]>([]);

  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [activeSearchCategory, setActiveSearchCategory] = useState<CategoryCard | null>(null);
  const [searchCategoryStreams, setSearchCategoryStreams] = useState<StreamCard[]>([]);
  const [searchCategoryLoading, setSearchCategoryLoading] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const loadData = async (cat: string | null, query: string) => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const trimmed = query.trim();
      if (trimmed) {
        const res = await api.searchTwitch(trimmed);
        if (reqId !== requestIdRef.current) return;
        setSearchResults(res);
        setActiveSearchCategory(res.matchedCategory);
        setSearchCategoryStreams(res.categoryStreams);
      } else {
        setSearchResults(null);
        setActiveSearchCategory(null);
        setSearchCategoryStreams([]);
        const [streamList, catList] = await Promise.all([
          api.getTopStreams(30, cat || undefined),
          categories.length > 0 ? Promise.resolve(categories) : api.getTopCategories(20),
        ]);
        if (reqId !== requestIdRef.current) return;
        setStreams(streamList);
        if (categories.length === 0) setCategories(catList);
      }
    } catch (err) {
      if (reqId === requestIdRef.current) {
        setError(String(err));
      }
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(
      () => {
        loadData(selectedCategory, searchQuery);
      },
      searchQuery.trim() ? 280 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [selectedCategory, searchQuery]);

  const handleSelectSearchCategory = async (cat: CategoryCard) => {
    setActiveSearchCategory(cat);
    setSearchCategoryLoading(true);
    try {
      const list = await api.getTopStreams(36, cat.name);
      setSearchCategoryStreams(list);
    } catch (err) {
      setError(String(err));
    } finally {
      setSearchCategoryLoading(false);
    }
  };

  const renderStreamCard = (s: StreamCard, keyPrefix = '') => (
    <div
      key={`${keyPrefix}${s.login}-${s.broadcasterId}`}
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
  );

  const trimmedQuery = searchQuery.trim();
  const hasExactChannelHit = Boolean(
    trimmedQuery &&
      searchResults?.channels.some(
        (c) => c.login.toLowerCase() === trimmedQuery.toLowerCase(),
      ),
  );
  const prioritizeChannels =
    hasExactChannelHit && (activeSearchCategory?.viewersCount || 0) < 50;

  return (
    <div className="page-container">
      {/* Quick Live Followed Section on Home */}
      {!trimmedQuery && !selectedCategory && account && followedLive.length > 0 && (
        <section className="followed-quick-section">
          <div className="search-section-header" style={{ marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Heart size={16} color="var(--accent-hover)" fill="var(--accent-hover)" />
              <h2>Following · Live Now</h2>
              <span>{followedLive.length}</span>
            </div>
            <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={onViewAllFollowing}>
              See all <ArrowRight size={13} />
            </button>
          </div>
          <div className="followed-quick-strip">
            {followedLive.slice(0, 12).map((s) => (
              <button
                key={`quick-${s.login}`}
                className="followed-quick-card"
                onClick={() => onSelectChannel(s.login)}
                title={`${s.displayName} — ${s.title}`}
              >
                <div className="followed-quick-thumb">
                  {s.thumbnailUrl && <img src={s.thumbnailUrl} alt={s.title} loading="lazy" />}
                  <span className="badge-live" style={{ top: 6, left: 6, fontSize: 9.5 }}>LIVE</span>
                  <span className="badge-viewers" style={{ bottom: 6, left: 6, fontSize: 10.5 }}>
                    {formatViewers(s.viewerCount)}
                  </span>
                </div>
                <div className="followed-quick-body">
                  {s.avatarUrl && (
                    <img src={s.avatarUrl} alt={s.displayName} className="fav-avatar" loading="lazy" />
                  )}
                  <div className="fav-info">
                    <div className="fav-name">{s.displayName}</div>
                    <div className="fav-game">{s.gameName || s.title}</div>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="page-header" style={{ flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">
            {trimmedQuery
              ? `Search results for "${trimmedQuery}"`
              : selectedCategory
                ? selectedCategory
                : 'Top Live Channels'}
          </h1>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {trimmedQuery && (
            <>
              <button
                className="btn-primary"
                onClick={() => onSelectChannel(trimmedQuery.toLowerCase())}
              >
                <Radio size={14} /> Open "{trimmedQuery.toLowerCase()}" directly
              </button>
              <button className="btn-secondary" onClick={onClearSearch}>
                <X size={14} /> Clear
              </button>
            </>
          )}
          {!trimmedQuery && selectedCategory && (
            <button className="btn-secondary" onClick={() => onSelectCategory(null)}>
              <X size={14} /> All Live
            </button>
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

      {!trimmedQuery && categories.length > 0 && (
        <div className="category-strip">
          <button
            className={`category-chip ${selectedCategory === null ? 'active' : ''}`}
            onClick={() => onSelectCategory(null)}
            style={{ paddingLeft: 12 }}
          >
            <span style={{ fontWeight: 600 }}>All Live</span>
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              className={`category-chip ${selectedCategory === cat.name ? 'active' : ''}`}
              onClick={() =>
                onSelectCategory(selectedCategory === cat.name ? null : cat.name)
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
          <div>{trimmedQuery ? `Searching Twitch for "${trimmedQuery}"...` : 'Loading live streams...'}</div>
        </div>
      ) : trimmedQuery && searchResults ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          {/* Matching Categories */}
          {searchResults.categories.length > 0 && (
            <section>
              <div className="search-section-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Gamepad2 size={15} color="var(--accent-hover)" />
                  <h2>Categories</h2>
                  <span>{searchResults.categories.length}</span>
                </div>
              </div>
              <div className="category-strip" style={{ marginBottom: 0 }}>
                {searchResults.categories.map((cat) => {
                  const isActive = activeSearchCategory?.id === cat.id;
                  return (
                    <button
                      key={cat.id}
                      className={`category-chip ${isActive ? 'active' : ''}`}
                      onClick={() => handleSelectSearchCategory(cat)}
                    >
                      {cat.boxArtUrl && <img src={cat.boxArtUrl} alt="" loading="lazy" />}
                      <div style={{ textAlign: 'left' }}>
                        <div style={{ fontWeight: 600, fontSize: 12.5 }}>{cat.displayName}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {cat.viewersCount > 0
                            ? `${formatViewers(cat.viewersCount)} viewers`
                            : 'No live viewers'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* If user searched an exact channel name with tiny category match, show Channels first */}
          {prioritizeChannels && searchResults.channels.length > 0 && (
            <section>
              <div className="search-section-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Users size={15} color="var(--accent-hover)" />
                  <h2>Channels</h2>
                  <span>{searchResults.channels.length}</span>
                </div>
              </div>
              <div className="stream-grid">
                {searchResults.channels.map((s) => renderStreamCard(s, 'ch-'))}
              </div>
            </section>
          )}

          {/* Live Streams in Selected Matching Category */}
          {activeSearchCategory && (
            <section>
              <div className="search-section-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <h2>Live Streams in {activeSearchCategory.displayName}</h2>
                  <span>{searchCategoryStreams.length}</span>
                </div>
              </div>
              {searchCategoryLoading ? (
                <div className="empty-state" style={{ padding: '28px 16px' }}>
                  <div className="spinner" />
                  <div>Loading {activeSearchCategory.displayName} streams...</div>
                </div>
              ) : searchCategoryStreams.length > 0 ? (
                <div className="stream-grid">
                  {searchCategoryStreams.map((s) => renderStreamCard(s, 'cat-'))}
                </div>
              ) : (
                <div className="empty-state" style={{ padding: '24px 16px' }}>
                  <div>No live streams currently playing {activeSearchCategory.displayName}.</div>
                </div>
              )}
            </section>
          )}

          {/* Matching Channels (standard placement below category streams) */}
          {!prioritizeChannels && searchResults.channels.length > 0 && (
            <section>
              <div className="search-section-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Users size={15} color="var(--accent-hover)" />
                  <h2>Matching Channels</h2>
                  <span>{searchResults.channels.length}</span>
                </div>
              </div>
              <div className="stream-grid">
                {searchResults.channels.map((s) => renderStreamCard(s, 'ch-'))}
              </div>
            </section>
          )}

          {searchResults.categories.length === 0 &&
            searchResults.channels.length === 0 &&
            searchCategoryStreams.length === 0 && (
              <div className="empty-state">
                <div>No categories or channels found for "{trimmedQuery}".</div>
                <button
                  className="btn-primary"
                  onClick={() => onSelectChannel(trimmedQuery.toLowerCase())}
                >
                  Try opening channel "{trimmedQuery.toLowerCase()}"
                </button>
              </div>
            )}
        </div>
      ) : streams.length === 0 ? (
        <div className="empty-state">
          <div>No channels found.</div>
        </div>
      ) : (
        <div className="stream-grid">{streams.map((s) => renderStreamCard(s))}</div>
      )}
    </div>
  );
};
