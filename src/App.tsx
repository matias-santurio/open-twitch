import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Heart,
  Layers,
  LogIn,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  User,
} from 'lucide-react';
import { api } from './api/tauri';
import type {
  ActiveWatchTarget,
  AppSettings,
  AppView,
  AuthAccount,
  FavoriteChannel,
  FollowedChannelsResponse,
  ShieldStats,
  StreamCard,
  WatchHistoryEntry,
} from './types';
import { formatViewers } from './utils/format';
import { BrowseView } from './components/BrowseView';
import { FollowingView } from './components/FollowingView';
import { LoginModal } from './components/LoginModal';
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

  const [account, setAccount] = useState<AuthAccount | null>(null);
  const [followed, setFollowed] = useState<FollowedChannelsResponse>({ live: [], offline: [] });
  const [followedLoading, setFollowedLoading] = useState(false);
  const [followedError, setFollowedError] = useState<string | null>(null);
  const [showOfflineFollowed, setShowOfflineFollowed] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  const refreshFollowed = useCallback(async (hasAccount?: boolean) => {
    if (hasAccount === false) {
      setFollowed({ live: [], offline: [] });
      setFollowedError(null);
      return;
    }
    setFollowedLoading(true);
    try {
      const res = await api.getFollowedChannels();
      setFollowed(res);
      setFollowedError(null);
    } catch (err) {
      setFollowedError(String(err));
    } finally {
      setFollowedLoading(false);
    }
  }, []);

  const refreshPersisted = useCallback(async () => {
    try {
      const state = await api.getPersistedState();
      setSettings(state.settings);
      setFavorites(state.favorites);
      setHistory(state.history);
      setAccount(state.account);
      return state.account;
    } catch {
      // Running in pure Vite preview without Tauri runtime
      return null;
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
    refreshPersisted().then((acct) => {
      refreshFavStatus();
      if (acct) refreshFollowed(true);
    });
    refreshStats();
  }, [refreshPersisted, refreshFavStatus, refreshFollowed, refreshStats]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      refreshFavStatus();
      refreshStats();
      if (account) refreshFollowed(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [account, refreshFavStatus, refreshStats, refreshFollowed]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [accountMenuOpen]);

  const handleLoggedIn = useCallback(
    (acct: AuthAccount) => {
      setAccount(acct);
      setLoginModalOpen(false);
      refreshFollowed(true);
    },
    [refreshFollowed],
  );

  const handleLogout = useCallback(async () => {
    setAccountMenuOpen(false);
    try {
      await api.logoutTwitch();
    } catch {
      // Ignore
    }
    setAccount(null);
    setFollowed({ live: [], offline: [] });
    setFollowedError(null);
  }, []);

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
            placeholder="Search games, categories (e.g. Deadlock) or channels..."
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

          {account ? (
            <div className="account-menu-wrap" ref={accountMenuRef}>
              <button
                className="account-pill"
                onClick={() => setAccountMenuOpen((o) => !o)}
                title={`Signed in as ${account.displayName}`}
              >
                {account.avatarUrl ? (
                  <img src={account.avatarUrl} alt={account.displayName} className="account-pill-avatar" />
                ) : (
                  <User size={14} />
                )}
                <span className="account-pill-name">{account.displayName}</span>
                {followed.live.length > 0 && (
                  <span className="account-live-badge">{followed.live.length}</span>
                )}
              </button>

              {accountMenuOpen && (
                <div className="account-dropdown">
                  <div className="account-dropdown-header">
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{account.displayName}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      @{account.login} · {followed.live.length} live
                    </div>
                  </div>
                  <button
                    className="account-dropdown-item"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      setView('following');
                    }}
                  >
                    <Heart size={14} /> Following ({followed.live.length} live)
                  </button>
                  <button
                    className="account-dropdown-item"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      refreshFollowed(true);
                    }}
                  >
                    <RefreshCw size={14} /> Refresh Followed
                  </button>
                  <button
                    className="account-dropdown-item danger"
                    onClick={handleLogout}
                  >
                    <LogOut size={14} /> Sign Out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              className="btn-primary topbar-login-btn"
              onClick={() => setLoginModalOpen(true)}
              title="Sign in with Twitch to see followed channels"
            >
              <LogIn size={14} />
              <span>Sign in</span>
            </button>
          )}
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
              className={`nav-btn ${view === 'following' ? 'active' : ''}`}
              onClick={() => {
                setView('following');
                closeMobileSidebar();
              }}
              title="Following"
            >
              <Heart size={18} />
              {!sidebarCollapsed && (
                <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flex: 1 }}>
                  <span>Following</span>
                  {account && followed.live.length > 0 && (
                    <span className="nav-live-pill">{followed.live.length}</span>
                  )}
                </span>
              )}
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

          {/* Followed Channels Section */}
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
            {!sidebarCollapsed && (
              <div className="section-label">
                <span>Following</span>
                {account ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>{followed.live.length} live</span>
                    <button
                      className="btn-icon"
                      style={{ width: 20, height: 20 }}
                      onClick={() => refreshFollowed(true)}
                      title="Refresh followed channels"
                    >
                      <RefreshCw size={11} />
                    </button>
                  </div>
                ) : null}
              </div>
            )}

            {!account ? (
              !sidebarCollapsed ? (
                <div className="sidebar-login-card">
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
                    Sign in to see your live Twitch follows here.
                  </div>
                  <button
                    className="btn-primary"
                    style={{ width: '100%', justifyContent: 'center', padding: '6px 10px', fontSize: 12.5 }}
                    onClick={() => {
                      closeMobileSidebar();
                      setLoginModalOpen(true);
                    }}
                  >
                    <LogIn size={13} /> Sign in with Twitch
                  </button>
                </div>
              ) : (
                <button
                  className="nav-btn"
                  style={{ justifyContent: 'center' }}
                  onClick={() => setLoginModalOpen(true)}
                  title="Sign in with Twitch"
                >
                  <LogIn size={18} />
                </button>
              )
            ) : (
              <>
                {followed.live.length === 0 && !sidebarCollapsed && (
                  <div style={{ padding: '6px 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                    {followedLoading
                      ? 'Loading followed channels...'
                      : followedError
                        ? 'Could not load follows — click refresh.'
                        : 'No followed channels live right now.'}
                  </div>
                )}

                {followed.live.map((ch) => (
                  <button
                    key={`follow-${ch.login}`}
                    className="fav-item"
                    onClick={() => openChannel(ch.login)}
                    title={`${ch.displayName} — ${ch.gameName || 'Live'} (${formatViewers(ch.viewerCount)})`}
                  >
                    {ch.avatarUrl ? (
                      <img src={ch.avatarUrl} alt={ch.displayName} className="fav-avatar" />
                    ) : (
                      <div className="fav-avatar avatar-fallback">
                        {ch.displayName.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    {!sidebarCollapsed && (
                      <>
                        <div className="fav-info">
                          <div className="fav-name">{ch.displayName}</div>
                          <div className="fav-game">{ch.gameName || 'Live'}</div>
                        </div>
                        <div className="fav-viewers">
                          <span className="live-dot" />
                          <span>{formatViewers(ch.viewerCount)}</span>
                        </div>
                      </>
                    )}
                  </button>
                ))}

                {!sidebarCollapsed && followed.offline.length > 0 && (
                  <div style={{ marginTop: 4 }}>
                    <button
                      className="sidebar-offline-toggle"
                      onClick={() => setShowOfflineFollowed((v) => !v)}
                    >
                      {showOfflineFollowed ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <span>Offline ({followed.offline.length})</span>
                    </button>
                    {showOfflineFollowed &&
                      followed.offline.slice(0, 40).map((ch) => (
                        <button
                          key={`follow-off-${ch.login}`}
                          className="fav-item"
                          onClick={() => openChannel(ch.login)}
                          title={`${ch.displayName} (Offline)`}
                        >
                          {ch.avatarUrl ? (
                            <img
                              src={ch.avatarUrl}
                              alt={ch.displayName}
                              className="fav-avatar"
                              style={{ opacity: 0.45 }}
                            />
                          ) : (
                            <div className="fav-avatar avatar-fallback" style={{ opacity: 0.45 }}>
                              {ch.displayName.slice(0, 1).toUpperCase()}
                            </div>
                          )}
                          <div className="fav-info">
                            <div className="fav-name" style={{ color: 'var(--text-secondary)' }}>
                              {ch.displayName}
                            </div>
                            <div className="fav-game">Offline</div>
                          </div>
                        </button>
                      ))}
                  </div>
                )}
              </>
            )}
          </div>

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
              account={account}
              followedLive={followed.live}
              onOpenLogin={() => setLoginModalOpen(true)}
              onViewAllFollowing={() => setView('following')}
              onClearSearch={() => {
                setSearchInput('');
                setActiveSearch('');
              }}
              onSelectChannel={openChannel}
              onAddToMultistream={handleAddToMultistream}
            />
          )}

          {view === 'following' && (
            <FollowingView
              account={account}
              followed={followed}
              loading={followedLoading}
              error={followedError}
              onRefresh={() => refreshFollowed(true)}
              onOpenLogin={() => setLoginModalOpen(true)}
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
              account={account}
              followedLiveCount={followed.live.length}
              onOpenLogin={() => setLoginModalOpen(true)}
              onLogout={handleLogout}
              onSave={async (next) => {
                const updated = await api.updateSettings(next);
                setSettings(updated);
                refreshStats();
              }}
            />
          )}
        </main>
      </div>

      {loginModalOpen && (
        <LoginModal
          onClose={() => setLoginModalOpen(false)}
          onLoggedIn={handleLoggedIn}
        />
      )}
    </div>
  );
};

export default App;
