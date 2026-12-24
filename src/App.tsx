import React, { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  Compass,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Search,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import { api } from './api/tauri';
import type {
  ActiveWatchTarget,
  AppSettings,
  AppView,
  FavoriteChannel,
  ShieldStats,
  StreamCard,
  WatchHistoryEntry,
} from './types';
import { formatViewers } from './utils/format';
import { BrowseView } from './components/BrowseView';
import { WatchView } from './components/WatchView';
import { MultistreamView } from './components/MultistreamView';
import { HistoryView } from './components/HistoryView';
import { SettingsView } from './components/SettingsView';

const DEFAULT_SETTINGS: AppSettings = {
  shieldMode: 'clean_fallback',
  customProxyUrl: '',
  lowLatency: true,
  showChat: true,
  chatFontSize: 13,
  autoResumeVod: true,
};

export const App: React.FC = () => {
  const [view, setView] = useState<AppView>('browse');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 768,
  );
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [watchTarget, setWatchTarget] = useState<ActiveWatchTarget | null>(null);
  const [multiChannels, setMultiChannels] = useState<string[]>([]);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [favorites, setFavorites] = useState<FavoriteChannel[]>([]);
  const [favLiveMap, setFavLiveMap] = useState<Record<string, StreamCard>>({});
  const [history, setHistory] = useState<WatchHistoryEntry[]>([]);
  const [shieldStats, setShieldStats] = useState<ShieldStats | null>(null);

  const refreshPersisted = useCallback(async () => {
    try {
      const state = await api.getPersistedState();
      setSettings(state.settings);
      setFavorites(state.favorites);
      setHistory(state.history);
    } catch {
      // Running in pure Vite preview without Tauri runtime
    }
  }, []);

  const refreshFavStatus = useCallback(async () => {
    try {
      const list = await api.getFavoritesStatus();
      const map: Record<string, StreamCard> = {};
      for (const s of list) {
        map[s.login.toLowerCase()] = s;
      }
      setFavLiveMap(map);
    } catch {
      // Ignore offline errors
    }
  }, []);

  const refreshStats = useCallback(async () => {
    try {
      const st = await api.getShieldStats();
      setShieldStats(st);
    } catch {
      // Ignore outside Tauri
    }
  }, []);

  useEffect(() => {
    refreshPersisted().then(refreshFavStatus);
    refreshStats();
    const timer = window.setInterval(() => {
      refreshFavStatus();
      refreshStats();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [refreshPersisted, refreshFavStatus, refreshStats]);

  const closeMobileSidebar = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 768) {
      setSidebarCollapsed(true);
    }
  };

  const openChannel = (login: string) => {
    const clean = login.trim().toLowerCase();
    if (!clean) return;
    setWatchTarget({ kind: 'live', channelLogin: clean });
    setView('watch');
    closeMobileSidebar();
  };

  const openTarget = (target: ActiveWatchTarget) => {
    setWatchTarget(target);
    setView('watch');
    closeMobileSidebar();
  };

  const handleToggleFavorite = async (login: string, displayName: string, avatarUrl: string) => {
    try {
      const next = await api.toggleFavorite(login, displayName, avatarUrl);
      setFavorites(next);
      refreshFavStatus();
    } catch {
      // Ignore
    }
  };

  const handleAddToMultistream = (login: string) => {
    const clean = login.trim().toLowerCase();
    if (!clean) return;
    setMultiChannels((prev) => {
      if (prev.includes(clean) || prev.length >= 4) return prev;
      return [...prev, clean];
    });
    setView('multistream');
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveSearch(searchInput);
    setView('browse');
  };

  // Sort favorites: live channels first (by viewer count), then offline
  const sortedFavorites = [...favorites].sort((a, b) => {
    const sa = favLiveMap[a.login];
    const sb = favLiveMap[b.login];
    const liveA = sa?.isLive ? 1 : 0;
    const liveB = sb?.isLive ? 1 : 0;
    if (liveA !== liveB) return liveB - liveA;
    return (sb?.viewerCount || 0) - (sa?.viewerCount || 0);
  });

  return (
    <div className="app-shell">
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            className="btn-icon"
            onClick={() => setSidebarCollapsed((c) => !c)}
            title="Toggle sidebar"
          >
            {sidebarCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
          <button
            className="brand"
            onClick={() => {
              setActiveSearch('');
              setSearchInput('');
              setView('browse');
            }}
          >
            <span className="brand-mark">
              <Play size={15} fill="white" />
            </span>
            <span>OpenTwitch</span>
          </button>
        </div>

        <form className="search-bar" onSubmit={handleSearchSubmit}>
          <Search size={15} color="var(--text-muted)" />
          <input
            placeholder="Search live channels or enter exact username..."
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              if (view === 'browse') setActiveSearch(e.target.value);
            }}
          />
        </form>

        <div className="topbar-right">
          <button
            className="shield-pill"
            onClick={() => setView('settings')}
            title="Local Rust HLS Proxy status"
          >
            <ShieldCheck size={14} />
            <span>
              Shield On{shieldStats && shieldStats.adsDetected > 0 ? ` · ${shieldStats.adsDetected}` : ''}
            </span>
          </button>
        </div>
      </header>

      <div className="main-body">
        {!sidebarCollapsed && (
          <div
            className="mobile-sidebar-backdrop"
            onClick={() => setSidebarCollapsed(true)}
            aria-hidden="true"
          />
        )}
        <aside className={`sidebar ${sidebarCollapsed ? 'collapsed' : ''}`}>
          <nav className="nav-section">
            <button
              className={`nav-btn ${view === 'browse' ? 'active' : ''}`}
              onClick={() => {
                setView('browse');
                closeMobileSidebar();
              }}
              title="Browse"
            >
              <Compass size={18} />
              {!sidebarCollapsed && <span>Browse</span>}
            </button>
            <button
              className={`nav-btn ${view === 'multistream' ? 'active' : ''}`}
              onClick={() => {
                setView('multistream');
                closeMobileSidebar();
              }}
              title="Multistream"
            >
              <Layers size={18} />
              {!sidebarCollapsed && (
                <span>
                  Multistream{multiChannels.length > 0 ? ` (${multiChannels.length})` : ''}
                </span>
              )}
            </button>
            <button
              className={`nav-btn ${view === 'history' ? 'active' : ''}`}
              onClick={() => {
                setView('history');
                closeMobileSidebar();
              }}
              title="Watch History"
            >
              <Clock size={18} />
              {!sidebarCollapsed && <span>History</span>}
            </button>
            <button
              className={`nav-btn ${view === 'settings' ? 'active' : ''}`}
              onClick={() => {
                setView('settings');
                closeMobileSidebar();
              }}
              title="Settings & Privacy"
            >
              <Settings size={18} />
              {!sidebarCollapsed && <span>Settings</span>}
            </button>
          </nav>

          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
            {!sidebarCollapsed && (
              <div className="section-label">
                <span>Local Favorites</span>
                <span>{favorites.length}</span>
              </div>
            )}
            {sortedFavorites.length === 0 && !sidebarCollapsed && (
              <div style={{ padding: '6px 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                Favorite channels appear here with live status — no Twitch account needed.
              </div>
            )}
            {sortedFavorites.map((fav) => {
              const liveInfo = favLiveMap[fav.login];
              const isLive = Boolean(liveInfo?.isLive);
              return (
                <button
                  key={fav.login}
                  className="fav-item"
                  onClick={() => openChannel(fav.login)}
                  title={`${fav.displayName}${isLive ? ` — ${liveInfo?.gameName} (${formatViewers(liveInfo?.viewerCount || 0)})` : ' (Offline)'}`}
                >
                  <img
                    src={fav.avatarUrl || liveInfo?.avatarUrl || ''}
                    alt={fav.displayName}
                    className="fav-avatar"
                    style={{ opacity: isLive ? 1 : 0.45 }}
                  />
                  {!sidebarCollapsed && (
                    <>
                      <div className="fav-info">
                        <div className="fav-name">{fav.displayName}</div>
                        <div className="fav-game">
                          {isLive ? liveInfo?.gameName || 'Live' : 'Offline'}
                        </div>
                      </div>
                      {isLive && (
                        <div className="fav-viewers">
                          <span className="live-dot" />
                          <span>{formatViewers(liveInfo?.viewerCount || 0)}</span>
                        </div>
                      )}
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        <main className="content-pane">
          {view === 'browse' && (
            <BrowseView
              searchQuery={activeSearch}
              onClearSearch={() => {
                setSearchInput('');
                setActiveSearch('');
              }}
              onSelectChannel={openChannel}
              onAddToMultistream={handleAddToMultistream}
            />
          )}

          {view === 'watch' && watchTarget && (
            <WatchView
              target={watchTarget}
              settings={settings}
              favorites={favorites}
              shieldStats={shieldStats}
              onBack={() => setView('browse')}
              onToggleFavorite={handleToggleFavorite}
              onSelectTarget={openTarget}
              onAddToMultistream={handleAddToMultistream}
              onHistoryUpdated={refreshPersisted}
            />
          )}

          {view === 'multistream' && (
            <MultistreamView
              channels={multiChannels}
              settings={settings}
              onAddChannel={handleAddToMultistream}
              onRemoveChannel={(login) =>
                setMultiChannels((prev) => prev.filter((c) => c !== login))
              }
            />
          )}

          {view === 'history' && (
            <HistoryView
              history={history}
              onResume={openTarget}
              onClear={async () => {
                await api.clearWatchHistory();
                refreshPersisted();
              }}
            />
          )}

          {view === 'settings' && (
            <SettingsView
              settings={settings}
              shieldStats={shieldStats}
              onSave={async (next) => {
                const updated = await api.updateSettings(next);
                setSettings(updated);
                refreshStats();
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
};

export default App;
