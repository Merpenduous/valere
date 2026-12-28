// What Today has loaded, kept in memory while the app is open, so opening an
// exercise from it is instant and works with no signal. Never written down.
import type { CoachProfile } from './coach';
import { partnerCandidates } from './group-log';
import type { Store } from './store';
import type { Profile, WeeklyPlan, WorkoutSession } from './types';

export type TodayData = { plan: WeeklyPlan | null; sessions: WorkoutSession[]; profile: Profile | null; coach: CoachProfile | null };

let kept: { store: Store; data: TodayData } | null = null;

export function keepToday(store: Store, data: TodayData): void {
  kept = { store, data };
}

/** Something in the history is about to be changed: load it again next time. */
export function forgetToday(): void {
  kept = null;
}

/** What Today showed last, for this signed-in person only. */
export function keptToday(store: Store): TodayData | null {
  return kept?.store === store ? kept.data : null;
}

/** How many times an exercise has been opened from Today. */
let opened = 0;
export function exerciseOpened(): void {
  opened++;
}
/** Goes up each time an exercise is opened. Coming back from one changes nothing in the history, so Today needn't ask for it all again. */
export function exercisesOpened(): number {
  return opened;
}

export async function loadToday(store: Store): Promise<TodayData> {
  const [plan, sessions, profile, coach] = await Promise.all([
    store.getPlan(),
    store.listSessions(),
    store.getProfile().catch(() => null),
    store.getCoachProfile().catch(() => null),
  ]);
  return { plan, sessions, profile, coach };
}

/** Someone in one of your groups. `allowed` when they let you log for them. */
export type Person = { userId: string; name: string; allowed: boolean };

/** Group lists take several reads each, so they are not asked for again on every exercise. */
const PEOPLE_FOR_MS = 3 * 60 * 1000;
let people: { store: Store; at: number; list: Promise<Person[]> } | null = null;

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'Member';

/** First names, with the rest of the name kept for anyone who shares one: "Sam R". */
export function shortNames(names: string[]): string[] {
  return names.map((name) => {
    const first = firstName(name);
    if (names.filter((n) => firstName(n) === first).length < 2) return first;
    const rest = name.trim().split(/\s+/).slice(1).join(' ');
    return rest ? `${first} ${rest[0].toUpperCase()}` : first;
  });
}

/** Everyone in your groups but you, the ones you may log for first. */
export function loadPeople(store: Store, now: number = Date.now()): Promise<Person[]> {
  if (!store.social) return Promise.resolve([]);
  if (people?.store === store && now - people.at < PEOPLE_FOR_MS) return people.list;
  const list = store.listGroups().then((groups) => {
    const others = partnerCandidates(groups, store.userId).filter((p) => p.userId !== store.userId);
    const names = shortNames(others.map((p) => p.name));
    return others.map((p, i) => ({ userId: p.userId, name: names[i], allowed: p.allowed }));
  });
  people = { store, at: now, list };
  // A failed look-up is not remembered.
  list.catch(() => {
    if (people?.list === list) people = null;
  });
  return list;
}
