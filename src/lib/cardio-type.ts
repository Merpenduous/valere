// What kind of cardio something was: changing it after it is logged, and a
// second look at the end when the pace says it was something else. A 26 minute
// mile logged as a run is a walk. It only ever asks.
import { type CardioForm, cardioLabel, cardioTitle, machineSpec, ownCardioName, parseDuration } from './cardio';
import { formPace } from './run-log';
import type { CardioEntry, CardioMachine, RunDetail, WorkoutSession } from './types';

export type CardioType = { machine: CardioMachine; name?: string };

// ---------- Changing it ----------

const METERS_PER_MILE = 1609.344;

/** Something about the run that would be missed if it was changed back: notes, splits, which planned run it was. */
const worthKeeping = (run: RunDetail) => run.kind !== 'free' || run.source !== 'manual' || Boolean(run.notes || run.effort || run.splits?.length);

/**
 * The same entry as another kind of cardio. Time, distance, heart rate and
 * calories stay; a rower counts meters, so a distance is worked out again for
 * it. What only a run has is put aside, so changing it back loses nothing.
 * Outside is a run, the way it is when it is picked from the list, and a run
 * outside that was on a treadmill after all is still a run.
 */
export function retype(form: CardioForm, to: CardioType): CardioForm {
  const [was, spec] = [machineSpec(form.machine), machineSpec(to.machine)];
  const values = { ...form.values };
  const distance = Number((values.distance ?? '').trim() || NaN);
  if (was.distanceUnit !== spec.distanceUnit) {
    if (Number.isFinite(distance)) values.distance = String(spec.distanceUnit === 'm' ? Math.round(distance * METERS_PER_MILE) : Math.round((distance / METERS_PER_MILE) * 100) / 100);
    // A rower's damper is not a bike's level.
    delete values.level;
  }
  // A setting the new machine can't have would only stop it from being saved.
  for (const f of spec.fields) {
    const n = Number(values[f.key]);
    if (values[f.key]?.trim() && (n < f.min || n > f.max)) delete values[f.key];
  }
  const name = ownCardioName(to);
  const run = form.run ?? form.wasRun ?? null;
  const runs = spec.id === 'outdoor' || (spec.id === 'treadmill' && form.machine === 'outdoor' && Boolean(form.run));
  return {
    machine: spec.id,
    ...(name ? { name } : {}),
    time: form.time,
    values,
    ...(runs ? { run: run ?? { kind: 'free', source: 'manual' } } : run && worthKeeping(run) ? { wasRun: run } : {}),
  };
}

/** What it is called on a screen: "Run", "Family walk", "Bike". */
export const typeLabel = (e: { machine: CardioMachine; name?: string; run?: RunDetail | null }) => (e.run ? 'Run' : cardioLabel(e));

/** The name of a workout that is only cardio, after what is in it was changed. One the plan gave it stays, unless it was a run and no longer is. */
export function titleAfter(session: Pick<WorkoutSession, 'title' | 'cardio' | 'extra'>, entries: CardioEntry[]): string {
  const auto = (list: CardioEntry[]) => (list.length === 1 ? typeLabel(list[0]) : cardioTitle(list));
  if (!entries.length) return session.title;
  const old = session.cardio ?? [];
  const same = JSON.stringify(old.map(typeLabel)) === JSON.stringify(entries.map(typeLabel));
  if (session.extra) return auto(entries);
  if (same || !old.length) return session.title;
  const named = session.title === auto(old) || session.title === cardioTitle(old);
  const noRunNow = old.some((e) => e.run) && !entries.some((e) => e.run);
  return named || noRunNow ? auto(entries) : session.title;
}

// ---------- A second look at the end ----------

/**
 * Where a pace stops fitting, in seconds a mile. People change from walking to
 * running at about 4.5 mph (13:20 a mile). In the 2024 Compendium of Physical
 * Activities a brisk walk is 3.5 to 3.9 mph, running starts at 4 mph and the
 * slowest bike ride is 5.5 mph. Between a run's slowest and a walk's fastest
 * it could be either, so nothing is said.
 */
export const PACE = {
  /** A run slower than this (3.3 mph) looks like a walk. */
  runSlowest: 18 * 60,
  /** A planned run with walk breaks in it is slower than a run, so it gets more room (2.5 mph). */
  runWalkSlowest: 24 * 60,
  /** A walk faster than this (5 mph) looks like a run. */
  walkFastest: 12 * 60,
  /** Faster than this on foot (15 mph) looks like a bike ride. */
  footFastest: 4 * 60,
  /** A bike ride slower than this (4 mph) looks like a walk. */
  rideSlowest: 15 * 60,
};
/** Slower than 1 mph or faster than 40 mph is a number typed wrong or a car, and too short to tell is too short to ask. */
const BELIEVED = { slowest: 60 * 60, fastest: 90, miles: 0.1, seconds: 120 };

type Moving = 'run' | 'walk' | 'ride';

const WORDS: [Moving, RegExp][] = [
  ['run', /\b(run|runs|running|jog|jogging)\b/],
  ['walk', /\b(walk|walks|walking|stroll|hike|hiking)\b/],
  ['ride', /\b(bike ride|bicycle ride|cycling|biking)\b/],
];
/** These go nowhere, so what they call miles says nothing about pace. */
const INDOORS = /\b(indoor|spin|stationary|exercise|air|assault|water|pool|aqua)\b/;

/** How someone got along, when what it is called says so. A gym machine's own numbers are never questioned, except a run on a treadmill. */
export function movingBy(form: Pick<CardioForm, 'machine' | 'name' | 'run'>): Moving | null {
  if (form.run) return 'run';
  const name = ownCardioName(form)?.toLowerCase();
  if (!name || INDOORS.test(name)) return null;
  const hits = WORDS.filter(([, words]) => words.test(name));
  // "Run and walk" is both, and says so.
  return hits.length === 1 ? hits[0][0] : null;
}

export type TypeSuggestion = {
  /** What it looks like. A walk on a treadmill stays on the treadmill. */
  to: CardioType;
  title: string;
  why: string;
  yes: string;
  no: string;
};

const NAMES: Record<Moving, { to: CardioType; a: string }> = {
  run: { to: { machine: 'outdoor' }, a: 'a run' },
  walk: { to: { machine: 'other', name: 'Walk' }, a: 'a walk' },
  ride: { to: { machine: 'other', name: 'Bike ride' }, a: 'a bike ride' },
};

/** What it looks like instead, or null when the pace fits, could be either, or can't be worked out. */
export function suggestType(form: CardioForm): TypeSuggestion | null {
  const by = movingBy(form);
  const pace = formPace(form);
  const sec = parseDuration(form.time) ?? 0;
  if (!by || pace === null || sec < BELIEVED.seconds || Number(form.values.distance) < BELIEVED.miles || pace > BELIEVED.slowest || pace < BELIEVED.fastest) return null;
  const treadmill = form.machine === 'treadmill';
  let is: Moving | null = null;
  let why = '';
  if (by !== 'ride' && pace < PACE.footFastest) [is, why] = ['ride', 'faster than people run'];
  else if (by === 'run' && pace > (form.run?.kind === 'run_walk' ? PACE.runWalkSlowest : PACE.runSlowest)) [is, why] = ['walk', 'which is walking pace'];
  else if (by === 'walk' && pace < PACE.walkFastest) [is, why] = ['run', 'faster than most people walk'];
  else if (by === 'ride' && pace > PACE.rideSlowest) [is, why] = ['walk', 'which is slow for a bike ride'];
  if (!is || (treadmill && is === 'ride')) return null;
  const { to, a } = NAMES[is];
  const s = Math.round(pace);
  return {
    to: treadmill ? { machine: 'treadmill' } : to,
    title: `Was this ${a}?`,
    why: `That’s ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} a mile, ${why}.`,
    yes: `Yes, save it as ${a}`,
    no: `No, keep it as ${typeLabel(form)}`,
  };
}
