import { mondayOf, nextWeight } from './plan';
import type { WorkoutSession } from './types';

export type PersonalRecord = { exercise: string; weightLb: number | null; reps: number; at: string };
export type WeeklyPoint = { weekStart: string; value: number };

export type ProgressStats = {
  workouts: number;
  /** How many of the last few weeks had a workout in them. Null before the first workout. */
  recent: RecentWeeks | null;
  records: PersonalRecord[];
};

const finished = (s: WorkoutSession) => s.finishedAt !== null;

// ---------- Weeks trained ----------

/** How many weeks back "your last 4 weeks" looks. */
export const RECENT_WEEKS = 4;

export type RecentWeeks = {
  /** Weeks in the window with at least one finished workout. */
  trained: number;
  /** Weeks in the window: 4, or fewer for someone in their first weeks. */
  of: number;
  /** The window starts at their very first workout. */
  first: boolean;
  /** This week has a workout in it, so it is part of the window. */
  thisWeek: boolean;
  /** The window week by week, oldest first. */
  weeks: { weekStart: string; trained: boolean }[];
};

/**
 * "3 of your last 4 weeks": a missed week lowers it by one and never wipes
 * out the rest. This week joins only once there is a workout in it, so nobody
 * loses ground on a Monday morning. Weeks before the very first workout are
 * not held against anyone either. A short workout counts like any other.
 */
export function recentWeeks(sessions: WorkoutSession[], now: Date): RecentWeeks | null {
  const thisMonday = mondayOf(now);
  const trained = new Set(
    sessions
      .filter((s) => finished(s) && !Number.isNaN(new Date(s.startedAt).getTime()))
      .map((s) => mondayOf(new Date(s.startedAt)))
      // A workout dated ahead of today (a phone with the wrong clock) says nothing about the weeks so far.
      .filter((week) => week <= thisMonday),
  );
  if (!trained.size) return null;
  const firstWeek = [...trained].sort()[0];
  const thisWeek = trained.has(thisMonday);
  const weeks: RecentWeeks['weeks'] = [];
  for (let back = thisWeek ? 0 : 1; weeks.length < RECENT_WEEKS; back++) {
    const weekStart = mondayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7 * back));
    if (weekStart < firstWeek) break;
    weeks.unshift({ weekStart, trained: trained.has(weekStart) });
  }
  return {
    trained: weeks.filter((w) => w.trained).length,
    of: weeks.length,
    first: weeks.length < RECENT_WEEKS,
    thisWeek,
    weeks,
  };
}

/** The one line shown for it. After a long time away it looks ahead instead of saying "0 of 4". */
export function recentWeeksLabel(r: RecentWeeks): string {
  if (r.trained === 0) return 'Ready when you are';
  if (r.first) return r.of === 1 ? 'Your first week' : `${r.trained} of your first ${r.of} weeks`;
  return `${r.trained} of your last ${r.of} weeks`;
}

// ---------- Milestones ----------

const MILESTONES = [1, 5, 12, 25, 50, 100];

/** The workout count to aim for next and the one before it. Past 100 there is one every 50. */
export function nextMilestone(workouts: number): { next: number; previous: number } {
  const next = MILESTONES.find((m) => m > workouts);
  if (next === undefined) {
    const previous = Math.floor(workouts / 50) * 50;
    return { next: previous + 50, previous };
  }
  return { next, previous: MILESTONES[MILESTONES.indexOf(next) - 1] ?? 0 };
}

/** Best set per exercise: heaviest weight, then most reps at that weight. */
export function personalRecords(sessions: WorkoutSession[]): PersonalRecord[] {
  const best = new Map<string, PersonalRecord>();
  for (const s of sessions.filter(finished)) {
    for (const set of s.sets) {
      const cur = best.get(set.exercise);
      const w = set.weightLb ?? -1;
      const cw = cur ? (cur.weightLb ?? -1) : -Infinity;
      if (!cur || w > cw || (w === cw && set.reps > cur.reps)) {
        best.set(set.exercise, { exercise: set.exercise, weightLb: set.weightLb, reps: set.reps, at: s.startedAt });
      }
    }
  }
  return [...best.values()].sort((a, b) => b.at.localeCompare(a.at));
}

/** Top working weight for one exercise, per week, oldest first. */
export function weeklyTopWeight(sessions: WorkoutSession[], exercise: string): WeeklyPoint[] {
  const byWeek = new Map<string, number>();
  for (const s of sessions.filter(finished)) {
    for (const set of s.sets) {
      if (set.exercise !== exercise || set.weightLb === null) continue;
      const wk = mondayOf(new Date(s.startedAt));
      byWeek.set(wk, Math.max(byWeek.get(wk) ?? 0, set.weightLb));
    }
  }
  return [...byWeek.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([weekStart, value]) => ({ weekStart, value }));
}

export function computeStats(sessions: WorkoutSession[], now = new Date()): ProgressStats {
  const done = sessions.filter(finished);
  return { workouts: done.length, recent: recentWeeks(done, now), records: personalRecords(done) };
}

/** The most recent finished sets for an exercise, used to show "last time" in the logger. */
export function lastSetsFor(sessions: WorkoutSession[], exercise: string): WorkoutSession['sets'] {
  const key = exercise.trim().toLowerCase();
  const sorted = sessions.filter(finished).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  for (const s of sorted) {
    const sets = s.sets.filter((x) => x.exercise.trim().toLowerCase() === key);
    if (sets.length) return sets.sort((a, b) => a.setIndex - b.setIndex);
  }
  return [];
}

/**
 * Weight to suggest today: last session's top weight, nudged by how the last
 * set felt. Falls back to the plan's starting weight.
 */
export function suggestWeight(
  sessions: WorkoutSession[],
  exercise: string,
  planStart: number | null,
): { weightLb: number | null; reason: string } {
  const last = lastSetsFor(sessions, exercise);
  const weighted = last.filter((s) => s.weightLb !== null);
  if (!weighted.length) {
    return {
      weightLb: planStart,
      reason: planStart === null ? 'Bodyweight. Focus on smooth, controlled reps.' : `First time: start at ${planStart} lb and focus on form.`,
    };
  }
  const top = Math.max(...weighted.map((s) => s.weightLb as number));
  const effort = [...last].reverse().find((s) => s.effort)?.effort ?? 'right';
  const next = nextWeight(top, effort);
  const lastLine = `Last time: ${last.length} × ${last[0].reps} at ${top} lb`;
  if (effort === 'easy') return { weightLb: next, reason: `${lastLine}, and it felt easy. Try ${next} lb today.` };
  if (effort === 'hard') return { weightLb: next, reason: `${lastLine}, and it felt hard. Drop to ${next} lb and own every rep.` };
  return { weightLb: next, reason: `${lastLine}, and it felt just right. Stay at ${next} lb and aim for clean reps.` };
}
