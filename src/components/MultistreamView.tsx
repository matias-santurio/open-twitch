import React, { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { api } from '../api/tauri';
import type { AppSettings, AuthAccount } from '../types';
import { VideoPlayer } from './VideoPlayer';
import { ChatPanel } from './ChatPanel';

interface MultistreamViewProps {
  channels: string[];
  settings: AppSettings;
  account: AuthAccount | null;
  onOpenLogin: () => void;
  onAddChannel: (login: string) => void;
  onRemoveChannel: (login: string) => void;
}

export const MultistreamView: React.FC<MultistreamViewProps> = ({
  channels,
  settings,
  account,
  onOpenLogin,
  onAddChannel,
  onRemoveChannel,
}) => {
  const [input, setInput] = useState('');
  const [activeChat, setActiveChat] = useState<string>(channels[0] || '');
  const [urls, setUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (channels.length > 0 && !channels.includes(activeChat)) {
      setActiveChat(channels[0]);
    }
    channels.forEach((ch) => {
      if (!urls[ch]) {
        api
          .getLivePlaybackUrl(ch)
          .then((res) => setUrls((prev) => ({ ...prev, [ch]: res.playlistUrl })))
          .catch(() => {});
      }
    });
  }, [channels, activeChat]);

  const submitAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = input.trim().toLowerCase();
    if (!clean) return;
    onAddChannel(clean);
    setInput('');
  };

  return (
    <div className="multi-layout">
      <div className="multi-grid-wrap">
        <form className="multi-toolbar" onSubmit={submitAdd}>
          <input
            className="text-input"
            style={{ maxWidth: 260 }}
            placeholder="Add channel login (max 4)..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={channels.length >= 4}
          />
          <button
            type="submit"
            className="btn-primary"
            disabled={channels.length >= 4 || !input.trim()}
          >
            <Plus size={14} /> Add Stream
          </button>
          <span style={{ color: 'var(--text-muted)', fontSize: 12.5 }}>
            Click any stream header to focus its chat ({channels.length}/4 active)
          </span>
        </form>

        {channels.length === 0 ? (
          <div className="empty-state">
            <div>Add up to 4 live Twitch channels to watch simultaneously.</div>
          </div>
        ) : (
          <div className={`multi-grid count-${Math.min(4, channels.length)}`}>
            {channels.map((ch, idx) => (
              <div
                key={ch}
                className={`multi-tile ${activeChat === ch ? 'focused' : ''}`}
              >
                <div
                  className="multi-tile-header"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setActiveChat(ch)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span className="live-dot" />
                    {ch}
                    {activeChat === ch && (
                      <span style={{ fontSize: 11, color: 'var(--accent-hover)' }}>(Chat active)</span>
                    )}
                  </span>
                  <button
                    className="btn-icon"
                    style={{ width: 24, height: 24 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveChannel(ch);
                    }}
                    title="Remove from multistream"
                  >
                    <X size={14} />
                  </button>
                </div>
                <div style={{ flex: 1, minHeight: 0 }}>
                  <VideoPlayer
                    playlistUrl={urls[ch] || null}
                    lowLatency={settings.lowLatency}
                    mutedByDefault={idx > 0}
                    compact
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {activeChat && (
        <ChatPanel
          channelLogin={activeChat}
          broadcasterId=""
          fontSize={settings.chatFontSize}
          account={account}
          onOpenLogin={onOpenLogin}
        />
      )}
    </div>
  );
};
