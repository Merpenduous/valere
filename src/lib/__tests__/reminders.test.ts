import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import type { SkippedDays } from '../missed';
import {
  backupChoices,
  loadReminderLog,
  loadReminders,
  type LoggedReminder,
  NO_LOG,
  NO_REMINDERS,
  planReminders,
  type Reminder,
  type ReminderLog,
  type ReminderSettings,
  remindersKey,
  remindersPaused,
  saveReminderLog,
  saveReminders,
  settleLog,
  shiftTime,
  timeLabel,
  whenLabel,
} from '../reminders';
import type { PlanDay, WeeklyPlan, WorkoutSession } from '../types';

jest.mock('../local-storage', () => ({}));

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
});

// Monday, November 23, 2026. Every date is made from the clock on the wall, so
// the suite reads the same in any time zone:
//   TZ=America/Chicago npx jest reminders && TZ=Pacific/Auckland npx jest reminders
const on = (day: number, hour = 9, minute = 0) => new Date(2026, 10, 23 + day, hour, minute);
const [MON, TUE, WED, THU, FRI, SAT, SUN] = [0, 1, 2, 3, 4, 5, 6];

const lifts = (dow: number, extra: Partial<PlanDay> = {}): PlanDay => ({
  id: `day-${dow}`,
  dayOfWeek: dow,
  title: `Full body ${dow % 4 === 0 ? 'A' : 'B'}`,
  exercises: [{ name: 'Goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' }],
  ...extra,
});
const aRun = (kind: 'easy' | 'race' = 'easy') => ({
  machine: 'outdoor' as const,
  name: 'Run',
  minutes: 30,
  cue: '',
  run: { kind, blocks: [{ reps: 1, steps: [{ kind: 'run' as const, seconds: 1800 }] }], week: 1, of: 8 },
});
const runOnly = (dow: number, kind: 'easy' | 'race' = 'easy'): PlanDay => ({ id: `day-${dow}`, dayOfWeek: dow, title: kind === 'race' ? 'Race day' : 'Easy run 20 min', exercises: [], cardio: [aRun(kind)] });
const planOf = (days: PlanDay[]): WeeklyPlan => ({ weekStart: '2026-10-05', startedOn: new Date(2026, 9, 5, 12).toISOString(), rationale: '', source: 'rules', days });
const threeDays = planOf([lifts(MON), lifts(WED), lifts(FRI)]);
const twoDays = planOf([lifts(MON), lifts(THU)]);

let n = 0;
function did(when: Date, dayId: string | null = null, extra: Partial<WorkoutSession> = {}): WorkoutSession {
  const at = when.toISOString();
  return { id: `s${n++}`, userId: 'u', loggedBy: 'u', planDayId: dayId, title: 'W', startedAt: at, finishedAt: at, sets: [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 20, reps: 10 }], ...extra };
}
const settings = (extra: Partial<ReminderSettings> = {}): ReminderSettings => ({ ...NO_REMINDERS, on: true, since: on(MON - 3).toISOString(), ...extra });
const shown = (when: Date, kind: LoggedReminder['kind'] = 'main'): LoggedReminder => ({
  at: when.toISOString(),
  date: `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`,
  kind,
});
const logOf = (...fired: LoggedReminder[]): ReminderLog => ({ fired, scheduled: [], count: fired.length });

type Extra = { plan?: WeeklyPlan; sessions?: WorkoutSession[]; blackoutDays?: number[]; skipped?: SkippedDays; settings?: Partial<ReminderSettings>; log?: ReminderLog };
const list = (now: Date, x: Extra = {}): Reminder[] =>
  planReminders({
    plan: x.plan ?? threeDays,
    sessions: x.sessions ?? [did(on(FRI - 7), 'day-4')],
    answers: x.blackoutDays ? { blackoutDays: x.blackoutDays } : null,
    skipped: x.skipped,
    settings: settings(x.settings),
    log: x.log ?? NO_LOG,
    now,
    locale: 'en-US',
  });
/** "main 11-23 18:00", by the clock on the wall. */
const brief = (r: Reminder) => `${r.kind} ${r.date.slice(5)} ${String(r.at.getHours()).padStart(2, '0')}:${String(r.at.getMinutes()).padStart(2, '0')}`;
const briefs = (now: Date, x?: Extra) => list(now, x).map(brief);

describe('which days', () => {
  it('sets the next training days at 6 PM, three at most', () => {
    expect(briefs(on(MON))).toEqual(['main 11-23 18:00', 'main 11-25 18:00', 'main 11-27 18:00']);
  });
  it('is off until turned on, and has nothing to say without a plan', () => {
    expect(list(on(MON), { settings: { on: false } })).toEqual([]);
    expect(list(on(MON), { plan: planOf([]) })).toEqual([]);
  });
  it('leaves out a time that has gone by today', () => {
    expect(briefs(on(MON, 18, 0))[0]).toBe('main 11-25 18:00');
    expect(briefs(on(MON, 17, 59))[0]).toBe('main 11-23 18:00');
  });
  it('is quiet on a day already trained, whatever was done', () => {
    expect(briefs(on(MON), { sessions: [did(on(MON, 7), 'day-0')] })[0]).toBe('main 11-25 18:00');
    const walk = did(on(MON, 7), null, { sets: [], cardio: [{ machine: 'outdoor', durationSec: 1200 }] });
    expect(briefs(on(MON), { sessions: [walk] })[0]).toBe('main 11-25 18:00');
  });
  it('does not count a workout that was never finished', () => {
    expect(briefs(on(MON), { sessions: [did(on(FRI - 7)), did(on(MON, 7), 'day-0', { finishedAt: null })] })[0]).toBe('main 11-23 18:00');
  });
  it('is quiet about a workout done early', () => {
    expect(briefs(on(TUE, 20), { sessions: [did(on(TUE, 8), 'day-2')] })[0]).toBe('main 11-27 18:00');
  });
  it('is quiet on a skipped day this week, and back the week after', () => {
    expect(briefs(on(MON), { skipped: { week: '2026-11-23', days: ['day-0'] }, plan: planOf([lifts(MON)]), sessions: [did(on(SAT - 7))] })).toEqual(['main 11-30 18:00']);
    expect(briefs(on(MON), { skipped: { week: '2026-11-16', days: ['day-0'] } })[0]).toBe('main 11-23 18:00');
  });
  it('is quiet on blacked-out days', () => {
    expect(briefs(on(MON), { blackoutDays: [MON, WED], sessions: [did(on(MON, 6))] })).toEqual(['main 11-27 18:00']);
  });
  it('never sets two for one date, even when the time is moved after one was shown', () => {
    const log = logOf(shown(on(MON, 18)));
    expect(briefs(on(MON, 18, 30), { log, settings: { time: 20 * 60 } })[0]).toBe('main 11-25 20:00');
    const all = list(on(MON), { settings: { backup: { 0: 1, 2: 3 } } });
    expect(new Set(all.map((r) => r.date)).size).toBe(all.length);
  });
  it('looks 14 days ahead and no further', () => {
    const plan = planOf([lifts(MON)]);
    expect(briefs(on(MON, 20), { plan, sessions: [did(on(MON, 7), 'day-0')] })).toEqual(['main 11-30 18:00']);
    // The 14th day is Sunday, December 6. The Monday after comes into view a day later.
    expect(briefs(on(TUE), { plan, sessions: [did(on(TUE, 7))] })).toEqual(['main 11-30 18:00', 'note 12-07 09:00']);
  });
  it('gives the same list every time it is asked', () => {
    expect(list(on(MON))).toEqual(list(on(MON)));
  });
});

describe('runners', () => {
  const plan = planOf([lifts(MON), runOnly(TUE), lifts(THU, { cardio: [aRun()] })]);
  it('are reminded of run days too, by this week’s run', () => {
    const all = list(on(MON), { plan });
    expect(all.map(brief)).toEqual(['main 11-23 18:00', 'main 11-24 18:00', 'main 11-26 18:00']);
    expect(all[1].body).toContain('Easy run 20 min');
  });
  it('do not hear next week’s run named, since it is not settled yet', () => {
    const next = list(on(FRI), { plan: planOf([runOnly(TUE)]), sessions: [did(on(FRI, 6))] });
    expect(brief(next[0])).toBe('main 12-01 18:00');
    expect(next[0].title + next[0].body).toContain('Your run');
    expect(next[0].body).not.toContain('20 min');
  });
  it('are not sent to the same race twice', () => {
    expect(list(on(SUN, 20), { plan: planOf([runOnly(SUN, 'race')]), sessions: [did(on(SUN, 8))] })).toEqual([]);
  });
  it('hear about the run when only the lifts are done', () => {
    const all = list(on(THU), { plan, sessions: [did(on(WED), 'day-3')] });
    expect(all[0].date).toBe('2026-11-26');
    expect(all[0].body).toContain('Your run');
  });
  it('are never told that a short run counts, since it does not tick the run off', () => {
    for (let count = 0; count < 6; count++) {
      const [r] = list(on(TUE), { plan: planOf([runOnly(TUE)]), log: { ...NO_LOG, count } });
      expect(r.body).not.toMatch(/count/i);
      expect(r.body).toMatch(/short/i);
    }
  });
});

describe('the backup day', () => {
  const backup = { backup: { 0: TUE, 2: THU } };
  it('is set after its main day, in case that one is missed', () => {
    expect(briefs(on(MON), { settings: backup })).toEqual(['main 11-23 18:00', 'backup 11-24 18:00', 'main 11-25 18:00']);
  });
  it('goes once the main day is done', () => {
    expect(briefs(on(MON, 20), { settings: backup, sessions: [did(on(MON, 19), 'day-0')] })).toEqual(['main 11-25 18:00', 'backup 11-26 18:00', 'main 11-27 18:00']);
  });
  it('stays when the main day was missed', () => {
    const r = list(on(TUE), { settings: backup, log: logOf(shown(on(MON, 18))) });
    expect(r.map(brief)).toEqual(['backup 11-24 18:00', 'main 11-25 18:00']);
    expect(r[0].dayId).toBe('day-0');
  });
  it('goes when the missed day is skipped, or was done with a friend', () => {
    expect(briefs(on(TUE), { settings: backup, skipped: { week: '2026-11-23', days: ['day-0'] } })[0]).toBe('main 11-25 18:00');
    expect(briefs(on(TUE), { settings: backup, sessions: [did(on(MON, 12), null)] })[0]).toBe('main 11-25 18:00');
  });
  it('never lands on a blacked-out day or a day with its own workout', () => {
    expect(briefs(on(TUE), { settings: backup, blackoutDays: [TUE] })[0]).toBe('main 11-25 18:00');
    const r = list(on(TUE), { settings: { backup: { 0: WED } } });
    expect(r[0].kind).toBe('main');
    expect(r[0].dayId).toBe('day-2');
  });
  it('says nothing about days before the plan began', () => {
    const plan = { ...threeDays, startedOn: on(TUE, 8).toISOString() };
    expect(briefs(on(TUE), { plan, settings: backup })[0]).toBe('main 11-25 18:00');
  });
  it('takes the later day when two share one backup', () => {
    const r = list(on(THU), { settings: { backup: { 0: THU, 2: THU } }, sessions: [did(on(FRI - 7), 'day-4')] });
    expect(r[0].kind).toBe('backup');
    expect(r[0].dayId).toBe('day-2');
  });
  it('can be any later free day of the same week', () => {
    expect(backupChoices(threeDays, null, MON)).toEqual([TUE, THU, SAT, SUN]);
    expect(backupChoices(threeDays, { blackoutDays: [SAT] }, FRI)).toEqual([SUN]);
    expect(backupChoices(planOf([lifts(SUN)]), null, SUN)).toEqual([]);
    expect(backupChoices(planOf([lifts(MON), runOnly(TUE)]), null, MON)).not.toContain(TUE);
  });
});

describe('going quiet', () => {
  const mon = shown(on(MON, 18));
  const wed = shown(on(WED, 18));
  const fri = shown(on(FRI, 18));
  it('sets fewer the more were ignored', () => {
    expect(list(on(TUE), { log: logOf(mon) })).toHaveLength(2);
    expect(list(on(THU), { log: logOf(mon, wed) })).toHaveLength(1);
  });
  it('stops after three in a row, and says so only then', () => {
    const log = logOf(mon, wed, fri);
    const sessions = [did(on(FRI - 7), 'day-4')];
    // Friday is not over yet, so the third is not ignored yet. Nothing more is set in the meantime.
    expect(list(on(FRI, 20), { log, sessions })).toEqual([]);
    expect(remindersPaused(settings(), log, sessions, on(FRI, 20))).toBe(false);
    expect(list(on(SAT), { log, sessions })).toEqual([]);
    expect(remindersPaused(settings(), log, sessions, on(SAT))).toBe(true);
    expect(remindersPaused(settings({ on: false }), log, sessions, on(SAT))).toBe(false);
  });
  it('starts the count again after a workout on a reminder’s day', () => {
    const log = logOf(mon, wed);
    expect(list(on(WED, 20), { log, sessions: [did(on(WED, 19), 'day-2')] })).toHaveLength(3);
  });
  it('counts a late workout by the day it was started', () => {
    const late = did(on(FRI, 23, 40), 'day-4', { finishedAt: on(SAT, 0, 20).toISOString() });
    expect(remindersPaused(settings(), logOf(mon, wed, fri), [late], on(SAT))).toBe(false);
  });
  it('starts fresh when turned back on', () => {
    const log = logOf(mon, wed, fri);
    const back = { since: on(SAT, 10).toISOString() };
    expect(remindersPaused(settings(back), log, [], on(SAT, 11))).toBe(false);
    expect(briefs(on(SAT, 11), { log, settings: back })).toEqual(['main 11-30 18:00', 'main 12-02 18:00', 'main 12-04 18:00']);
  });
  it('counts reminders whose time came while the app was closed', () => {
    const log: ReminderLog = { fired: [], scheduled: [mon, wed, fri], count: 0 };
    expect(settleLog(log, on(THU))).toEqual({ fired: [mon, wed], scheduled: [fri], count: 2 });
    expect(settleLog(log, on(MON))).toBe(log);
    expect(remindersPaused(settings(), log, [], on(SAT))).toBe(true);
  });
  it('left alone for good, a phone shows three and then nothing', () => {
    let log: ReminderLog = NO_LOG;
    for (let day = 0; day < 60; day++) {
      const now = on(day, 12);
      log = settleLog(log, now);
      log = { ...log, scheduled: list(now, { log }).map((r) => ({ at: r.at.toISOString(), date: r.date, kind: r.kind })) };
    }
    expect(log.count).toBe(3);
  });
});

describe('a break of ten days or more', () => {
  const thursday = [did(on(THU - 7), 'day-3')];
  it('gets one note, the first Monday morning after, and then nothing', () => {
    // Last trained Thursday the 19th: ten days is Sunday the 29th.
    expect(briefs(on(MON), { plan: twoDays, sessions: thursday })).toEqual(['main 11-23 18:00', 'main 11-26 18:00', 'note 11-30 09:00']);
    const log = logOf(shown(on(MON + 7, 9), 'note'));
    expect(briefs(on(MON + 7, 10), { plan: twoDays, sessions: thursday, log })).toEqual([]);
    expect(briefs(on(WED + 7), { plan: twoDays, sessions: thursday })).toEqual([]);
    expect(briefs(on(SAT + 7), { plan: twoDays, sessions: thursday })).toEqual([]);
  });
  it('keeps to three in a row: no note for someone who already ignored three', () => {
    const log = logOf(shown(on(MON, 18)), shown(on(WED, 18)), shown(on(FRI, 18)));
    expect(list(on(SUN), { log })).toEqual([]);
  });
  it('is not sent on a blacked-out or skipped Monday', () => {
    expect(briefs(on(FRI), { plan: twoDays, sessions: thursday, blackoutDays: [MON] })).toEqual([]);
    expect(briefs(on(MON + 7, 7), { plan: twoDays, sessions: thursday, skipped: { week: '2026-11-30', days: ['day-0'] } })).toEqual([]);
  });
  it('uses their own time when that is in the morning', () => {
    const at = (time: number) => briefs(on(SUN), { plan: twoDays, sessions: thursday, settings: { time } });
    expect(at(6 * 60 + 30)).toEqual(['note 11-30 06:30']);
    expect(at(5 * 60)).toEqual(['note 11-30 09:00']);
    expect(at(22 * 60)).toEqual(['note 11-30 09:00']);
  });
  it('counts from turning reminders on, for someone who is just starting or just back', () => {
    expect(briefs(on(MON), { sessions: [], settings: { since: on(MON, 8).toISOString() } })).toHaveLength(3);
    expect(briefs(on(MON), { sessions: [did(on(-60))], settings: { since: on(MON, 8).toISOString() } })[0]).toBe('main 11-23 18:00');
  });
  it('ends with the next workout', () => {
    expect(briefs(on(WED + 7, 12), { plan: twoDays, sessions: [...thursday, did(on(WED + 7, 8))] })[0]).toBe('main 12-03 18:00');
  });
});

describe('times', () => {
  it('uses one time, or a day’s own', () => {
    expect(briefs(on(MON), { settings: { time: 7 * 60 + 15 } }).slice(0, 1)).toEqual(['main 11-25 07:15']);
    const own = { sameTime: false, time: 17 * 60, own: { 0: 12 * 60, 4: 6 * 60 } };
    expect(briefs(on(MON), { settings: own })).toEqual(['main 11-23 12:00', 'main 11-25 17:00', 'main 11-27 06:00']);
    // The days' own times wait there while one time is used for all.
    expect(briefs(on(MON), { settings: { ...own, sameTime: true } })[0]).toBe('main 11-23 17:00');
  });
  it('goes in the quiet hours only at a time they picked for that day', () => {
    expect(briefs(on(MON), { settings: { time: 22 * 60 } })[0]).toBe('main 11-23 22:00');
    expect(briefs(on(MON), { settings: { time: 5 * 60 } })[0]).toBe('main 11-25 05:00');
    const late = { sameTime: false, own: { 0: 21 * 60 }, backup: { 0: TUE } };
    expect(briefs(on(MON), { settings: late }).slice(0, 2)).toEqual(['main 11-23 21:00', 'backup 11-24 20:45']);
    const early = { sameTime: false, own: { 0: 5 * 60 }, backup: { 0: TUE } };
    expect(briefs(on(MON, 6), { settings: early })[0]).toBe('backup 11-24 06:00');
    // One time for every day was picked for the backup day as well.
    expect(briefs(on(MON), { settings: { time: 22 * 60, backup: { 0: TUE } } })[1]).toBe('backup 11-24 22:00');
  });
  it('is written the way the phone writes times', () => {
    expect(timeLabel(18 * 60, 'en-US')).toBe('6 PM');
    expect(timeLabel(6 * 60 + 15, 'en-US')).toBe('6:15 AM');
    expect(timeLabel(0, 'en-US')).toBe('12 AM');
    expect(timeLabel(18 * 60, 'de-DE')).toBe('18:00');
  });
  it('goes round midnight', () => {
    expect(shiftTime(23 * 60 + 15, 60)).toBe(15);
    expect(shiftTime(30, -60)).toBe(23 * 60 + 30);
  });
  it('says when the next one is', () => {
    expect(whenLabel(on(MON, 18), on(MON), 'en-US')).toBe('Today at 6 PM');
    expect(whenLabel(on(TUE, 18), on(MON, 23), 'en-US')).toBe('Tomorrow at 6 PM');
    expect(whenLabel(on(FRI, 18), on(MON), 'en-US')).toBe('Friday at 6 PM');
    expect(whenLabel(on(FRI + 7, 18), on(MON), 'en-US')).toBe('Friday, Dec 4, at 6 PM');
  });
});

describe('when the clocks change', () => {
  // United States (Mar 8 and Nov 1, 2026) and New Zealand (Apr 5 and Sep 27, 2026).
  const changes: [string, Date][] = [
    ['March', new Date(2026, 2, 5, 9)],
    ['April', new Date(2026, 3, 2, 9)],
    ['September', new Date(2026, 8, 24, 9)],
    ['November', new Date(2026, 9, 29, 9)],
  ];
  it.each(changes)('in %s, each reminder stays at its time and on its day', (_, start) => {
    const everyDay = planOf([0, 1, 2, 3, 4, 5, 6].map((d) => lifts(d)));
    const seen: string[] = [];
    // Trains every morning, so the list always starts tomorrow.
    for (let i = 0; i < 8; i++) {
      const now = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 9);
      const [first] = list(now, { plan: everyDay, sessions: [did(new Date(now.getTime() - 3_600_000))], settings: { since: null } });
      const tomorrow = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i + 1, 18);
      expect(first.at.getTime()).toBe(tomorrow.getTime());
      seen.push(first.date);
    }
    expect(new Set(seen).size).toBe(8);
  });
});

describe('the words', () => {
  const all = Array.from({ length: 12 }, (_, count) => [
    ...list(on(MON), { log: { ...NO_LOG, count }, settings: { backup: { 0: TUE } } }),
    ...list(on(SUN), { log: { ...NO_LOG, count }, plan: twoDays, sessions: [did(on(THU - 7))] }),
  ]).flat();
  it('take turns, so the same line never comes twice running', () => {
    const [a, b, c] = list(on(MON));
    expect(new Set([a.body, b.body, c.body]).size).toBe(3);
    // The turn moves on with what was shown, so setting the list again doesn't change the next line.
    expect(list(on(TUE), { log: logOf(shown(on(MON, 18))) })[0].body).toBe(b.body);
  });
  it('name the workout and say a short one counts', () => {
    expect(list(on(MON))[0].body).toBe('Full body A is on for 6 PM. Only 15 minutes? That counts too.');
    for (const r of all.filter((x) => x.kind !== 'note')) {
      expect(r.body).toMatch(/Full body [AB]/);
      expect(r.body).toMatch(/count/);
    }
  });
  it('never scold, count days away or use emoji or long dashes', () => {
    for (const r of all) {
      expect(`${r.title} ${r.body}`).not.toMatch(/miss|streak|fail|lazy|don’t|lose|behind|days? (since|away)|again|!|—|\p{Extended_Pictographic}/iu);
      expect(r.title.length).toBeLessThan(40);
      expect(r.body.length).toBeLessThan(140);
    }
  });
  it('do without a workout name that is far too long or empty', () => {
    const body = (title: string) => list(on(MON), { plan: planOf([lifts(MON, { title })]) })[0].body;
    expect(body('x'.repeat(80))).toContain('Your workout');
    expect(body('  ')).toContain('Your workout');
  });
});

describe('on this device', () => {
  it('keeps the choices for each person', () => {
    const mine = settings({ time: 450, sameTime: false, own: { 2: 600 }, backup: { 0: 1 }, nudges: true });
    expect(saveReminders('u', mine)).toBe(true);
    expect(loadReminders('u')).toEqual(mine);
    expect(loadReminders('someone-else')).toEqual(NO_REMINDERS);
    expect([...store.keys()]).toEqual(['valere.reminders.u']);
  });
  it('reads anything odd as if it wasn’t there', () => {
    store.set(remindersKey('u'), '{oops');
    expect(loadReminders('u')).toEqual(NO_REMINDERS);
    store.set(remindersKey('u'), JSON.stringify({ on: 'yes', since: 'soon', time: 5000, own: { 9: 60, 1: 'x', 2: 90 }, backup: { 3: 1, 4: 6 } }));
    expect(loadReminders('u')).toEqual({ ...NO_REMINDERS, own: { 2: 90 }, backup: { 4: 6 } });
    store.set('valere.reminderLog.u', JSON.stringify({ fired: [null, { at: 'x' }, shown(on(MON))], scheduled: 4, count: -2 }));
    expect(loadReminderLog('u')).toEqual({ fired: [shown(on(MON))], scheduled: [], count: 0 });
  });
  it('gets by when the phone can’t save', () => {
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => {
        throw new Error('no');
      },
      setItem: () => {
        throw new Error('no');
      },
    };
    expect(saveReminders('u', settings())).toBe(false);
    expect(loadReminders('u')).toEqual(NO_REMINDERS);
    expect(() => saveReminderLog('u', NO_LOG)).not.toThrow();
  });
});
