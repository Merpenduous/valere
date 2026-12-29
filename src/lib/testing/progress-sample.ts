// A made-up person's history for testing Progress and taking its pictures: ten
// months of lifting, walks, runs, a rower, weigh-ins and nights. Nobody real,
// and the same every time.
import type { BioData, BioEntry } from '../biometrics';
import { dateKey, type SleepEntry } from '../sleep';
import type { CardioEntry, LoggedSet, WeeklyPlan, WorkoutSession } from '../types';

/** The same "random" numbers every run. */
function dice(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

type Lift = { name: string; start: number | null; gain: number; reps: number; sets: number };
const DAYS: { title: string; lifts: Lift[] }[] = [
  {
    title: 'Full body A',
    lifts: [
      { name: 'Goblet squat', start: 20, gain: 5, reps: 10, sets: 3 },
      { name: 'Dumbbell bench press', start: 15, gain: 5, reps: 10, sets: 3 },
      { name: 'Seated cable row', start: 40, gain: 5, reps: 12, sets: 3 },
      { name: 'Plank', start: null, gain: 0, reps: 30, sets: 2 },
    ],
  },
  {
    title: 'Full body B',
    lifts: [
      { name: 'Romanian deadlift', start: 30, gain: 10, reps: 10, sets: 3 },
      { name: 'Lat pulldown', start: 50, gain: 5, reps: 10, sets: 3 },
      { name: 'Seated dumbbell shoulder press', start: 10, gain: 2.5, reps: 10, sets: 3 },
      { name: 'Incline push-up', start: null, gain: 0, reps: 8, sets: 2 },
    ],
  },
  {
    title: 'Full body C',
    lifts: [
      { name: 'Hip thrust', start: 30, gain: 10, reps: 10, sets: 3 },
      { name: 'Goblet squat', start: 20, gain: 5, reps: 8, sets: 3 },
      { name: 'Biceps curl', start: 10, gain: 2.5, reps: 12, sets: 2 },
    ],
  },
];

export const SAMPLE_PLAN: WeeklyPlan = {
  weekStart: '2026-12-28',
  rationale: '',
  source: 'rules',
  days: DAYS.map((d, i) => ({
    id: `day-${i}`,
    dayOfWeek: i * 2,
    title: d.title,
    exercises: d.lifts.map((l) => ({ name: l.name, sets: l.sets, reps: l.reps, startWeightLb: l.start, cue: '', ...(l.name === 'Plank' ? { timed: true } : {}) })),
  })),
};

export function sampleHistory(now: Date, weeks = 43): { sessions: WorkoutSession[]; body: BioData; sleep: SleepEntry[] } {
  const roll = dice(7);
  const sessions: WorkoutSession[] = [];
  const add = (at: Date, title: string, sets: LoggedSet[], cardio: CardioEntry[], more: Partial<WorkoutSession> = {}) => {
    if (at.getTime() > now.getTime()) return;
    sessions.push({ id: `s${sessions.length}`, userId: 'me', loggedBy: 'me', planDayId: null, title, startedAt: at.toISOString(), finishedAt: at.toISOString(), sets, cardio, ...more });
  };
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const day = (w: number, d: number, h: number) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (weeks - 1 - w) + d, h, 10);
  for (let w = 0; w < weeks; w++) {
    // A holiday in the middle, and an ordinary missed day now and then.
    const away = w === weeks - 19 || w === weeks - 18;
    DAYS.forEach((d, i) => {
      if (away || roll() < 0.14) return;
      const sets = d.lifts.flatMap((l) => {
        const step = Math.floor((w + (l.gain > 5 ? 2 : 0)) / 6);
        const weight = l.start === null ? null : l.start + step * l.gain;
        const more = l.start === null ? Math.floor(w / 5) * (l.name === 'Plank' ? 5 : 1) : -Math.floor(roll() * 1.6);
        return Array.from({ length: l.sets }, (_, k) => ({ exercise: l.name, setIndex: k, weightLb: weight, reps: l.reps + more, effort: roll() < 0.2 ? ('easy' as const) : roll() < 0.75 ? ('right' as const) : ('hard' as const) }));
      });
      const warm: CardioEntry[] = i === 1 ? [{ machine: 'treadmill', durationSec: 60 * (12 + Math.floor(w / 8)), distance: Math.round((0.6 + w * 0.006) * 100) / 100, inclinePct: 2 + Math.floor(w / 9), avgHeartRate: 128 + Math.floor(roll() * 10) }] : [];
      add(day(w, i * 2, 17), d.title, sets, warm, { planDayId: `day-${i}` });
    });
    if (!away && roll() < 0.75) add(day(w, 5, 9), 'Family walk', [], [{ machine: 'other', name: 'Family walk', durationSec: 60 * Math.round(30 + roll() * 25), distance: Math.round((1.4 + roll()) * 10) / 10 }], { extra: true });
    if (w > weeks - 24 && !away && roll() < 0.8) {
      const miles = Math.round((1.5 + (w - (weeks - 24)) * 0.07 + roll() * 0.4) * 100) / 100;
      const pace = 760 - (w - (weeks - 24)) * 5 + roll() * 25;
      add(day(w, 1, 6), 'Run', [], [{ machine: 'outdoor', durationSec: Math.round(miles * pace), distance: miles, avgHeartRate: 150 + Math.floor(roll() * 10), run: { kind: 'free', source: 'manual' } }], { extra: true });
    }
    if (w % 3 === 0 && !away) add(day(w, 3, 18), 'Rower', [], [{ machine: 'rower', durationSec: 900 + w * 6, distance: 2600 + w * 22 }], { extra: true });
  }

  const entries: BioEntry[] = [];
  const sleep: SleepEntry[] = [];
  const total = weeks * 7;
  for (let i = total; i >= 0; i--) {
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i, 7, 5);
    if (at.getTime() > now.getTime()) continue;
    const done = 1 - i / total;
    if (roll() < 0.45 || i === 0) {
      const read = (metric: string, value: number) => entries.push({ id: `${metric}${i}`, metric, value: Math.round(value * 10) / 10, at: at.toISOString() });
      read('weight', 191 - done * 9 + Math.sin(i / 9) * 0.8 + roll() * 1.2);
      if (i < 60) {
        read('bodyFat', 24 - done * 2 + roll() * 0.6);
        read('muscleMass', 135 + done * 2 + roll() * 0.8);
      }
    }
    if (i > 0 && i < 150 && roll() < 0.88) {
      const evening = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i, 22, 20 + Math.round(roll() * 75));
      const wake = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1, 6, 5 + Math.round(roll() * 50));
      sleep.push({ night: dateKey(evening), bedtime: evening.getTime(), wakeTime: wake.getTime(), minutes: Math.round((wake.getTime() - evening.getTime()) / 60_000), source: 'phone', rested: roll() < 0.6 ? 3 + Math.round(roll() * 2) : null });
    }
  }
  entries.push({ id: 'bp', metric: 'bloodPressure', value: 122, value2: 78, at: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 9, 8).toISOString() });
  return { sessions, body: { v: 1, entries, custom: [] }, sleep };
}
