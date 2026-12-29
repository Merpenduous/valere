// Something done on the spot, with no plan for it: a family walk, a bike ride,
// a few push-ups. It is saved as an entry of its own on the day it was done,
// marked `extra`, so it shows in the history and on Progress and never ticks
// off, changes or stands in for a workout on the plan.
import { cardioEntries, type CardioForm, cardioLabel, cardioTitle, emptyForm, entrySummary, formLikeLast, machineSpec, ownCardioName } from './cardio';
import { daysBetween, readTime } from './days';
import { cardioId, exerciseKey, RUNNING_ID } from './exercise-progress';
import { DAY_NAMES, mondayOf } from './plan';
import { lastSetsFor } from './progress';
import { type OwnExercise, type OwnKind, type Picked, pickByName, sameName } from './own-exercises';
import { hasRun } from './run-plan';
import type { CardioEntry, CardioMachine, LoggedSet, WeeklyPlan, WorkoutSession } from './types';

// ---------- What to offer ----------

/** Offered to someone who hasn't done much yet. Each is a name like any other, so it can be renamed. */
const IDEAS: Record<OwnKind, string[]> = {
  cardio: ['Walk', 'Family walk', 'Run', 'Bike ride', 'Hike', 'Swim', 'Yoga'],
  weights: ['Push-ups', 'Plank', 'Bodyweight squat'],
};
/** The gym machines, under what someone might do anywhere. The two that aren't machines are covered by the names above. */
export const GYM_MACHINES: CardioMachine[] = ['treadmill', 'bike', 'elliptical', 'rower', 'stairs'];
const OFFERED = 9;

/** Names to tap: what they did last first, then ones on their list, then the moves of their workouts, then the ideas. Each once, however it was spelled, up to `most` of them. */
export function quickPicks(kind: OwnKind, own: OwnExercise[], sessions: WorkoutSession[], most = OFFERED): string[] {
  const moves = (extra: boolean) =>
    sessions
      .filter((s) => s.finishedAt && (s.extra === true) === extra)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .flatMap((s) => s.sets.map((x) => x.exercise));
  const cardio = kind === 'cardio';
  const done = cardio ? cardioEntries(sessions).flatMap(({ entry }) => (entry.run ? ['Run'] : (ownCardioName(entry) ?? []))) : moves(true);
  const out: string[] = [];
  for (const name of [...done, ...own.filter((e) => e.kind === kind).map((e) => e.name), ...(cardio ? [] : moves(false)), ...IDEAS[kind]]) {
    if (out.length >= most) break;
    if (!out.some((n) => sameName(n, name))) out.push(name);
  }
  return out;
}

const RUN_WORDS = ['run', 'running', 'jog', 'jogging'];

/** `pickByName`, except that a plain "Run" is a run, so it is under Running with the others and not a cardio of its own. */
export function pickActivity(typed: string, kind: OwnKind, own: OwnExercise[], sessions: WorkoutSession[], now: Date): Picked | { error: string } {
  const theirs = own.some((e) => sameName(e.name, typed)) || sessions.some((s) => s.cardio?.some((c) => sameName(ownCardioName(c) ?? '', typed)));
  if (kind === 'cardio' && !theirs && RUN_WORDS.includes(typed.trim().toLowerCase())) return { kind, machine: 'outdoor', own: null };
  return pickByName(typed, kind, own, sessions, now);
}

// ---------- What is filled in ----------

/** The form to fill in for a picked activity, starting at last time's time and distance when there was one. */
export function activityForm(picked: Extract<Picked, { kind: 'cardio' }>, sessions: WorkoutSession[]): CardioForm {
  if (picked.machine === 'outdoor') return { ...emptyForm('outdoor'), run: { kind: 'free', source: 'manual' } };
  return formLikeLast({ machine: picked.machine, ...(picked.name ? { name: picked.name } : {}) }, sessions);
}

/** One set as it is typed. An empty weight means none was used. */
export type SetForm = { weight: string; reps: string };

/** Last time's sets, or a single empty one: nothing is guessed about what was done. */
export function startSets(sessions: WorkoutSession[], exercise: string): SetForm[] {
  const last = lastSetsFor(sessions, exercise);
  return last.length ? last.map((s) => ({ weight: s.weightLb ? String(s.weightLb) : '', reps: String(s.reps) })) : [{ weight: '', reps: '' }];
}

export const MAX_SETS = 20;

/** The sets to save, or what is missing. A row left empty altogether is left out. */
export function setsFrom(rows: SetForm[], exercise: string, timed = false): { sets: LoggedSet[] } | { error: string } {
  const sets: LoggedSet[] = [];
  for (const [i, r] of rows.entries()) {
    const [w, n] = [r.weight.trim(), r.reps.trim()];
    if (!w && !n) continue;
    const reps = Number(n);
    const weight = w ? Number(w) : null;
    if (!n || !Number.isInteger(reps) || reps < 1 || reps > (timed ? 3600 : 500)) return { error: `Set ${i + 1}: ${timed ? 'how many seconds did you hold it' : 'how many reps did you do'}?` };
    if (weight !== null && (!Number.isFinite(weight) || weight < 0 || weight > 2000)) return { error: `Set ${i + 1}: check the weight.` };
    sets.push({ exercise, setIndex: sets.length, weightLb: weight || null, reps, effort: null });
  }
  return sets.length ? { sets } : { error: timed ? 'Add the seconds for at least one set.' : 'Add the reps for at least one set.' };
}

// ---------- Which day ----------

/** How far back a day can be picked. */
export const MAX_DAYS_BACK = 90;

/** The date some days before `now`, at midnight. */
export function dayBack(now: Date, back: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
}

/** How many days ago something was done, as far back as a day can be picked. */
export function daysBackOf(session: Pick<WorkoutSession, 'startedAt'>, now: Date): number {
  const at = readTime(session.startedAt);
  return at ? Math.max(0, daysBetween(at, now)) : 0;
}

/** "Today", "Yesterday", or "Sat, Dec 26". */
export function dayName(now: Date, back: number): string {
  if (back === 0) return 'Today';
  if (back === 1) return 'Yesterday';
  return dayBack(now, back).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

const MINUTE = 60_000;

/**
 * When it is saved as done. Today's ended just now, and never began before
 * today did, so one logged just after midnight stays on the day that was
 * picked. An earlier day has no time of its own to go by: it is put at noon,
 * a minute on from any other one there, so two never share a time.
 */
export function whenDone(now: Date, back: number, durationSec: number, sessions: Pick<WorkoutSession, 'startedAt'>[]): { startedAt: string; finishedAt: string } {
  const length = Math.max(0, Math.round(durationSec)) * 1000;
  if (back <= 0) {
    const start = Math.max(now.getTime() - length, dayBack(now, 0).getTime());
    return { startedAt: new Date(start).toISOString(), finishedAt: now.toISOString() };
  }
  const taken = new Set(sessions.map((s) => Math.floor(Date.parse(s.startedAt) / MINUTE)));
  const day = dayBack(now, back);
  let start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12).getTime();
  while (taken.has(Math.floor(start / MINUTE))) start += MINUTE;
  return { startedAt: new Date(start).toISOString(), finishedAt: new Date(start + length).toISOString() };
}

const secondsIn = (cardio: CardioEntry[] | undefined) => (cardio ?? []).reduce((n, c) => n + c.durationSec, 0);

/** The same entry on another day. */
export function movedTo(session: WorkoutSession, now: Date, back: number, sessions: WorkoutSession[]): WorkoutSession {
  if (daysBackOf(session, now) === back) return session;
  return { ...session, ...whenDone(now, back, secondsIn(session.cardio), sessions.filter((s) => s.id !== session.id)) };
}

// ---------- Saving ----------

export type QuickEntry = { cardio: CardioEntry } | { name: string; sets: LoggedSet[] };

/** What it is called in the history. */
export function quickTitle(entry: QuickEntry): string {
  if ('sets' in entry) return entry.name;
  return entry.cardio.run ? 'Run' : cardioTitle([entry.cardio]);
}

/** The numbers a watch or machine read off one person. */
const PERSONAL = ['avgHeartRate', 'maxHeartRate', 'calories'] as const;
export const hasPersonal = (entry: QuickEntry) => 'cardio' in entry && PERSONAL.some((k) => entry.cardio[k] != null);

/**
 * What to save for one of the people who did it. Everyone gets the time and
 * distance. Heart rate and calories belong to whoever they were read from: the
 * person holding the phone, or the only one it is logged for.
 */
export function entryFor(entry: QuickEntry, userId: string, who: string[], me: string): QuickEntry {
  if (!('cardio' in entry) || userId === me || who.length === 1) return entry;
  const cardio = { ...entry.cardio };
  for (const k of PERSONAL) delete cardio[k];
  return { cardio };
}

/** The entry one person gets. `id` is made once per person, so trying again after a failed save never makes two. */
export function quickSession(entry: QuickEntry, who: { id: string; userId: string; loggedBy: string }, when: { startedAt: string; finishedAt: string }): WorkoutSession {
  return {
    ...who,
    planDayId: null,
    title: quickTitle(entry),
    ...when,
    sets: 'sets' in entry ? entry.sets : [],
    cardio: 'cardio' in entry ? [entry.cardio] : [],
    extra: true,
  };
}

/** The Progress entry it shows under. */
export function quickProgressId(entry: QuickEntry): string {
  if ('sets' in entry) return `lift:${exerciseKey(entry.name)}`;
  return entry.cardio.run ? RUNNING_ID : cardioId(entry.cardio);
}

// ---------- What was logged ----------

/** The extras of one day, in the order they were done. */
export function extrasOn(sessions: WorkoutSession[], day: Date): WorkoutSession[] {
  return sessions
    .filter((s) => {
      const at = s.extra && s.finishedAt ? readTime(s.startedAt) : null;
      return at !== null && daysBetween(at, day) === 0;
    })
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/** How many extras there are in the week that holds `now`. A runner's runs are left out: those are counted with the plan's. */
export function extrasThisWeek(plan: Pick<WeeklyPlan, 'days'> | null | undefined, sessions: WorkoutSession[], now: Date): number {
  const week = mondayOf(now);
  const runner = plan?.days.some(hasRun) ?? false;
  return sessions.filter((s) => {
    const at = s.extra && s.finishedAt ? readTime(s.startedAt) : null;
    return at !== null && mondayOf(at) === week && !(runner && s.cardio?.some((c) => c.run));
  }).length;
}

/** What was done, without its name, for a line under the title: "45 min · 2 mi", or "3 sets". */
export function extraSummary(s: WorkoutSession): string {
  const parts: string[] = [];
  if (s.sets.length) parts.push(`${s.sets.length} set${s.sets.length === 1 ? '' : 's'}`);
  for (const c of s.cardio ?? []) parts.push(entrySummary(c, (s.cardio?.length ?? 0) > 1));
  return parts.join(' · ');
}

/** "Mia", "Mia and Ben", "Mia, Ben and Sam". */
export function namesList(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "Sunday", for the line that says where it was saved. */
export function savedOn(now: Date, back: number): string {
  if (back === 0) return 'today';
  if (back === 1) return 'yesterday';
  const day = dayBack(now, back);
  return back < 7 ? `on ${DAY_NAMES[(day.getDay() + 6) % 7]}` : `on ${day.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`;
}

/** What was picked, as the heading over its numbers. */
export function pickedName(picked: Picked): string {
  if (picked.kind === 'weights') return picked.exercise.name;
  return picked.machine === 'outdoor' ? 'Run' : picked.name ? cardioLabel({ machine: 'other', name: picked.name }) : machineSpec(picked.machine).label;
}
