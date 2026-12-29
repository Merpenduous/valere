import { describe, expect, it } from '@jest/globals';

import {
  buildBackup,
  CSV_HEADER,
  detectFormat,
  ImportError,
  importId,
  newSessions,
  parseCsv,
  parseDate,
  parseImport,
  sessionsToCsv,
  withRestoredRunner,
} from '../data-transfer';
import { runnerPace } from '../run-program';
import type { OnboardingAnswers, PlanRun, Profile, RunDetail, RunnerProfile, WorkoutSession } from '../types';

const me = { userId: 'u1', unit: 'lb' as const };

const session: WorkoutSession = {
  id: 's1',
  userId: 'u1',
  loggedBy: 'mom',
  planDayId: 'd1',
  title: 'Full body A',
  startedAt: new Date(2026, 10, 20, 7, 30).toISOString(),
  finishedAt: new Date(2026, 10, 20, 8, 15).toISOString(),
  sets: [
    { exercise: 'Goblet squat', setIndex: 0, weightLb: 35, reps: 10, effort: 'right' },
    { exercise: 'Goblet squat', setIndex: 1, weightLb: 35, reps: 9, effort: 'hard' },
    { exercise: 'Plank', setIndex: 0, weightLb: null, reps: 30, effort: null },
  ],
  cardio: [{ machine: 'treadmill', durationSec: 720, inclinePct: 8, distance: 0.6, avgHeartRate: 128 }],
};

describe('parseCsv', () => {
  it('handles quotes, commas and newlines inside cells', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nthere'],
    ]);
  });
  it('reads semicolon files and skips a byte-order mark', () => {
    expect(parseCsv('﻿Date;Reps\n2026-01-01;5')).toEqual([
      ['Date', 'Reps'],
      ['2026-01-01', '5'],
    ]);
  });
});

describe('parseDate', () => {
  it('reads the formats Strong, Hevy and spreadsheets use, as local time', () => {
    const want = new Date(2026, 10, 29, 7, 30).getTime();
    expect(parseDate('2026-11-29 07:30:00')?.getTime()).toBe(want);
    expect(parseDate('29 Nov 2026, 07:30')?.getTime()).toBe(want);
    expect(parseDate('Nov 29, 2026 7:30 AM')?.getTime()).toBe(want);
    expect(parseDate('11/29/2026 7:30 am')?.getTime()).toBe(want);
    expect(parseDate('29/11/2026 07:30')?.getTime()).toBe(want);
    expect(parseDate('2026-11-29T12:30:00Z')?.toISOString()).toBe('2026-11-29T12:30:00.000Z');
    expect(parseDate('2026-11-29T07:30:00')?.getTime()).toBe(want);
    expect(parseDate('nope')).toBeNull();
    expect(parseDate('')).toBeNull();
  });
});

describe('Valentior export round trip', () => {
  it('CSV has one row per set and cardio entry and imports back the same', () => {
    const csv = sessionsToCsv([session]);
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(1 + 3 + 1);
    expect(detectFormat(csv)).toBe('valere-csv');
    const back = parseImport(csv, me);
    expect(back.unitKnown).toBe(true);
    expect(back.sessions).toHaveLength(1);
    const s = back.sessions[0];
    expect(s.title).toBe('Full body A');
    expect(s.startedAt).toBe(session.startedAt);
    expect(s.loggedBy).toBe('u1');
    expect(s.sets).toEqual(session.sets);
    expect(s.cardio).toEqual([{ machine: 'treadmill', durationSec: 720, inclinePct: 8, distance: 0.6, avgHeartRate: 128 }]);
  });

  it('backup restores ids, sets, cardio and the plan, and makes them yours', () => {
    const lift = { name: 'Bench press', sets: 3, reps: 8, startWeightLb: 95, cue: 'Feet flat.' };
    const plan = { weekStart: '2026-11-23', rationale: 'r', days: [{ id: 'day-0', dayOfWeek: 0, title: 'Full body', exercises: [lift] }], source: 'rules' as const };
    const json = JSON.stringify(buildBackup({ profile: null, plan, sessions: [session] }));
    const back = parseImport(json, me);
    expect(back.format).toBe('valere-backup');
    expect(back.plan).toEqual(plan);
    expect(back.planSkipped).toBe(false);
    expect(back.sessions[0]).toEqual({ ...session, loggedBy: 'u1' });
  });

  it('backup keeps how a workout felt and that it was the short version, and nothing it does not know', () => {
    const text = JSON.stringify(buildBackup({ profile: null, plan: null, sessions: [{ ...session, feel: 'bad', short: true }] }));
    expect(parseImport(text, me).sessions[0]).toMatchObject({ feel: 'bad', short: true });
    const odd = parseImport(text.replace('"bad"', '"awful"').replace('"short":true', '"short":"yes"'), me).sessions[0];
    expect('feel' in odd || 'short' in odd).toBe(false);
  });
  it('rejects JSON that is not a Valentior backup', () => {
    expect(() => parseImport('{"hello": 1}', me)).toThrow(ImportError);
  });
});

describe('runs in exports and imports', () => {
  const run: RunDetail = {
    kind: 'long',
    source: 'gps',
    effort: 'hard',
    notes: 'Windy, "tough" last mile,\nwalked the hill.',
    plannedMinutes: 40,
    stepsDone: 3,
    stepsTotal: 3,
    movingSec: 2350,
    splits: [{ mi: 1, sec: 630 }],
  };
  const ran: WorkoutSession = {
    id: 'r1',
    userId: 'u1',
    loggedBy: 'u1',
    planDayId: null,
    title: 'Long run',
    startedAt: new Date(2026, 10, 21, 8, 0).toISOString(),
    finishedAt: new Date(2026, 10, 21, 8, 40).toISOString(),
    sets: [],
    cardio: [
      { machine: 'outdoor', durationSec: 2400, distance: 4, run },
      { machine: 'treadmill', durationSec: 600, distance: 1, run: { kind: 'easy', source: 'manual' } },
      { machine: 'outdoor', durationSec: 900, distance: 0.8 },
    ],
  };
  const runner: RunnerProfile = {
    goal: '10k',
    ability: 'run_15min',
    runsPerWeek: 3,
    runDays: [1, 3, 5],
    longRunDay: 5,
    raceDate: '2027-03-14',
    surface: 'outdoor',
    startedOn: '2026-11-02',
    step: 3,
    stepWeek: '2026-11-23',
    lighter: true,
  };
  const answers: OnboardingAnswers = { goals: ['health'], experience: 'new', daysPerWeek: 3, minutes: 45, equipment: 'gym', limitations: [] };
  const profile = (r: unknown): Profile => ({ id: 'u1', displayName: 'Sam', answers: { ...answers, runner: r as RunnerProfile } });
  const backup = (p: Profile | null, sessions = [ran]) => JSON.stringify(buildBackup({ profile: p, plan: null, sessions }));

  it('adds the run columns at the end of the spreadsheet, after every column older files have', () => {
    expect(CSV_HEADER.slice(0, 20)).toEqual([
      'Date', 'Workout', 'Type', 'Exercise', 'Set', 'Weight (lb)', 'Reps', 'Effort', 'Minutes', 'Distance', 'Distance unit',
      'Incline (%)', 'Speed (mph)', 'Level', 'Avg heart rate', 'Max heart rate', 'Calories', 'Floors', 'Stroke rate', 'Cadence (rpm)',
    ]);
    expect(CSV_HEADER.slice(20)).toEqual(['Run type', 'Pace (min/mi)', 'Notes']);
  });

  it('writes a run’s effort, type, pace and notes, and leaves them blank for other cardio', () => {
    const csv = sessionsToCsv([ran]);
    expect(detectFormat(csv)).toBe('valere-csv');
    const [head, long, easy, walk] = parseCsv(csv);
    const cell = (row: string[], name: (typeof CSV_HEADER)[number]) => row[head.indexOf(name)];
    expect(head).toEqual([...CSV_HEADER]);
    expect([cell(long, 'Effort'), cell(long, 'Run type'), cell(long, 'Pace (min/mi)'), cell(long, 'Notes')]).toEqual(['hard', 'Long run', '10', run.notes]);
    expect([cell(easy, 'Effort'), cell(easy, 'Run type'), cell(easy, 'Pace (min/mi)'), cell(easy, 'Notes')]).toEqual(['', 'Easy run', '10', '']);
    expect([cell(walk, 'Effort'), cell(walk, 'Run type'), cell(walk, 'Pace (min/mi)'), cell(walk, 'Notes')]).toEqual(['', '', '', '']);
  });

  it('reads runs back from the spreadsheet as typed in by hand, working pace out again instead of trusting it', () => {
    const csv = sessionsToCsv([ran]).replace(',Long run,10,', ',Long run,999,');
    const [s] = parseImport(csv, me).sessions;
    expect(s.cardio).toEqual([
      { machine: 'outdoor', durationSec: 2400, distance: 4, run: { kind: 'long', source: 'manual', effort: 'hard', notes: run.notes } },
      { machine: 'treadmill', durationSec: 600, distance: 1, run: { kind: 'easy', source: 'manual' } },
      { machine: 'outdoor', durationSec: 900, distance: 0.8 },
    ]);
    expect(JSON.stringify(s)).not.toContain('999');
  });

  it('still imports a spreadsheet exported before the run columns existed', () => {
    const old = [
      CSV_HEADER.slice(0, 20).join(','),
      '2026-11-20 07:30,Full body A,Strength,Goblet squat,1,35,10,right',
      '2026-11-20 07:30,Full body A,Cardio,Outdoor,,,,,30,2.5,mi,,,,128,,,,,',
    ].join('\r\n');
    expect(old.split('\r\n')[0].split(',')).toHaveLength(20);
    expect(detectFormat(old)).toBe('valere-csv');
    const r = parseImport(old, me);
    expect(r.format).toBe('valere-csv');
    expect(r.sessions).toHaveLength(1);
    expect(r.sessions[0].sets).toEqual([{ exercise: 'Goblet squat', setIndex: 0, weightLb: 35, reps: 10, effort: 'right' }]);
    expect(r.sessions[0].cardio).toEqual([{ machine: 'outdoor', durationSec: 1800, distance: 2.5, avgHeartRate: 128 }]);
  });

  it('ignores a run type on a machine that is not for running, or one it does not know', () => {
    const csv = [
      [...CSV_HEADER].join(','),
      '2026-11-20 07:30,Ride,Cardio,Bike,,,,easy,30,5,mi,,,,,,,,,,Easy run,6,Nope',
      '2026-11-21 07:30,Jog,Cardio,Outdoor,,,,easy,30,3,mi,,,,,,,,,,Fartlek,10,Nope',
    ].join('\r\n');
    const r = parseImport(csv, me);
    expect(r.sessions.map((s) => s.cardio)).toEqual([[{ machine: 'bike', durationSec: 1800, distance: 5 }], [{ machine: 'outdoor', durationSec: 1800, distance: 3 }]]);
  });

  it('backup restores every run detail exactly', () => {
    const back = parseImport(backup(null), me);
    expect(back.sessions[0]).toEqual(ran);
    expect(back.runner).toBeNull();
    expect(JSON.parse(backup(null)).version).toBe(1);
  });

  it('backup import rebuilds run details and strips them from other machines', () => {
    const dirty = {
      ...ran,
      cardio: [
        { machine: 'outdoor', durationSec: 2400, run: { kind: 'easy', source: 'gps', effort: 'max', notes: 'n'.repeat(900), route: [[1, 2]], splits: 'none' } },
        { machine: 'rower', durationSec: 600, run },
        { machine: 'treadmill', durationSec: 600, run: { kind: 'easy' } },
      ],
    } as unknown as WorkoutSession;
    const [s] = parseImport(backup(null, [dirty]), me).sessions;
    expect(s.cardio).toEqual([
      { machine: 'outdoor', durationSec: 2400, run: { kind: 'easy', source: 'gps', notes: 'n'.repeat(500) } },
      { machine: 'rower', durationSec: 600 },
      { machine: 'treadmill', durationSec: 600 },
    ]);
  });

  it('backup carries the running program, rebuilt from the fields Valentior knows', () => {
    // Restored in the week the program had reached. Without a fixed day the dates are tidied against the real clock (a start more than five years back is moved).
    const then = { ...me, now: new Date(`${runner.stepWeek}T12:00:00`) };
    expect(parseImport(backup(profile(runner)), then).runner).toEqual(runner);
    const extra = { ...runner, admin: true, userId: 'someone-else', notes: 'x'.repeat(5000) };
    expect(parseImport(backup(profile(extra)), then).runner).toEqual(runner);
    const loose = { ...runner, runDays: [5, 9, 'x', 1, 1, -1], longRunDay: 12, raceDate: 'soon', lighter: 'yes' };
    expect(parseImport(backup(profile(loose)), then).runner).toEqual({
      goal: '10k',
      ability: 'run_15min',
      runsPerWeek: 3,
      runDays: [1, 5],
      surface: 'outdoor',
      startedOn: '2026-11-02',
      step: 3,
      stepWeek: '2026-11-23',
    });
  });

  it('rejects a hostile running program in a backup', () => {
    const bad: unknown[] = [
      'yes',
      [runner],
      { ...runner, goal: 'marathon' },
      { ...runner, ability: 'elite' },
      { ...runner, runsPerWeek: 7 },
      { ...runner, surface: 'track' },
      { ...runner, startedOn: '2026-13-40' },
      { ...runner, stepWeek: '<script>' },
      { ...runner, step: -1 },
      { ...runner, step: 1e9 },
      { ...runner, step: 2.5 },
      { ...runner, step: '3' },
      { ...runner, goal: undefined },
    ];
    for (const r of bad) expect(parseImport(backup(profile(r)), me).runner).toBeNull();
    for (const p of ['{"profile":"x"', '{"profile":7', '{"profile":{"answers":"x"}', '{"profile":{"answers":null}']) {
      expect(parseImport(`${p},"kind":"valere-backup","sessions":[]}`, me).runner).toBeNull();
    }
  });

  it('puts the running program back only when there is none already', () => {
    // The pace is worked out for the person restoring it, as of the week the program started.
    const restored = { ...runner, ...runnerPace(answers, new Date(`${runner.startedOn}T12:00:00`)) };
    const when = new Date(`${runner.stepWeek}T12:00:00`);
    expect(withRestoredRunner(answers, runner, when)).toEqual({ ...answers, runner: restored });
    expect(withRestoredRunner({ ...answers, runner: null }, runner, when)).toEqual({ ...answers, runner: restored });
    const mine = { ...runner, goal: 'half' as const };
    expect(withRestoredRunner({ ...answers, runner: mine }, runner)).toBeNull();
    expect(withRestoredRunner(answers, null)).toBeNull();
    expect(withRestoredRunner(null, runner)).toBeNull();
  });

  it('checks planned runs on the plan in a backup', () => {
    const planRun: PlanRun = { kind: 'easy', blocks: [{ reps: 1, steps: [{ kind: 'run', seconds: 1200 }] }], distanceMi: null, week: 1, of: 8 };
    const day = (dayOfWeek: number, cardio: unknown) => ({ id: `day-${dayOfWeek}`, dayOfWeek, title: 'Run', exercises: [], cardio });
    const plan = {
      weekStart: '2026-11-23',
      rationale: 'r',
      source: 'rules' as const,
      days: [
        day(0, [{ machine: 'outdoor', name: 'Easy run', minutes: 20, inclinePct: null, cue: '', run: planRun }]),
        day(1, [{ machine: 'outdoor', name: 'Easy run', minutes: 20, inclinePct: null, cue: '', run: { ...planRun, blocks: 'x' } }]),
        { id: 'day-2', dayOfWeek: 2, title: 'Lift', exercises: [] },
      ],
    };
    const json = JSON.stringify({ ...buildBackup({ profile: null, plan: null, sessions: [] }), plan });
    const back = parseImport(json, me).plan!;
    expect(back.days[0]).toEqual(plan.days[0]);
    expect(back.days[1].cardio).toEqual([{ machine: 'outdoor', name: 'Easy run', minutes: 20, inclinePct: null, cue: '' }]);
    // A day with nothing on it is not a plan day, so it is left out.
    expect(back.days).toHaveLength(2);
  });
});

describe('Strong import', () => {
  const strong = [
    '"Date","Workout Name","Duration","Exercise Name","Set Order","Weight","Reps","Distance","Seconds","Notes","Workout Notes","RPE"',
    '"2026-11-01 08:00:00","Push Day","1h 5m","Bench Press (Barbell)","W","45","10","0","0","","",""',
    '"2026-11-01 08:00:00","Push Day","1h 5m","Bench Press (Barbell)","1","60","8","0","0","","","8"',
    '"2026-11-01 08:00:00","Push Day","1h 5m","Bench Press (Barbell)","2","60","7","0","0","","","9.5"',
    '"2026-11-01 08:00:00","Push Day","1h 5m","Push Up","1","0","15","0","0","","",""',
    '"2026-11-01 08:00:00","Push Day","1h 5m","Bent Over Row (Barbell)","1","50","10","0","0","","",""',
    '"2026-11-01 08:00:00","Push Day","1h 5m","Treadmill","1","0","0","2","1200","","",""',
    '"2026-11-01 08:00:00","Push Day","1h 5m","Bench Press (Barbell)","Rest Timer","0","0","0","90","","",""',
    '"2026-11-03 18:00:00","Legs","45m","Squat (Barbell)","1","80","5","0","0","","",""',
  ].join('\n');

  it('groups sets into workouts and reads cardio, skipping warm-ups and rest timers', () => {
    expect(detectFormat(strong)).toBe('strong');
    const r = parseImport(strong, { userId: 'u1', unit: 'kg' });
    expect(r.format).toBe('strong');
    expect(r.unitKnown).toBe(false);
    expect(r.skippedWarmups).toBe(1);
    expect(r.sessions).toHaveLength(2);
    const [push, legs] = r.sessions;
    expect(push.title).toBe('Push Day');
    expect(new Date(push.finishedAt!).getTime() - new Date(push.startedAt).getTime()).toBe(65 * 60 * 1000);
    expect(push.sets.map((s) => [s.exercise, s.setIndex, s.weightLb, s.reps, s.effort])).toEqual([
      ['Bench Press (Barbell)', 0, 132.5, 8, 'right'],
      ['Bench Press (Barbell)', 1, 132.5, 7, 'hard'],
      ['Push Up', 0, null, 15, null],
      // A barbell row is a lift, not the rowing machine.
      ['Bent Over Row (Barbell)', 0, 110, 10, null],
    ]);
    // kg means the distance was in km.
    expect(push.cardio).toEqual([{ machine: 'treadmill', durationSec: 1200, distance: 1.24 }]);
    expect(legs.sets[0].weightLb).toBe(176.5);
  });

  it('gives the same ids each time so a second import adds nothing', () => {
    const a = parseImport(strong, me);
    const b = parseImport(strong, me);
    expect(a.sessions.map((s) => s.id)).toEqual(b.sessions.map((s) => s.id));
    const { fresh, summary } = newSessions(b, a.sessions);
    expect(fresh).toHaveLength(0);
    expect(summary.duplicates).toBe(2);
  });
});

describe('Hevy import', () => {
  const hevy = [
    'title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_kg,reps,distance_km,duration_seconds,rpe',
    'Upper,"29 Nov 2026, 07:30","29 Nov 2026, 08:20",,Lat Pulldown (Cable),,,0,warmup,20,12,,,',
    'Upper,"29 Nov 2026, 07:30","29 Nov 2026, 08:20",,Lat Pulldown (Cable),,,1,normal,40,10,,,7',
    'Upper,"29 Nov 2026, 07:30","29 Nov 2026, 08:20",,Plank,,,0,normal,,,,45,',
    'Upper,"29 Nov 2026, 07:30","29 Nov 2026, 08:20",,Rowing Machine,,,0,normal,,,2,600,',
  ].join('\n');

  it('uses the unit in the header and reads timed holds and the rower', () => {
    const r = parseImport(hevy, me);
    expect(r.format).toBe('hevy');
    expect(r.unitKnown).toBe(true);
    expect(r.skippedWarmups).toBe(1);
    const [s] = r.sessions;
    expect(s.startedAt).toBe(new Date(2026, 10, 29, 7, 30).toISOString());
    expect(s.finishedAt).toBe(new Date(2026, 10, 29, 8, 20).toISOString());
    expect(s.sets).toEqual([
      { exercise: 'Lat Pulldown (Cable)', setIndex: 0, weightLb: 88, reps: 10, effort: 'right' },
      { exercise: 'Plank', setIndex: 0, weightLb: null, reps: 45, effort: null },
    ]);
    expect(s.cardio).toEqual([{ machine: 'rower', durationSec: 600, distance: 2000 }]);
  });
});

describe('spreadsheet import', () => {
  it('reads simple columns, expands Sets, and names workouts', () => {
    const csv = 'Date,Exercise,Weight (kg),Reps,Sets\n11/02/2026,Deadlift,100,5,3\n11/02/2026,Run,,,\n';
    const r = parseImport(csv, me);
    expect(r.format).toBe('spreadsheet');
    expect(r.unitKnown).toBe(true);
    expect(r.skippedRows).toBe(1);
    expect(r.sessions[0].title).toBe('Imported workout');
    expect(r.sessions[0].sets.map((s) => [s.setIndex, s.weightLb, s.reps])).toEqual([
      [0, 220.5, 5],
      [1, 220.5, 5],
      [2, 220.5, 5],
    ]);
  });

  it('reads cardio rows with minutes and distance', () => {
    const csv = 'Date,Exercise,Minutes,Distance,Heart rate\n2026-11-05,Treadmill walk,30,1.5,130\n';
    const [s] = parseImport(csv, me).sessions;
    expect(s.sets).toEqual([]);
    expect(s.cardio).toEqual([{ machine: 'treadmill', durationSec: 1800, distance: 1.5, avgHeartRate: 130 }]);
  });

  it('explains a file without the columns it needs', () => {
    expect(() => parseImport('Name,Score\nA,1\n', me)).toThrow(/date and an exercise/);
    expect(() => parseImport('', me)).toThrow(ImportError);
    expect(() => parseImport('Date,Exercise,Reps\n', me)).toThrow(ImportError);
  });
});

describe('newSessions', () => {
  it('skips workouts already logged at the same time with the same title', () => {
    const r = parseImport(sessionsToCsv([session]), me);
    const { fresh, summary } = newSessions(r, [session]);
    expect(fresh).toHaveLength(0);
    expect(summary.duplicates).toBe(1);
    expect(importId('a', 'B')).toBe(importId('a', ' b '));
  });
});

describe('runs in Strong and Hevy exports', () => {
  const strongRow = (name: string, reps = '0') => `"2026-11-01 08:00:00","Cardio","30m","${name}","1","0","${reps}","2","1200","","",""`;
  const strongHead = '"Date","Workout Name","Duration","Exercise Name","Set Order","Weight","Reps","Distance","Seconds","Notes","Workout Notes","RPE"';
  const names = ['Running', 'Morning Jog', 'Trail run', 'Walking', 'Run/Walk', 'Hike', 'Sprint', 'Running (Treadmill)', 'Cycling', 'Runner Stretch'];

  it('marks outdoor runs and jogs as runs, and nothing else', () => {
    const r = parseImport([strongHead, ...names.map((n) => strongRow(n))].join('\n'), me);
    const cardio = r.sessions[0].cardio!;
    const free = { kind: 'free', source: 'manual' };
    expect(cardio.map((c) => [c.machine, c.run ?? null])).toEqual([
      ['outdoor', free],
      ['outdoor', free],
      ['outdoor', free],
      ['outdoor', null],
      ['outdoor', null],
      ['outdoor', null],
      ['outdoor', null],
      // A run on the treadmill is a run too.
      ['treadmill', free],
      ['bike', null],
      // The importer already files this under outdoor cardio; it is not marked as a run.
      ['outdoor', null],
    ]);
  });

  it('leaves a set with reps as a set even when it is called a run', () => {
    const r = parseImport([strongHead, strongRow('Shuttle Run', '10')].join('\n'), me);
    expect(r.sessions[0].cardio).toEqual([]);
    expect(r.sessions[0].sets).toHaveLength(1);
  });

  it('does the same for Hevy', () => {
    const head = 'title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_kg,reps,distance_km,duration_seconds,rpe';
    const row = (name: string) => `Cardio,"29 Nov 2026, 07:30","29 Nov 2026, 08:20",,${name},,,0,normal,,,5,1800,`;
    const [s] = parseImport([head, row('Running'), row('Walking'), row('Treadmill')].join('\n'), me).sessions;
    expect(s.cardio).toEqual([
      { machine: 'outdoor', durationSec: 1800, distance: 3.11, run: { kind: 'free', source: 'manual' } },
      { machine: 'outdoor', durationSec: 1800, distance: 3.11 },
      { machine: 'treadmill', durationSec: 1800, distance: 3.11 },
    ]);
  });
});
