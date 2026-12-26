import type { EmoteItem } from '../types';

export interface TwitchNativeEmoteSpan {
  id: string;
  start: number;
  end: number;
}

export interface ChatMessage {
  id: string;
  username: string;
  displayName: string;
  color: string;
  text: string;
  isAction: boolean;
  badges: string[];
  nativeEmotes: TwitchNativeEmoteSpan[];
  timestamp: number;
}

export type MessagePart =
  | { type: 'text'; value: string }
  | { type: 'emote'; code: string; url: string; provider: string; zeroWidth?: boolean };

const DEFAULT_COLORS = [
  '#FF6B6B',
  '#4ECDC4',
  '#45B7D1',
  '#96CEB4',
  '#FFEAA7',
  '#DDA0DD',
  '#98D8C8',
  '#F7DC6F',
  '#BB8FCE',
  '#85C1E9',
  '#F8C471',
  '#82E0AA',
];

function deterministicColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return DEFAULT_COLORS[Math.abs(hash) % DEFAULT_COLORS.length];
}

function unescapeTagValue(raw: string): string {
  return raw
    .replace(/\\s/g, ' ')
    .replace(/\\:/g, ';')
    .replace(/\\r/g, '\r')
    .replace(/\\n/g, '\n')
    .replace(/\\\\/g, '\\');
}

export function parseTags(tagSegment: string): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const part of tagSegment.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq);
    const val = unescapeTagValue(part.slice(eq + 1));
    tags[key] = val;
  }
  return tags;
}

export function parseTwitchEmotesTag(raw: string | undefined): TwitchNativeEmoteSpan[] {
  if (!raw) return [];
  const spans: TwitchNativeEmoteSpan[] = [];
  for (const entry of raw.split('/')) {
    const [id, ranges] = entry.split(':');
    if (!id || !ranges) continue;
    for (const r of ranges.split(',')) {
      const [startStr, endStr] = r.split('-');
      const start = Number(startStr);
      const end = Number(endStr);
      if (Number.isInteger(start) && Number.isInteger(end) && end >= start) {
        spans.push({ id, start, end });
      }
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

/**
 * Parses a single raw Twitch IRCv3 PRIVMSG line into a structured ChatMessage.
 * Returns null for non-PRIVMSG frames (PING, NOTICE, JOIN, etc.).
 */
export function parseIrcPrivmsg(rawLine: string): ChatMessage | null {
  const line = rawLine.trim();
  if (!line) return null;

  let idx = 0;
  let tags: Record<string, string> = {};

  if (line.startsWith('@')) {
    const spaceIdx = line.indexOf(' ');
    if (spaceIdx === -1) return null;
    tags = parseTags(line.slice(1, spaceIdx));
    idx = spaceIdx + 1;
  }

  let prefix = '';
  if (line[idx] === ':') {
    const spaceIdx = line.indexOf(' ', idx);
    if (spaceIdx === -1) return null;
    prefix = line.slice(idx + 1, spaceIdx);
    idx = spaceIdx + 1;
  }

  const privmsgIdx = line.indexOf('PRIVMSG ', idx);
  if (privmsgIdx !== idx) return null;

  const colonIdx = line.indexOf(' :', privmsgIdx);
  if (colonIdx === -1) return null;

  let text = line.slice(colonIdx + 2);
  let isAction = false;
  if (text.startsWith('\u0001ACTION ') && text.endsWith('\u0001')) {
    isAction = true;
    text = text.slice(8, -1);
  }

  const bangIdx = prefix.indexOf('!');
  const username = (bangIdx !== -1 ? prefix.slice(0, bangIdx) : prefix).toLowerCase();
  const displayName = tags['display-name'] || username || 'anonymous';
  const color = tags.color && /^#[0-9a-fA-F]{6}$/.test(tags.color)
    ? tags.color
    : deterministicColor(username);

  const badges = (tags.badges || '')
    .split(',')
    .map((b) => b.split('/')[0])
    .filter(Boolean);

  return {
    id: tags.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    username,
    displayName,
    color,
    text,
    isAction,
    badges,
    nativeEmotes: parseTwitchEmotesTag(tags.emotes),
    timestamp: Number(tags['tmi-sent-ts']) || Date.now(),
  };
}

/**
 * Parses a Twitch IRC NOTICE line (e.g. slow mode, followers-only, sub-only announcements).
 */
export function parseIrcNotice(rawLine: string): string | null {
  const line = rawLine.trim();
  if (!line) return null;

  let idx = 0;
  if (line.startsWith('@')) {
    const spaceIdx = line.indexOf(' ');
    if (spaceIdx === -1) return null;
    idx = spaceIdx + 1;
  }
  if (line[idx] === ':') {
    const spaceIdx = line.indexOf(' ', idx);
    if (spaceIdx === -1) return null;
    idx = spaceIdx + 1;
  }
  if (!line.startsWith('NOTICE ', idx)) return null;
  const colonIdx = line.indexOf(' :', idx);
  if (colonIdx === -1) return null;
  const text = line.slice(colonIdx + 2).trim();
  return text || null;
}

/**
 * Splits a chat message into renderable text and emote tokens using both
 * Twitch native emote character spans and 7TV/BTTV/FFZ emote maps.
 */
export function tokenizeChatMessage(
  text: string,
  nativeEmotes: TwitchNativeEmoteSpan[],
  thirdPartyMap: Map<string, EmoteItem>,
): MessagePart[] {
  const chars = Array.from(text);
  const parts: MessagePart[] = [];
  let cursor = 0;

  const pushTextWithThirdParty = (segment: string) => {
    if (!segment) return;
    const tokens = segment.split(/(\s+)/);
    for (const tok of tokens) {
      if (!tok) continue;
      if (/^\s+$/.test(tok)) {
        parts.push({ type: 'text', value: tok });
        continue;
      }
      const third = thirdPartyMap.get(tok);
      if (third) {
        parts.push({
          type: 'emote',
          code: third.code,
          url: third.url,
          provider: third.provider,
          zeroWidth: third.zeroWidth,
        });
      } else {
        parts.push({ type: 'text', value: tok });
      }
    }
  };

  for (const span of nativeEmotes) {
    if (span.start < cursor || span.end >= chars.length) continue;
    if (span.start > cursor) {
      pushTextWithThirdParty(chars.slice(cursor, span.start).join(''));
    }
    const code = chars.slice(span.start, span.end + 1).join('');
    parts.push({
      type: 'emote',
      code,
      url: `https://static-cdn.jtvnw.net/emoticons/v2/${span.id}/default/dark/2.0`,
      provider: 'twitch',
    });
    cursor = span.end + 1;
  }

  if (cursor < chars.length) {
    pushTextWithThirdParty(chars.slice(cursor).join(''));
  }

  return parts;
}
