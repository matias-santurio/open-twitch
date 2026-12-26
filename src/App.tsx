import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Download,
  Gamepad2,
  Gift,
  Heart,
  Layers,
  LogIn,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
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
  CategoryCard,
  FollowedChannelsResponse,
  ShieldStats,
  StreamCard,
  UpdateInfo,
  WatchHistoryEntry,
} from './types';
import { formatViewers } from './utils/format';
import {
  collectExcludedLogins,
  collectPreferredGames,
  getPrimaryCategoryTag,
} from './utils/recommendations';
import { BrowseView } from './components/BrowseView';
import { DropsView } from './components/DropsView';
import { FollowingView } from './components/FollowingView';
import { LoginModal } from './components/LoginModal';
import { UpdateModal } from './components/UpdateModal';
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
  autoCheckUpdates: true,
};

interface NavEntry {
  view: AppView;
  watchTarget: ActiveWatchTarget | null;
  searchQuery: string;
  selectedCategory: string | null;
}

export const App: React.FC = () => {
  const [view, setView] = useState<AppView>('browse');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 768,
  );
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [watchTarget, setWatchTarget] = useState<ActiveWatchTarget | null>(null);
  const [multiChannels, setMultiChannels] = useState<string[]>([]);
  const navStackRef = useRef<NavEntry[]>([]);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [history, setHistory] = useState<WatchHistoryEntry[]>([]);
  const [shieldStats, setShieldStats] = useState<ShieldStats | null>(null);

  const [account, setAccount] = useState<AuthAccount | null>(null);
  const [followed, setFollowed] = useState<FollowedChannelsResponse>({ live: [], offline: [] });
  const [followedLoading, setFollowedLoading] = useState(false);
  const [followedError, setFollowedError] = useState<string | null>(null);
  const [showOfflineFollowed, setShowOfflineFollowed] = useState(false);
  const [recommendedChannels, setRecommendedChannels] = useState<StreamCard[]>([]);
  const [recommendedCategories, setRecommendedCategories] = useState<CategoryCard[]>([]);
  const [recsLoading, setRecsLoading] = useState(false);
  const [recChannelsVisible, setRecChannelsVisible] = useState(6);
  const [recCategoriesVisible, setRecCategoriesVisible] = useState(6);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const recsRequestIdRef = useRef(0);

  const checkForUpdates = useCallback(async (openIfAvailable = false) => {
    setCheckingUpdate(true);
    try {
      const info = await api.checkForUpdate();
      setUpdateInfo(info);
      if (openIfAvailable && info.hasUpdate) {
        setUpdateModalOpen(true);
      }
      return info;
    } catch {
      return null;
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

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
      setHistory(state.history);
      setAccount(state.account);
      return state;
    } catch {
      // Running in pure Vite preview without Tauri runtime
      return null;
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

  const refreshRecommendations = useCallback(async (followedLiveList: StreamCard[]) => {
    const reqId = ++recsRequestIdRef.current;
    const preferredGames = collectPreferredGames(followedLiveList, 3);
    const excludedLogins = collectExcludedLogins(followedLiveList);
    const acceptLanguage =
      typeof navigator !== 'undefined'
        ? (navigator.languages && navigator.languages.length > 0
            ? navigator.languages.join(',')
            : navigator.language || '')
        : '';
    setRecsLoading(true);
    try {
      const res = await api.getSidebarRecommendations(
        preferredGames,
        excludedLogins,
        18,
        18,
        acceptLanguage,
      );
      if (reqId !== recsRequestIdRef.current) return;
      setRecommendedChannels(res.channels);
      setRecommendedCategories(res.categories);
    } catch {
      // Ignore offline/preview errors
    } finally {
      if (reqId === recsRequestIdRef.current) {
        setRecsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    refreshPersisted().then((state) => {
      if (state?.account) refreshFollowed(true);
      if (state?.settings.autoCheckUpdates !== false) {
        void checkForUpdates(false);
      }
    });
    refreshStats();
  }, [refreshPersisted, refreshFollowed, refreshStats, checkForUpdates]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      refreshRecommendations(followed.live);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [account?.userId, followed.live, refreshRecommendations]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      refreshStats();
      if (account) refreshFollowed(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [account, refreshStats, refreshFollowed]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      refreshRecommendations(followed.live);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [followed.live, refreshRecommendations]);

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

  const pushCurrentHistory = useCallback(() => {
    const entry: NavEntry = {
      view,
      watchTarget,
      searchQuery: activeSearch,
      selectedCategory,
    };
    const stack = navStackRef.current;
    const prev = stack[stack.length - 1];
    const isSame =
      prev &&
      prev.view === entry.view &&
      prev.searchQuery === entry.searchQuery &&
      prev.selectedCategory === entry.selectedCategory &&
      prev.watchTarget?.kind === entry.watchTarget?.kind &&
      prev.watchTarget?.channelLogin === entry.watchTarget?.channelLogin &&
      prev.watchTarget?.vodId === entry.watchTarget?.vodId;
    if (!isSame) {
      stack.push(entry);
      if (stack.length > 40) stack.shift();
    }
  }, [view, watchTarget, activeSearch, selectedCategory]);

  const navigateView = useCallback(
    (nextView: AppView) => {
      if (nextView !== view) {
        pushCurrentHistory();
        setView(nextView);
      }
      closeMobileSidebar();
    },
    [view, pushCurrentHistory],
  );

  const openChannel = (login: string) => {
    const clean = login.trim().toLowerCase();
    if (!clean) return;
    pushCurrentHistory();
    setWatchTarget({ kind: 'live', channelLogin: clean });
    setView('watch');
    closeMobileSidebar();
  };

  const openTarget = (target: ActiveWatchTarget) => {
    pushCurrentHistory();
    setWatchTarget(target);
    setView('watch');
    closeMobileSidebar();
  };

  const handleBack = useCallback((): boolean => {
    // 1. Exit fullscreen video if active
    if (
      document.querySelector('.player-stage.is-fullscreen') ||
      document.fullscreenElement
    ) {
      window.dispatchEvent(new CustomEvent('opentwitch:exit-fullscreen'));
      return true;
    }

    // 2. Close modals or account dropdown
    if (updateModalOpen) {
      setUpdateModalOpen(false);
      return true;
    }
    if (loginModalOpen) {
      setLoginModalOpen(false);
      return true;
    }
    if (accountMenuOpen) {
      setAccountMenuOpen(false);
      return true;
    }

    // 3. Close mobile sidebar drawer if open
    if (window.innerWidth <= 768 && !sidebarCollapsed) {
      setSidebarCollapsed(true);
      return true;
    }

    // 4. Pop previous page from in-app navigation stack
    const prev = navStackRef.current.pop();
    if (prev) {
      setView(prev.view);
      setWatchTarget(prev.watchTarget);
      setSearchInput(prev.searchQuery);
      setActiveSearch(prev.searchQuery);
      setSelectedCategory(prev.selectedCategory);
      return true;
    }

    // 5. Clear active search or category filter on Browse before exiting
    if (view === 'browse' && activeSearch.trim()) {
      setSearchInput('');
      setActiveSearch('');
      return true;
    }
    if (view === 'browse' && selectedCategory) {
      setSelectedCategory(null);
      return true;
    }

    // 6. Fallback to Browse if on any non-root view
    if (view !== 'browse') {
      setView('browse');
      return true;
    }

    // At root Browse with nothing open — let OS handle back (exit app)
    return false;
  }, [updateModalOpen, loginModalOpen, accountMenuOpen, sidebarCollapsed, view, activeSearch, selectedCategory]);

  const handleBackRef = useRef(handleBack);
  handleBackRef.current = handleBack;

  useEffect(() => {
    const win = window as Window & { __openTwitchHandleBack?: () => boolean };
    win.__openTwitchHandleBack = () => handleBackRef.current();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key === 'ArrowLeft') {
        if (handleBackRef.current()) e.preventDefault();
      }
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        if (handleBackRef.current()) e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      delete win.__openTwitchHandleBack;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  const handleToggleFollow = useCallback(
    async (broadcasterId: string, follow: boolean) => {
      await api.setChannelFollow(broadcasterId, follow);
      refreshFollowed(true);
    },
    [refreshFollowed],
  );

  const openCategory = (categoryName: string) => {
    const clean = categoryName.trim();
    if (!clean) return;
    if (view !== 'browse' || activeSearch || selectedCategory !== clean) {
      pushCurrentHistory();
    }
    setSearchInput('');
    setActiveSearch('');
    setSelectedCategory(clean);
    setView('browse');
    closeMobileSidebar();
  };

  const handleAddToMultistream = (login: string) => {
    const clean = login.trim().toLowerCase();
    if (!clean) return;
    setMultiChannels((prev) => {
      if (prev.includes(clean) || prev.length >= 4) return prev;
      return [...prev, clean];
    });
    navigateView('multistream');
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (view !== 'browse') {
      pushCurrentHistory();
      setView('browse');
    }
    setActiveSearch(searchInput);
  };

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
              if (view !== 'browse' || activeSearch || selectedCategory) {
                pushCurrentHistory();
              }
              setActiveSearch('');
              setSearchInput('');
              setSelectedCategory(null);
              setView('browse');
            }}
          >
            <span className="brand-mark">
              <img src="/icon.png" alt="OpenTwitch" className="brand-mark-img" />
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
          {updateInfo?.hasUpdate && (
            <button
              className="update-pill"
              onClick={() => setUpdateModalOpen(true)}
              title={`Update to OpenTwitch v${updateInfo.latestVersion}`}
            >
              <Download size={13} />
              <span>v{updateInfo.latestVersion}</span>
            </button>
          )}

          <button
            className="shield-pill"
            onClick={() => navigateView('settings')}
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
                      navigateView('following');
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
              onClick={() => navigateView('browse')}
              title="Browse"
            >
              <Compass size={18} />
              {!sidebarCollapsed && <span>Browse</span>}
            </button>
            <button
              className={`nav-btn ${view === 'following' ? 'active' : ''}`}
              onClick={() => navigateView('following')}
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
              className={`nav-btn ${view === 'drops' ? 'active' : ''}`}
              onClick={() => navigateView('drops')}
              title="Drops & Rewards"
            >
              <Gift size={18} />
              {!sidebarCollapsed && <span>Drops</span>}
            </button>
            <button
              className={`nav-btn ${view === 'multistream' ? 'active' : ''}`}
              onClick={() => navigateView('multistream')}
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
              onClick={() => navigateView('history')}
              title="Watch History"
            >
              <Clock size={18} />
              {!sidebarCollapsed && <span>History</span>}
            </button>
            <button
              className={`nav-btn ${view === 'settings' ? 'active' : ''}`}
              onClick={() => navigateView('settings')}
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
          {/* Recommended Live Channels Section */}
          <div className="sidebar-section">
            {!sidebarCollapsed && (
              <div className="section-label">
                <span>Recommended Channels</span>
                <button
                  className="btn-icon"
                  style={{ width: 20, height: 20 }}
                  onClick={() => refreshRecommendations(followed.live)}
                  title="Refresh recommendations"
                  disabled={recsLoading}
                >
                  <RefreshCw size={11} />
                </button>
              </div>
            )}

            {recommendedChannels.length === 0 && !sidebarCollapsed && (
              <div style={{ padding: '6px 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                {recsLoading ? 'Loading live channels...' : 'No live channels right now.'}
              </div>
            )}

            {(sidebarCollapsed
              ? recommendedChannels.slice(0, 6)
              : recommendedChannels.slice(0, recChannelsVisible)
            ).map((ch) => (
              <button
                key={`rec-ch-${ch.login}`}
                className="fav-item"
                onClick={() => openChannel(ch.login)}
                title={`${ch.displayName} — ${ch.gameName || 'Live'} (${formatViewers(ch.viewerCount)})`}
              >
                {ch.avatarUrl ? (
                  <img
                    src={ch.avatarUrl}
                    alt={ch.displayName}
                    className="fav-avatar"
                    loading="lazy"
                  />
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

            {!sidebarCollapsed && recommendedChannels.length > 6 && (
              <div className="sidebar-more-row">
                {recChannelsVisible < recommendedChannels.length && (
                  <button
                    className="sidebar-more-btn"
                    onClick={() =>
                      setRecChannelsVisible((n) =>
                        Math.min(n + 6, recommendedChannels.length),
                      )
                    }
                  >
                    Show more
                  </button>
                )}
                {recChannelsVisible > 6 && (
                  <button
                    className="sidebar-more-btn muted"
                    onClick={() => setRecChannelsVisible(6)}
                  >
                    Show less
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Recommended Categories Section */}
          <div className="sidebar-section">
            {!sidebarCollapsed && (
              <div className="section-label">
                <span>Recommended Categories</span>
              </div>
            )}

            {recommendedCategories.length === 0 && !sidebarCollapsed && (
              <div style={{ padding: '6px 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                {recsLoading ? 'Loading categories...' : 'No categories available.'}
              </div>
            )}

            {(sidebarCollapsed
              ? recommendedCategories.slice(0, 6)
              : recommendedCategories.slice(0, recCategoriesVisible)
            ).map((cat) => {
              const primaryTag = getPrimaryCategoryTag(cat);
              const isSelected = view === 'browse' && selectedCategory === cat.name;
              return (
                <button
                  key={`rec-cat-${cat.id || cat.name}`}
                  className={`fav-item ${isSelected ? 'active' : ''}`}
                  onClick={() => openCategory(cat.name)}
                  title={`${cat.displayName}${primaryTag ? ` · ${primaryTag}` : ''} (${formatViewers(cat.viewersCount)})`}
                >
                  {cat.boxArtUrl ? (
                    <img
                      src={cat.boxArtUrl}
                      alt={cat.displayName}
                      className="sidebar-cat-art"
                      loading="lazy"
                    />
                  ) : (
                    <div className="sidebar-cat-art sidebar-cat-art-fallback">
                      <Gamepad2 size={14} />
                    </div>
                  )}
                  {!sidebarCollapsed && (
                    <>
                      <div className="fav-info">
                        <div className="fav-name">{cat.displayName}</div>
                        <div className="fav-game">{primaryTag || 'Live'}</div>
                      </div>
                      <div className="fav-viewers">
                        <span className="live-dot" />
                        <span>{formatViewers(cat.viewersCount)}</span>
                      </div>
                    </>
                  )}
                </button>
              );
            })}

            {!sidebarCollapsed && recommendedCategories.length > 6 && (
              <div className="sidebar-more-row">
                {recCategoriesVisible < recommendedCategories.length && (
                  <button
                    className="sidebar-more-btn"
                    onClick={() =>
                      setRecCategoriesVisible((n) =>
                        Math.min(n + 6, recommendedCategories.length),
                      )
                    }
                  >
                    Show more
                  </button>
                )}
                {recCategoriesVisible > 6 && (
                  <button
                    className="sidebar-more-btn muted"
                    onClick={() => setRecCategoriesVisible(6)}
                  >
                    Show less
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>

        <main className="content-pane">
          {view === 'browse' && (
            <BrowseView
              searchQuery={activeSearch}
              selectedCategory={selectedCategory}
              onSelectCategory={setSelectedCategory}
              account={account}
              followedLive={followed.live}
              onOpenLogin={() => setLoginModalOpen(true)}
              onViewAllFollowing={() => navigateView('following')}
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

          {view === 'drops' && (
            <DropsView
              account={account}
              onOpenLogin={() => setLoginModalOpen(true)}
              onSelectCategory={openCategory}
            />
          )}

          {view === 'watch' && watchTarget && (
            <WatchView
              target={watchTarget}
              settings={settings}
              account={account}
              followed={followed}
              shieldStats={shieldStats}
              onBack={() => {
                handleBack();
              }}
              onToggleFollow={handleToggleFollow}
              onOpenLogin={() => setLoginModalOpen(true)}
              onOpenDrops={() => navigateView('drops')}
              onSelectTarget={openTarget}
              onAddToMultistream={handleAddToMultistream}
              onHistoryUpdated={refreshPersisted}
            />
          )}

          {view === 'multistream' && (
            <MultistreamView
              channels={multiChannels}
              settings={settings}
              account={account}
              onOpenLogin={() => setLoginModalOpen(true)}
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
              updateInfo={updateInfo}
              checkingUpdate={checkingUpdate}
              onCheckUpdate={() => void checkForUpdates(true)}
              onOpenUpdateModal={() => setUpdateModalOpen(true)}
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

      {updateModalOpen && updateInfo?.hasUpdate && (
        <UpdateModal
          update={updateInfo}
          onClose={() => setUpdateModalOpen(false)}
        />
      )}
    </div>
  );
};

export default App;
