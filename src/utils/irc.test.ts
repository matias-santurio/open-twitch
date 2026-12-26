import { describe, expect, it } from 'vitest';
import { parseIrcNotice, parseIrcPrivmsg, tokenizeChatMessage } from './irc';
import type { EmoteItem } from '../types';

describe('Twitch IRCv3 parser', () => {
  it('parses PRIVMSG tags, badges, color, and native emotes', () => {
    const raw =
      '@badge-info=;badges=moderator/1,subscriber/12;color=#9146FF;display-name=Alice;emotes=25:6-10;id=msg-1;tmi-sent-ts=1735000000000 :alice!alice@alice.tmi.twitch.tv PRIVMSG #shroud :hello Kappa world';
    const msg = parseIrcPrivmsg(raw);
    expect(msg).not.toBeNull();
    expect(msg?.displayName).toBe('Alice');
    expect(msg?.color).toBe('#9146FF');
    expect(msg?.badges).toEqual(['moderator', 'subscriber']);
    expect(msg?.text).toBe('hello Kappa world');
    expect(msg?.nativeEmotes).toEqual([{ id: '25', start: 6, end: 10 }]);
  });

  it('ignores non-PRIVMSG IRC lines', () => {
    expect(parseIrcPrivmsg('PING :tmi.twitch.tv')).toBeNull();
    expect(parseIrcPrivmsg(':tmi.twitch.tv 001 justinfan12345 :Welcome, GLHF!')).toBeNull();
  });

  it('parses IRC NOTICE room messages', () => {
    const raw =
      '@msg-id=slow_on :tmi.twitch.tv NOTICE #shroud :This room is now in slow mode.';
    expect(parseIrcNotice(raw)).toBe('This room is now in slow mode.');
    expect(parseIrcNotice('PING :tmi.twitch.tv')).toBeNull();
  });

  it('tokenizes both native Twitch emotes and 7TV/BTTV emotes', () => {
    const thirdParty = new Map<string, EmoteItem>([
      [
        'KEKW',
        {
          code: 'KEKW',
          url: 'https://cdn.7tv.app/emote/abc/2x.webp',
          provider: '7tv',
          zeroWidth: false,
        },
      ],
    ]);
    const parts = tokenizeChatMessage('hi Kappa KEKW !', [{ id: '25', start: 3, end: 7 }], thirdParty);
    const emotes = parts.filter((p) => p.type === 'emote');
    expect(emotes).toHaveLength(2);
    expect(emotes[0]).toMatchObject({ code: 'Kappa', provider: 'twitch' });
    expect(emotes[1]).toMatchObject({ code: 'KEKW', provider: '7tv' });
  });
});
