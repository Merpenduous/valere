// What this phone remembers about the family space: how far you've read, whom
// you've blocked, and that you just posted.
import { type FamilyHidden, NOTHING_HIDDEN } from './family';
import './local-storage';

const seenKey = (userId: string) => `valere.family.seen.${userId}`;
const postedKey = (userId: string) => `valere.family.posted.${userId}`;

function readSeen(userId: string): Record<string, string> {
  try {
    return (JSON.parse(localStorage.getItem(seenKey(userId)) ?? '{}') as Record<string, string>) ?? {};
  } catch {
    return {};
  }
}

const listeners = new Set<() => void>();

/** Calls back when something was read. Returns how to stop. */
export function onSeen(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Remembers the newest post on screen as read. */
export function markSeen(userId: string, familyId: string, newest: string | undefined) {
  if (!newest) return;
  const seen = readSeen(userId);
  if ((seen[familyId] ?? '') >= newest) return;
  localStorage.setItem(seenKey(userId), JSON.stringify({ ...seen, [familyId]: newest }));
  listeners.forEach((l) => l());
}

/** True when a family's newest post is someone else's and hasn't been on this phone's screen. */
export function hasNews(userId: string, latest: { familyId: string; authorId: string; at: string }[]): boolean {
  const seen = readSeen(userId);
  return latest.some((p) => p.authorId !== userId && p.at > (seen[p.familyId] ?? ''));
}

export function rememberPosted(userId: string, familyId: string) {
  localStorage.setItem(postedKey(userId), familyId);
}

/** The family you just posted in, once. */
export function takePosted(userId: string): string | null {
  const id = localStorage.getItem(postedKey(userId));
  if (id) localStorage.removeItem(postedKey(userId));
  return id;
}

const hiddenKey = (userId: string) => `valere.family.hidden.${userId}`;

export function keepHidden(userId: string, hidden: FamilyHidden) {
  localStorage.setItem(hiddenKey(userId), JSON.stringify(hidden));
}

export function keptHidden(userId: string): FamilyHidden {
  try {
    return { ...NOTHING_HIDDEN, ...(JSON.parse(localStorage.getItem(hiddenKey(userId)) ?? '{}') as Partial<FamilyHidden>) };
  } catch {
    return NOTHING_HIDDEN;
  }
}
