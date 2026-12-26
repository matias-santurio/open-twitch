import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Gamepad2,
  Gift,
  LogIn,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { api } from '../api/tauri';
import type {
  AuthAccount,
  DropCampaign,
  DropsInventoryResponse,
  TimeBasedDrop,
} from '../types';
import {
  countClaimableDrops,
  formatDropMinutes,
  getDropProgressPercent,
  isDropClaimable,
} from '../utils/drops';
import { formatRelativeDate } from '../utils/format';

interface DropsViewProps {
  account: AuthAccount | null;
  onOpenLogin: () => void;
  onSelectCategory: (gameName: string) => void;
}

type DropsTab = 'in_progress' | 'campaigns' | 'claimed';

const TWITCH_DROPS_INVENTORY_URL = 'https://www.twitch.tv/drops/inventory';

export const DropsView: React.FC<DropsViewProps> = ({
  account,
  onOpenLogin,
  onSelectCategory,
}) => {
  const [data, setData] = useState<DropsInventoryResponse>({
    inProgress: [],
    activeCampaigns: [],
    claimed: [],
  });
  const [tab, setTab] = useState<DropsTab>('in_progress');
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [claimNotice, setClaimNotice] = useState<string | null>(null);

  const loadDrops = useCallback(async () => {
    if (!account) {
      setData({ inProgress: [], activeCampaigns: [], claimed: [] });
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.getDropsInventory();
      setData(res);
      if (res.inProgress.length === 0 && res.activeCampaigns.length > 0) {
        setTab((prev) => (prev === 'in_progress' ? 'campaigns' : prev));
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [account]);

  useEffect(() => {
    void loadDrops();
  }, [loadDrops]);

  const handleClaim = async (drop: TimeBasedDrop) => {
    if (!drop.dropInstanceId || claimingId) return;
    setClaimingId(drop.dropInstanceId);
    setClaimNotice(null);
    try {
      await api.claimDropReward(drop.dropInstanceId);
      setClaimNotice(`Claimed "${drop.name}"!`);
      await loadDrops();
    } catch (err) {
      const msg = String(err);
      if (msg.includes('OPEN_IN_BROWSER')) {
        setClaimNotice(
          'Twitch requires browser verification to claim this reward — opening Drops Inventory...',
        );
        void api.openExternalUrl(TWITCH_DROPS_INVENTORY_URL);
      } else {
        setClaimNotice(msg);
      }
    } finally {
      setClaimingId(null);
    }
  };

  const q = filter.trim().toLowerCase();

  const filteredInProgress = useMemo(() => {
    if (!q) return data.inProgress;
    return data.inProgress.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.gameName.toLowerCase().includes(q) ||
        c.drops.some((d) => d.name.toLowerCase().includes(q)),
    );
  }, [data.inProgress, q]);

  const filteredCampaigns = useMemo(() => {
    if (!q) return data.activeCampaigns;
    return data.activeCampaigns.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.gameName.toLowerCase().includes(q) ||
        c.drops.some((d) => d.name.toLowerCase().includes(q)),
    );
  }, [data.activeCampaigns, q]);

  const filteredClaimed = useMemo(() => {
    if (!q) return data.claimed;
    return data.claimed.filter(
      (item) =>
        item.name.toLowerCase().includes(q) || item.gameName.toLowerCase().includes(q),
    );
  }, [data.claimed, q]);

  const claimableCount = useMemo(
    () => countClaimableDrops(data.inProgress),
    [data.inProgress],
  );

  const renderCampaignCard = (camp: DropCampaign, showProgress: boolean) => (
    <div key={`${showProgress ? 'prog' : 'all'}-${camp.id}`} className="drops-campaign-card">
      <div className="drops-campaign-header">
        {camp.gameBoxArtUrl ? (
          <img
            src={camp.gameBoxArtUrl}
            alt={camp.gameName}
            className="drops-game-art"
            loading="lazy"
          />
        ) : (
          <div className="drops-game-art sidebar-cat-art-fallback">
            <Gamepad2 size={18} />
          </div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="drops-campaign-title">{camp.name}</div>
          <div className="drops-campaign-meta">
            {camp.gameName && <span>{camp.gameName}</span>}
            {camp.isAccountConnected && (
              <span className="drops-connected-pill">Account connected</span>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {camp.gameName && (
            <button
              className="btn-secondary"
              style={{ padding: '5px 10px', fontSize: 12 }}
              onClick={() => onSelectCategory(camp.gameName)}
            >
              <Gamepad2 size={13} /> Watch {camp.gameName}
            </button>
          )}
          {camp.detailsUrl && camp.detailsUrl.startsWith('https://') && (
            <button
              className="btn-secondary"
              style={{ padding: '5px 9px', fontSize: 12 }}
              onClick={() => api.openExternalUrl(camp.detailsUrl)}
              title="Open campaign details on Twitch"
            >
              <ExternalLink size={12} />
            </button>
          )}
        </div>
      </div>

      {camp.drops.length > 0 && (
        <div className="drops-rewards-list">
          {camp.drops.map((drop) => {
            const pct = getDropProgressPercent(drop);
            const claimable = isDropClaimable(drop);
            const benefit = drop.benefits[0];
            return (
              <div key={drop.id} className="drop-reward-row">
                {benefit?.imageUrl ? (
                  <img
                    src={benefit.imageUrl}
                    alt={drop.name}
                    className="drop-reward-icon"
                    loading="lazy"
                  />
                ) : (
                  <div className="drop-reward-icon sidebar-cat-art-fallback">
                    <Gift size={16} />
                  </div>
                )}

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="drop-reward-name">{drop.name}</div>
                  <div className="drop-reward-sub">
                    {drop.isClaimed
                      ? 'Claimed'
                      : drop.requiredMinutesWatched > 0
                        ? showProgress
                          ? `${formatDropMinutes(drop.currentMinutesWatched)} / ${formatDropMinutes(drop.requiredMinutesWatched)} (${pct}%)`
                          : `Watch ${formatDropMinutes(drop.requiredMinutesWatched)}`
                        : 'Available reward'}
                  </div>
                  {showProgress && drop.requiredMinutesWatched > 0 && (
                    <div className="drop-progress-track">
                      <div
                        className={`drop-progress-fill ${drop.isClaimed || claimable ? 'ready' : ''}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}
                </div>

                {drop.isClaimed ? (
                  <span className="drop-claimed-badge">
                    <CheckCircle2 size={13} /> Claimed
                  </span>
                ) : claimable ? (
                  <button
                    className="btn-primary"
                    style={{ padding: '5px 10px', fontSize: 12 }}
                    onClick={() => void handleClaim(drop)}
                    disabled={claimingId === drop.dropInstanceId}
                  >
                    <Sparkles size={13} />
                    {claimingId === drop.dropInstanceId ? 'Claiming...' : 'Claim'}
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  if (!account) {
    return (
      <div className="page-container">
        <div className="page-header">
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Gift size={20} color="var(--accent-hover)" /> Drops & Rewards
          </h1>
          <button
            className="btn-secondary"
            onClick={() => api.openExternalUrl(TWITCH_DROPS_INVENTORY_URL)}
          >
            <ExternalLink size={14} /> Open on Twitch
          </button>
        </div>

        <div className="empty-state" style={{ marginTop: 24 }}>
          <Gift size={36} color="var(--accent-hover)" />
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
            Sign in with Twitch to see your Drops
          </div>
          <div style={{ maxWidth: 460, textAlign: 'center', fontSize: 13.5, lineHeight: 1.5 }}>
            View active Drops campaigns, track your reward progress, and claim completed drops.
            Your video playback in OpenTwitch always stays strictly anonymous.
          </div>
          <button className="btn-primary" onClick={onOpenLogin}>
            <LogIn size={15} /> Sign in with Twitch
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container">
      <div className="page-header" style={{ flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Gift size={20} color="var(--accent-hover)" /> Drops & Rewards
          </h1>
          {claimableCount > 0 && (
            <span className="drops-ready-pill">{claimableCount} ready to claim</span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="inline-filter-box">
            <Search size={13} color="var(--text-muted)" />
            <input
              placeholder="Filter game or reward..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <button
            className="btn-secondary"
            onClick={() => api.openExternalUrl(TWITCH_DROPS_INVENTORY_URL)}
          >
            <ExternalLink size={14} /> Twitch Inventory
          </button>
          <button className="btn-secondary" onClick={() => void loadDrops()} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      <div className="drops-privacy-banner">
        <ShieldCheck size={15} color="var(--success)" style={{ flexShrink: 0, marginTop: 1 }} />
        <span>
          OpenTwitch keeps video playback <strong>100% anonymous</strong> (no Twitch tracking
          tokens are ever sent to streams or proxies). You can browse active Drops campaigns, check
          your inventory, and claim earned rewards here; watch-time credit requires Twitch&apos;s
          official player.
        </span>
      </div>

      {claimNotice && (
        <div className="follow-notice-bar" style={{ borderRadius: 'var(--radius-sm)', marginBottom: 14 }}>
          <span>{claimNotice}</span>
          <button
            className="btn-secondary"
            style={{ padding: '4px 10px', fontSize: 12 }}
            onClick={() => api.openExternalUrl(TWITCH_DROPS_INVENTORY_URL)}
          >
            <ExternalLink size={12} /> Open Twitch Inventory
          </button>
        </div>
      )}

      {error && (
        <div className="settings-card" style={{ borderColor: 'rgba(235,4,0,0.45)', marginBottom: 16 }}>
          <div style={{ color: '#ff8a8a', fontWeight: 600 }}>Could not load Drops inventory</div>
          <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>{error}</div>
        </div>
      )}

      <div className="drops-tabs">
        <button
          className={`drops-tab ${tab === 'in_progress' ? 'active' : ''}`}
          onClick={() => setTab('in_progress')}
        >
          In Progress ({data.inProgress.length})
        </button>
        <button
          className={`drops-tab ${tab === 'campaigns' ? 'active' : ''}`}
          onClick={() => setTab('campaigns')}
        >
          All Campaigns ({data.activeCampaigns.length})
        </button>
        <button
          className={`drops-tab ${tab === 'claimed' ? 'active' : ''}`}
          onClick={() => setTab('claimed')}
        >
          Claimed ({data.claimed.length})
        </button>
      </div>

      {loading && data.inProgress.length === 0 && data.activeCampaigns.length === 0 ? (
        <div className="empty-state">
          <div className="spinner" />
          <div>Loading your Twitch Drops...</div>
        </div>
      ) : tab === 'in_progress' ? (
        filteredInProgress.length === 0 ? (
          <div className="empty-state">
            <Gift size={28} color="var(--text-muted)" />
            <div>No Drops currently in progress.</div>
            <button className="btn-secondary" onClick={() => setTab('campaigns')}>
              Browse active campaigns
            </button>
          </div>
        ) : (
          <div className="drops-grid">
            {filteredInProgress.map((camp) => renderCampaignCard(camp, true))}
          </div>
        )
      ) : tab === 'campaigns' ? (
        filteredCampaigns.length === 0 ? (
          <div className="empty-state">
            <div>No active Drops campaigns matched your filter.</div>
          </div>
        ) : (
          <div className="drops-grid">
            {filteredCampaigns.map((camp) => renderCampaignCard(camp, false))}
          </div>
        )
      ) : filteredClaimed.length === 0 ? (
        <div className="empty-state">
          <div>No claimed Drops found in your inventory yet.</div>
        </div>
      ) : (
        <div className="drops-claimed-grid">
          {filteredClaimed.map((item) => (
            <div key={item.id} className="drops-claimed-card">
              {item.imageUrl ? (
                <img src={item.imageUrl} alt={item.name} className="drop-reward-icon" loading="lazy" />
              ) : (
                <div className="drop-reward-icon sidebar-cat-art-fallback">
                  <Gift size={16} />
                </div>
              )}
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="drop-reward-name">{item.name}</div>
                <div className="drop-reward-sub">
                  {item.gameName || 'Twitch Drop'}
                  {item.totalCount > 1 ? ` · ×${item.totalCount}` : ''}
                </div>
                {item.lastAwardedAt && (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                    Earned {formatRelativeDate(item.lastAwardedAt)}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
