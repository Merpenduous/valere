import { describe, expect, it, jest } from '@jest/globals';

import { firstDayGuide, STOP_LINE, warmUpLine } from '../first-day';
import { weekParts } from '../run-plan';
import { backAfterBreak, comebackWords, type DayPage, dayDone, nextFor, pageName, todayView, whyLine } from '../today';
import type { CardioEntry, PlanDay, WeeklyPlan, WorkoutSession } from '../types';

jest.mock('../local-storage', () => ({}));

const WEEK = '2026-11-23';
const on = (dow: number, hour = 9) => new Date(2026, 10, 23 + dow, hour, 0);
const [MON, TUE, WED, THU, FRI, SAT, SUN] = [0, 1, 2, 3, 4, 5, 6];

const lifts = (dow: number, extra: Partial<PlanDay> = {}): PlanDay => ({
  id: `day-${dow}`,
  dayOfWeek: dow,
  title: `Full body ${dow}`,
  exercises: [{ name: 'Goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' }],
  ...extra,
});
const aRun = { machine: 'outdoor' as const, name: 'Easy run', minutes: 30, cue: '', run: { kind: 'easy' as const, blocks: [{ reps: 1, steps: [{ kind: 'run' as const, seconds: 1800 }] }], week: 1, of: 8 } };
const runOnly = (dow: number): PlanDay => ({ id: `day-${dow}`, dayOfWeek: dow, title: 'Easy run', exercises: [], cardio: [aRun] });
const plan = (days: PlanDay[] = [lifts(MON), lifts(WED), lifts(FRI)], extra: Partial<WeeklyPlan> = {}): WeeklyPlan => ({
  weekStart: '2026-10-05',
  startedOn: new Date(2026, 9, 5, 12, 0).toISOString(),
  rationale: '',
  source: 'rules',
  days,
  ...extra,
});
let n = 0;
function did(when: Date, dayId: string | null, cardio?: CardioEntry[]): WorkoutSession {
  const at = when.toISOString();
  return { id: `s${n++}`, userId: 'u', loggedBy: 'u', planDayId: dayId, title: 'W', startedAt: at, finishedAt: at, sets: cardio ? [] : [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 20, reps: 10 }], cardio };
}
const lastWeek = [did(on(MON - 7), 'day-0'), did(on(WED - 7), 'day-2'), did(on(FRI - 7), 'day-4')];

type Extra = { skipped?: { week: string; days: string[] }; extras?: { date: string; dayId: string }[] };
const viewOf = (now: Date, sessions = lastWeek, p = plan(), extra: Extra = {}) => todayView({ plan: p, sessions, now, ...extra });
/** Today in a few letters: "day-2 | day-4, next-week day-0 | missed day-0". */
function short(now: Date, sessions = lastWeek, p = plan(), extra: Extra = {}): string {
  const v = viewOf(now, sessions, p, extra);
  const [today, ...later] = v.pages;
  const page = (x: DayPage) => `${x.nextWeek ? 'next-week ' : ''}${x.day?.id ?? 'nothing'}${x.extra ? ' (put here)' : ''}`;
  return [
    page(today),
    later.map(page).join(', '),
    ...(v.missed ? [`missed ${v.missed.id}`] : []),
    ...(v.did ? [`did ${v.did.id}`] : []),
    ...(v.comeback ? [v.comeback.freshWeek ? 'comeback, fresh week' : 'comeback'] : []),
    ...(v.firstDay ? ['first day'] : []),
  ].join(' | ');
}

describe('today and the pages after it', () => {
  it('a training day has its workout, a rest day has none, and a swipe goes to the next workout', () => {
    expect(short(on(MON))).toBe('day-0 | day-2, day-4');
    expect(short(on(TUE), [...lastWeek, did(on(MON), 'day-0')])).toBe('nothing | day-2, day-4, next-week day-0');
    expect(short(on(SUN), [...lastWeek, did(on(MON), 'day-0'), did(on(WED), 'day-2'), did(on(FRI), 'day-4')])).toBe('nothing | next-week day-0, next-week day-2, next-week day-4');
  });

  it('names each page by its date', () => {
    const v = viewOf(on(TUE));
    expect(v.pages.map((p) => [p.date, p.ahead])).toEqual([['2026-11-24', 0], ['2026-11-25', 1], ['2026-11-27', 3], ['2026-11-30', 6]]);
    expect(pageName(v.pages[0])).toBe('Today');
    expect(pageName(v.pages[1])).toBe('Tomorrow');
    expect(pageName(v.pages[2])).toMatch(/Friday.*27/);
  });

  it('with one workout on the plan, the next page is next week’s', () => {
    expect(short(on(MON), lastWeek, plan([lifts(MON)]))).toBe('day-0 | next-week day-0');
    expect(short(on(MON), lastWeek, plan([]))).toBe('nothing | ');
    expect(viewOf(on(MON), lastWeek, plan([])).empty).toBe(true);
  });

  it('leaves out a workout already done this week, but not next week’s', () => {
    // Wednesday's was done early, on Tuesday, after Monday's.
    const early = [...lastWeek, did(on(MON), 'day-0'), did(on(TUE), 'day-2')];
    expect(short(on(TUE, 20), early)).toBe('nothing | day-4, next-week day-0 | did day-2');
  });

  it('works across a clock change and the end of a year', () => {
    const spring = todayView({ plan: plan(), sessions: [], now: new Date(2027, 2, 13, 23, 30) });
    expect(spring.pages.map((p) => p.date)).toEqual(['2027-03-13', '2027-03-15', '2027-03-17', '2027-03-19']);
    const newYear = todayView({ plan: plan(), sessions: [], now: new Date(2026, 11, 31, 22, 0) });
    expect(newYear.pages.map((p) => p.date)).toEqual(['2026-12-31', '2027-01-01', '2027-01-04', '2027-01-06']);
  });
});

describe('a missed workout', () => {
  it('is offered on a rest day and on a training day, until it is skipped or done', () => {
    expect(short(on(TUE))).toBe('nothing | day-2, day-4, next-week day-0 | missed day-0');
    expect(short(on(WED))).toBe('day-2 | day-4, next-week day-0 | missed day-0');
    expect(short(on(TUE), lastWeek, plan(), { skipped: { week: WEEK, days: ['day-0'] } })).not.toContain('missed');
    const done = [...lastWeek, did(on(TUE), 'day-0')];
    expect(short(on(TUE, 20), done)).toBe('nothing | day-2, day-4, next-week day-0 | did day-0');
    expect(dayDone(plan().days[0], done, on(TUE, 20), plan())).toBe(true);
    expect(weekParts(plan(), done, on(TUE, 20))).toMatchObject({ done: 1, total: 3 });
  });

  it('nothing older takes its place on a day they trained', () => {
    expect(short(on(THU, 20), [...lastWeek, did(on(THU), 'day-2')])).not.toContain('missed');
    expect(short(on(WED, 20), [...lastWeek, did(on(WED), 'day-0')])).toBe('day-2 | day-4, next-week day-0 | did day-0');
  });

  it('is not brought up on the first day of a plan', () => {
    const fresh = plan(undefined, { weekStart: WEEK, startedOn: on(THU, 8).toISOString() });
    expect(short(on(THU), [], fresh)).toBe('nothing | day-4, next-week day-0, next-week day-2 | first day');
    expect(short(on(SAT), [], fresh)).toContain('missed day-4');
    expect(short(on(SAT), [did(on(FRI), 'day-4')], fresh)).not.toContain('first day');
  });
});

describe('a workout put on a day by hand', () => {
  const put = (dow: number, dayId: string): Extra => ({ extras: [{ date: `2026-11-${23 + dow}`, dayId }] });
  const mondayDone = [...lastWeek, did(on(MON), 'day-0')];

  it('fills a day with nothing on it, and is not shown again on its own day', () => {
    expect(short(on(MON), mondayDone, plan(), put(TUE, 'day-2'))).toBe('day-0 | day-2 (put here), day-4');
    expect(short(on(TUE), mondayDone, plan(), put(TUE, 'day-2'))).toBe('day-2 (put here) | day-4, next-week day-0');
  });

  it('next week’s copy of the same workout stays', () => {
    // Monday's, again on Saturday: the coming Monday still has it.
    const week = [...mondayDone, did(on(WED), 'day-2')];
    expect(short(on(FRI), week, plan(), put(SAT, 'day-0'))).toBe('day-4 | day-0 (put here), next-week day-0, next-week day-2');
  });

  it('a missed one put on a day is no longer called missed', () => {
    expect(short(on(TUE), lastWeek, plan(), put(TUE, 'day-0'))).toBe('day-0 (put here) | day-2, day-4, next-week day-0');
  });

  it('never pushes out the day’s own workout, and one that is no longer on the plan is ignored', () => {
    expect(short(on(WED), mondayDone, plan(), put(WED, 'day-4'))).toBe('day-2 | day-4, next-week day-0');
    expect(short(on(TUE), mondayDone, plan(), put(TUE, 'day-9'))).toBe('nothing | day-2, day-4, next-week day-0');
  });

  it('stays on its day once it is done', () => {
    const done = [...mondayDone, did(on(TUE), 'day-2')];
    expect(short(on(TUE, 20), done, plan(), put(TUE, 'day-2'))).toBe('day-2 (put here) | day-4, next-week day-0 | did day-2');
  });

  it('adds the next workout, then a missed one, then one already done', () => {
    const next = (now: Date, sessions: WorkoutSession[], date: string, p = plan()) => nextFor(viewOf(now, sessions, p), p, sessions, now, date)?.id ?? null;
    expect(next(on(THU), lastWeek, '2026-11-28')).toBe('day-4');
    expect(next(on(MON), mondayDone, '2026-11-24')).toBe('day-2');
    // Everything coming up is done: the one missed this week comes before those.
    expect(next(on(FRI), [...lastWeek, did(on(WED), 'day-2'), did(on(FRI), 'day-4')], '2026-11-28')).toBe('day-0');
    // Sunday asks about a new week, where nothing is done yet.
    expect(next(on(SAT), [...mondayDone, did(on(WED), 'day-2'), did(on(FRI), 'day-4')], '2026-11-30')).toBe('day-0');
    // Runs are placed by the running program.
    expect(next(on(THU), lastWeek, '2026-11-27', plan([lifts(MON), runOnly(SAT)]))).toBe('day-0');
    expect(next(on(THU), lastWeek, '2026-11-27', plan([runOnly(SAT)]))).toBe('day-5');
    expect(next(on(THU), [], '2026-11-27', plan([]))).toBeNull();
  });
});

describe('back after a long break', () => {
  it('gets a warm word, and nothing about missed days', () => {
    const last = did(on(THU - 14), 'day-0');
    expect(short(on(MON), [last])).toBe('day-0 | day-2, day-4 | comeback, fresh week');
    expect(short(on(TUE), [last])).toBe('nothing | day-2, day-4, next-week day-0 | comeback');
    expect(short(on(THU), [last, did(on(WED), 'day-2')])).toBe('nothing | day-4, next-week day-0, next-week day-2');
  });
});

describe('a runner’s week', () => {
  const p = plan([lifts(MON), runOnly(TUE), lifts(WED, { cardio: [aRun] }), runOnly(SAT)]);
  const ran = (when: Date, id: string) => did(when, id, [{ machine: 'outdoor', durationSec: 1800, run: { kind: 'easy', source: 'timer', effort: 'right', plannedMinutes: 30 } }]);

  it('has run days as they are, and a run that wasn’t done is never called missed', () => {
    expect(short(on(TUE), lastWeek, p)).toBe('day-1 | day-2, day-5, next-week day-0 | missed day-0');
    expect(short(on(WED), [...lastWeek, did(on(MON), 'day-0')], p)).toBe('day-2 | day-5, next-week day-0, next-week day-1');
  });

  it('ticks a day with both once both are done, and skips a run already done', () => {
    const wed = p.days[2];
    const lifted = [...lastWeek, did(on(WED), 'day-2')];
    expect(dayDone(wed, lifted, on(WED, 20), p)).toBe(false);
    const week = [...lifted, ran(on(TUE), 'day-1'), ran(on(WED), 'day-2'), ran(on(SAT), 'day-5')];
    expect(dayDone(wed, week, on(SUN), p)).toBe(true);
    expect(short(on(SUN), [...week, did(on(MON), 'day-0')], p)).toBe('nothing | next-week day-0, next-week day-1, next-week day-2, next-week day-5');
  });

  it('counts a run as training, so a runner who runs is not welcomed back', () => {
    expect(short(on(MON), [did(on(MON - 30), 'day-0'), ran(on(MON - 2), 'day-5')], p)).not.toContain('comeback');
    expect(short(on(TUE), [ran(on(TUE - 20), 'day-1')], p)).toContain('comeback');
  });
});

describe('back after a break', () => {
  it('counts calendar days since the last finished workout', () => {
    const ago = (days: number) => [did(new Date(2026, 10, 25 - days, 23, 0), 'day-0')];
    const now = new Date(2026, 10, 25, 6, 0);
    expect(backAfterBreak(ago(9), now)).toBe(false);
    expect(backAfterBreak(ago(10), now)).toBe(true);
    expect(backAfterBreak([...ago(30), ...ago(3)], now)).toBe(false);
    expect(backAfterBreak([], now)).toBe(false);
    expect(backAfterBreak([{ ...ago(30)[0], finishedAt: null }], now)).toBe(false);
    expect(backAfterBreak([{ ...ago(30)[0], startedAt: 'x' }], now)).toBe(false);
  });

  it('gives their own reason back, then the goals they picked, then nothing', () => {
    expect(whyLine({ goals: ['strength'], goalNote: ' carry my\nkids  upstairs ' })).toBe('When you started, you told Val: “carry my kids upstairs.” That is still a good reason.');
    expect(whyLine({ goals: ['strength', 'health'] })).toBe('You started this to get stronger and feel healthier. That is still a good reason.');
    expect(whyLine({ goals: [], goalNote: '  ' })).toBeNull();
    expect(whyLine(null)).toBeNull();
    expect(whyLine({ goals: ['juggling' as never] })).toBeNull();
    expect(whyLine({ goals: [], goalNote: 'x'.repeat(400) })!.length).toBeLessThan(230);
  });

  it('never counts the days away or scolds', () => {
    for (const fresh of [true, false]) {
      const { title, lines } = comebackWords(fresh, { goals: ['fat_loss'] }, true);
      expect(`${title} ${lines.join(' ')}`).not.toMatch(/\d|missed|behind|lost your|should|streak|—|!/);
    }
    expect(comebackWords(true, null, true).title).toBe('A fresh week');
    // A day that is only a run has no weights to talk about.
    expect(comebackWords(true, null, false).lines.join(' ')).not.toMatch(/weight|strength/i);
  });
});

describe('the first-day guide', () => {
  const squat = { name: 'Goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' };
  const words = (g: ReturnType<typeof firstDayGuide>) => g.map((s) => [s.title, ...s.points].join(' ')).join(' ');

  it('fits where they train', () => {
    const gym = words(firstDayGuide('gym', squat));
    expect(gym).toMatch(/pin/);
    expect(gym).toMatch(/How many sets do you have left/);
    const dumbbells = words(firstDayGuide('dumbbells', squat));
    expect(dumbbells).not.toMatch(/machine|treadmill|staff|the gym/i);
    expect(dumbbells).toMatch(/dumbbells/);
    const bodyweight = words(firstDayGuide('bodyweight', { ...squat, name: 'Chair squat', startWeightLb: null }));
    expect(bodyweight).not.toMatch(/machine|dumbbell|half the weight|the gym/i);
    expect(bodyweight).toMatch(/one slow, easy set of Chair squat/);
  });

  it('says what is normal, what means stop, and works with no plan', () => {
    for (const e of ['gym', 'dumbbells', 'bodyweight'] as const) {
      const text = words(firstDayGuide(e, null));
      expect(text).toContain(STOP_LINE);
      expect(text).toMatch(/Mild soreness/);
      expect(text).toMatch(/Shaky/);
      expect(text).not.toMatch(/—|!|undefined|null/);
    }
  });

  it('uses the same words for "stop" as the how-to guides', () => {
    // The whole line, so a change on one screen is made on the other too (it is written out in app/how-to.tsx).
    expect(STOP_LINE).toBe('Feeling worked is normal. Sharp pain, dizziness or chest pain means stop.');
  });

  it('gives each lifting day a one-line warm-up', () => {
    expect(warmUpLine(lifts(MON), 'gym')).toBe('Warm up first: 5 easy minutes of walking or biking, then one light set of Goblet squat.');
    expect(warmUpLine({ exercises: [{ ...squat, name: 'Plank', startWeightLb: null, timed: true }] }, 'bodyweight')).toBe(
      'Warm up first: 5 easy minutes of walking or marching in place, then one short, easy Plank.',
    );
    expect(warmUpLine(runOnly(TUE), 'gym')).toBeNull();
  });
});
