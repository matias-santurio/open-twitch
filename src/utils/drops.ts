import type { DropCampaign, TimeBasedDrop } from '../types';

export function getDropProgressPercent(drop: TimeBasedDrop): number {
  if (drop.isClaimed) return 100;
  if (drop.requiredMinutesWatched <= 0) return drop.currentMinutesWatched > 0 ? 100 : 0;
  return Math.min(
    100,
    Math.round((drop.currentMinutesWatched / drop.requiredMinutesWatched) * 100),
  );
}

export function isDropClaimable(drop: TimeBasedDrop): boolean {
  if (drop.isClaimed || !drop.dropInstanceId) return false;
  if (drop.requiredMinutesWatched <= 0) return true;
  return drop.currentMinutesWatched >= drop.requiredMinutesWatched;
}

export function countClaimableDrops(campaigns: DropCampaign[]): number {
  let count = 0;
  for (const camp of campaigns) {
    for (const drop of camp.drops) {
      if (isDropClaimable(drop)) count += 1;
    }
  }
  return count;
}

export function hasDropsEnabledTag(tags: string[] | undefined): boolean {
  if (!tags) return false;
  return tags.some((t) => {
    const lower = t.trim().toLowerCase();
    return lower === 'dropsenabled' || lower === 'drops enabled' || lower === 'drops';
  });
}

export function formatDropMinutes(minutes: number): string {
  if (minutes <= 0) return '0m';
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}
