import { describe, expect, it } from 'vitest';
import {
  countClaimableDrops,
  formatDropMinutes,
  getDropProgressPercent,
  hasDropsEnabledTag,
  isDropClaimable,
} from './drops';
import type { DropCampaign, TimeBasedDrop } from '../types';

const makeDrop = (overrides: Partial<TimeBasedDrop> = {}): TimeBasedDrop => ({
  id: 'd-1',
  name: 'Reward Crate',
  requiredMinutesWatched: 60,
  currentMinutesWatched: 30,
  isClaimed: false,
  dropInstanceId: 'inst-1',
  benefits: [],
  ...overrides,
});

describe('Twitch Drops helpers', () => {
  it('computes progress percentage safely', () => {
    expect(getDropProgressPercent(makeDrop({ currentMinutesWatched: 30, requiredMinutesWatched: 60 }))).toBe(50);
    expect(getDropProgressPercent(makeDrop({ currentMinutesWatched: 90, requiredMinutesWatched: 60 }))).toBe(100);
    expect(getDropProgressPercent(makeDrop({ isClaimed: true, currentMinutesWatched: 0 }))).toBe(100);
  });

  it('detects claimable drops across campaigns', () => {
    const ready = makeDrop({ currentMinutesWatched: 60, requiredMinutesWatched: 60, isClaimed: false });
    const partial = makeDrop({ id: 'd-2', currentMinutesWatched: 20, requiredMinutesWatched: 60 });
    const claimed = makeDrop({ id: 'd-3', currentMinutesWatched: 60, isClaimed: true });
    expect(isDropClaimable(ready)).toBe(true);
    expect(isDropClaimable(partial)).toBe(false);
    expect(isDropClaimable(claimed)).toBe(false);

    const camp: DropCampaign = {
      id: 'c-1',
      name: 'Winter Campaign',
      status: 'ACTIVE',
      gameName: 'SMITE 2',
      gameBoxArtUrl: '',
      startAt: '',
      endAt: '',
      detailsUrl: '',
      isAccountConnected: true,
      drops: [ready, partial, claimed],
    };
    expect(countClaimableDrops([camp])).toBe(1);
  });

  it('detects DropsEnabled tags and formats watch durations', () => {
    expect(hasDropsEnabledTag(['English', 'DropsEnabled'])).toBe(true);
    expect(hasDropsEnabledTag(['English', 'Competitive'])).toBe(false);
    expect(formatDropMinutes(45)).toBe('45m');
    expect(formatDropMinutes(120)).toBe('2h');
    expect(formatDropMinutes(150)).toBe('2h 30m');
  });
});
