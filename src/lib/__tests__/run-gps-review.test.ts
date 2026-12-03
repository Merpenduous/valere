// What the review of GPS run tracking found, each pinned by a test: standing
// still, pauses, times that cannot be right, the 180° line, rough fixes that
// are not jumps, and location that must not stay on. The jitter grid is the
// reviewer's own simulation (same noise model, same seeds).
import { describe, expect, it } from '@jest/globals';

import {
  addFix,
  addFixes,
  type Fix,
  FUTURE_FIX_MS,
  GPS_WALL_CAP_MS,
  type GpsState,
  initial,
  MAX_FIX_AGE_MS,
  METERS_PER_MILE,
  PAUSE_GPS_OFF_MS,
  restarted,
  signalQuality,
  toDraft,
  trackingDue,
} from '../run-gps';

const EARTH_M = 6_371_008.8;
const DEG = 180 / Math.PI;

/** A point `north` and `east` metres from a starting place. */
function at(north: number, east: number, lat0 = 37, lon0 = -86) {
  let lon = lon0 + (east / (EARTH_M * Math.cos(lat0 / DEG))) * DEG;
  if (lon > 180) lon -= 360;
  if (lon < -180) lon += 360;
  return { lat: lat0 + (north / EARTH_M) * DEG, lon };
}

// ---------- The reviewer's noise: a slow wander (AR(1)) or plain scatter around the true position ----------

/** The reviewer's generator: the same seeds give the same runs. */
function noise(seed0: number) {
  let seed = seed0;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  return () => {
    let u = 0;
    while (!u) u = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
  };
}

type Path = (sec: number) => { n: number; e: number };

/** `secs` seconds along `path`, one fix a second, each off by noise of size `sigma` that carries over from fix to fix by `ar`. */
function simulate(path: Path, secs: number, sigma: number, ar: number, acc: number, seed: number): GpsState {
  const gauss = noise(seed);
  let s = initial();
  let dn = sigma * gauss();
  let de = sigma * gauss();
  for (let i = 0; i <= secs; i++) {
    dn = ar * dn + Math.sqrt(1 - ar * ar) * sigma * gauss();
    de = ar * de + Math.sqrt(1 - ar * ar) * sigma * gauss();
    const p = path(i);
    s = addFix(s, { t: i * 1000, ...at(p.n + dn, p.e + de), acc }, i * 1000, false);
  }
  return s;
}

const straight =
  (mps: number): Path =>
  (i) => ({ n: 0, e: mps * i });
const SEEDS = [97, 194, 291, 388, 485];
/** The mean over the reviewer's five seeds. */
function five(path: Path, secs: number, sigma: number, ar: number, acc: number) {
  const runs = SEEDS.map((seed) => simulate(path, secs, sigma, ar, acc, seed));
  return {
    meanM: runs.reduce((sum, s) => sum + s.distM, 0) / runs.length,
    maxM: Math.max(...runs.map((s) => s.distM)),
    splits: runs.reduce((sum, s) => sum + s.splits.length, 0),
    partial: runs.filter((s) => s.partial).length,
  };
}

/** σ (m), how much carries over from one fix to the next, and the accuracy the phone reports. A slow wander, as real fixes do. */
const WANDER = [
  [2, 0.99, 5],
  [3, 0.99, 5],
  [3, 0.98, 8],
  [5, 0.995, 8],
  [5, 0.99, 10],
  [5, 0.98, 10],
  [8, 0.99, 15],
  [10, 0.99, 20],
] as const;
/** Rougher than a phone should be: fixes that jump about by 4 to 5 m a second. */
const VIOLENT = [
  [10, 0.9, 20],
  [15, 0.95, 25],
] as const;

describe('the jitter grid: 30 minutes, the reviewer’s noise and seeds', () => {
  it('standing still adds under 30 m and no mile split (was 31 to 450 m under a slow wander)', () => {
    for (const [sigma, ar, acc] of WANDER) {
      const r = five(() => ({ n: 0, e: 0 }), 1800, sigma, ar, acc);
      expect({ sigma, ar, acc, under30: r.maxM < 30, splits: r.splits, partial: r.partial }).toEqual({ sigma, ar, acc, under30: true, splits: 0, partial: 0 });
    }
  });

  it('standing still in plain scatter of 5 m adds under 30 m and no split (was 1.2 miles and a split)', () => {
    for (const acc of [5, 10]) {
      const r = five(() => ({ n: 0, e: 0 }), 1800, 5, 0, acc);
      expect(r.meanM).toBeLessThan(30);
      expect(r.splits).toBe(0);
    }
    // The reviewer's own run of it (seed 777, from their adversarial script).
    const one = simulate(() => ({ n: 0, e: 0 }), 1800, 5, 0, 5, 777);
    expect(one.distM).toBeLessThan(30);
    expect(one.splits).toHaveLength(0);
  });

  it('even much rougher fixes add up to a fraction of what they did (was 2343 and 2553 m)', () => {
    for (const [sigma, ar, acc] of VIOLENT) expect(five(() => ({ n: 0, e: 0 }), 1800, sigma, ar, acc).meanM).toBeLessThan(250);
  });

  it('a 1.3 m/s walk stays within 3% (was up to 4.1%)', () => {
    for (const [sigma, ar, acc] of WANDER) {
      const err = five(straight(1.3), 1800, sigma, ar, acc).meanM / 2340 - 1;
      expect({ sigma, ar, acc, ok: Math.abs(err) <= 0.03 }).toEqual({ sigma, ar, acc, ok: true });
    }
  });

  it('a 3 m/s run stays within 1.5%', () => {
    for (const [sigma, ar, acc] of WANDER) {
      const err = five(straight(3), 1800, sigma, ar, acc).meanM / 5400 - 1;
      expect({ sigma, ar, acc, ok: Math.abs(err) <= 0.015 }).toEqual({ sigma, ar, acc, ok: true });
    }
  });

  it('rough fixes on a run are not jumps: the run is not marked as short (was 5 runs of 5)', () => {
    for (const [sigma, ar, acc] of [...WANDER, ...VIOLENT]) {
      expect({ sigma, ar, acc, partial: five(straight(3), 1800, sigma, ar, acc).partial }).toEqual({ sigma, ar, acc, partial: 0 });
      expect({ sigma, ar, acc, partial: five(straight(1.3), 1800, sigma, ar, acc).partial }).toEqual({ sigma, ar, acc, partial: 0 });
    }
  });

  it('standing after running stops the count too', () => {
    // Five minutes at 3 m/s (900 m), then 25 minutes standing.
    const path: Path = (i) => ({ n: 0, e: 3 * Math.min(i, 300) });
    for (const [sigma, ar, acc] of WANDER) {
      const r = five(path, 1800, sigma, ar, acc);
      expect({ sigma, ar, acc, ok: r.meanM > 880 && r.meanM < 930 }).toEqual({ sigma, ar, acc, ok: true });
    }
  });
});

describe('turns and laps with clean fixes are measured as they were', () => {
  const clean = (path: Path, secs: number) => {
    let s = initial();
    for (let i = 0; i <= secs; i++) {
      const p = path(i);
      s = addFix(s, { t: i * 1000, ...at(p.n, p.e), acc: 5 }, i * 1000, false);
    }
    return s;
  };
  const shuttle =
    (leg: number): Path =>
    (i) => {
      const d = 3 * i;
      const k = Math.floor(d / leg);
      const x = d - k * leg;
      return { n: 0, e: k % 2 ? leg - x : x };
    };

  // The numbers before the still gate, from the reviewer's script: 1507.9 m of 2000 on 50 m shuttles, 3937.6 of
  // 4000 on track laps, 2887.1 of 3000 round city blocks. All short, from the smoothing at each turn. A few metres
  // either way is where the last counted step happened to fall.
  it('50 m shuttles', () => {
    const s = clean(shuttle(50), 666);
    expect(s.distM).toBeGreaterThan(1500);
    expect(s.distM).toBeLessThanOrEqual(2000);
  });

  it('30 m shuttles are still counted: moving back and forth is not standing still', () => {
    // 1079 m of 1800 before.
    expect(clean(shuttle(30), 600).distM).toBeGreaterThan(1070);
  });

  it('track laps', () => {
    const r = 36.8;
    const st = 84.39;
    const lap = 2 * st + 2 * Math.PI * r;
    const path: Path = (i) => {
      const d = (4 * i) % lap;
      if (d < st) return { e: d, n: 0 };
      if (d < st + Math.PI * r) return { e: st + r * Math.sin((d - st) / r), n: r - r * Math.cos((d - st) / r) };
      if (d < 2 * st + Math.PI * r) return { e: st - (d - st - Math.PI * r), n: 2 * r };
      const a = (d - 2 * st - Math.PI * r) / r;
      return { e: -r * Math.sin(a), n: r + r * Math.cos(a) };
    };
    const s = clean(path, 1000);
    expect(s.distM).toBeGreaterThan(3937);
    expect(s.distM).toBeLessThanOrEqual(4000);
  });

  it('city blocks', () => {
    const path: Path = (i) => {
      const d = 3 * i;
      const k = Math.floor(d / 100);
      const x = d - k * 100;
      const base = Math.floor(k / 2) * 100;
      return { n: k % 2 ? base + x : base, e: k % 2 ? base + 100 : base + x };
    };
    const s = clean(path, 1000);
    expect(s.distM).toBeGreaterThan(2880);
    expect(s.distM).toBeLessThanOrEqual(3000);
  });
});

describe('the phone’s own speed, where it reports one', () => {
  const still = (i: number, speed: number | null): Fix => ({ t: i * 1000, ...at(Math.sin(i / 20) * 12, Math.cos(i / 27) * 12), acc: 5, speed });

  it('standing is standing whatever the positions do, once the speed readings have proved real', () => {
    let s = initial();
    for (let i = 0; i <= 60; i++) s = addFix(s, { t: i * 1000, ...at(0, 3 * i), acc: 5, speed: 3 }, i * 1000, false);
    const ran = s.distM;
    expect(ran).toBeGreaterThan(160);
    // Ten minutes at a standstill by the phone's speed, with positions drifting 12 m either way.
    for (let i = 61; i <= 660; i++) s = addFix(s, { ...still(i, 0), ...at(Math.sin(i / 20) * 12, 180 + Math.cos(i / 27) * 12) }, i * 1000, false);
    expect(s.distM - ran).toBeLessThan(15);
    expect(s.moving).toBe(false);
  });

  it('a phone that always says 0 is not believed: the run is still measured', () => {
    let s = initial();
    for (let i = 0; i <= 600; i++) s = addFix(s, { t: i * 1000, ...at(0, 3 * i), acc: 5, speed: 0 }, i * 1000, false);
    expect(s.distM).toBeGreaterThan(1780);
    // Nor is "no speed" (null, or iOS's -1) ever read as standing.
    for (const speed of [null, -1]) {
      let x = initial();
      for (let i = 0; i <= 600; i++) x = addFix(x, { t: i * 1000, ...at(0, 3 * i), acc: 5, speed }, i * 1000, false);
      expect(x.distM).toBeGreaterThan(1780);
    }
  });

  it('short shuttles the positions cannot show are counted when the phone reports the speed', () => {
    let without = initial();
    let withSpeed = initial();
    for (let i = 0; i <= 600; i++) {
      const d = 3 * i;
      const k = Math.floor(d / 20);
      const x = d - k * 20;
      const f = { t: i * 1000, ...at(0, k % 2 ? 20 - x : x), acc: 5 };
      without = addFix(without, f, i * 1000, false);
      withSpeed = addFix(withSpeed, { ...f, speed: 3 }, i * 1000, false);
    }
    // 20 m legs: the smoothing eats most of it either way (it always has), but it is not nothing.
    expect(withSpeed.distM).toBeGreaterThan(500);
    expect(withSpeed.distM).toBeGreaterThan(without.distM);
  });
});

describe('a pause is a pause', () => {
  /** 300 s at 3 m/s east, clean fixes: 900 m, less the last few the smoothing has not caught up with. */
  function ran(): GpsState {
    let s = initial();
    for (let i = 0; i <= 300; i++) s = addFix(s, { t: i * 1000, ...at(0, 3 * i), acc: 5 }, i * 1000, false);
    return s;
  }

  it('walking about indoors during a pause, with only rough fixes, adds nothing (was 123 m)', () => {
    let s = ran();
    const before = s.distM;
    // Paused for 100 s: 100 m north, inside, every fix too rough to use.
    for (let i = 301; i <= 400; i++) s = addFix(s, { t: i * 1000, ...at(i - 300, 900), acc: 60 }, 300_000, true);
    expect(s.anchor).toBeNull();
    // Resumed 100 m from where the pause began: 30 m of running.
    for (let i = 401; i <= 410; i++) s = addFix(s, { t: i * 1000, ...at(100, 900 + 3 * (i - 400)), acc: 5 }, 300_000 + (i - 400) * 1000, false);
    expect(s.distM - before).toBeLessThanOrEqual(30);
    expect(s.partial).toBe(false);
    expect(s.gaps).toBe(0);
  });

  it('a pause with no fixes at all during it adds nothing either (was 123 m)', () => {
    let s = ran();
    const before = s.distM;
    for (let i = 401; i <= 410; i++) s = addFix(s, { t: i * 1000, ...at(100, 900 + 3 * (i - 400)), acc: 5 }, 300_000 + (i - 400) * 1000, false);
    expect(s.distM - before).toBeLessThanOrEqual(30);
    expect(s.partial).toBe(false);
    // And carries on counting from there.
    for (let i = 411; i <= 470; i++) s = addFix(s, { t: i * 1000, ...at(100, 900 + 3 * (i - 400)), acc: 5 }, 300_000 + (i - 400) * 1000, false);
    expect(s.distM - before).toBeGreaterThan(195);
    expect(s.distM - before).toBeLessThanOrEqual(210);
  });

  it('a long silent pause is not a lost signal: the run is not marked as short (was partial)', () => {
    let s = ran();
    const before = s.distM;
    // Ten minutes paused, 500 m away at the end of it, not one fix in between.
    for (let i = 901; i <= 960; i++) s = addFix(s, { t: i * 1000, ...at(500, 900 + 3 * (i - 900)), acc: 5 }, 300_000 + (i - 900) * 1000, false);
    expect(s.partial).toBe(false);
    expect(s.gaps).toBe(0);
    expect(s.distM - before).toBeGreaterThan(165);
    expect(s.distM - before).toBeLessThanOrEqual(180);
  });

  it('a real gap in the signal while the clock runs is still a gap', () => {
    let s = ran();
    // Three silent minutes with the run clock going, 540 m on.
    for (let i = 481; i <= 500; i++) s = addFix(s, { t: i * 1000, ...at(0, 3 * i), acc: 5 }, i * 1000, false);
    expect(s.partial).toBe(true);
    expect(s.gaps).toBe(1);
  });
});

describe('times that cannot be right', () => {
  const T0 = Date.UTC(2026, 11, 1, 15, 0, 0);
  const fix = (i: number, t = T0 + i * 1000): Fix => ({ t, ...at(0, 3 * i), acc: 5 });
  /** Ten minutes at 3 m/s, each fix arriving as it is made, `change` applied to the fix times. */
  function run(change: (i: number, t: number) => number, arrives: (i: number) => number | undefined = (i) => T0 + i * 1000): GpsState {
    let s = initial();
    for (let i = 0; i <= 600; i++) s = addFix(s, fix(i, change(i, T0 + i * 1000)), i * 1000, false, arrives(i));
    return s;
  }

  it('one fix stamped an hour ahead is dropped and the run goes on (was: GPS dead, 142 m of 1800, signal "good")', () => {
    const s = run((i, t) => (i === 50 ? t + 3_600_000 : t));
    expect(s.distM).toBeGreaterThan(1780);
    expect(s.distM).toBeLessThanOrEqual(1800);
    expect(s.partial).toBe(false);
    expect(s.rejected).toBe(1);
    expect(s.lastFixT).toBe(T0 + 600_000);
    expect(signalQuality(s, T0 + 600_000)).toBe('good');
  });

  it('the same without knowing when fixes arrive: three fixes behind it and counting starts again', () => {
    const s = run(
      (i, t) => (i === 50 ? t + 3_600_000 : t),
      () => undefined,
    );
    expect(s.distM).toBeGreaterThan(1760);
    expect(s.distM).toBeLessThanOrEqual(1800);
    expect(signalQuality(s, T0 + 600_000)).toBe('good');
  });

  it('the phone’s clock set back an hour mid-run loses a moment, not the rest of the run (was 892 m of 1800)', () => {
    // Fix times and the arrival clock both go back an hour at 300 s.
    const back = (i: number, t: number) => (i > 300 ? t - 3_600_000 : t);
    const s = run(back, (i) => back(i, T0 + i * 1000));
    expect(s.distM).toBeGreaterThan(1780);
    expect(s.distM).toBeLessThanOrEqual(1800);
    expect(signalQuality(s, back(600, T0 + 600_000))).toBe('good');
    // Without the arrival clock it takes three fixes to be sure.
    const blind = run(back, () => undefined);
    expect(blind.distM).toBeGreaterThan(1770);
  });

  it('a last fix far from now, either way round, reads as lost and never as good', () => {
    const s = run((i, t) => t);
    expect(signalQuality(s, T0 + 600_000 + 5_000)).toBe('good');
    expect(signalQuality(s, T0 + 600_000 + 21_000)).toBe('lost');
    expect(signalQuality(s, T0 + 600_000 - 3_600_000)).toBe('lost');
  });

  it('fixes stamped impossibly against the phone’s clock are all dropped, and the signal says so', () => {
    const ahead = run((i, t) => t + FUTURE_FIX_MS + 60_000);
    expect(ahead.distM).toBe(0);
    expect(ahead.rejected).toBe(601);
    expect(signalQuality(ahead, T0 + 600_000)).toBe('searching');
    const old = run((i, t) => t - MAX_FIX_AGE_MS - 60_000);
    expect(old.distM).toBe(0);
    // A good run whose fixes then all turn up an hour ahead: lost within 20 seconds, not "good".
    let s = initial();
    for (let i = 0; i <= 300; i++) s = addFix(s, fix(i), i * 1000, false, T0 + i * 1000);
    for (let i = 301; i <= 330; i++) s = addFix(s, fix(i, T0 + i * 1000 + 3_600_000), i * 1000, false, T0 + i * 1000);
    expect(signalQuality(s, T0 + 330_000)).toBe('lost');
  });

  it('a batch that arrives a little late is still placed by its own times', () => {
    let s = initial();
    for (let i = 0; i <= 60; i++) s = addFix(s, fix(i), i * 1000, false, T0 + i * 1000);
    const late = Array.from({ length: 60 }, (_, k) => fix(61 + k));
    s = addFixes(s, late, (t) => ({ clockMs: t - T0, paused: false }), T0 + 200_000);
    expect(s.distM).toBeGreaterThan(345);
    expect(s.rejected).toBe(0);
  });
});

describe('across the 180° line', () => {
  it('measures a run that crosses it (was 100 miles for 1800 m)', () => {
    let s = initial();
    for (let i = 0; i <= 600; i++) s = addFix(s, { t: i * 1000, ...at(0, 3 * i, 0, 179.995), acc: 5 }, i * 1000, false);
    expect(s.distM).toBeGreaterThan(1780);
    expect(s.distM).toBeLessThanOrEqual(1800);
    expect(s.splits).toHaveLength(1);
    expect(s.splits[0].sec).toBeGreaterThan(530);
    // The same going the other way, and at a latitude where a degree of longitude is short.
    let west = initial();
    for (let i = 0; i <= 600; i++) west = addFix(west, { t: i * 1000, ...at(0, -3 * i, 60, -179.99), acc: 5 }, i * 1000, false);
    expect(west.distM).toBeGreaterThan(1780);
    expect(west.distM).toBeLessThanOrEqual(1800 + 1);
    expect(Math.abs(west.smooth?.lon ?? 0)).toBeLessThanOrEqual(180);
  });
});

describe('never measuring for ever', () => {
  const T = Date.UTC(2026, 11, 1, 15, 0, 0);

  it('a run paused for 15 minutes has location switched off until it is resumed', () => {
    const paused = { startedAt: T, pausedAt: T + 600_000 };
    expect(trackingDue(paused, T + 600_000 + PAUSE_GPS_OFF_MS - 1)).toBe('on');
    expect(trackingDue(paused, T + 600_000 + PAUSE_GPS_OFF_MS)).toBe('paused_long');
    expect(trackingDue(paused, T + 600_000 + 3 * PAUSE_GPS_OFF_MS)).toBe('paused_long');
    // Resumed: on again.
    expect(trackingDue({ startedAt: T, pausedAt: null }, T + 600_000 + 3 * PAUSE_GPS_OFF_MS)).toBe('on');
    expect(PAUSE_GPS_OFF_MS).toBe(15 * 60_000);
  });

  it('six hours after the start it goes off for good, paused or not', () => {
    expect(trackingDue({ startedAt: T, pausedAt: null }, T + GPS_WALL_CAP_MS - 1)).toBe('on');
    expect(trackingDue({ startedAt: T, pausedAt: null }, T + GPS_WALL_CAP_MS)).toBe('over');
    expect(trackingDue({ startedAt: T, pausedAt: T + 60_000 }, T + GPS_WALL_CAP_MS)).toBe('over');
    // A clock set back is no time at all.
    expect(trackingDue({ startedAt: T, pausedAt: T + 60_000 }, T - 3_600_000)).toBe('on');
  });

  it('switched back on after a long pause: counting starts afresh, and a slow start is owned up to', () => {
    let s = initial();
    for (let i = 0; i <= 300; i++) s = addFix(s, { t: i * 1000, ...at(0, 3 * i), acc: 5 }, i * 1000, false);
    const before = s.distM;
    // Paused for 20 minutes; location went off at 15. Resumed at 1500 s on the wall clock, 300 s on the run clock.
    const again = restarted(s, 300_000);
    expect(again).toMatchObject({ anchor: null, prev: null, smooth: null, slow: null, base: null, lastFixT: null, warm: 0, dark: 300_000 });
    expect(again.distM).toBe(before);
    expect(signalQuality(again, 1_500_000)).toBe('searching');
    // The phone finds them 5 s after resuming, 200 m from where they paused: nothing for the 200 m, nothing lost.
    let quick = again;
    for (let i = 5; i <= 65; i++) quick = addFix(quick, { t: (1500 + i) * 1000, ...at(200, 900 + 3 * i), acc: 5 }, 300_000 + i * 1000, false);
    expect(quick.partial).toBe(false);
    expect(quick.dark).toBeNull();
    expect(quick.distM - before).toBeGreaterThan(165);
    expect(quick.distM - before).toBeLessThanOrEqual(180);
    // The phone takes 40 s to find them: 120 m were run unmeasured, and the run says it is short.
    let slow = again;
    for (let i = 40; i <= 100; i++) slow = addFix(slow, { t: (1500 + i) * 1000, ...at(200, 900 + 3 * i), acc: 5 }, 300_000 + i * 1000, false);
    expect(slow.partial).toBe(true);
    expect(slow.gaps).toBe(1);
    expect(slow.gapMs).toBe(40_000);
    expect(slow.distM - before).toBeLessThanOrEqual(180);
  });
});

describe('nothing new is kept', () => {
  it('the draft is still totals only, with none of the new positions in it', () => {
    let s = initial();
    for (let i = 0; i <= 700; i++) s = addFix(s, { t: i * 1000, ...at(0, 3 * i), acc: 5, speed: 3 }, i * 1000, false);
    expect(s.slow).not.toBeNull();
    expect(s.base).not.toBeNull();
    expect(s.distM).toBeGreaterThan(METERS_PER_MILE);
    const d = toDraft(s);
    expect(Object.keys(d).sort()).toEqual(['distM', 'gapMs', 'gaps', 'movingMs', 'partial', 'restarts', 'splitStartMs', 'splits']);
    expect(JSON.stringify(d)).not.toMatch(/lat|lon|anchor|prev|smooth|slow|base|speed/);
  });
});
