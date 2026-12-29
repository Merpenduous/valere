// Logging straight from Today: tap a move, tick its sets, for yourself or for
// someone who lets you log for them. Nothing reaches anyone's history until
// "Finish workout". Until then it is kept on the phone.
//
// Your own sets use the same draft as the one-move-at-a-time workout screen
// (workout-draft.ts), so either can pick up where the other left off. Other
// people's sets, and planned cardio, are kept here.
import './local-storage';

import { type CardioForm, cardioKey, fromForm, plannedKind } from './cardio';
import type { CardioEntry, PlanDay, WorkoutSession } from './types';
import { dayDraftKey, loadDraft, saveDraft, type WorkoutDraftV2 } from './workout-draft';
import { ADDED_SLOT, addedNames, addMove, type FlowItem, type LoadFor, loggedSets, newRows, type SetRow, setsDone, startFlow, type WorkoutFlow } from './workout-flow';

/** What is on the phone for one person and one workout. */
export type DayLog = {
  v: 1;
  /** The date it was done, as YYYY-MM-DD. */
  date: string;
  dayId: string;
  title: string;
  userId: string;
  /** First name, or "You". */
  name: string;
  /** The same id every time it is saved, so finishing twice never makes two workouts. */
  sessionId: string;
  startedAt: string;
  /** Their sets. Null for your own, which are in the workout draft. */
  flow: WorkoutFlow | null;
  /** Planned cardio that was logged, by its place on the plan day. */
  cardio: Record<string, CardioForm>;
  /** Something in it is not in their history yet. */
  unsaved: boolean;
  /** It has been in their history before, so what is unsaved is a change to it. */
  again?: boolean;
  savedAt: string;
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// ---------- On the phone ----------

const PREFIX = 'valere.dayLog.';

export function dayLogKey(loggedBy: string, userId: string, dayId: string): string {
  return `${PREFIX}${loggedBy}.${userId}.${dayId}`;
}

function isLog(d: Partial<DayLog> | null): d is DayLog {
  return (
    !!d &&
    d.v === 1 &&
    [d.date, d.dayId, d.userId, d.name, d.title, d.sessionId, d.startedAt, d.savedAt].every((x) => typeof x === 'string') &&
    typeof d.unsaved === 'boolean' &&
    !!d.cardio &&
    typeof d.cardio === 'object' &&
    (d.flow === null ||
      (!!d.flow &&
        Array.isArray(d.flow.items) &&
        d.flow.items.length > 0 &&
        d.flow.items.every((i) => typeof i?.exercise?.name === 'string' && Array.isArray(i.rows) && i.rows.length > 0)))
  );
}

function read(key: string): DayLog | null {
  try {
    const d = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<DayLog> | null;
    return isLog(d) ? d : null;
  } catch {
    return null;
  }
}

export function saveDayLog(loggedBy: string, log: DayLog): void {
  try {
    localStorage.setItem(dayLogKey(loggedBy, log.userId, log.dayId), JSON.stringify(log));
  } catch {
    // Storage full: what is on the screen still works, it just won't be there after the app is closed.
  }
}

export function clearDayLog(loggedBy: string, userId: string, dayId: string): void {
  try {
    localStorage.removeItem(dayLogKey(loggedBy, userId, dayId));
  } catch {
    // ignore
  }
}

/** Everything this phone's owner has logged from Today and not cleared, whoever it is for. */
export function allDayLogs(loggedBy: string): DayLog[] {
  const out: DayLog[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const log = key?.startsWith(`${PREFIX}${loggedBy}.`) ? read(key) : null;
      if (log) out.push(log);
    }
  } catch {
    // Storage can't be read: nothing to show.
  }
  return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/** Nobody is still in the middle of a workout they last touched this long ago. */
const LEFT_BEHIND_MS = 3 * 60 * 60 * 1000;

const leftBehind = (date: string, savedAt: string, today: string, now: number) => date < today && now - Date.parse(savedAt) > LEFT_BEHIND_MS;

/** What was logged for one workout today: yours is only its cardio. One saved on another date is not today's. */
export function dayLogsFor(logs: DayLog[], dayId: string, today: string, now: number = Date.now()): DayLog[] {
  return logs.filter((l) => l.dayId === dayId && (l.date === today || (l.unsaved && !leftBehind(l.date, l.savedAt, today, now))));
}

// ---------- Your own sets ----------

/** Your workout as it stands: what is being done, or what was saved today, or a fresh start. */
export type Mine = {
  flow: WorkoutFlow;
  sessionId: string | null;
  startedAt: string | null;
  elapsedSeconds: number;
  /** A workout is under way, here or on the workout screen. */
  started: boolean;
  /** Today's saved workout, when this adds to it. */
  base: WorkoutSession | null;
};

/** Today's saved workout for this plan day, the latest one when there are two. */
export function savedToday(sessions: WorkoutSession[], dayId: string, now: Date): WorkoutSession | null {
  return (
    sessions
      .filter((s) => s.finishedAt && s.planDayId === dayId && new Date(s.startedAt).toDateString() === now.toDateString())
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null
  );
}

/**
 * A saved workout laid over the plan day, so it can be added to or fixed. Sets
 * that were done are ticked, the rest are open. Moves that aren't on the plan
 * day (ones swapped in) come after it, with just the sets that were done.
 */
export function flowFromSession(day: PlanDay, session: WorkoutSession, loadFor: LoadFor): WorkoutFlow {
  const fresh = startFlow(day, loadFor);
  const setsOf = (name: string): SetRow[] =>
    session.sets
      .filter((s) => same(s.exercise, name))
      .sort((a, b) => a.setIndex - b.setIndex)
      .map((s) => ({ weightLb: s.weightLb, reps: s.reps, done: true }));
  const effortOf = (name: string) => session.sets.filter((s) => same(s.exercise, name)).at(-1)?.effort ?? null;
  const items: FlowItem[] = fresh.items.map((item) => {
    const done = setsOf(item.exercise.name);
    return done.length ? { ...item, rows: [...done, ...item.rows.slice(done.length)], effort: effortOf(item.exercise.name) } : item;
  });
  const others = [...new Set(session.sets.map((s) => s.exercise))].filter((name) => !fresh.items.some((i) => same(i.exercise.name, name)));
  for (const name of others) {
    const rows = setsOf(name);
    items.push({ exercise: { name, sets: rows.length, reps: rows[0].reps, startWeightLb: rows[0].weightLb, cue: '' }, slot: (session.added ?? []).some((n) => same(n, name)) ? ADDED_SLOT + others.indexOf(name) : Math.max(0, fresh.items.length - 1), rows, effort: effortOf(name) });
  }
  return { ...fresh, items };
}

export function mineFor(day: PlanDay, me: string, sessions: WorkoutSession[], now: Date, loadFor: LoadFor): Mine {
  const base = savedToday(sessions, day.id, now);
  const draft = day.exercises.length ? loadDraft(me, me, day, now.getTime()) : null;
  if (draft) return { ...draft, started: true, base: base?.id === draft.sessionId ? base : null };
  if (base) {
    return { flow: flowFromSession(day, base, loadFor), sessionId: base.id, startedAt: base.startedAt, elapsedSeconds: 0, started: false, base };
  }
  return { flow: startFlow(day, loadFor), sessionId: null, startedAt: null, elapsedSeconds: 0, started: false, base: null };
}

/** Longer than this since the start and the workout was put down for a while, so the clock is left alone. */
const ONE_SITTING_S = 3 * 60 * 60;

/** Keeps your sets on the phone. Returns them as they stand now. */
export function keepMine(day: PlanDay, me: string, mine: Mine, flow: WorkoutFlow, now: Date, newId: () => string): Mine {
  const startedAt = mine.startedAt ?? now.toISOString();
  const since = Math.floor((now.getTime() - Date.parse(startedAt)) / 1000);
  const next: Mine = {
    ...mine,
    flow,
    startedAt,
    sessionId: mine.sessionId ?? newId(),
    elapsedSeconds: since <= ONE_SITTING_S ? Math.max(mine.elapsedSeconds, since) : mine.elapsedSeconds,
    started: true,
  };
  saveDraft(me, me, {
    v: 2,
    planDayId: day.id,
    sessionId: next.sessionId!,
    startedAt,
    elapsedSeconds: next.elapsedSeconds,
    flow,
    savedAt: now.toISOString(),
    fromToday: true,
  });
  return next;
}

const key = (sets: WorkoutSession['sets']) => JSON.stringify(sets.map((s) => [s.exercise.toLowerCase(), s.weightLb, s.reps, s.effort ?? null]).sort());

/** Whether your sets have anything in them that isn't saved. */
export function mineUnsaved(mine: Mine): boolean {
  if (!mine.started) return false;
  return mine.base ? key(loggedSets(mine.flow)) !== key(mine.base.sets) : setsDone(mine.flow) > 0;
}

// ---------- Someone else's sets ----------

/** A fresh start for someone else: the same moves as yours, swaps included, at their own weights. */
export function flowFor(yours: WorkoutFlow, loadFor: LoadFor): WorkoutFlow {
  const seen = new Set<string>();
  const items: FlowItem[] = [];
  for (const { exercise, slot } of yours.items) {
    const name = exercise.name.trim().toLowerCase();
    if (seen.has(name)) continue;
    seen.add(name);
    items.push({ exercise, slot, effort: null, rows: newRows(Math.max(1, exercise.sets), loadFor(exercise)) });
  }
  return { planNames: yours.planNames, items, index: 0, short: false };
}

/** Where a move is in someone's workout: by its name, or else the one in the same place on the plan day. */
export function findMove(flow: WorkoutFlow, move: { name: string; slot: number }): number {
  const byName = flow.items.findIndex((i) => same(i.exercise.name, move.name));
  if (byName >= 0) return byName;
  // One put in for today is only ever found by name. -1 when this person's workout doesn't have it.
  if (move.slot >= ADDED_SLOT) return -1;
  const inSlot = flow.items.flatMap((item, i) => (item.slot === move.slot ? [i] : []));
  return inSlot.find((i) => flow.items[i].rows.some((r) => !r.done)) ?? inSlot.at(-1) ?? 0;
}

/** Someone's workout with the move that was opened in it: one you put in for today, or on the plan, since theirs was started. */
export function withYourMove(theirs: WorkoutFlow, yours: WorkoutFlow, name: string, loadFor: LoadFor): WorkoutFlow {
  const item = yours.items.find((i) => same(i.exercise.name, name));
  if (!item || theirs.items.some((i) => same(i.exercise.name, name) || (item.slot < ADDED_SLOT && i.slot === item.slot))) return theirs;
  return addMove(theirs, item.exercise, loadFor);
}

// ---------- Cardio ----------

/** The entries of the planned cardio that was logged. A form that can't be saved is left out: the screen only keeps ones that can. */
export function cardioEntriesOf(log: Pick<DayLog, 'cardio'> | null): CardioEntry[] {
  return Object.keys(log?.cardio ?? {})
    .sort((a, b) => Number(a) - Number(b))
    .flatMap((k) => {
      const res = fromForm(log!.cardio[k]);
      return 'entry' in res ? [res.entry] : [];
    });
}

/**
 * The entry for the planned cardio at `index`: from what is on the phone, or
 * from the saved workout, matched by machine in order. Null when it isn't logged.
 */
export function cardioLogged(day: PlanDay, index: number, log: DayLog | null, base: WorkoutSession | null): CardioEntry | null {
  const form = log?.cardio[index];
  if (form) {
    const res = fromForm(form);
    return 'entry' in res ? res.entry : null;
  }
  const planned = day.cardio?.[index];
  if (!planned || planned.run) return null;
  const key = cardioKey(plannedKind(planned));
  const nth = (day.cardio ?? []).slice(0, index).filter((c) => !c.run && cardioKey(plannedKind(c)) === key).length;
  return (base?.cardio ?? []).filter((c) => !c.run && cardioKey(c) === key)[nth] ?? null;
}

/** The start of what is kept on the phone for someone, for one workout. */
export function newLog(day: Pick<PlanDay, 'id' | 'title'>, userId: string, name: string, now: Date, newId: () => string): DayLog {
  return { v: 1, date: localDate(now), dayId: day.id, title: day.title, userId, name, sessionId: newId(), startedAt: now.toISOString(), flow: null, cardio: {}, unsaved: false, savedAt: now.toISOString() };
}

/** Keeps someone's cardio for a workout on the phone, next to any sets there are. With nothing left in it the log is cleared. */
export function keepCardio(loggedBy: string, log: DayLog, cardio: Record<string, CardioForm>, now: Date): DayLog {
  const anything = Object.keys(cardio).length > 0 || (log.flow?.items.some((i) => i.rows.some((r) => r.done)) ?? false);
  const next: DayLog = { ...log, cardio, unsaved: anything, savedAt: now.toISOString() };
  if (anything) saveDayLog(loggedBy, next);
  else clearDayLog(loggedBy, log.userId, log.dayId);
  return next;
}

// ---------- Finishing ----------

/** One workout to save, and how: a new one, or a change to one already in the history. */
export type ToSave = { session: WorkoutSession; name: string; change: boolean; log: DayLog | null };

/** Your workout to save, or null when there is nothing in it. `log` is your planned cardio. */
export function mineToSave(day: PlanDay, me: string, mine: Mine, log: DayLog | null, finishedAt: string): ToSave | null {
  const base = mine.base;
  const sets = loggedSets(mine.flow);
  const cardio = [...(base?.cardio ?? []), ...cardioEntriesOf(log)];
  if (!sets.length && !cardio.length) return null;
  const added = [...new Set([...(base?.added ?? []), ...addedNames(mine.flow)])];
  const session: WorkoutSession = {
    id: mine.sessionId ?? log?.sessionId ?? '',
    userId: me,
    loggedBy: base?.loggedBy || me,
    planDayId: day.id,
    title: base?.title ?? day.title,
    startedAt: mine.startedAt ?? log?.startedAt ?? finishedAt,
    finishedAt,
    sets,
    cardio,
    ...(base?.feel ? { feel: base.feel } : {}),
    ...(mine.flow.short ? { short: true } : {}),
    ...(added.length ? { added } : {}),
  };
  return session.id ? { session, name: 'You', change: base !== null, log } : null;
}

/**
 * Someone else's workout to save, or null when nothing is ticked. It names no
 * plan day: the day is on your plan, not theirs, and theirs may use the same id.
 */
export function theirsToSave(log: DayLog, loggedBy: string, finishedAt: string): ToSave | null {
  const sets = log.flow ? loggedSets(log.flow) : [];
  const cardio = cardioEntriesOf(log);
  if (!sets.length && !cardio.length) return null;
  const session: WorkoutSession = { id: log.sessionId, userId: log.userId, loggedBy, planDayId: null, title: log.title, startedAt: log.startedAt, finishedAt, sets, cardio };
  return { session, name: log.name, change: false, log };
}

/**
 * What this phone has saved for someone, for when their history isn't shared
 * with you. The numbers are the ones you put in, so last time's can be filled in.
 */
export function savedFor(logs: DayLog[], userId: string, loggedBy: string): WorkoutSession[] {
  return logs.flatMap((l) => (l.userId === userId && !l.unsaved ? (theirsToSave(l, loggedBy, l.savedAt)?.session ?? []) : []));
}

/** Someone's sets and cardio in a few words: "2 sets", "1 set and cardio". */
export function howMuch(sets: number, cardio: number): string {
  const s = sets ? `${sets} ${sets === 1 ? 'set' : 'sets'}` : '';
  return [s, cardio ? 'cardio' : ''].filter(Boolean).join(' and ');
}

// ---------- Left from another day ----------

/** Your own ticked sets from Today that were never finished. */
export function myLeftovers(me: string, today: string, now: number = Date.now()): { dayId: string; draft: WorkoutDraftV2 }[] {
  const prefix = dayDraftKey(me, me, '');
  const out: { dayId: string; draft: WorkoutDraftV2 }[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(prefix)) continue;
      const d = JSON.parse(localStorage.getItem(k) ?? 'null') as WorkoutDraftV2 | null;
      if (d?.v !== 2 || d.fromToday !== true || typeof d.savedAt !== 'string' || !Array.isArray(d.flow?.items)) continue;
      const on = new Date(d.savedAt);
      if (Number.isNaN(on.getTime()) || !setsDone(d.flow)) continue;
      if (leftBehind(localDate(on), d.savedAt, today, now)) out.push({ dayId: d.planDayId, draft: d });
    }
  } catch {
    // Storage can't be read: nothing to do.
  }
  return out;
}

/** Other people's sets, and your planned cardio, that were never finished. */
export function theirLeftovers(logs: DayLog[], today: string, now: number = Date.now()): DayLog[] {
  return logs.filter((l) => l.unsaved && leftBehind(l.date, l.savedAt, today, now));
}

function localDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
