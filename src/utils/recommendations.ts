import type { CategoryCard, StreamCard } from '../types';

/**
 * Derives up to `maxGames` unique preferred game names from the user's currently live
 * followed channels (strictly on-device).
 */
export function collectPreferredGames(followedLive: StreamCard[], maxGames = 3): string[] {
  const counts = new Map<string, { name: string; score: number }>();

  for (const ch of followedLive) {
    if (!ch.isLive) continue;
    const name = (ch.gameName || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.score += 1;
    } else {
      counts.set(key, { name, score: 1 });
    }
  }

  return [...counts.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, maxGames)
    .map((entry) => entry.name);
}

/**
 * Returns lowercase channel logins already displayed in the live Followed section
 * so Recommended Channels does not repeat them.
 */
export function collectExcludedLogins(followedLive: StreamCard[]): string[] {
  const set = new Set<string>();
  for (const ch of followedLive) {
    const login = ch.login.trim().toLowerCase();
    if (login) set.add(login);
  }
  return [...set];
}

/**
 * Picks the primary genre/content label shown below a category name in the sidebar
 * (e.g. "RPG", "IRL", "Shooter").
 */
export function getPrimaryCategoryTag(cat: CategoryCard): string {
  const first = cat.tags?.find((t) => t.trim().length > 0);
  return first ? first.trim() : '';
}
