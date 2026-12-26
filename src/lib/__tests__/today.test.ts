import { describe, expect, it, jest } from '@jest/globals';

import { firstDayGuide, STOP_LINE, warmUpLine } from '../first-day';
import { weekParts } from '../run-plan';
import { backAfterBreak, comebackWords, dayDone, leadingDay, todayCards, type TodayCard, whyLine } from '../today';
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

/** The cards in a few letters: "missed:day-0 rest day:day-2 (early)". */
function short(c: TodayCard): string {
  if (c.kind === 'comeback') return `comeback:${c.day.id}${c.freshWeek ? ' (fresh week)' : ''}`;
  if (c.kind === 'missed') return `missed:${c.day.id}${c.compact ? ' (small)' : ''}`;
  if (c.kind === 'day') return `${c.nextWeek ? 'next-week' : c.early ? 'next' : 'day'}:${c.day.id}${c.startAbove ? ' (start above)' : ''}`;
  if (c.kind === 'rest') return `rest${c.did ? ` (did ${c.did.id})` : ''}`;
  return c.kind;
}
const cards = (now: Date, sessions = lastWeek, p = plan(), extra = {}) => todayCards({ plan: p, sessions, now, ...extra }).cards.map(short);

describe('the cards on Today', () => {
  it('a training day is just the workout, and a rest day says what is next', () => {
    expect(cards(on(MON))).toEqual(['day:day-0']);
    expect(cards(on(TUE), [...lastWeek, did(on(MON), 'day-0')])).toEqual(['rest', 'next:day-2']);
    expect(cards(on(MON), [], plan([]))).toEqual(['empty']);
  });

  it('a missed workout leads on a rest day and sits under today’s own on a training day', () => {
    expect(cards(on(TUE))).toEqual(['missed:day-0', 'next:day-2']);
    expect(cards(on(WED))).toEqual(['day:day-2', 'missed:day-0 (small)']);
    expect(cards(on(TUE), lastWeek, plan(), { skipped: { week: WEEK, days: ['day-0'] } })).toEqual(['rest', 'next:day-2']);
  });

  it('doing the missed one today counts as done on Today and on Plan, and nothing older takes its place', () => {
    const sessions = [...lastWeek, did(on(TUE), 'day-0')];
    expect(cards(on(TUE, 20), sessions)).toEqual(['rest (did day-0)', 'next:day-2']);
    expect(dayDone(plan().days[0], sessions, on(TUE, 20), plan())).toBe(true);
    expect(weekParts(plan(), sessions, on(TUE, 20))).toMatchObject({ done: 1, total: 3 });
    // Monday and Wednesday both missed, Wednesday's done on Thursday: Monday is not brought up the same day.
    expect(cards(on(THU, 20), [...lastWeek, did(on(THU), 'day-2')])).toEqual(['rest (did day-2)', 'next:day-4']);
    // On a training day today's own is still there to do.
    expect(cards(on(WED, 20), [...lastWeek, did(on(WED), 'day-0')])).toEqual(['day:day-2']);
  });

  it('next up is the next one still to do, and next week’s first day is not marked with this week’s work', () => {
    // Wednesday's was done early, on Tuesday, after Monday's.
    const early = [...lastWeek, did(on(MON), 'day-0'), did(on(TUE), 'day-2')];
    expect(cards(on(TUE, 20), early)).toEqual(['rest (did day-2)', 'next:day-4']);
    const all = [...lastWeek, did(on(MON), 'day-0'), did(on(WED), 'day-2'), did(on(FRI), 'day-4')];
    expect(cards(on(SUN), all)).toEqual(['rest', 'next-week:day-0']);
  });

  it('never shows the same workout twice at the end of the week', () => {
    // One lifting day, missed, and it is also the next day up.
    expect(cards(on(SUN), lastWeek, plan([lifts(MON)]))).toEqual(['missed:day-0']);
    expect(cards(on(SAT), lastWeek)).toEqual(['missed:day-4', 'next-week:day-0']);
  });

  it('on the first day shows the guide and nothing about missed workouts', () => {
    const fresh = plan(undefined, { weekStart: WEEK, startedOn: on(THU, 8).toISOString() });
    expect(cards(on(THU), [], fresh)).toEqual(['firstDay', 'rest', 'next:day-4']);
    expect(cards(on(FRI), [], fresh)).toEqual(['firstDay', 'day:day-4']);
    expect(cards(on(SAT), [], fresh)).toEqual(['missed:day-4', 'firstDay', 'next-week:day-0']);
    // Gone after the first finished workout of any kind.
    expect(cards(on(SAT), [did(on(FRI), 'day-4')], fresh)).toEqual(['rest', 'next-week:day-0']);
  });

  it('a break of ten days or more gets the comeback card, and never a missed one', () => {
    const last = did(on(THU - 14), 'day-0');
    expect(cards(on(SAT - 7), [last])).not.toContain('comeback:day-4');
    expect(cards(on(MON), [last])).toEqual(['comeback:day-0 (fresh week)', 'day:day-0 (start above)']);
    expect(cards(on(WED), [last])).toEqual(['comeback:day-2', 'day:day-2 (start above)']);
    expect(cards(on(TUE), [last])).toEqual(['comeback:day-2', 'next:day-2 (start above)']);
    // Back on Wednesday. Thursday has nothing to say about Monday.
    expect(cards(on(THU), [last, did(on(WED), 'day-2')])).toEqual(['rest', 'next:day-4']);
  });

  it('offers cardio on days with nothing planned, and leaves it to Plan on the others', () => {
    const cardio = (now: Date, p = plan()) => todayCards({ plan: p, sessions: lastWeek, now }).logCardio;
    expect([MON, TUE, WED, THU, FRI, SAT, SUN].map((d) => cardio(on(d)))).toEqual([false, true, false, true, false, true, true]);
    expect(cardio(on(TUE), plan([lifts(MON), runOnly(TUE)]))).toBe(false);
  });
});

describe('a runner’s week', () => {
  const p = plan([lifts(MON), runOnly(TUE), lifts(WED, { cardio: [aRun] }), runOnly(SAT)]);
  const ran = (when: Date, id: string) => did(when, id, [{ machine: 'outdoor', durationSec: 1800, run: { kind: 'easy', source: 'timer', effort: 'right', plannedMinutes: 30 } }]);

  it('keeps run days as they were, with a missed lifting day as a small card under them', () => {
    expect(cards(on(TUE), lastWeek, p)).toEqual(['day:day-1', 'missed:day-0 (small)']);
    // A run that wasn't done is never called missed here.
    expect(cards(on(WED), [...lastWeek, did(on(MON), 'day-0')], p)).toEqual(['day:day-2']);
  });

  it('ticks a day with both once both are done, and next up skips a run already done', () => {
    const wed = p.days[2];
    const lifted = [...lastWeek, did(on(WED), 'day-2')];
    expect(dayDone(wed, lifted, on(WED, 20), p)).toBe(false);
    const week = [...lifted, ran(on(TUE), 'day-1'), ran(on(WED), 'day-2'), ran(on(SAT), 'day-5')];
    expect(dayDone(wed, week, on(SUN), p)).toBe(true);
    expect(cards(on(SUN), [...week, did(on(MON), 'day-0')], p)).toEqual(['rest', 'next-week:day-0']);
  });

  it('counts a run as training, so a runner who runs is not welcomed back', () => {
    expect(cards(on(MON), [did(on(MON - 30), 'day-0'), ran(on(MON - 2), 'day-5')], p)).toEqual(['day:day-0']);
    expect(cards(on(TUE), [ran(on(TUE - 20), 'day-1')], p)).toEqual(['comeback:day-1', 'day:day-1 (start above)']);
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

describe('a start button outside the cards', () => {
  it('opens the workout the screen leads with', () => {
    const lead = (now: Date, sessions: WorkoutSession[]) => leadingDay(todayCards({ plan: plan(), sessions, now }))?.id;
    expect(lead(on(TUE), lastWeek)).toBe('day-0');
    expect(lead(on(WED), lastWeek)).toBe('day-2');
    expect(leadingDay({ cards: [{ kind: 'empty' }], logCardio: true })).toBeNull();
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
