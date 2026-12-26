import React, { useState } from 'react';
import { Download, Lock, LogIn, LogOut, RefreshCw, Save, ShieldCheck, Sliders, User } from 'lucide-react';
import type { AppSettings, AuthAccount, ShieldMode, ShieldStats, UpdateInfo } from '../types';

interface SettingsViewProps {
  settings: AppSettings;
  shieldStats: ShieldStats | null;
  account: AuthAccount | null;
  followedLiveCount: number;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  onCheckUpdate: () => void;
  onOpenUpdateModal: () => void;
  onOpenLogin: () => void;
  onLogout: () => void;
  onSave: (next: AppSettings) => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  shieldStats,
  account,
  followedLiveCount,
  updateInfo,
  checkingUpdate,
  onCheckUpdate,
  onOpenUpdateModal,
  onOpenLogin,
  onLogout,
  onSave,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [savedNotice, setSavedNotice] = useState(false);

  const handleSave = async () => {
    await onSave(draft);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  return (
    <div className="page-container">
      <div className="page-header">
        <h1 className="page-title">Settings & Privacy</h1>
        <button className="btn-primary" onClick={handleSave}>
          <Save size={14} /> {savedNotice ? 'Saved!' : 'Save Changes'}
        </button>
      </div>

      <div className="settings-grid">
        <section className="settings-card">
          <h3>
            <User size={17} color="var(--accent-hover)" /> Twitch Account (Optional)
          </h3>
          {account ? (
            <div className="field-row" style={{ flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                {account.avatarUrl && (
                  <img
                    src={account.avatarUrl}
                    alt={account.displayName}
                    className="card-avatar"
                  />
                )}
                <div>
                  <div style={{ fontWeight: 700 }}>{account.displayName}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                    @{account.login} · {followedLiveCount} followed channels live right now
                  </div>
                </div>
              </div>
              <button className="btn-secondary" onClick={onLogout}>
                <LogOut size={14} /> Sign Out
              </button>
            </div>
          ) : (
            <div className="field-row" style={{ flexWrap: 'wrap' }}>
              <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
                Sign in with a Twitch activation code to see your followed channels live in the
                sidebar and home screen. HLS playback remains strictly anonymous.
              </div>
              <button className="btn-primary" onClick={onOpenLogin}>
                <LogIn size={14} /> Sign in with Twitch
              </button>
            </div>
          )}
        </section>

        <section className="settings-card">
          <h3>
            <ShieldCheck size={17} color="var(--success)" /> Local HLS Ad-Shield (Rust Loopback Proxy)
          </h3>
          <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
            Runs strictly on <code>127.0.0.1:{shieldStats?.proxyPort || '…'}</code> inside your app process.
            Never sends cookies or credentials to any proxy.
          </div>

          <div className="field-col">
            <label style={{ fontWeight: 600, fontSize: 13 }}>HLS Filtering Mode</label>
            <select
              className="text-input"
              value={draft.shieldMode}
              onChange={(e) => setDraft({ ...draft, shieldMode: e.target.value as ShieldMode })}
            >
              <option value="clean_fallback">Clean Fallback (recommended — dual-token embed backup on ad breaks)</option>
              <option value="direct">Direct Playlist Filter (strips stitched ad markers directly)</option>
              <option value="custom_proxy">Custom Anonymous HLS Proxy URL (with direct fallback)</option>
            </select>
          </div>

          {draft.shieldMode === 'custom_proxy' && (
            <div className="field-col">
              <label style={{ fontWeight: 600, fontSize: 13 }}>Custom HLS Proxy Prefix URL</label>
              <input
                className="text-input"
                placeholder="https://your-proxy.example/live/"
                value={draft.customProxyUrl}
                onChange={(e) => setDraft({ ...draft, customProxyUrl: e.target.value })}
              />
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Only public channel names are requested (`&lt;prefix&gt;/&lt;channel&gt;.m3u8`). Zero auth headers are ever attached.
              </span>
            </div>
          )}

          {shieldStats && (
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              <span>Ads detected: <strong>{shieldStats.adsDetected}</strong></span>
              <span>Ad segments stripped: <strong>{shieldStats.adsFiltered}</strong></span>
              <span>Clean fallback switches: <strong>{shieldStats.fallbackSwitches}</strong></span>
            </div>
          )}
        </section>

        <section className="settings-card">
          <h3>
            <Sliders size={17} color="var(--accent-hover)" /> Playback & Chat
          </h3>

          <label className="field-row" style={{ cursor: 'pointer' }}>
            <div>
              <div style={{ fontWeight: 600 }}>Low-Latency HLS Mode</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Reduces live delay to ~2–4 seconds</div>
            </div>
            <input
              type="checkbox"
              checked={draft.lowLatency}
              onChange={(e) => setDraft({ ...draft, lowLatency: e.target.checked })}
            />
          </label>

          <label className="field-row" style={{ cursor: 'pointer' }}>
            <div>
              <div style={{ fontWeight: 600 }}>Show Chat by Default</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Connects anonymously via Twitch IRC WebSocket</div>
            </div>
            <input
              type="checkbox"
              checked={draft.showChat}
              onChange={(e) => setDraft({ ...draft, showChat: e.target.checked })}
            />
          </label>

          <label className="field-row" style={{ cursor: 'pointer' }}>
            <div>
              <div style={{ fontWeight: 600 }}>Auto-Resume VODs Locally</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Saves playback timestamps on disk in app data</div>
            </div>
            <input
              type="checkbox"
              checked={draft.autoResumeVod}
              onChange={(e) => setDraft({ ...draft, autoResumeVod: e.target.checked })}
            />
          </label>

          <div className="field-row">
            <div>
              <div style={{ fontWeight: 600 }}>Chat Font Size ({draft.chatFontSize}px)</div>
            </div>
            <input
              type="range"
              min={11}
              max={18}
              value={draft.chatFontSize}
              onChange={(e) => setDraft({ ...draft, chatFontSize: Number(e.target.value) })}
            />
          </div>
        </section>

        <section className="settings-card">
          <h3>
            <Download size={17} color="var(--success)" /> App Updates
          </h3>
          <div className="field-row" style={{ flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontWeight: 600 }}>
                {updateInfo
                  ? updateInfo.hasUpdate
                    ? `Update available: v${updateInfo.latestVersion} (installed: v${updateInfo.currentVersion})`
                    : `Up to date (v${updateInfo.currentVersion})`
                  : 'Check GitHub Releases for new versions'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Downloads signed releases directly from GitHub with in-app installation on Android &amp; Windows.
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {updateInfo?.hasUpdate && (
                <button className="btn-primary" onClick={onOpenUpdateModal}>
                  <Download size={14} /> Update to v{updateInfo.latestVersion}
                </button>
              )}
              <button
                className="btn-secondary"
                onClick={onCheckUpdate}
                disabled={checkingUpdate}
              >
                <RefreshCw size={14} /> {checkingUpdate ? 'Checking...' : 'Check Now'}
              </button>
            </div>
          </div>

          <label className="field-row" style={{ cursor: 'pointer' }}>
            <div>
              <div style={{ fontWeight: 600 }}>Automatically Check for Updates on Startup</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Queries public GitHub Releases metadata when the app opens
              </div>
            </div>
            <input
              type="checkbox"
              checked={draft.autoCheckUpdates}
              onChange={(e) => setDraft({ ...draft, autoCheckUpdates: e.target.checked })}
            />
          </label>
        </section>

        <section className="settings-card">
          <h3>
            <Lock size={17} color="var(--success)" /> Privacy & Network Transparency Audit
          </h3>
          <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
            OpenTwitch has <strong>zero telemetry</strong>, <strong>zero third-party sync servers</strong>,
            <strong> zero GitHub StarGate checks</strong>, and <strong>zero obfuscated bytecode</strong>.
            These are the only external domains the application contacts:
          </div>
          <table className="audit-table">
            <thead>
              <tr>
                <th>Domain</th>
                <th>Purpose</th>
                <th>Credentials Sent</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><code>gql.twitch.tv</code> / <code>api.twitch.tv</code></td>
                <td>Directory, category search, VODs, and (if signed in) followed channels</td>
                <td>Optional OAuth token (only if signed in)</td>
              </tr>
              <tr>
                <td><code>id.twitch.tv</code></td>
                <td>Optional Twitch Device Code login &amp; token refresh</td>
                <td>Only during opt-in login / refresh</td>
              </tr>
              <tr>
                <td><code>usher.ttvnw.net</code> / <code>*.hls.ttvnw.net</code></td>
                <td>Anonymous HLS playlists, video segments &amp; thumbnails</td>
                <td>None (always anonymous)</td>
              </tr>
              <tr>
                <td><code>irc-ws.chat.twitch.tv</code></td>
                <td>Read-only live chat (<code>justinfan</code>)</td>
                <td>None (anonymous)</td>
              </tr>
              <tr>
                <td><code>7tv.io</code>, <code>betterttv.net</code>, <code>frankerfacez.com</code></td>
                <td>Public custom chat emotes</td>
                <td>None</td>
              </tr>
              <tr>
                <td><code>api.github.com</code> / <code>github.com</code></td>
                <td>Optional app update checks &amp; release downloads</td>
                <td>None (public Releases API)</td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
};
