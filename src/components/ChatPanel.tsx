import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  LogIn,
  MessageSquare,
  PanelRightClose,
  RefreshCw,
  Send,
  Shield,
  Smile,
  X,
} from 'lucide-react';
import { api } from '../api/tauri';
import type { AuthAccount, EmoteItem } from '../types';
import {
  parseIrcNotice,
  parseIrcPrivmsg,
  tokenizeChatMessage,
  type ChatMessage,
} from '../utils/irc';

interface ChatPanelProps {
  channelLogin: string;
  broadcasterId: string;
  fontSize?: number;
  account?: AuthAccount | null;
  onOpenLogin?: () => void;
  onClose?: () => void;
}

const MAX_MESSAGES = 250;
const MAX_CHAT_CHARS = 500;

export const ChatPanel: React.FC<ChatPanelProps> = ({
  channelLogin,
  broadcasterId,
  fontSize = 13,
  account = null,
  onOpenLogin,
  onClose,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [roomNotices, setRoomNotices] = useState<string[]>([]);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const [emotes, setEmotes] = useState<EmoteItem[]>([]);
  const [paused, setPaused] = useState(false);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [emotePickerOpen, setEmotePickerOpen] = useState(false);
  const [emoteSearch, setEmoteSearch] = useState('');

  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const emotePickerRef = useRef<HTMLDivElement>(null);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  const emoteMap = useMemo(() => {
    const map = new Map<string, EmoteItem>();
    for (const e of emotes) {
      map.set(e.code, e);
    }
    return map;
  }, [emotes]);

  const filteredEmotes = useMemo(() => {
    const q = emoteSearch.trim().toLowerCase();
    const list = q ? emotes.filter((e) => e.code.toLowerCase().includes(q)) : emotes;
    return list.slice(0, 80);
  }, [emotes, emoteSearch]);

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

  // Reset per-channel send errors on channel/account switch
  useEffect(() => {
    setSendError(null);
    setNeedsReauth(false);
    setEmotePickerOpen(false);
  }, [channelLogin, account?.userId]);

  // Close emote picker when clicking outside
  useEffect(() => {
    if (!emotePickerOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (emotePickerRef.current && !emotePickerRef.current.contains(e.target as Node)) {
        setEmotePickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [emotePickerOpen]);

  // Anonymous read-only Twitch IRC WebSocket connection (OAuth tokens never enter WebView JS)
  useEffect(() => {
    const clean = channelLogin.trim().toLowerCase();
    if (!clean) return;

    setMessages([]);
    setRoomNotices([]);
    setStatus('connecting');
    setPaused(false);

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let closedByEffect = false;

    const connect = () => {
      try {
        ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
      } catch {
        setStatus('disconnected');
        if (!closedByEffect) {
          reconnectTimer = window.setTimeout(connect, 3000);
        }
        return;
      }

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
        const notices: string[] = [];

        for (const line of lines) {
          if (line.startsWith('PING ')) {
            ws?.send(line.replace('PING', 'PONG'));
            continue;
          }
          const parsed = parseIrcPrivmsg(line);
          if (parsed) {
            incoming.push(parsed);
            continue;
          }
          const notice = parseIrcNotice(line);
          if (notice) notices.push(notice);
        }

        if (notices.length > 0) {
          setRoomNotices((prev) => prev.concat(notices).slice(-4));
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
  }, [channelLogin, reconnectNonce]);

  // Auto-scroll unless user scrolled up
  useEffect(() => {
    if (pausedRef.current) return;
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, roomNotices]);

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

  const insertEmote = (code: string) => {
    setDraft((prev) => {
      const sep = prev.length > 0 && !prev.endsWith(' ') ? ' ' : '';
      const next = `${prev}${sep}${code} `;
      return next.slice(0, MAX_CHAT_CHARS);
    });
    setEmotePickerOpen(false);
    inputRef.current?.focus();
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account) {
      onOpenLogin?.();
      return;
    }
    const text = draft.trim();
    if (!text || sending) return;

    setSending(true);
    setSendError(null);
    setNeedsReauth(false);

    try {
      const res = await api.sendChatMessage(channelLogin, broadcasterId || null, text);
      if (res.sent) {
        setDraft('');
      } else {
        setSendError(res.dropReason || 'Twitch did not deliver this message to chat.');
      }
    } catch (err) {
      const msg = String(err);
      if (msg.includes('REAUTH_REQUIRED')) {
        setNeedsReauth(true);
        setSendError('Sign in again to grant permission to send chat messages.');
      } else if (msg.includes('AUTH_REQUIRED')) {
        onOpenLogin?.();
      } else {
        setSendError(msg);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <aside className="chat-panel" aria-label="Stream Chat">
      <div className="chat-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          <MessageSquare size={15} color="var(--accent-hover)" style={{ flexShrink: 0 }} />
          <span style={{ whiteSpace: 'nowrap' }}>Stream Chat</span>
          <span
            style={{
              fontSize: 11,
              color: status === 'connected' ? 'var(--success)' : 'var(--text-muted)',
              fontWeight: 500,
              whiteSpace: 'nowrap',
            }}
          >
            {status === 'connected'
              ? '• Live'
              : status === 'connecting'
                ? '• Connecting'
                : '• Reconnecting'}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          {status !== 'connected' && (
            <button
              className="btn-icon"
              style={{ width: 26, height: 26 }}
              onClick={() => setReconnectNonce((n) => n + 1)}
              title="Reconnect chat"
            >
              <RefreshCw size={13} />
            </button>
          )}
          {onClose && (
            <button className="btn-icon" onClick={onClose} title="Hide chat">
              <PanelRightClose size={16} />
            </button>
          )}
        </div>
      </div>

      <div
        ref={listRef}
        className="chat-messages"
        onScroll={handleScroll}
        style={{ fontSize }}
      >
        {messages.length === 0 && (
          <div className="chat-welcome-note">
            <div>
              Connected to <strong>#{channelLogin}</strong>.{' '}
              {account
                ? 'Send a message below to join the conversation.'
                : 'Sign in with Twitch below to send messages.'}
            </div>
            {emotes.length > 0 && (
              <div style={{ marginTop: 4, fontSize: 11.5 }}>
                Loaded {emotes.length} 7TV / BTTV / FFZ emotes.
              </div>
            )}
          </div>
        )}

        {roomNotices.map((notice, idx) => (
          <div key={`notice-${idx}`} className="chat-notice-line">
            {notice}
          </div>
        ))}

        {messages.map((msg) => {
          const parts = tokenizeChatMessage(msg.text, msg.nativeEmotes, emoteMap);
          return (
            <div key={msg.id} className="chat-line">
              {msg.badges.slice(0, 3).map((b) => (
                <span key={b} className={`chat-badge ${b}`}>
                  {b === 'broadcaster'
                    ? 'HOST'
                    : b === 'moderator'
                      ? 'MOD'
                      : b === 'subscriber'
                        ? 'SUB'
                        : b.toUpperCase().slice(0, 3)}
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

      <div className="chat-composer-wrap" ref={emotePickerRef}>
        {emotePickerOpen && (
          <div className="emote-picker-popover">
            <div className="emote-picker-header">
              <input
                className="emote-picker-search"
                placeholder="Search channel emotes..."
                value={emoteSearch}
                onChange={(e) => setEmoteSearch(e.target.value)}
                autoFocus
              />
              <button
                type="button"
                className="btn-icon"
                style={{ width: 24, height: 24 }}
                onClick={() => setEmotePickerOpen(false)}
                title="Close emote picker"
              >
                <X size={13} />
              </button>
            </div>
            {filteredEmotes.length === 0 ? (
              <div className="emote-picker-empty">
                {emotes.length === 0
                  ? 'No 7TV/BTTV/FFZ emotes loaded for this channel yet.'
                  : 'No matching emotes.'}
              </div>
            ) : (
              <div className="emote-picker-grid">
                {filteredEmotes.map((em) => (
                  <button
                    key={`${em.provider}-${em.code}`}
                    type="button"
                    className="emote-picker-item"
                    onClick={() => insertEmote(em.code)}
                    title={`${em.code} (${em.provider})`}
                  >
                    <img src={em.url} alt={em.code} loading="lazy" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {sendError && (
          <div className="chat-error-bar">
            <span>{sendError}</span>
            {needsReauth && onOpenLogin && (
              <button
                type="button"
                className="btn-primary"
                style={{ padding: '3px 8px', fontSize: 11.5, flexShrink: 0 }}
                onClick={onOpenLogin}
              >
                Sign in again
              </button>
            )}
          </div>
        )}

        {account ? (
          <form className="chat-composer" onSubmit={handleSend}>
            <div className="chat-input-row">
              <input
                ref={inputRef}
                className="chat-input"
                placeholder={`Chat as ${account.displayName}...`}
                value={draft}
                maxLength={MAX_CHAT_CHARS}
                disabled={sending}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button
                type="button"
                className={`btn-icon chat-emote-btn ${emotePickerOpen ? 'active' : ''}`}
                onClick={() => setEmotePickerOpen((o) => !o)}
                title="Channel emotes (7TV / BTTV / FFZ)"
              >
                <Smile size={16} />
              </button>
              <button
                type="submit"
                className="btn-primary chat-send-btn"
                disabled={sending || !draft.trim()}
                title="Send message"
              >
                <Send size={13} />
              </button>
            </div>
            <div className="chat-composer-meta">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Shield size={11} color="var(--success)" />
                <span>{emotes.length} emotes</span>
              </span>
              {draft.length >= 400 && (
                <span style={{ color: draft.length >= MAX_CHAT_CHARS ? '#ff8a8a' : 'var(--warning)' }}>
                  {draft.length}/{MAX_CHAT_CHARS}
                </span>
              )}
            </div>
          </form>
        ) : (
          <div className="chat-footer-login">
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--text-muted)' }}>
              <Shield size={12} color="var(--success)" />
              <span>Anonymous read-only · {emotes.length} emotes</span>
            </div>
            {onOpenLogin && (
              <button
                type="button"
                className="btn-primary"
                style={{ width: '100%', justifyContent: 'center', padding: '6px 10px', fontSize: 12.5 }}
                onClick={onOpenLogin}
              >
                <LogIn size={13} /> Sign in with Twitch to chat
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
