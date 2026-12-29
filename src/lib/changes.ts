// Counts what has been saved, changed or deleted from this phone since the app
// opened, so a screen that keeps a long history in memory knows when to ask
// for it again.

export type Kept = 'workouts' | 'body' | 'sleep' | 'profile';

const counts: Record<Kept, number> = { workouts: 0, body: 0, sleep: 0, profile: 0 };

export function changed(what: Kept): void {
  counts[what]++;
}

export function changesTo(what: Kept): number {
  return counts[what];
}
