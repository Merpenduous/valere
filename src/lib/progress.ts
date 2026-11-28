import { mondayOf, nextWeight } from './plan';
import type { WorkoutSession } from './types';

export type PersonalRecord = { exercise: string; weightLb: number | null; reps: number; at: string };
export type WeeklyPoint = { weekStart: string; value: number };

export type ProgressStats = {
  workouts: number;
  streakWeeks: number;
  volumeChangePct: number | null;
  records: PersonalRecord[];
};

const finished = (s: WorkoutSession) => s.finishedAt !== null;

export function sessionVolume(s: WorkoutSession): number {
  return s.sets.reduce((sum, set) => sum + (set.weightLb ?? 0) * set.reps, 0);
}

/** Consecutive weeks, ending this week or last week, with at least one finished workout. */
export function streakWeeks(sessions: WorkoutSession[], now = new Date()): number {
  const weeks = new Set(sessions.filter(finished).map((s) => mondayOf(new Date(s.startedAt))));
  let cursor = new Date(now);
  // A streak isn't broken just because this week's workout hasn't happened yet.
  if (!weeks.has(mondayOf(cursor))) cursor.setDate(cursor.getDate() - 7);
  let count = 0;
  while (weeks.has(mondayOf(cursor))) {
    count += 1;
    cursor = new Date(cursor);
    cursor.setDate(cursor.getDate() - 7);
  }
  return count;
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
  const thisWeek = mondayOf(now);
  const lastWeekDate = new Date(now);
  lastWeekDate.setDate(lastWeekDate.getDate() - 7);
  const lastWeek = mondayOf(lastWeekDate);
  const vol = (wk: string) =>
    done.filter((s) => mondayOf(new Date(s.startedAt)) === wk).reduce((sum, s) => sum + sessionVolume(s), 0);
  const prev = vol(lastWeek);
  const cur = vol(thisWeek);
  return {
    workouts: done.length,
    streakWeeks: streakWeeks(done, now),
    volumeChangePct: prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null,
    records: personalRecords(done),
  };
}

/** The most recent finished sets for an exercise, used to show "last time" in the logger. */
export function lastSetsFor(sessions: WorkoutSession[], exercise: string): WorkoutSession['sets'] {
  const sorted = sessions.filter(finished).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  for (const s of sorted) {
    const sets = s.sets.filter((x) => x.exercise === exercise);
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
