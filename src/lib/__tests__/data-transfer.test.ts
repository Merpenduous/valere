import { describe, expect, it } from '@jest/globals';

import {
  buildBackup,
  detectFormat,
  ImportError,
  importId,
  newSessions,
  parseCsv,
  parseDate,
  parseImport,
  sessionsToCsv,
} from '../data-transfer';
import type { WorkoutSession } from '../types';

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

describe('Valere export round trip', () => {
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
    const plan = { weekStart: '2026-11-23', rationale: 'r', days: [], source: 'rules' as const };
    const json = JSON.stringify(buildBackup({ profile: null, plan, sessions: [session] }));
    const back = parseImport(json, me);
    expect(back.format).toBe('valere-backup');
    expect(back.plan).toEqual(plan);
    expect(back.sessions[0]).toEqual({ ...session, loggedBy: 'u1' });
  });

  it('rejects JSON that is not a Valere backup', () => {
    expect(() => parseImport('{"hello": 1}', me)).toThrow(ImportError);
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
