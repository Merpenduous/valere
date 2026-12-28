// Training together on one phone: one person holds the phone and logs every
// partner's sets for the same exercise on one screen. When they finish, each
// person gets their own workout in their own history, marked "logged by" the
// phone's owner. Kept on the device as it goes, like a solo workout draft.
import './local-storage';

import { type CardioForm, cardioTitle, startForm, fromForm } from './cardio';
import { type CoachProfile, suggestLoad } from './coach';
import { lastSetsFor } from './progress';
import type { CardioEntry, Effort, Group, LoggedSet, PlanCardio, PlanExercise, WorkoutSession } from './types';
import { type Load, newRows } from './workout-flow';

/** weightLb 0 means bodyweight. */
export type GroupRow = { weightLb: number; reps: number; done: boolean };
export type GroupPerson = { userId: string; name: string };

export type GroupLogDraft = {
  v: 1;
  loggedBy: string;
  startedAt: string;
  people: GroupPerson[];
  /** Exercise names in the order they were added. */
  exercises: string[];
  /** Index into exercises of the one on screen. */
  current: number;
  /** entries[exercise][userId] = that person's sets for it. */
  entries: Record<string, Record<string, GroupRow[]>>;
  /** efforts[exercise][userId] = how hard that person's last set felt. Saved with their sets. */
  efforts?: Record<string, Record<string, Effort>>;
  /** off[exercise] = people sitting this exercise out. Their rows are kept in case they're switched back on. */
  off?: Record<string, string[]>;
  /** Cardio, one machine per person. Absent until someone adds cardio. */
  cardio?: Record<string, CardioForm>;
  /** The cardio card is on screen instead of an exercise. */
  onCardio?: boolean;
  /** One stable id per person, so saving twice never makes two workouts. */
  sessionIds: Record<string, string>;
  savedAt: string;
};

export const GROUP_DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;
export const GROUP_WORKOUT_TITLE = 'Partner workout';
const DEFAULT_SETS = 3;
const DEFAULT_REPS = 10;

/**
 * Everyone this phone's owner may log for, across all their groups, with
 * the owner first. Someone who hasn't turned on logging is listed as not allowed,
 * so the screen can say why they can't be picked.
 */
export function partnerCandidates(groups: Group[], me: string): (GroupPerson & { allowed: boolean; via: string })[] {
  const byId = new Map<string, GroupPerson & { allowed: boolean; via: string }>();
  for (const g of groups) {
    for (const m of g.members) {
      const prev = byId.get(m.userId);
      const allowed = m.userId === me || m.canLogFor;
      if (!prev) byId.set(m.userId, { userId: m.userId, name: m.displayName, allowed, via: g.name });
      else if (allowed && !prev.allowed) byId.set(m.userId, { ...prev, allowed: true, via: g.name });
    }
  }
  const all = [...byId.values()];
  const mine = all.filter((p) => p.userId === me);
  const others = all.filter((p) => p.userId !== me).sort((a, b) => Number(b.allowed) - Number(a.allowed) || a.name.localeCompare(b.name));
  return [...mine, ...others];
}

/**
 * Starting rows for one person on an exercise: what they did last time, set by set. With no last time, Val's weight
 * for their age and effort, else the plan's. `now` is the moment it is for; left out, it is the time on the phone.
 */
export function startingRows(
  history: WorkoutSession[],
  exercise: string,
  plan?: PlanExercise,
  profile: CoachProfile | null = null,
  now?: Date,
): GroupRow[] {
  const last = lastSetsFor(history, exercise);
  const load: Load = last.length
    ? { ...last[last.length - 1], sets: last }
    : { weightLb: suggestLoad(history, exercise, plan ?? null, profile, now).weightLb, reps: plan?.reps ?? DEFAULT_REPS };
  return newRows(Math.max(1, plan?.sets ?? DEFAULT_SETS), load).map((r) => ({ ...r, weightLb: r.weightLb ?? 0 }));
}

/** Record how one person's last set on an exercise felt. */
export function setEffort(draft: GroupLogDraft, exercise: string, userId: string, effort: Effort): GroupLogDraft {
  const forEx = draft.efforts?.[exercise] ?? {};
  return { ...draft, efforts: { ...(draft.efforts ?? {}), [exercise]: { ...forEx, [userId]: effort } } };
}

/** Exercises to offer in the picker: today's plan first, then anything anyone here logged lately. */
export function exerciseSuggestions(planExercises: string[], histories: WorkoutSession[][], taken: string[]): string[] {
  const recent = histories
    .flat()
    .filter((s) => s.finishedAt)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .flatMap((s) => s.sets.map((x) => x.exercise));
  const seen = new Set(taken.map((t) => t.toLowerCase()));
  const out: string[] = [];
  for (const name of [...planExercises, ...recent]) {
    const key = name.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name.trim());
    if (out.length >= 16) break;
  }
  return out;
}

/** Whether this person is doing this exercise (everyone is, until switched off). */
export function isOn(draft: GroupLogDraft, exercise: string, userId: string): boolean {
  return !(draft.off?.[exercise] ?? []).includes(userId);
}

/** Switch one person on or off for one exercise. */
export function toggleOn(draft: GroupLogDraft, exercise: string, userId: string): GroupLogDraft {
  const cur = draft.off?.[exercise] ?? [];
  const next = cur.includes(userId) ? cur.filter((u) => u !== userId) : [...cur, userId];
  return { ...draft, off: { ...(draft.off ?? {}), [exercise]: next } };
}

export function doneSets(draft: GroupLogDraft, userId: string): number {
  return draft.exercises.reduce(
    (n, ex) => n + (isOn(draft, ex, userId) ? (draft.entries[ex]?.[userId] ?? []).filter((r) => r.done).length : 0),
    0,
  );
}

/**
 * A new group session. With a plan day it starts with that day's exercises,
 * each person's rows set from their own last weights.
 */
export function newGroupDraft(opts: {
  loggedBy: string;
  people: GroupPerson[];
  plan?: PlanExercise[];
  histories: Record<string, WorkoutSession[]>;
  /** Age and experience per person, when they've shared it. */
  profiles?: Record<string, CoachProfile | null>;
  newId(): string;
  now?: Date;
}): GroupLogDraft {
  const now = (opts.now ?? new Date()).toISOString();
  const plan = opts.plan ?? [];
  const exercises = [...new Set(plan.map((p) => p.name))];
  return {
    v: 1,
    loggedBy: opts.loggedBy,
    startedAt: now,
    people: opts.people,
    exercises,
    current: 0,
    entries: Object.fromEntries(
      exercises.map((name) => {
        const pe = plan.find((p) => p.name === name);
        return [name, Object.fromEntries(opts.people.map((p) => [p.userId, startingRows(opts.histories[p.userId] ?? [], name, pe, opts.profiles?.[p.userId] ?? null, opts.now)]))];
      }),
    ),
    sessionIds: Object.fromEntries(opts.people.map((p) => [p.userId, opts.newId()])),
    savedAt: now,
  };
}

/**
 * Everyone's cardio form to start from, filled in from the phone owner's plan
 * day. A planned run comes across as plain cardio for everyone, the owner
 * included: the run belongs to the owner's running program, and partners must
 * not have it logged as theirs. (Runs are not logged with partners yet.)
 */
export function groupCardioFromPlan(planned: PlanCardio, people: GroupPerson[], histories: Record<string, WorkoutSession[]> = {}): Record<string, CardioForm> {
  return Object.fromEntries(people.map((p) => [p.userId, startForm(planned, histories[p.userId] ?? [])]));
}

/** A person's cardio counts once a time is typed in. */
export function hasCardio(draft: GroupLogDraft, userId: string): boolean {
  return Boolean(draft.cardio?.[userId]?.time.trim());
}

/**
 * One finished workout per person who did at least one set or some cardio.
 * Errors name whose cardio needs fixing before anything is saved.
 */
export function buildSessions(draft: GroupLogDraft, finishedAt: string): { sessions: WorkoutSession[]; errors: string[] } {
  const out: WorkoutSession[] = [];
  const errors: string[] = [];
  for (const p of draft.people) {
    let cardio: CardioEntry[] = [];
    if (hasCardio(draft, p.userId)) {
      // Runs are not logged with partners: whatever a draft carries, nobody is saved with the owner's run.
      const res = fromForm({ ...draft.cardio![p.userId], run: null });
      if ('error' in res) {
        errors.push(`${p.name}: ${res.error}`);
        continue;
      }
      cardio = [res.entry];
    }
    const sets: LoggedSet[] = [];
    for (const ex of draft.exercises) {
      if (!isOn(draft, ex, p.userId)) continue;
      const effort = draft.efforts?.[ex]?.[p.userId] ?? null;
      (draft.entries[ex]?.[p.userId] ?? []).forEach((r, j) => {
        if (r.done) sets.push({ exercise: ex, setIndex: j, weightLb: r.weightLb > 0 ? r.weightLb : null, reps: r.reps, effort });
      });
    }
    if (!sets.length && !cardio.length) continue;
    out.push({
      id: draft.sessionIds[p.userId],
      userId: p.userId,
      loggedBy: draft.loggedBy,
      planDayId: null,
      title: sets.length ? GROUP_WORKOUT_TITLE : cardioTitle(cardio),
      startedAt: draft.startedAt,
      finishedAt,
      sets,
      cardio,
    });
  }
  return { sessions: errors.length ? [] : out, errors };
}

export function isUsableGroupDraft(d: unknown, loggedBy: string, now: number = Date.now()): d is GroupLogDraft {
  if (!d || typeof d !== 'object') return false;
  const x = d as Partial<GroupLogDraft>;
  if (x.v !== 1 || x.loggedBy !== loggedBy) return false;
  if (!Array.isArray(x.people) || !x.people.length || !Array.isArray(x.exercises)) return false;
  if (!x.entries || typeof x.entries !== 'object' || !x.sessionIds || typeof x.sessionIds !== 'object') return false;
  if (!x.people.every((p) => p && typeof p.userId === 'string' && typeof x.sessionIds?.[p.userId] === 'string')) return false;
  if (x.efforts !== undefined && (typeof x.efforts !== 'object' || x.efforts === null)) return false;
  if (x.off !== undefined && (typeof x.off !== 'object' || x.off === null)) return false;
  if (x.cardio !== undefined && (typeof x.cardio !== 'object' || x.cardio === null)) return false;
  if (typeof x.current !== 'number' || x.current < 0 || (x.exercises.length > 0 && x.current >= x.exercises.length)) return false;
  const saved = Date.parse(x.savedAt ?? '');
  if (!Number.isFinite(saved) || now - saved > GROUP_DRAFT_MAX_AGE_MS) return false;
  return typeof x.startedAt === 'string';
}

export function groupDraftKey(loggedBy: string): string {
  return `valere.groupLogDraft.${loggedBy}`;
}

export function loadGroupDraft(loggedBy: string): GroupLogDraft | null {
  try {
    const raw = localStorage.getItem(groupDraftKey(loggedBy));
    const d = raw ? JSON.parse(raw) : null;
    return isUsableGroupDraft(d, loggedBy) ? d : null;
  } catch {
    return null;
  }
}

export function saveGroupDraft(draft: GroupLogDraft): void {
  try {
    localStorage.setItem(groupDraftKey(draft.loggedBy), JSON.stringify({ ...draft, savedAt: new Date().toISOString() }));
  } catch {
    // Storage full: the session still works, it just won't resume.
  }
}

export function clearGroupDraft(loggedBy: string): void {
  try {
    localStorage.removeItem(groupDraftKey(loggedBy));
  } catch {
    // ignore
  }
}
