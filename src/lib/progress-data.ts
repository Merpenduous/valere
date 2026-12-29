// Everything Progress draws from, loaded together. The latest workouts are
// read on every visit, as before. The long tails (older workouts, years of
// weigh-ins and nights) are kept in memory between visits, and read again
// after anything is changed on this phone, or after ten minutes in case it was
// changed on another. Never written down.
import type { BioData } from './biometrics';
import { bioStoreFor } from './biometrics-store';
import { changesTo, type Kept } from './changes';
import type { SleepEntry } from './sleep';
import { listSleep } from './sleep-store';
import { MAX_SESSIONS, type Store } from './store';
import type { Profile, WeeklyPlan, WorkoutSession } from './types';

export type ProgressData = {
  sessions: WorkoutSession[];
  plan: WeeklyPlan | null;
  profile: Profile | null;
  /** Null when it couldn't be read, which is not the same as having none. */
  body: BioData | null;
  sleep: SleepEntry[] | null;
  /** Older workouts exist and couldn't be read, so nothing here is "your best ever". */
  partial: boolean;
};

const KEEP_MS = 10 * 60 * 1000;
/** Over five years of nights. */
const NIGHTS = 2000;

let last: { store: Store; at: number; changes: number; data: ProgressData } | null = null;
const SOON_MS = 60 * 1000;

type Slot = { store: Store; at: number; changes: number; value: Promise<unknown> };
const slots = new Map<Kept, Slot>();

function keep<T>(what: Kept, store: Store, load: () => Promise<T>, now: number): Promise<T> {
  const had = slots.get(what);
  if (had && had.store === store && had.changes === changesTo(what) && now - had.at < KEEP_MS) return had.value as Promise<T>;
  const value = load();
  const slot: Slot = { store, at: now, changes: changesTo(what), value };
  slots.set(what, slot);
  // A failed read is not remembered.
  value.catch(() => {
    if (slots.get(what) === slot) slots.delete(what);
  });
  return value;
}

/** Puts the latest workouts over a list read earlier. What was read last wins for as far back as it goes. */
export function joinSessions(latest: WorkoutSession[], all: WorkoutSession[]): WorkoutSession[] {
  if (!latest.length) return all;
  const ids = new Set(latest.map((s) => s.id));
  const oldest = latest.reduce((a, s) => (s.startedAt < a ? s.startedAt : a), latest[0].startedAt);
  return [...latest, ...all.filter((s) => !ids.has(s.id) && s.startedAt < oldest)];
}

/** What a page opened from Progress goes by: workouts, and the answers about you. */
const seen = () => changesTo('workouts') + changesTo('profile');

export async function loadProgress(store: Store, now: number = Date.now()): Promise<ProgressData> {
  const changes = seen();
  const data = await readAll(store, now);
  last = { store, at: now, changes, data };
  return data;
}

async function readAll(store: Store, now: number): Promise<ProgressData> {
  const [latest, plan, profile, body, sleep] = await Promise.all([
    store.listSessions(),
    // A failure in any of these shouldn't hide your workouts.
    store.getPlan().catch(() => null),
    store.getProfile().catch(() => null),
    keep('body', store, () => bioStoreFor(store).load(), now).catch(() => null),
    keep('sleep', store, () => listSleep(store, store.userId, NIGHTS), now).catch(() => null),
  ]);
  // Fewer than a full page is everything there is. The phone-only store never leaves any out.
  if (!store.social || latest.length < MAX_SESSIONS) return { sessions: latest, plan, profile, body, sleep, partial: false };
  const all = await keep('workouts', store, () => store.listAllSessions(), now).catch(() => null);
  return { sessions: all ? joinSessions(latest, all) : latest, plan, profile, body, sleep, partial: all === null };
}

/** What Progress showed a moment ago, for a page opened from it. Loaded again when that is over a minute old or something was logged since. */
export async function openProgress(store: Store, now: number = Date.now()): Promise<ProgressData> {
  if (last && last.store === store && last.changes === seen() && now - last.at < SOON_MS) return last.data;
  return loadProgress(store, now);
}
