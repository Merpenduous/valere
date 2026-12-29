// A plan someone puts in themselves, while they are still putting it in: the
// workouts, what is missing from them, and turning them into a plan Valere can
// use. It is kept on the phone as they go, so nothing is lost if they leave to
// copy something. Pure functions, but for that.
import './local-storage';

import { cardioEntries, MACHINES, machineSpec, ownCardioName } from './cardio';
import { exerciseKey } from './exercise-progress';
import { hasWrittenGuide } from './exercise-guides';
import { workoutsOf } from './keep-plan';
import { MAX_MOVES, MAX_OWN_NAME, type OwnExercise, ownMove, pickByName, sameName } from './own-exercises';
import { blackoutsOf, DAY_NAMES, libraryMove, mondayOf, scheduleFor } from './plan';
import { goalFrom, MAX_CARDIO } from './plan-cardio';
import { partOf } from './plan-facts';
import type { TextMove, TextPlan } from './plan-text';
import type { CardioMachine, OnboardingAnswers, PlanCardio, PlanDay, PlanExercise, WeeklyPlan, WorkoutSession } from './types';

/** One thing in a workout, as it stands in the boxes. Numbers are text, so a half-typed one survives. */
export type DraftItem = {
  id: string;
  kind: 'weights' | 'cardio';
  name: string;
  /** Weights. */
  sets: string;
  /** Seconds when `timed`. */
  reps: string;
  timed: boolean;
  weight: string;
  /** Cardio. */
  machine: CardioMachine;
  minutes: string;
  distance: string;
  /** Anything else the plan said about it. */
  note: string;
};
/** One workout. Each is on a day of its own. */
export type DraftDay = { id: string; day: number; title: string; items: DraftItem[] };

let made = 0;
const newId = (letter: string) => `${letter}${Date.now().toString(36)}${(made++).toString(36)}`;

export function blankItem(kind: DraftItem['kind'], name = '', machine: CardioMachine = 'other'): DraftItem {
  return { id: newId('i'), kind, name, sets: '', reps: '', timed: false, weight: '', machine, minutes: '', distance: '', note: '' };
}

export function blankDay(day: number): DraftDay {
  return { id: newId('d'), day, title: '', items: [] };
}

const text = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));

// ---------- From text ----------

const HOLDS = new Set(['plank', 'side plank', 'wall sit', 'hollow hold', 'dead hang', 'l sit'].map(exerciseKey));
/** Held, not counted, whether or not the plan said "seconds". */
const isHold = (name: string) => HOLDS.has(exerciseKey(name)) || libraryMove(name, sameName)?.timed === true;

function itemFrom(m: TextMove): DraftItem {
  if (m.kind === 'cardio') return { ...blankItem('cardio', m.name, m.machine), minutes: text(m.minutes), distance: text(m.distance), note: m.note };
  return { ...blankItem('weights', m.name.slice(0, MAX_OWN_NAME)), sets: text(m.sets), reps: text(m.reps), timed: m.timed || isHold(m.name), weight: text(m.weightLb), note: m.note };
}

/**
 * The same exercise twice in one workout ("bench 1x5, bench 3x8") becomes one,
 * since a workout is logged by the exercise's name. What was written is kept
 * as its note.
 */
function joinRepeats(items: DraftItem[]): DraftItem[] {
  const out: DraftItem[] = [];
  for (const item of items) {
    const at = item.kind === 'weights' ? out.findIndex((x) => x.kind === 'weights' && sameName(x.name, item.name)) : -1;
    const was = out[at];
    if (!was || !was.sets || !was.reps || !item.sets || !item.reps || was.timed !== item.timed) {
      if (at < 0) out.push(item);
      else out[at] = { ...was, sets: was.sets || item.sets, reps: was.reps || item.reps, weight: was.weight || item.weight };
      continue;
    }
    const as = (x: DraftItem) => `${x.sets} × ${x.reps}${x.weight ? ` at ${x.weight} lb` : ''}`;
    out[at] = {
      ...was,
      sets: String(Number(was.sets) + Number(item.sets)),
      reps: String(Math.min(Number(was.reps), Number(item.reps))),
      weight: was.weight && item.weight ? String(Math.min(Number(was.weight), Number(item.weight))) : was.weight || item.weight,
      note: `${/^\d+ ×.*, then /.test(was.note) ? was.note.replace(/\.$/, '') : as(was)}, then ${as(item)}.`,
    };
  }
  return out;
}

const gap = (a: number, b: number) => Math.min(Math.abs(a - b), 7 - Math.abs(a - b));

/** Days for workouts that don't say theirs: the days they train now when there are as many, otherwise spread out. */
function spreadOver(n: number, taken: number[], answers: Pick<OnboardingAnswers, 'daysPerWeek' | 'trainingDays' | 'blackoutDays'> | null): number[] {
  const blocked = blackoutsOf(answers);
  const free = [0, 1, 2, 3, 4, 5, 6].filter((d) => !taken.includes(d));
  if (!taken.length) {
    const now = answers ? scheduleFor(answers) : [];
    if (now.length === n) return now;
    if (n >= 2 && n <= 5) {
      const usual = scheduleFor({ daysPerWeek: n as OnboardingAnswers['daysPerWeek'], blackoutDays: blocked });
      if (usual.length === n) return usual;
    }
  }
  const out: number[] = [];
  // Open days first, each as far as possible from the ones already used.
  while (out.length < n) {
    const left = free.filter((d) => !out.includes(d));
    if (!left.length) break;
    const open = left.filter((d) => !blocked.includes(d));
    const used = [...taken, ...out];
    out.push((open.length ? open : left).reduce((a, b) => (used.length && Math.min(...used.map((u) => gap(u, b))) > Math.min(...used.map((u) => gap(u, a))) ? b : a)));
  }
  return out.sort((a, b) => a - b);
}

/** The workouts of a plan that was read from text, each on a day. `left` is what there was no room for. */
export function draftFromText(plan: TextPlan, answers: OnboardingAnswers | null): { days: DraftDay[]; left: string[] } {
  const left = [...plan.left];
  const byDay = new Map<number, DraftDay>();
  const put = (day: number, title: string, moves: TextMove[]) => {
    const items = moves.map(itemFrom);
    const was = byDay.get(day);
    // Two for one day (a morning and an evening) are one workout here.
    if (was) byDay.set(day, { ...was, title: [was.title, title].filter(Boolean).join(' and ').slice(0, 60), items: [...was.items, ...items] });
    else byDay.set(day, { ...blankDay(day), title, items });
  };
  for (const d of plan.days) for (const on of d.on) put(on, d.title, d.moves);
  const loose = plan.days.filter((d) => !d.on.length);
  const days = spreadOver(loose.length, [...byDay.keys()], answers);
  loose.forEach((d, i) => (days[i] === undefined ? left.push(`${d.title || `Workout ${i + 1}`} (there are only 7 days in a week)`) : put(days[i], d.title, d.moves)));
  return { days: [...byDay.values()].map((d) => ({ ...d, items: joinRepeats(d.items) })).sort((a, b) => a.day - b.day), left };
}

// ---------- From a plan Valere has ----------

function cardioItem(c: PlanCardio): DraftItem {
  return { ...blankItem('cardio', c.name, c.machine), minutes: c.minutes > 0 ? String(c.minutes) : '', distance: text(c.distance), note: c.cue };
}

export function draftFromPlan(plan: Pick<WeeklyPlan, 'days'>): DraftDay[] {
  return workoutsOf(plan).map((d) => ({
    ...blankDay(d.dayOfWeek),
    title: d.title,
    items: [
      ...(d.cardio ?? []).filter((c) => c.first).map(cardioItem),
      ...d.exercises.map((e) => ({ ...blankItem('weights', e.name), sets: String(e.sets), reps: String(e.reps), timed: e.timed === true, weight: e.startWeightLb ? String(e.startWeightLb) : '', note: e.cue })),
      ...(d.cardio ?? []).filter((c) => !c.first).map(cardioItem),
    ],
  }));
}

// ---------- What still needs an answer ----------

export const MAX_SETS = 10;
export const MAX_REPS = 500;
const whole = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : NaN);
const decimal = (s: string) => (/^\d+(?:[.,]\d+)?$/.test(s.trim()) ? Number(s.replace(',', '.')) : NaN);

function itemProblem(item: DraftItem): string | null {
  if (!/[\p{L}\p{N}]/u.test(item.name)) return 'Give it a name.';
  if (item.kind === 'cardio') {
    const goal = goalFrom({ machine: item.machine, time: item.minutes, distance: item.distance, incline: '', first: false });
    return 'error' in goal ? goal.error : null;
  }
  const what = item.timed ? 'seconds' : 'reps';
  if (!item.sets.trim() && !item.reps.trim()) return `How many sets and ${what}?`;
  if (!item.sets.trim()) return 'How many sets?';
  if (!item.reps.trim()) return `How many ${what}?`;
  if (!(whole(item.sets) >= 1 && whole(item.sets) <= MAX_SETS)) return `Sets go from 1 to ${MAX_SETS}.`;
  if (!(whole(item.reps) >= 1 && whole(item.reps) <= MAX_REPS)) return `${item.timed ? 'Seconds' : 'Reps'} go from 1 to ${MAX_REPS}.`;
  if (item.weight.trim() && !(decimal(item.weight) >= 0 && decimal(item.weight) <= 2000)) return 'The weight should be a number in pounds.';
  return null;
}

/** What stops the plan from being checked, by the id of the workout or the exercise it is about. Empty when it is ready. */
export function problemsIn(days: DraftDay[], answers: Pick<OnboardingAnswers, 'blackoutDays'> | null): Map<string, string> {
  const out = new Map<string, string>();
  const blocked = blackoutsOf(answers);
  for (const d of days) {
    const lifts = d.items.filter((i) => i.kind === 'weights');
    if (!d.items.length) out.set(d.id, 'Nothing in this one yet. Add something, or take it off.');
    else if (blocked.includes(d.day)) out.set(d.id, `You blacked out ${DAY_NAMES[d.day]}. Pick another day, or bring it back on You.`);
    else if (d.items.length - lifts.length > MAX_CARDIO) out.set(d.id, `A workout holds up to ${MAX_CARDIO} cardio items.`);
    else if (lifts.length > MAX_MOVES) out.set(d.id, `A workout holds up to ${MAX_MOVES} exercises.`);
    for (const item of d.items) {
      const problem = itemProblem(item);
      if (problem) out.set(item.id, problem);
      else if (item.kind === 'weights' && lifts.some((x) => x !== item && lifts.indexOf(x) < lifts.indexOf(item) && sameName(x.name, item.name))) out.set(item.id, `${item.name.trim()} is in this workout twice.`);
    }
  }
  return out;
}

/** "Squat · 3 × 10 · 135 lb", for a row that is closed. */
export function itemLine(item: DraftItem): string {
  if (item.kind === 'cardio') {
    return [item.minutes ? `${item.minutes} min` : '', item.distance ? `${item.distance} ${machineSpec(item.machine).distanceUnit}` : ''].filter(Boolean).join(' · ') || 'No time or distance yet';
  }
  return [`${item.sets || '?'} × ${item.reps || '?'}${item.timed ? ' sec' : ''}`, item.weight ? `${item.weight} lb` : ''].filter(Boolean).join(' · ');
}

// ---------- Into a plan ----------

const known = (e: OwnExercise[], name: string) => e.some((x) => sameName(x.name, name));

/** A name for a workout that wasn't given one, from what is in it. */
export function titleFor(day: Pick<PlanDay, 'exercises' | 'cardio'>, nth: number): string {
  if (!day.exercises.length) return day.cardio?.[0]?.name ?? 'Cardio';
  const parts = new Set(day.exercises.map((e) => partOf(e.name)));
  const legs = parts.has('legs');
  const upper = parts.has('push') || parts.has('pull');
  return legs && upper ? 'Full body' : legs ? 'Legs' : upper ? 'Upper body' : `Workout ${nth + 1}`;
}

export type Built = {
  days: PlanDay[];
  /** Exercises Valere doesn't know, to put on the person's own list when the plan is used. */
  own: OwnExercise[];
};

/**
 * The workouts as plan days, every number as it was put in. A name that is
 * already there, however it is spelled, uses the one that is there, so its
 * history carries on. Everything is marked as the person's own, so nothing
 * takes it off again. Only call it when `problemsIn` is empty.
 */
export function buildDays(draft: DraftDay[], mine: OwnExercise[], sessions: WorkoutSession[], now: Date): Built {
  const own: OwnExercise[] = [];
  const days = [...draft]
    .sort((a, b) => a.day - b.day)
    .map((d, nth) => {
      const exercises: PlanExercise[] = [];
      const cardio: PlanCardio[] = [];
      for (const item of d.items) {
        const name = item.name.trim().replace(/\s+/g, ' ').slice(0, MAX_OWN_NAME);
        if (item.kind === 'weights') {
          const picked = pickByName(name, 'weights', mine, sessions, now);
          const move = 'error' in picked || picked.kind !== 'weights' ? { exercise: ownMove(name), own: null } : picked;
          if (move.own && !hasWrittenGuide(move.own.name) && !known(own, move.own.name)) own.push(move.own);
          const { timed: _timed, ...exercise } = move.exercise;
          exercises.push({
            ...exercise,
            sets: Number(item.sets),
            reps: Number(item.reps),
            ...(item.timed ? { timed: true } : {}),
            startWeightLb: item.weight.trim() ? decimal(item.weight) || null : exercise.startWeightLb,
            cue: item.note || exercise.cue,
            own: true,
          });
          continue;
        }
        const first = !exercises.length && d.items.some((i) => i.kind === 'weights');
        const goal = goalFrom({ machine: item.machine, time: item.minutes, distance: item.distance, incline: '', first }, null, name);
        if ('error' in goal) continue;
        const done = cardioEntries(sessions).map((c) => ownCardioName(c.entry)).find((n) => n !== undefined && sameName(n, name));
        const theirs = mine.find((e) => e.kind === 'cardio' && sameName(e.name, name))?.name ?? done;
        const called = item.machine === 'other' ? (theirs ?? name) : name;
        const generic = MACHINES.some((m) => sameName(m.label, called)) || sameName(called, 'Cardio');
        if (item.machine === 'other' && !generic && !known(mine, called) && !known(own, called)) own.push({ id: `e${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 8)}`, name: called, kind: 'cardio', addedAt: now.toISOString() });
        cardio.push({ ...goal.item, name: item.machine === 'other' && generic ? machineSpec('other').label : called, cue: item.note });
      }
      const day: PlanDay = { id: `day-${d.day}`, dayOfWeek: d.day, title: '', exercises, ...(cardio.length ? { cardio } : {}) };
      return { ...day, title: d.title.trim().slice(0, 60) || titleFor(day, nth) };
    });
  return { days, own };
}

/** Days as a whole plan, starting now. `rationale` is the note at the top of the Plans tab. */
export function planOf(days: PlanDay[], rationale: string, now: Date): WeeklyPlan {
  return { weekStart: mondayOf(now), startedOn: now.toISOString(), source: 'ai', own: true, rationale, days };
}

// ---------- Kept on the phone ----------

/** Everything on the page, so it can be left and come back to. `answer` is Val's, whatever shape it has. */
export type KeptCheck = { v: 1; text: string; days: DraftDay[]; left: string[]; moreWeeks: boolean; by: string; answer: unknown };

// Starts "valere." so it is wiped with the rest when everything on the phone is erased.
const keyFor = (userId: string) => `valere.planCheck.${userId}`;

export function loadCheck(userId: string): KeptCheck | null {
  try {
    const raw = JSON.parse(localStorage.getItem(keyFor(userId)) ?? 'null') as Partial<KeptCheck> | null;
    if (!raw || raw.v !== 1 || !Array.isArray(raw.days)) return null;
    const days = raw.days.filter((d) => d && typeof d.id === 'string' && Number.isInteger(d.day) && d.day >= 0 && d.day <= 6 && Array.isArray(d.items));
    return {
      v: 1,
      text: typeof raw.text === 'string' ? raw.text : '',
      days: days.map((d) => ({ ...d, title: String(d.title ?? ''), items: d.items.map((i) => ({ ...blankItem('weights'), ...i })) })),
      left: Array.isArray(raw.left) ? raw.left.filter((l): l is string => typeof l === 'string') : [],
      moreWeeks: raw.moreWeeks === true,
      by: typeof raw.by === 'string' ? raw.by : '',
      answer: raw.answer ?? null,
    };
  } catch {
    return null;
  }
}

export function saveCheck(userId: string, check: KeptCheck): void {
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify(check));
  } catch {
    // A full phone only means it isn't kept.
  }
}

export function clearCheck(userId: string): void {
  localStorage.removeItem(keyFor(userId));
}
