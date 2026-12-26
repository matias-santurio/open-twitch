import { describe, expect, it } from 'vitest';
import {
  collectExcludedLogins,
  collectPreferredGames,
  getPrimaryCategoryTag,
} from './recommendations';
import type { CategoryCard, StreamCard } from '../types';

const makeStream = (login: string, gameName: string, isLive = true): StreamCard => ({
  broadcasterId: login,
  login,
  displayName: login,
  title: 'Live stream',
  gameName,
  viewerCount: 100,
  thumbnailUrl: '',
  avatarUrl: '',
  startedAt: '',
  isLive,
  tags: [],
});

describe('sidebar recommendation helpers', () => {
  it('ranks preferred games from live followed channels', () => {
    const followed = [
      makeStream('a', 'SMITE'),
      makeStream('b', 'SMITE'),
      makeStream('c', 'Deadlock'),
      makeStream('d', 'Offline Game', false),
    ];

    expect(collectPreferredGames(followed, 3)).toEqual(['SMITE', 'Deadlock']);
  });

  it('collects unique lowercase logins to exclude from recommendations', () => {
    const followed = [
      makeStream('Shroud', 'Deadlock'),
      makeStream('shroud', 'Deadlock'),
      makeStream('Caedrel', 'League of Legends'),
    ];

    expect(collectExcludedLogins(followed)).toEqual(['shroud', 'caedrel']);
  });

  it('extracts the primary content tag for a category', () => {
    const cat: CategoryCard = {
      id: '1',
      name: 'SMITE 2',
      displayName: 'SMITE 2',
      viewersCount: 1161,
      boxArtUrl: '',
      tags: ['RPG', 'MOBA'],
    };
    expect(getPrimaryCategoryTag(cat)).toBe('RPG');
    expect(getPrimaryCategoryTag({ ...cat, tags: [] })).toBe('');
    expect(getPrimaryCategoryTag({ ...cat, tags: undefined })).toBe('');
  });
});
