import { describe, expect, it } from '@jest/globals';

import {
  addFix,
  addFixes,
  cleanGpsDraft,
  currentPaceSecPerMile,
  type Fix,
  fromDraft,
  GAP_MS,
  type GpsState,
  haversineM,
  initial,
  isShort,
  isUseful,
  LONG_GAP_MS,
  MAX_ACCURACY_M,
  MAX_SPLITS,
  METERS_PER_MILE,
  miles,
  MIN_USEFUL_M,
  signalQuality,
  toDraft,
} from '../run-gps';

const M_PER_DEG = (6_371_008.8 * Math.PI) / 180;
const T0 = Date.UTC(2026, 11, 1, 15, 0, 0);
const HOME = { lat: 36.9, lon: -86.4 };

/** A point `north` and `east` metres from home. */
function at(north: number, east = 0) {
  return { lat: HOME.lat + north / M_PER_DEG, lon: HOME.lon + east / (M_PER_DEG * Math.cos((HOME.lat * Math.PI) / 180)) };
}

function fix(sec: number, north: number, east = 0, acc: number | null = 5): Fix {
  return { t: T0 + sec * 1000, ...at(north, east), acc };
}

/** Feed fixes with the run clock equal to the time since T0 (no pauses). */
function feed(s: GpsState, fixes: Fix[], paused = false): GpsState {
  return fixes.reduce((acc, f) => addFix(acc, f, f.t - T0, paused), s);
}

/** Straight north at `mps`, one fix every `stepSec`, from `fromSec` for `forSec` seconds. `startM` is where it begins. */
function straight(
  mps: number,
  forSec: number,
  { stepSec = 1, fromSec = 0, startM = 0, acc = 5 as number | null }: { stepSec?: number; fromSec?: number; startM?: number; acc?: number | null } = {},
): Fix[] {
  const out: Fix[] = [];
  for (let s = 0; s <= forSec; s += stepSec) out.push(fix(fromSec + s, startM + mps * s, 0, acc));
  return out;
}

/**
 * Within `tol` metres. Smoothing trails the runner by about two seconds of
 * running, so whenever the fixes stop (the end of a track, the start of a gap)
 * the last few metres are not counted yet. Always under, never over.
 */
function short(got: number, want: number, tol = 10) {
  expect(got).toBeLessThanOrEqual(want + 0.01);
  expect(got).toBeGreaterThan(want - tol);
}

/** A small repeatable wobble, so "standing still" is not a row of identical fixes. */
function wobble(i: number, size: number) {
  return [Math.sin(i * 12.9898) * size, Math.cos(i * 78.233) * size];
}

describe('haversineM', () => {
  it('measures one degree of latitude as about 111.2 km', () => {
    expect(haversineM({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(111_195, -1);
  });

  it('is zero for the same point and the same both ways round', () => {
    const a = at(0);
    const b = at(300, 400);
    expect(haversineM(a, a)).toBe(0);
    expect(haversineM(a, b)).toBeCloseTo(haversineM(b, a), 9);
    expect(haversineM(a, b)).toBeCloseTo(500, 0);
  });

  it('closes a 400 m square at 1,600 m', () => {
    const corners = [at(0, 0), at(400, 0), at(400, 400), at(0, 400), at(0, 0)];
    let total = 0;
    for (let i = 1; i < corners.length; i++) total += haversineM(corners[i - 1], corners[i]);
    expect(Math.abs(total - 1600)).toBeLessThan(8);
  });
});

describe('a steady run', () => {
  it('measures a mile at 3 m/s as 1.00 mi with one split of about 536 s', () => {
    const s = feed(initial(), straight(3, 540));
    short(s.distM, 1620);
    expect(miles(s)).toBe(1);
    expect(s.splits).toHaveLength(1);
    expect(s.splits[0].mi).toBe(1);
    // The smoothing delay makes the first mile mark read about two seconds late.
    expect(Math.abs(s.splits[0].sec - METERS_PER_MILE / 3)).toBeLessThan(3);
    expect(s.partial).toBe(false);
    expect(s.gaps).toBe(0);
  });

  it('measures the same with a fix every 2 seconds, and with rougher accuracy', () => {
    short(feed(initial(), straight(3, 540, { stepSec: 2 })).distM, 1620);
    // Rougher fixes wait for more movement before counting, so a little more is still pending at the end.
    expect(Math.abs(feed(initial(), straight(3, 540, { acc: 20 })).distM - 1620)).toBeLessThan(20);
  });

  it('counts a slow walk: the counted point waits until the movement is certain', () => {
    // 1.2 m/s with a fix every second is 1.2 m a fix, well under the 5 m threshold each time.
    const s = feed(initial(), straight(1.2, 600));
    short(s.distM, 720);
    // The first few seconds, before the walker has got far enough to be told from someone standing, are not moving time.
    expect(Math.abs(s.movingMs - 600_000)).toBeLessThan(10_000);
  });

  it('counts a fast runner: 5.5 m/s is not mistaken for a jump', () => {
    const s = feed(initial(), straight(5.5, 120));
    short(s.distM, 660, 15);
    expect(s.rejected).toBe(0);
  });

  it('times each mile separately and interpolates inside a stretch', () => {
    // Mile 1 at 4 m/s, then 2 m/s.
    const first = straight(4, 400);
    const second = straight(2, 1000, { fromSec: 400, startM: 1600 }).slice(1);
    const s = feed(initial(), [...first, ...second]);
    expect(s.splits).toHaveLength(2);
    // 1600 m took 400 s; the last 9.344 m of mile 1 and all of mile 2 were at 2 m/s.
    const mile1 = 400 + 9.344 / 2;
    expect(Math.abs(s.splits[0].sec - mile1)).toBeLessThan(3);
    // The delay is the same at every mile mark, so later miles are timed without it.
    expect(Math.abs(s.splits[1].sec - METERS_PER_MILE / 2)).toBeLessThan(3);
  });

  it('keeps moving time no longer than the run clock', () => {
    const s = feed(initial(), straight(3, 300));
    expect(s.movingMs).toBeLessThanOrEqual(300_000);
    expect(s.movingMs).toBeGreaterThan(290_000);
  });

  it('stops recording splits at the limit', () => {
    // 5 m/s for 31.5 miles, a fix every 5 s.
    const s = feed(initial(), straight(5, Math.ceil((31.5 * METERS_PER_MILE) / 5), { stepSec: 5 }));
    expect(s.splits).toHaveLength(MAX_SPLITS);
    expect(s.splits[MAX_SPLITS - 1].mi).toBe(MAX_SPLITS);
    expect(miles(s)).toBeGreaterThan(31);
  });
});

describe('a run with real-looking noise', () => {
  it('stays within 2% of the true distance over two miles of wobbling fixes', () => {
    const fixes: Fix[] = [];
    for (let i = 0; i <= 1100; i++) {
      const [n, e] = wobble(i, 2.8);
      fixes.push(fix(i, 3 * i + n, e, 6));
    }
    const s = feed(initial(), fixes);
    expect(Math.abs(s.distM - 3300) / 3300).toBeLessThan(0.02);
    expect(s.splits).toHaveLength(2);
    expect(Math.abs(s.splits[1].sec - METERS_PER_MILE / 3)).toBeLessThan(4);
  });

  it('measures four laps of a 400 m track within 2%', () => {
    const r = 400 / (2 * Math.PI);
    const fixes: Fix[] = [];
    for (let i = 0; i <= 480; i++) {
      const a = ((3.3333 * i) / 400) * 2 * Math.PI;
      const [n, e] = wobble(i, 1.5);
      fixes.push(fix(i, r * Math.sin(a) + n, r * (1 - Math.cos(a)) + e, 5));
    }
    const s = feed(initial(), fixes);
    expect(Math.abs(s.distM - 1600) / 1600).toBeLessThan(0.02);
  });

  it('loses only a few metres at an out-and-back turn', () => {
    const out = straight(3, 200);
    const back: Fix[] = [];
    for (let i = 1; i <= 200; i++) back.push(fix(200 + i, 600 - 3 * i));
    const s = feed(initial(), [...out, ...back]);
    short(s.distM, 1200, 25);
  });
});

describe('fixes that are not believed', () => {
  it('ignores fixes with poor, missing or nonsense accuracy', () => {
    for (const acc of [MAX_ACCURACY_M + 1, 500, null, NaN, -1, Infinity]) {
      const s = feed(initial(), straight(3, 120, { acc: acc as number | null }));
      expect(s.distM).toBe(0);
      expect(s.anchor).toBeNull();
      expect(s.rejected).toBeGreaterThan(100);
    }
  });

  it('ignores impossible coordinates and times without changing anything', () => {
    const good = feed(initial(), straight(3, 30));
    for (const bad of [
      { ...fix(31, 93), lat: NaN },
      { ...fix(31, 93), lon: Infinity },
      { ...fix(31, 93), lat: 91 },
      { ...fix(31, 93), lon: -181 },
      { ...fix(31, 93), t: NaN },
    ]) {
      expect(addFix(good, bad, 31_000, false)).toBe(good);
    }
    expect(addFix(good, fix(31, 93), NaN, false)).toBe(good);
    expect(addFix(good, fix(31, 93), -5, false)).toBe(good);
  });

  it('waits for three usable fixes before counting from anywhere', () => {
    let s = feed(initial(), [fix(0, 0, 0, 25)]);
    expect(s.anchor).toBeNull();
    s = feed(s, [fix(1, 3, 0, 25)]);
    expect(s.anchor).toBeNull();
    s = feed(s, [fix(2, 6, 0, 25)]);
    expect(s.anchor).not.toBeNull();
    expect(s.distM).toBe(0);
  });

  it('starts at once from a single sharp fix', () => {
    const s = feed(initial(), [fix(0, 0, 0, 8)]);
    expect(s.anchor).not.toBeNull();
  });

  it('starts the warm-up again after a rough fix', () => {
    const s = feed(initial(), [fix(0, 0, 0, 25), fix(1, 3, 0, 25), fix(2, 6, 0, 80), fix(3, 9, 0, 25), fix(4, 12, 0, 25)]);
    expect(s.anchor).toBeNull();
  });

  it('adds next to nothing while standing still with jitter for ten minutes', () => {
    const fixes: Fix[] = [];
    for (let i = 0; i <= 600; i++) {
      const [n, e] = wobble(i, 2.8);
      fixes.push(fix(i, n, e, 6));
    }
    const s = feed(initial(), fixes);
    expect(s.distM).toBeLessThan(10);
    expect(s.movingMs).toBeLessThan(5000);
    expect(s.splits).toHaveLength(0);
  });

  it('adds little while standing still with rough fixes: the threshold grows with the uncertainty', () => {
    const fixes: Fix[] = [];
    for (let i = 0; i <= 600; i++) {
      const [n, e] = wobble(i, 7);
      fixes.push(fix(i, n, e, 25));
    }
    expect(feed(initial(), fixes).distM).toBeLessThan(40);
  });

  it('rejects one teleport and carries on from where it was', () => {
    const before = straight(3, 60);
    const after = straight(3, 60, { fromSec: 62, startM: 186 });
    const s = feed(initial(), [...before, fix(61, 700), ...after]);
    short(s.distM, 366);
    expect(s.rejected).toBe(1);
    expect(s.partial).toBe(false);
  });

  it('after three jumps in a row believes the new place, adds nothing for the jump and marks the run short', () => {
    const before = straight(3, 60);
    const there = straight(3, 60, { fromSec: 61, startM: 5000 });
    const s = feed(initial(), [...before, ...there]);
    // 180 m before, then 3 fixes spent deciding, then 57 s at 3 m/s.
    short(s.distM, 180 + 57 * 3, 20);
    expect(s.distM).toBeLessThan(400);
    expect(s.partial).toBe(true);
    expect(s.gaps).toBe(1);
  });

  it('ignores fixes that arrive out of order or twice', () => {
    const fixes = straight(3, 60);
    const s = feed(initial(), fixes);
    const again = feed(s, [fixes[10], fixes[60], fixes[59]]);
    // Nothing about the run changes. (One far-behind fix is noted, in case more follow: see "times that cannot be right".)
    expect({ ...again, stale: 0 }).toEqual(s);
    expect(feed(s, [fixes[60], fixes[59]])).toBe(s);
  });

  it('accepts a late batch that is in order, and sorts one that is not', () => {
    const fixes = straight(3, 120);
    const clockAt = (t: number) => ({ clockMs: t - T0, paused: false });
    const live = addFixes(initial(), fixes.slice(0, 61), clockAt);
    const shuffled = [...fixes.slice(61)].reverse();
    const s = addFixes(live, shuffled, clockAt);
    short(s.distM, 360);
    expect(s.gaps).toBe(0);
  });
});

describe('gaps in the signal', () => {
  it('bridges a one minute gap with the straight line and counts the gap', () => {
    const s = feed(initial(), [...straight(3, 60), ...straight(3, 60, { fromSec: 120, startM: 360 })]);
    short(s.distM, 540, 15);
    expect(s.gaps).toBe(1);
    expect(s.gapMs).toBe(60_000);
    expect(s.partial).toBe(false);
    // The minute with no fixes is not claimed as moving time.
    expect(s.movingMs).toBeLessThanOrEqual(120_000);
  });

  it('underestimates, never overestimates, a gap run round a corner', () => {
    // 60 s east then the signal returns 180 m north of where it went: the real path was longer than the line.
    const s = feed(initial(), [...straight(3, 60), fix(120, 180 + 127, 127), fix(121, 180 + 130, 127)]);
    expect(s.distM).toBeLessThan(180 + 180);
    expect(s.distM).toBeGreaterThan(180 + 170);
  });

  it('counts nothing for a five minute gap and marks the run short', () => {
    const s = feed(initial(), [...straight(3, 60), ...straight(3, 60, { fromSec: 360, startM: 1080 })]);
    short(s.distM, 360, 20);
    expect(s.gaps).toBe(1);
    expect(s.gapMs).toBe(300_000);
    expect(s.partial).toBe(true);
    expect(isShort(s)).toBe(true);
  });

  it('does not call it a gap when the runner just stood still while no fixes came', () => {
    const s = feed(initial(), [...straight(3, 60), ...straight(3, 60, { fromSec: 360, startM: 183 })]);
    expect(s.partial).toBe(false);
    expect(s.gaps).toBe(0);
    short(s.distM, 363, 25);
  });

  it('adds no more splits once a stretch was not measured, and keeps the ones it had', () => {
    const mile = straight(4, 420); // 1680 m: one split
    const later = straight(4, 900, { fromSec: 420 + 600, startM: 1680 + 2400 });
    const s = feed(initial(), [...mile, ...later]);
    expect(s.partial).toBe(true);
    expect(s.splits).toHaveLength(1);
    short(s.distM, 1680 + 3600, 30);
  });

  it('times two miles crossed inside one bridged gap', () => {
    // 100 s of fixes, then one fix 100 s later and 3.3 km on would be a jump; use a slow long stretch instead:
    // a fix every 10 s is not a gap, so make one 110 s gap covering 800 m at the mile mark.
    const lead = straight(4, 300); // 1200 m
    const s = feed(initial(), [...lead, fix(410, 2000), ...straight(4, 400, { fromSec: 410, startM: 2000 }).slice(1)]);
    expect(s.gaps).toBe(1);
    expect(s.partial).toBe(false);
    expect(s.splits).toHaveLength(2);
    // Mile 1 falls 409.344 m into the 800 m bridged in 110 s.
    expect(Math.abs(s.splits[0].sec - (300 + (409.344 / 800) * 110))).toBeLessThan(3);
    expect(Math.abs(s.splits[0].sec + s.splits[1].sec - (410 + (2 * METERS_PER_MILE - 2000) / 4))).toBeLessThan(3);
  });

  it('names its thresholds', () => {
    expect(GAP_MS).toBe(15_000);
    expect(LONG_GAP_MS).toBe(120_000);
  });
});

describe('pauses', () => {
  it('counts nothing while paused, and nothing for what was walked during the pause', () => {
    let s = feed(initial(), straight(3, 60)); // 180 m
    // Paused for two minutes: wanders 100 m off to the east and stays there.
    const wander: Fix[] = [];
    for (let i = 1; i <= 120; i++) wander.push(fix(60 + i, 180, Math.min(100, i * 1.5)));
    s = wander.reduce((acc, f) => addFix(acc, f, 60_000, true), s);
    short(s.distM, 180);
    const atPause = s.distM;
    expect(s.anchor).toBeNull();
    // Resumed: carries on north from where they now are. The run clock did not move during the pause.
    for (let i = 1; i <= 60; i++) s = addFix(s, fix(180 + i, 180 + 3 * i, 100), 60_000 + i * 1000, false);
    short(s.distM, atPause + 180, 12);
    expect(s.gaps).toBe(0);
    expect(s.partial).toBe(false);
    expect(s.movingMs).toBeLessThanOrEqual(120_000);
  });

  it('keeps splits on the run clock, so a pause does not lengthen a mile', () => {
    let s = feed(initial(), straight(3, 300)); // 900 m in 300 s
    for (let i = 1; i <= 300; i++) s = addFix(s, fix(300 + i, 900), 300_000, true);
    for (let i = 1; i <= 300; i++) s = addFix(s, fix(600 + i, 900 + 3 * i), 300_000 + i * 1000, false);
    expect(s.splits).toHaveLength(1);
    // Each stop leaves a few metres uncounted, so the mile mark reads a few seconds late. Not five minutes late.
    expect(Math.abs(s.splits[0].sec - METERS_PER_MILE / 3)).toBeLessThan(8);
  });
});

describe('moving time', () => {
  it('does not count a stop at a crossing', () => {
    const run1 = straight(3, 120);
    const stop: Fix[] = [];
    for (let i = 1; i <= 60; i++) {
      const [n, e] = wobble(i, 1.5);
      stop.push(fix(120 + i, 360 + n, e));
    }
    const run2 = straight(3, 120, { fromSec: 181, startM: 360 });
    const s = feed(initial(), [...run1, ...stop, ...run2]);
    expect(Math.abs(s.distM - 720)).toBeLessThan(12);
    expect(s.movingMs).toBeGreaterThan(230_000);
    expect(s.movingMs).toBeLessThan(250_000);
  });

  it('adds distance but no moving time below a shuffle', () => {
    const s = feed(initial(), straight(0.3, 600));
    expect(s.distM).toBeGreaterThan(160);
    expect(s.movingMs).toBe(0);
  });
});

describe('pace now', () => {
  it('is null with nothing to go on, and while standing', () => {
    expect(currentPaceSecPerMile(initial(), T0)).toBeNull();
    const s = feed(initial(), straight(3, 5));
    expect(currentPaceSecPerMile(s, T0 + 5000)).toBeNull();
    const stood = feed(initial(), [...straight(3, 60), ...Array.from({ length: 40 }, (_, i) => fix(61 + i, 180))]);
    expect(currentPaceSecPerMile(stood, T0 + 100_000)).toBeNull();
  });

  it('is right for a steady 3 m/s', () => {
    const s = feed(initial(), straight(3, 120));
    const pace = currentPaceSecPerMile(s, T0 + 120_000);
    expect(pace).not.toBeNull();
    expect(Math.abs((pace as number) - METERS_PER_MILE / 3)).toBeLessThan(15);
  });

  it('follows a change of speed within the window', () => {
    const s = feed(initial(), [...straight(4, 60), ...straight(2, 45, { fromSec: 60, startM: 240 }).slice(1)]);
    const pace = currentPaceSecPerMile(s, T0 + 105_000) as number;
    expect(Math.abs(pace - METERS_PER_MILE / 2)).toBeLessThan(40);
  });

  it('goes quiet once the fixes are old', () => {
    const s = feed(initial(), straight(3, 120));
    expect(currentPaceSecPerMile(s, T0 + 200_000)).toBeNull();
  });
});

describe('signalQuality', () => {
  it('goes from searching to good, weak and lost', () => {
    let s = initial();
    expect(signalQuality(s, T0)).toBe('searching');
    s = feed(s, straight(3, 5, { acc: 400 }));
    expect(signalQuality(s, T0 + 5000)).toBe('searching');
    s = feed(s, straight(3, 10, { fromSec: 6, startM: 18 }));
    expect(signalQuality(s, T0 + 16_000)).toBe('good');
    s = feed(s, straight(3, 4, { fromSec: 17, startM: 51, acc: 90 }));
    expect(signalQuality(s, T0 + 21_000)).toBe('weak');
    expect(signalQuality(s, T0 + 60_000)).toBe('lost');
  });
});

describe('limits', () => {
  it('never counts past 100 miles', () => {
    let s = feed(initial(), straight(5, 20));
    s = { ...s, distM: 100 * METERS_PER_MILE - 10 };
    s = feed(s, straight(5, 60, { fromSec: 21, startM: 105 }));
    expect(s.distM).toBe(100 * METERS_PER_MILE);
    expect(miles(s)).toBe(100);
  });

  it('never produces NaN totals from bad input', () => {
    const junk = [
      { t: T0, lat: NaN, lon: NaN, acc: NaN },
      { t: T0 + 1000, lat: 36.9, lon: -86.4, acc: null },
      { t: Infinity, lat: 36.9, lon: -86.4, acc: 5 },
      { t: T0 + 2000, lat: 36.9, lon: -86.4, acc: 5 },
      { t: T0 + 3000, lat: 36.9001, lon: -86.4, acc: 5 },
    ] as Fix[];
    const s = feed(initial(), junk);
    for (const v of [s.distM, s.movingMs, s.gapMs, s.splitStartMs]) expect(Number.isFinite(v)).toBe(true);
  });

  it('says whether there is enough to log', () => {
    expect(isUseful(null)).toBe(false);
    expect(isUseful(initial())).toBe(false);
    expect(isUseful({ distM: MIN_USEFUL_M - 1 })).toBe(false);
    expect(isUseful({ distM: MIN_USEFUL_M })).toBe(true);
  });
});

describe('what is kept on the phone', () => {
  const COORD_KEY = /lat|lon|coord|anchor|prev|smooth|window|heading|altitude/i;

  it('keeps totals only: no positions, no fix times', () => {
    const s = feed(initial(), straight(3, 700));
    const draft = toDraft(s);
    expect(Object.keys(draft).sort()).toEqual(['distM', 'gapMs', 'gaps', 'movingMs', 'partial', 'restarts', 'splitStartMs', 'splits']);
    const text = JSON.stringify(draft);
    expect(text).not.toMatch(COORD_KEY);
    // Nothing in it is a coordinate of the track or a time of day.
    expect(text).not.toContain('36.9');
    expect(text).not.toContain('86.4');
    expect(text).not.toContain(String(T0).slice(0, 6));
  });

  it('round trips the totals and marks the run as restarted and short', () => {
    const s = feed(initial(), straight(3, 700));
    const back = fromDraft(JSON.parse(JSON.stringify(toDraft(s)))) as GpsState;
    expect(back.distM).toBeCloseTo(s.distM, 1);
    expect(back.movingMs).toBe(Math.round(s.movingMs));
    expect(back.splits).toEqual(s.splits);
    expect(back.anchor).toBeNull();
    expect(back.prev).toBeNull();
    expect(back.smooth).toBeNull();
    expect(back.window).toEqual([]);
    expect(back.restarts).toBe(1);
    expect(back.partial).toBe(true);
    expect(isShort(back)).toBe(true);
  });

  it('counts on from the next good fix after a restart, with nothing for the time away', () => {
    const s = feed(initial(), straight(3, 300)); // 900 m
    let back = fromDraft(toDraft(s)) as GpsState;
    back = feed(back, straight(3, 300, { fromSec: 900, startM: 2700 }));
    short(back.distM, 1800, 20);
    // The mile mark was passed, but the mile had a hole in it: no split.
    expect(back.splits).toHaveLength(0);
  });

  it('drops anything extra slipped into a draft, including positions', () => {
    const d = cleanGpsDraft({ ...toDraft(initial()), lat: 36.9, lon: -86.4, anchor: { lat: 1, lon: 2 }, route: [[1, 2]] });
    expect(d).not.toBeNull();
    expect(JSON.stringify(d)).not.toMatch(COORD_KEY);
    expect(JSON.stringify(d)).not.toContain('route');
  });

  it('rejects garbage', () => {
    const ok = toDraft(feed(initial(), straight(3, 700)));
    expect(cleanGpsDraft(ok)).toEqual(ok);
    for (const bad of [
      null,
      'x',
      [],
      {},
      { ...ok, distM: -1 },
      { ...ok, distM: NaN },
      { ...ok, distM: 1e9 },
      { ...ok, movingMs: '5' },
      { ...ok, gaps: 1.5 },
      { ...ok, partial: 'yes' },
      { ...ok, splits: 'none' },
      { ...ok, splits: [{ mi: 2, sec: 500 }] },
      { ...ok, splits: [{ mi: 1, sec: -4 }] },
      { ...ok, splits: Array.from({ length: 31 }, (_, i) => ({ mi: i + 1, sec: 500 })) },
    ]) {
      expect(cleanGpsDraft(bad)).toBeNull();
      expect(fromDraft(bad)).toBeNull();
    }
  });
});
