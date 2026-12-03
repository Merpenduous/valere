import { describe, expect, it } from '@jest/globals';

import { CSV_HEADER, detectFormat, guardCsvText, parseCsv, parseImport, sessionsToCsv, toCsv, unguardCsvText } from '../data-transfer';
import type { WorkoutSession } from '../types';

const me = { userId: 'u1', unit: 'lb' as const };

const at = new Date(2026, 10, 20, 7, 30).toISOString();
const base: WorkoutSession = { id: 's1', userId: 'u1', loggedBy: 'u1', planDayId: null, title: 'Legs', startedAt: at, finishedAt: at, sets: [], cardio: [] };

/** The export's data rows as raw text lines and as parsed cells. */
function exported(s: WorkoutSession) {
  const csv = sessionsToCsv([s]);
  const [head, ...rows] = parseCsv(csv);
  const cell = (row: string[], name: (typeof CSV_HEADER)[number]) => row[head.indexOf(name)];
  return { csv, rows, cell };
}

describe('guardCsvText', () => {
  it.each([
    ['=', '=1+1'],
    ['+', '+1+1'],
    ['-', '-1+1'],
    ['@', '@SUM(A1:A2)'],
    ['tab', '\t=1+1'],
    ['carriage return', '\r=1+1'],
    ['line feed', '\n=1+1'],
  ])('puts a single quote in front of text starting with %s', (_name, text) => {
    expect(guardCsvText(text)).toBe(`'${text}`);
    expect(unguardCsvText(guardCsvText(text))).toBe(text);
  });

  it('guards a tab or carriage return on its own, with nothing risky after it', () => {
    expect(guardCsvText('\tplain')).toBe("'\tplain");
    expect(guardCsvText('\rplain')).toBe("'\rplain");
  });

  it('looks past leading spaces, which some spreadsheets trim before reading the cell', () => {
    for (const text of [' =1+1', '   +1', ' \t-1', ' @x']) {
      expect(guardCsvText(text)).toBe(`'${text}`);
      expect(unguardCsvText(guardCsvText(text))).toBe(text);
    }
  });

  it('leaves ordinary text alone, including text with a risky character later on', () => {
    for (const text of ['', 'Easy run', 'felt good - legs fine', 'a=b', 'me@example.com', '5k + strides', "it's fine", "'quoted'", '2026-11-20 07:30', ' leading space']) {
      expect(guardCsvText(text)).toBe(text);
      expect(unguardCsvText(text)).toBe(text);
    }
  });

  it('gives back text that already starts with a quote and then a formula, exactly as typed', () => {
    for (const text of ["'=1+1", "''=1+1", "' -x", "'\t"]) {
      expect(guardCsvText(text)).toBe(`'${text}`);
      expect(unguardCsvText(guardCsvText(text))).toBe(text);
    }
  });

  it('only takes off a quote the guard would have added', () => {
    expect(unguardCsvText("'tis the season")).toBe("'tis the season");
    expect(unguardCsvText("'")).toBe("'");
    expect(unguardCsvText("'=1+1")).toBe('=1+1');
  });
});

describe('toCsv', () => {
  it('guards and quotes text, and writes numbers as they are', () => {
    expect(toCsv([['=1+1', -5, 0, 2.5, null, undefined, 'plain']])).toBe('"\'=1+1",-5,0,2.5,,,plain\r\n');
  });

  it('keeps quotes, commas and line breaks inside one cell', () => {
    const text = '=HYPERLINK("http://x.test","a, b")\nline two';
    const csv = toCsv([[text, 'next']]);
    expect(csv).toBe('"\'=HYPERLINK(""http://x.test"",""a, b"")\nline two",next\r\n');
    expect(parseCsv(csv)).toEqual([[`'${text}`, 'next']]);
  });

  it('still quotes ordinary text with quotes, commas and line breaks, without a guard', () => {
    expect(toCsv([['say "hi", then\ngo']])).toBe('"say ""hi"", then\ngo"\r\n');
  });
});

describe('formulas typed into a workout do not reach the spreadsheet', () => {
  it.each(['=', '+', '-', '@'])('guards a workout name, an exercise name and run notes starting with %s', (ch) => {
    const text = `${ch}cmd|' /C calc'!A0`;
    const s: WorkoutSession = {
      ...base,
      title: text,
      sets: [{ exercise: text, setIndex: 0, weightLb: 35, reps: 10, effort: 'right' }],
      cardio: [{ machine: 'outdoor', durationSec: 1800, distance: 3, run: { kind: 'easy', source: 'manual', notes: text } }],
    };
    const { rows, cell } = exported(s);
    const [lift, run] = rows;
    expect(cell(lift, 'Workout')).toBe(`'${text}`);
    expect(cell(lift, 'Exercise')).toBe(`'${text}`);
    expect(cell(run, 'Workout')).toBe(`'${text}`);
    expect(cell(run, 'Notes')).toBe(`'${text}`);
    // No cell in the file starts with a character a spreadsheet would run.
    for (const row of rows) for (const c of row) expect(/^\s*[=+@\t\r]/.test(c) || /^\s*-(?!\d)/.test(c)).toBe(false);
  });

  it('guards text starting with a tab, a carriage return, or spaces before a formula', () => {
    for (const text of ['\t=1+1', '\r=1+1', '  =1+1']) {
      const { rows, cell } = exported({ ...base, title: text, sets: [{ exercise: text, setIndex: 0, weightLb: 35, reps: 10, effort: null }] });
      expect(cell(rows[0], 'Workout')).toBe(`'${text}`);
      expect(cell(rows[0], 'Exercise')).toBe(`'${text}`);
    }
  });

  it('leaves the number columns as plain numbers, negative ones included', () => {
    const s: WorkoutSession = {
      ...base,
      title: '=evil',
      sets: [{ exercise: 'Squat', setIndex: 0, weightLb: 135.5, reps: 8, effort: 'hard' }],
      cardio: [{ machine: 'treadmill', durationSec: 1800, distance: 3, inclinePct: -2, speedMph: 6, avgHeartRate: 140, run: { kind: 'easy', source: 'manual', effort: 'right', notes: '-took it easy' } }],
    };
    const { csv, rows, cell } = exported(s);
    const [lift, run] = rows;
    expect([cell(lift, 'Set'), cell(lift, 'Weight (lb)'), cell(lift, 'Reps'), cell(lift, 'Effort')]).toEqual(['1', '135.5', '8', 'hard']);
    expect([cell(run, 'Minutes'), cell(run, 'Distance'), cell(run, 'Incline (%)'), cell(run, 'Speed (mph)'), cell(run, 'Avg heart rate'), cell(run, 'Pace (min/mi)')]).toEqual(['30', '3', '-2', '6', '140', '10']);
    expect(cell(lift, 'Date')).toMatch(/^2026-11-20 07:30$/);
    expect(cell(run, 'Notes')).toBe("'-took it easy");
    const lines = csv.split('\r\n');
    expect(lines[1]).toBe('2026-11-20 07:30,"\'=evil",Strength,Squat,1,135.5,8,hard');
    expect(lines[2]).toContain(',30,3,mi,-2,6,,140,');
  });

  it('imports its own export back to exactly what was typed', () => {
    const title = '=SUM(1,2) "legs"';
    const exercise = "+1 rep, 'paused'";
    const notes = '@home, felt "ok"\nwindy -- very';
    const s: WorkoutSession = {
      ...base,
      title,
      sets: [{ exercise, setIndex: 0, weightLb: 35, reps: 10, effort: 'right' }],
      cardio: [{ machine: 'outdoor', durationSec: 1800, distance: 3, run: { kind: 'easy', source: 'manual', notes } }],
    };
    const csv = sessionsToCsv([s]);
    expect(detectFormat(csv)).toBe('valere-csv');
    const back = parseImport(csv, me).sessions;
    expect(back).toHaveLength(1);
    expect(back[0].title).toBe(title);
    expect(back[0].sets).toEqual(s.sets);
    expect(back[0].cardio?.[0].run?.notes).toBe(notes);
    // And a second trip out and back changes nothing.
    expect(sessionsToCsv(parseImport(sessionsToCsv(back), me).sessions)).toBe(sessionsToCsv(back));
  });

  it('keeps a leading quote the person typed themselves', () => {
    const s: WorkoutSession = { ...base, title: "'=not mine", sets: [{ exercise: "'tis leg day", setIndex: 0, weightLb: null, reps: 5, effort: null }] };
    const back = parseImport(sessionsToCsv([s]), me).sessions[0];
    expect(back.title).toBe("'=not mine");
    expect(back.sets[0].exercise).toBe("'tis leg day");
  });

  it('does not take quotes off another app’s spreadsheet', () => {
    const back = parseImport("Date,Exercise,Weight,Reps\r\n2026-11-20,'=odd name,100,5\r\n", me).sessions[0];
    expect(back.sets[0].exercise).toBe("'=odd name");
  });
});
