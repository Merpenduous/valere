// An unfinished workout, kept on the device so backing out of the workout
// screen (to check progress, answer a text, etc.) doesn't throw the sets away.
import './local-storage';

import type { Effort } from './types';

export type DraftRow = { weightLb: number | null; reps: number; done: boolean };
export type DraftExercise = { rows: DraftRow[]; effort: Effort | null };

export type WorkoutDraft = {
  v: 1;
  planDayId: string;
  /** Exercise names in order, so a draft never lands on a changed plan day. */
  exercises: string[];
  sessionId: string;
  startedAt: string;
  elapsedSeconds: number;
  index: number;
  state: DraftExercise[];
  savedAt: string;
};

/** Drafts older than this are dropped: nobody resumes yesterday's session. */
export const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** One draft per person being logged for, per device user. */
export function draftKey(userId: string, loggedBy: string): string {
  return `valere.workoutDraft.${loggedBy}.${userId}`;
}

export function isUsableDraft(
  draft: unknown,
  planDayId: string,
  exercises: string[],
  now: number = Date.now(),
): draft is WorkoutDraft {
  if (!draft || typeof draft !== 'object') return false;
  const d = draft as Partial<WorkoutDraft>;
  if (d.v !== 1 || d.planDayId !== planDayId) return false;
  if (!Array.isArray(d.exercises) || d.exercises.join('\n') !== exercises.join('\n')) return false;
  if (!Array.isArray(d.state) || d.state.length !== exercises.length) return false;
  if (!d.state.every((s) => s && Array.isArray(s.rows) && s.rows.length > 0)) return false;
  const saved = Date.parse(d.savedAt ?? '');
  if (!Number.isFinite(saved) || now - saved > DRAFT_MAX_AGE_MS) return false;
  if (typeof d.index !== 'number' || d.index < 0 || d.index >= exercises.length) return false;
  return typeof d.sessionId === 'string' && typeof d.startedAt === 'string';
}

function readRaw(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function loadDraft(userId: string, loggedBy: string, planDayId: string, exercises: string[]): WorkoutDraft | null {
  const d = readRaw(draftKey(userId, loggedBy));
  return isUsableDraft(d, planDayId, exercises) ? d : null;
}

export function saveDraft(userId: string, loggedBy: string, draft: WorkoutDraft): void {
  try {
    localStorage.setItem(draftKey(userId, loggedBy), JSON.stringify(draft));
  } catch {
    // Storage full or unavailable: the workout still works, it just won't resume.
  }
}

export function clearDraft(userId: string, loggedBy: string): void {
  try {
    localStorage.removeItem(draftKey(userId, loggedBy));
  } catch {
    // ignore
  }
}

/**
 * The moves of the resumable draft for this plan day, in order, or null when
 * there is none. The workout screen uses it to tell a paused short version
 * from a paused full workout before it decides which one to open.
 */
export function draftExercises(userId: string, loggedBy: string, planDayId: string, now: number = Date.now()): string[] | null {
  const d = readRaw(draftKey(userId, loggedBy)) as Partial<WorkoutDraft> | null;
  if (!d || d.v !== 1 || d.planDayId !== planDayId || !Array.isArray(d.exercises)) return null;
  const saved = Date.parse(d.savedAt ?? '');
  if (!Number.isFinite(saved) || now - saved > DRAFT_MAX_AGE_MS) return null;
  return d.exercises.filter((e): e is string => typeof e === 'string');
}

/** The plan day id of a resumable draft, if any (for "Resume workout" labels). */
export function draftDayId(userId: string, loggedBy: string): string | null {
  const d = readRaw(draftKey(userId, loggedBy)) as Partial<WorkoutDraft> | null;
  if (!d || d.v !== 1 || typeof d.planDayId !== 'string') return null;
  const saved = Date.parse(d.savedAt ?? '');
  if (!Number.isFinite(saved) || Date.now() - saved > DRAFT_MAX_AGE_MS) return null;
  return d.planDayId;
}
