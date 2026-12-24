import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquare, PanelRightClose, Shield } from 'lucide-react';
import { api } from '../api/tauri';
import type { EmoteItem } from '../types';
import { parseIrcPrivmsg, tokenizeChatMessage, type ChatMessage } from '../utils/irc';

interface ChatPanelProps {
  channelLogin: string;
  broadcasterId: string;
  fontSize?: number;
  onClose?: () => void;
}

const MAX_MESSAGES = 250;

export const ChatPanel: React.FC<ChatPanelProps> = ({
  channelLogin,
  broadcasterId,
  fontSize = 13,
  onClose,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [emotes, setEmotes] = useState<EmoteItem[]>([]);
  const [paused, setPaused] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  const emoteMap = useMemo(() => {
    const map = new Map<string, EmoteItem>();
    for (const e of emotes) {
      map.set(e.code, e);
    }
    return map;
  }, [emotes]);

  // Fetch 7TV + BetterTTV + FFZ emotes from Rust backend
  useEffect(() => {
    let cancelled = false;
    api
      .getChannelEmotes(broadcasterId || '')
      .then((list) => {
        if (!cancelled) setEmotes(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [broadcasterId]);

  // Anonymous read-only Twitch IRC WebSocket connection (zero credentials needed)
  useEffect(() => {
    const clean = channelLogin.trim().toLowerCase();
    if (!clean) return;

    setMessages([]);
    setStatus('connecting');
    setPaused(false);

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let closedByEffect = false;

    const connect = () => {
      ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');

      ws.onopen = () => {
        if (!ws || closedByEffect) return;
        const anonNick = `justinfan${Math.floor(10000 + Math.random() * 89999)}`;
        ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
        ws.send('PASS SCHMOOPIIE');
        ws.send(`NICK ${anonNick}`);
        ws.send(`JOIN #${clean}`);
        setStatus('connected');
      };

      ws.onmessage = (event) => {
        const raw = String(event.data || '');
        const lines = raw.split(/\r?\n/);
        const incoming: ChatMessage[] = [];
        for (const line of lines) {
          if (line.startsWith('PING ')) {
            ws?.send(line.replace('PING', 'PONG'));
            continue;
          }
          const parsed = parseIrcPrivmsg(line);
          if (parsed) incoming.push(parsed);
        }
        if (incoming.length > 0) {
          setMessages((prev) => {
            const next = prev.concat(incoming);
            return next.length > MAX_MESSAGES ? next.slice(next.length - MAX_MESSAGES) : next;
          });
        }
      };

      ws.onclose = () => {
        setStatus('disconnected');
        if (!closedByEffect) {
          reconnectTimer = window.setTimeout(connect, 3000);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closedByEffect = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [channelLogin]);

  // Auto-scroll unless user scrolled up
  useEffect(() => {
    if (pausedRef.current) return;
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
    setPaused(!atBottom);
  };

  const resumeScroll = () => {
    setPaused(false);
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  return (
    <aside className="chat-panel">
      <div className="chat-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <MessageSquare size={15} color="var(--accent-hover)" />
          <span>Stream Chat</span>
          <span
            style={{
              fontSize: 11,
              color: status === 'connected' ? 'var(--success)' : 'var(--text-muted)',
              fontWeight: 500,
            }}
          >
            {status === 'connected' ? '• Live' : status === 'connecting' ? '• Connecting' : '• Reconnecting'}
          </span>
        </div>
        {onClose && (
          <button className="btn-icon" onClick={onClose} title="Hide chat">
            <PanelRightClose size={16} />
          </button>
        )}
      </div>

      <div
        ref={listRef}
        className="chat-messages"
        onScroll={handleScroll}
        style={{ fontSize }}
      >
        {messages.length === 0 && (
          <div style={{ color: 'var(--text-muted)', fontSize: 12.5, padding: '12px 2px' }}>
            Joined #{channelLogin} anonymously (read-only). Loaded {emotes.length} 7TV/BTTV/FFZ emotes.
          </div>
        )}
        {messages.map((msg) => {
          const parts = tokenizeChatMessage(msg.text, msg.nativeEmotes, emoteMap);
          return (
            <div key={msg.id} className="chat-line">
              {msg.badges.slice(0, 3).map((b) => (
                <span key={b} className={`chat-badge ${b}`}>
                  {b === 'broadcaster' ? 'HOST' : b === 'moderator' ? 'MOD' : b === 'subscriber' ? 'SUB' : b.toUpperCase().slice(0, 3)}
                </span>
              ))}
              <strong style={{ color: msg.color }}>{msg.displayName}</strong>
              <span style={{ color: 'var(--text-muted)' }}>{msg.isAction ? ' ' : ': '}</span>
              <span style={msg.isAction ? { color: msg.color, fontStyle: 'italic' } : undefined}>
                {parts.map((part, i) =>
                  part.type === 'text' ? (
                    <React.Fragment key={i}>{part.value}</React.Fragment>
                  ) : (
                    <img
                      key={i}
                      src={part.url}
                      alt={part.code}
                      title={`${part.code} (${part.provider})`}
                      className="chat-emote"
                      loading="lazy"
                    />
                  ),
                )}
              </span>
            </div>
          );
        })}
      </div>

      {paused && (
        <button className="chat-paused-pill" onClick={resumeScroll}>
          Chat paused — jump to latest
        </button>
      )}

      <div className="chat-footer">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Shield size={12} color="var(--success)" /> Anonymous read-only chat
        </span>
        <span>{emotes.length} emotes</span>
      </div>
    </aside>
  );
};
