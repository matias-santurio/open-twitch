import React from 'react';
import { Clock, Trash2 } from 'lucide-react';
import type { ActiveWatchTarget, WatchHistoryEntry } from '../types';
import { formatDuration, formatRelativeDate } from '../utils/format';

interface HistoryViewProps {
  history: WatchHistoryEntry[];
  onResume: (target: ActiveWatchTarget) => void;
  onClear: () => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({ history, onResume, onClear }) => {
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Local Watch History</h1>
          <div style={{ color: 'var(--text-muted)', fontSize: 12.5, marginTop: 2 }}>
            Stored strictly on your device — never uploaded or synced to any third-party server.
          </div>
        </div>
        {history.length > 0 && (
          <button className="btn-secondary" onClick={onClear}>
            <Trash2 size={14} /> Clear History
          </button>
        )}
      </div>

      {history.length === 0 ? (
        <div className="empty-state">
          <Clock size={32} color="var(--text-muted)" />
          <div>No watch history yet. Streams and VODs you watch will appear here.</div>
        </div>
      ) : (
        <div className="stream-grid">
          {history.map((item) => {
            const pct =
              item.kind === 'vod' && item.durationSeconds > 0
                ? Math.min(100, Math.round((item.positionSeconds / item.durationSeconds) * 100))
                : 0;
            return (
              <div
                key={`${item.kind}-${item.id}`}
                className="stream-card"
                onClick={() =>
                  onResume(
                    item.kind === 'vod'
                      ? {
                          kind: 'vod',
                          channelLogin: item.channelLogin,
                          vodId: item.id,
                          vodTitle: item.title,
                          resumeAt: item.positionSeconds,
                        }
                      : { kind: 'live', channelLogin: item.channelLogin },
                  )
                }
              >
                <div className="thumb-wrap">
                  {item.thumbnailUrl && <img src={item.thumbnailUrl} alt={item.title} loading="lazy" />}
                  <span className="badge-live" style={{ background: item.kind === 'vod' ? 'var(--accent)' : 'var(--danger)' }}>
                    {item.kind === 'vod' ? 'VOD' : 'LIVE'}
                  </span>
                  {item.kind === 'vod' && item.positionSeconds > 5 && (
                    <span className="badge-viewers">
                      Resume at {formatDuration(item.positionSeconds)}
                    </span>
                  )}
                  {pct > 0 && (
                    <div
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        bottom: 0,
                        height: 4,
                        background: 'rgba(255,255,255,0.2)',
                      }}
                    >
                      <div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent)' }} />
                    </div>
                  )}
                </div>
                <div className="card-body">
                  <div className="card-meta">
                    <div className="card-title">{item.title}</div>
                    <div className="card-channel">{item.channelDisplayName}</div>
                    <div className="card-game">{formatRelativeDate(item.lastWatchedAt)}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
