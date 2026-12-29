// An unfinished workout, kept on the device so backing out of the workout
// screen (to check progress, answer a text, etc.) doesn't throw the sets away.
import './local-storage';

import type { Effort, PlanDay } from './types';
import { ADDED_SLOT, type FlowItem, type SetRow, type WorkoutFlow } from './workout-flow';

/** How drafts were kept before moves could be swapped or put off: one entry per plan exercise, in plan order. */
export type WorkoutDraftV1 = {
  v: 1;
  planDayId: string;
  /** Exercise names in order, so a draft never lands on a changed plan day. */
  exercises: string[];
  sessionId: string;
  startedAt: string;
  elapsedSeconds: number;
  index: number;
  state: { rows: SetRow[]; effort: Effort | null }[];
  savedAt: string;
};

export type WorkoutDraftV2 = {
  v: 2;
  planDayId: string;
  sessionId: string;
  startedAt: string;
  elapsedSeconds: number;
  /** The moves as they are being done. `flow.planNames` is what ties the draft to the plan day. */
  flow: WorkoutFlow;
  savedAt: string;
  /** Sets were ticked from Today. Ones left unfinished are saved the next day instead of dropped (see day-log.ts). */
  fromToday?: boolean;
};

export type WorkoutDraft = WorkoutDraftV1 | WorkoutDraftV2;

/** A draft ready to carry on with, whichever version it was saved as. */
export type ResumedWorkout = { sessionId: string; startedAt: string; elapsedSeconds: number; flow: WorkoutFlow };

/** Drafts older than this are dropped: nobody resumes yesterday's session. */
export const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** Where the one draft per person was kept before each plan day had its own. Still read, so an update never loses a paused workout. */
export function draftKey(userId: string, loggedBy: string): string {
  return `valere.workoutDraft.${loggedBy}.${userId}`;
}

/**
 * One draft per plan day for each person being logged for. Today can offer a
 * missed workout beside today's own, and starting one must not wipe out the
 * other when it was left part-way through.
 */
export function dayDraftKey(userId: string, loggedBy: string, dayId: string): string {
  return `${draftKey(userId, loggedBy)}.${dayId}`;
}

type Loose<T> = { [K in keyof T]?: unknown };

function goodRows(rows: unknown): boolean {
  return (
    Array.isArray(rows) &&
    rows.length > 0 &&
    rows.every(
      (r: Loose<SetRow> | null) =>
        !!r && typeof r.reps === 'number' && typeof r.done === 'boolean' && (r.weightLb === null || typeof r.weightLb === 'number'),
    )
  );
}

const sameNames = (a: unknown, b: string[]) => Array.isArray(a) && a.join('\n') === b.join('\n');
const inList = (index: unknown, length: number) => typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < length;

function goodV1(d: Loose<WorkoutDraftV1>, exercises: string[]): boolean {
  return (
    sameNames(d.exercises, exercises) &&
    Array.isArray(d.state) &&
    d.state.length === exercises.length &&
    d.state.every((s) => s && goodRows(s.rows)) &&
    inList(d.index, exercises.length)
  );
}

function goodV2(d: Loose<WorkoutDraftV2>, exercises: string[]): boolean {
  const flow = d.flow as Loose<WorkoutFlow> | null | undefined;
  if (!flow || typeof flow !== 'object' || !sameNames(flow.planNames, exercises)) return false;
  const items = flow.items;
  return (
    Array.isArray(items) &&
    items.length > 0 &&
    items.every((item: Loose<FlowItem> | null) => {
      const ex = item?.exercise as Loose<FlowItem['exercise']> | null | undefined;
      return !!item && !!ex && typeof ex.name === 'string' && typeof ex.reps === 'number' && (inList(item.slot, exercises.length) || inList(item.slot, 2 * ADDED_SLOT) && (item.slot as number) >= ADDED_SLOT) && goodRows(item.rows);
    }) &&
    inList(flow.index, items.length)
  );
}

export function isUsableDraft(
  draft: unknown,
  planDayId: string,
  exercises: string[],
  now: number = Date.now(),
): draft is WorkoutDraft {
  if (!draft || typeof draft !== 'object') return false;
  const d = draft as Loose<WorkoutDraftV1 & { flow: unknown }>;
  if (d.planDayId !== planDayId || typeof d.sessionId !== 'string' || typeof d.startedAt !== 'string') return false;
  const saved = typeof d.savedAt === 'string' ? Date.parse(d.savedAt) : NaN;
  if (!Number.isFinite(saved) || now - saved > DRAFT_MAX_AGE_MS) return false;
  if (d.v === 1) return goodV1(d, exercises);
  return d.v === 2 && goodV2(d as Loose<WorkoutDraftV2>, exercises);
}

/** Pick a usable draft back up. A version 1 draft lines up with the plan day move for move. */
export function resumeDraft(draft: WorkoutDraft, day: Pick<PlanDay, 'exercises'>): ResumedWorkout {
  const { sessionId, startedAt } = draft;
  const elapsedSeconds = Number.isFinite(draft.elapsedSeconds) ? Math.max(0, draft.elapsedSeconds) : 0;
  const flow: WorkoutFlow =
    draft.v === 2
      ? { ...draft.flow, short: draft.flow.short === true }
      : {
          planNames: draft.exercises,
          index: draft.index,
          short: false,
          items: draft.state.map((s, slot) => ({ exercise: day.exercises[slot], slot, rows: s.rows, effort: s.effort ?? null })),
        };
  return { sessionId, startedAt, elapsedSeconds, flow };
}

function readRaw(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function loadDraft(userId: string, loggedBy: string, day: Pick<PlanDay, 'id' | 'exercises'>, now: number = Date.now()): ResumedWorkout | null {
  const names = day.exercises.map((e) => e.name);
  for (const key of [dayDraftKey(userId, loggedBy, day.id), draftKey(userId, loggedBy)]) {
    const d = readRaw(key);
    if (isUsableDraft(d, day.id, names, now)) return resumeDraft(d, day);
  }
  return null;
}

/** An old-style draft of this day is done with once the day has been saved under its own key, or cleared. */
function dropOldDraft(userId: string, loggedBy: string, dayId: string): void {
  const old = readRaw(draftKey(userId, loggedBy)) as Loose<WorkoutDraft> | null;
  if (old?.planDayId === dayId) localStorage.removeItem(draftKey(userId, loggedBy));
}

export function saveDraft(userId: string, loggedBy: string, draft: WorkoutDraftV2): void {
  try {
    const key = dayDraftKey(userId, loggedBy, draft.planDayId);
    const before = readRaw(key) as Loose<WorkoutDraftV2> | null;
    // Carrying on with it on the workout screen doesn't change where it began.
    const fromToday = draft.fromToday || (before?.fromToday === true && before.sessionId === draft.sessionId);
    localStorage.setItem(key, JSON.stringify(fromToday ? { ...draft, fromToday: true } : draft));
    dropOldDraft(userId, loggedBy, draft.planDayId);
  } catch {
    // Storage full or unavailable: the workout still works, it just won't resume.
  }
}

export function clearDraft(userId: string, loggedBy: string, dayId: string): void {
  try {
    localStorage.removeItem(dayDraftKey(userId, loggedBy, dayId));
    dropOldDraft(userId, loggedBy, dayId);
  } catch {
    // ignore
  }
}

/** The plan days with a workout to pick back up, for "Resume workout" labels. */
export function pausedDays(userId: string, loggedBy: string, days: Pick<PlanDay, 'id' | 'exercises'>[], now: number = Date.now()): string[] {
  return days.filter((day) => loadDraft(userId, loggedBy, day, now) !== null).map((day) => day.id);
}
