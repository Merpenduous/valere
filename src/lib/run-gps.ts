// Measuring a run from the phone's location: which fixes to believe, how far
// they add up to, mile splits, moving time and pace. Pure functions only.
// Nothing here reads the time, touches the network or imports from Expo, so
// the same code is exact in tests.
//
// Privacy: where the runner is never leaves this module's in-memory state. The
// only coordinates kept are the last counted point (`anchor`), the last
// believed fix (`prev`) and the smoothed position (`smooth`), and `toDraft`
// drops all three: nothing that says where a
// run went is ever written to the phone, logged or sent anywhere. What is
// saved is numbers only: metres, seconds and mile splits.

// ---------- Thresholds ----------
// Every number below is an engineering default, not a measured fact. They are
// pinned by tests so a change is deliberate, and they are meant to be tuned
// once real runs on real phones have been compared against a known distance.

/** A fix whose reported uncertainty is worse than this is not used. */
export const MAX_ACCURACY_M = 30;
/** One fix this sharp is enough to start counting from. */
export const SHARP_ACCURACY_M = 12;
/** Otherwise this many usable fixes in a row are needed first: the first fixes after a cold start are often stale or rough. */
export const WARM_UP_FIXES = 3;
/** Movement smaller than this (or than half the fix's own uncertainty) is taken to be jitter, not running. */
export const MIN_MOVE_M = 5;
/**
 * Positions are smoothed over about this long before distance is measured
 * between them. Raw fixes wobble by a few metres even standing still, and
 * adding up the wobble is how a tracker invents distance. The cost is a few
 * metres lost at each sharp turn-around.
 */
export const SMOOTH_MS = 2_000;
/** Faster than this between two fixes is a jump, not a runner (about 3:20 a mile). */
export const MAX_SPEED_MPS = 8;
/** After this many jumps in a row the old position is the one not believed any more. */
export const JUMPS_TO_REANCHOR = 3;
/** Fixes further apart than this are a gap in the signal. */
export const GAP_MS = 15_000;
/** A gap up to this long is bridged with a straight line (never more than was run). Longer and nothing is counted for it. */
export const LONG_GAP_MS = 120_000;
/** Coming out of a long gap within this distance of where it began is someone who stood still, not a hole in the run. */
export const GAP_STILL_M = 25;
/** Slower than this is not moving (slower than a 45 minute mile). */
export const MOVING_MPS = 0.6;
/** "Pace now" looks back this far... */
export const PACE_WINDOW_MS = 30_000;
/** ...and needs this much ground and this much time in it before it says anything. */
export const PACE_MIN_M = 20;
export const PACE_MIN_MS = 8_000;
/** No fix for this long (while not paused) and the signal is lost. */
export const LOST_MS = 20_000;
/** Less than this at the finish and GPS measured nothing worth logging. */
export const MIN_USEFUL_M = 50;

export const METERS_PER_MILE = 1609.344;
/** The cardio form takes no more than 100 miles, so neither does this. */
export const MAX_DISTANCE_M = 100 * METERS_PER_MILE;
/** Same limit as `RUN_SPLITS_MAX` in run.ts. */
export const MAX_SPLITS = 30;
/** Mean Earth radius (IUGG), metres. */
const EARTH_RADIUS_M = 6_371_008.8;
/** Same limit as the run timer: no run is timed past six hours. */
const MAX_CLOCK_MS = 6 * 60 * 60 * 1000;

// ---------- Types ----------

/** One reading from the phone. `t` is the reading's own time in ms, not when it arrived. */
export type Fix = { t: number; lat: number; lon: number; acc: number | null };

/** What starting, or asking to use, GPS came to. */
export type GpsAnswer =
  | 'ok'
  /** Not asked yet. */
  | 'ask'
  | 'denied'
  /** Denied, and the phone will not ask again: only Settings can change it. */
  | 'blocked'
  /** Approximate location only: too rough to measure a run. */
  | 'approximate'
  | 'services_off'
  | 'unavailable'
  | 'failed';

export type Split = { mi: number; sec: number };

type Point = { t: number; lat: number; lon: number };

export type GpsState = {
  /** Metres counted. */
  distM: number;
  /** Time in counted stretches where the runner was moving. */
  movingMs: number;
  /** Time for each whole mile, in run-clock seconds. */
  splits: Split[];
  /** Run-clock ms when the mile being run began. */
  splitStartMs: number;
  /**
   * A stretch of the run was not measured (a long gap, a jump, the app closed),
   * so the distance is short by an unknown amount and no later mile can be
   * timed honestly. Splits already recorded stay; no more are added.
   */
  partial: boolean;
  /** Stretches with no usable fixes, and how long they lasted in all. */
  gaps: number;
  gapMs: number;
  /** The app was closed mid-run and GPS started again afterwards. */
  restarts: number;
  accepted: number;
  rejected: number;

  // ----- Memory only. Never saved: `toDraft` leaves all of this out. -----
  /** The last point distance was counted to, and the run clock at it. */
  anchor: (Point & { clockMs: number }) | null;
  /** The last fix believed, whether or not it moved the distance on. */
  prev: Point | null;
  /** Where the runner is taken to be: the believed fixes with the wobble smoothed out. Distance is measured to this. */
  smooth: Point | null;
  /** Usable fixes in a row since tracking (re)started. */
  warm: number;
  /** Jumps in a row. */
  jumps: number;
  /** Unusable fixes in a row. */
  rough: number;
  /** Time of the newest fix seen, used or not. */
  lastFixT: number | null;
  /** Recent believed fixes with the distance at each, for "pace now". No positions. */
  window: { t: number; distM: number }[];
};

/** The part of the state that is kept on the phone while a run is in progress. Totals only. */
export type GpsDraft = {
  distM: number;
  movingMs: number;
  splits: Split[];
  splitStartMs: number;
  partial: boolean;
  gaps: number;
  gapMs: number;
  restarts: number;
};

export function initial(): GpsState {
  return {
    distM: 0,
    movingMs: 0,
    splits: [],
    splitStartMs: 0,
    partial: false,
    gaps: 0,
    gapMs: 0,
    restarts: 0,
    accepted: 0,
    rejected: 0,
    anchor: null,
    prev: null,
    smooth: null,
    warm: 0,
    jumps: 0,
    rough: 0,
    lastFixT: null,
    window: [],
  };
}

// ---------- Distance ----------

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Metres between two points over the ground (haversine). Height is ignored. */
export function haversineM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function validFix(fix: Fix): boolean {
  return (
    !!fix &&
    Number.isFinite(fix.t) &&
    Number.isFinite(fix.lat) &&
    Number.isFinite(fix.lon) &&
    Math.abs(fix.lat) <= 90 &&
    Math.abs(fix.lon) <= 180
  );
}

function usableAccuracy(acc: number | null): acc is number {
  return typeof acc === 'number' && Number.isFinite(acc) && acc >= 0 && acc <= MAX_ACCURACY_M;
}

/** Start counting again from this fix, with nothing added for the way here. */
function reanchor(s: GpsState, fix: Fix, clockMs: number): GpsState {
  const at = { t: fix.t, lat: fix.lat, lon: fix.lon };
  return { ...s, anchor: { ...at, clockMs }, prev: at, smooth: at, jumps: 0, window: [{ t: fix.t, distM: s.distM }] };
}

/** A stretch that was not measured: the distance is now a lower bound and later miles cannot be timed. */
function unmeasured(s: GpsState, ms: number): GpsState {
  return { ...s, partial: true, gaps: s.gaps + 1, gapMs: s.gapMs + Math.max(0, ms) };
}

/**
 * Take one fix into account.
 *
 * `clockMs` is the run clock's moving time at the fix (pauses taken out), so
 * mile splits are in the same time as the run's logged duration. `paused` is
 * true while the run clock is paused or the planned run is over: nothing is
 * counted then, and what is walked meanwhile is not added afterwards.
 */
export function addFix(state: GpsState, fix: Fix, clockMs: number, paused: boolean): GpsState {
  // 1. Nonsense never reaches the totals.
  if (!validFix(fix) || !Number.isFinite(clockMs) || clockMs < 0 || clockMs > MAX_CLOCK_MS) return state;
  // 2. Fixes can arrive late and in batches. Each is placed by its own time; one from the past is dropped.
  if (state.lastFixT !== null && fix.t <= state.lastFixT) return state;
  let s: GpsState = { ...state, lastFixT: fix.t };

  // 3. Too rough to use.
  if (!usableAccuracy(fix.acc)) return { ...s, rejected: s.rejected + 1, rough: s.rough + 1, warm: 0 };
  s = { ...s, rough: 0, warm: s.warm + 1 };
  const here = { t: fix.t, lat: fix.lat, lon: fix.lon };

  // 4. Paused: the signal is followed, but there is nothing to count from when the run starts again.
  if (paused) return { ...s, anchor: null, prev: here, smooth: here, jumps: 0, window: [] };

  // 5. Nothing to count from yet: wait for the signal to settle, then start from here.
  if (!s.anchor || !s.prev || !s.smooth) {
    if (s.warm < WARM_UP_FIXES && fix.acc > SHARP_ACCURACY_M) return s;
    return { ...reanchor(s, fix, clockMs), accepted: s.accepted + 1 };
  }

  const { anchor, prev, smooth: was } = s;
  const sincePrev = fix.t - prev.t;
  const fromPrev = haversineM(prev, fix);

  // 6. A jump no runner makes. One bad fix is ignored; several in a row mean the old position was the bad one.
  if (fromPrev > MAX_SPEED_MPS * (sincePrev / 1000) + MIN_MOVE_M) {
    if (s.jumps + 1 < JUMPS_TO_REANCHOR) return { ...s, jumps: s.jumps + 1, rejected: s.rejected + 1 };
    return { ...unmeasured(reanchor(s, fix, clockMs), sincePrev), rejected: s.rejected + 1 };
  }
  s = { ...s, jumps: 0, accepted: s.accepted + 1 };

  const gap = sincePrev > GAP_MS;

  // 7. A long silence. Still in the same place: they stood there. Anywhere else: that stretch is not known, so it is not guessed.
  if (sincePrev > LONG_GAP_MS) {
    if (fromPrev < GAP_STILL_M) return reanchor(s, fix, clockMs);
    return unmeasured(reanchor(s, fix, clockMs), sincePrev);
  }

  // 8. Smooth the wobble out. After a gap the old smoothed position says nothing about now.
  const k = gap ? 1 : 1 - Math.exp(-sincePrev / SMOOTH_MS);
  const smooth = { t: fix.t, lat: was.lat + k * (fix.lat - was.lat), lon: was.lon + k * (fix.lon - was.lon) };
  const d = haversineM(anchor, smooth);

  // 9. Not far enough from the last counted point to be sure it is movement. The point stays, so slow progress still adds up.
  if (d < Math.max(MIN_MOVE_M, 0.5 * fix.acc)) {
    return { ...s, prev: here, smooth, window: gap ? [{ t: fix.t, distM: s.distM }] : pushWindow(s.window, fix.t, s.distM) };
  }

  // 10. Count it. Across a short gap this is the straight line, which is never more than was run.
  const before = s.distM;
  const distM = Math.min(MAX_DISTANCE_M, before + d);
  const segMs = fix.t - anchor.t;
  const moving = !gap && segMs > 0 && d / (segMs / 1000) >= MOVING_MPS;
  // Moving time is measured on the run clock, so it can never come to more than the run's own time.
  const clockSeg = Math.max(0, clockMs - anchor.clockMs);
  s = {
    ...s,
    distM,
    movingMs: s.movingMs + (moving ? Math.min(segMs, clockSeg) : 0),
    gaps: s.gaps + (gap ? 1 : 0),
    gapMs: s.gapMs + (gap ? sincePrev : 0),
  };

  // 11. Mile splits: where in this stretch each mile mark fell, by straight proportion.
  if (!s.partial && distM > before) {
    const splits = [...s.splits];
    let splitStartMs = s.splitStartMs;
    let next = (splits.length + 1) * METERS_PER_MILE;
    while (distM >= next && splits.length < MAX_SPLITS) {
      const at = anchor.clockMs + ((next - before) / (distM - before)) * clockSeg;
      const sec = Math.round((at - splitStartMs) / 100) / 10;
      // A mile in no time at all is not a split (cleanRunDetail would drop it too).
      if (sec > 0) splits.push({ mi: splits.length + 1, sec });
      else break;
      splitStartMs = at;
      next = (splits.length + 1) * METERS_PER_MILE;
    }
    s = { ...s, splits, splitStartMs };
  }

  return {
    ...s,
    anchor: { ...smooth, clockMs },
    prev: here,
    smooth,
    window: gap ? [{ t: fix.t, distM }] : pushWindow(s.window, fix.t, distM),
  };
}

function pushWindow(window: GpsState['window'], t: number, distM: number): GpsState['window'] {
  return [...window.filter((w) => t - w.t <= PACE_WINDOW_MS), { t, distM }];
}

/** Several fixes at once, oldest first, as the phone hands them over. */
export function addFixes(state: GpsState, fixes: Fix[], clockAt: (t: number) => { clockMs: number; paused: boolean }): GpsState {
  let s = state;
  for (const fix of [...fixes].sort((a, b) => a.t - b.t)) {
    if (!validFix(fix)) continue;
    const { clockMs, paused } = clockAt(fix.t);
    s = addFix(s, fix, clockMs, paused);
  }
  return s;
}

// ---------- Reading the state ----------

/** Miles counted, to the hundredth. */
export function miles(s: Pick<GpsState, 'distM'>): number {
  return Math.round((s.distM / METERS_PER_MILE) * 100) / 100;
}

/** Whether GPS measured enough to be worth logging. */
export function isUseful(s: Pick<GpsState, 'distM'> | null | undefined): boolean {
  return !!s && s.distM >= MIN_USEFUL_M;
}

/** Pace over the last half minute in seconds per mile, or null when there is too little to go on (standing, or no signal). */
export function currentPaceSecPerMile(s: GpsState, nowT: number): number | null {
  const w = s.window.filter((x) => nowT - x.t <= PACE_WINDOW_MS);
  if (w.length < 2) return null;
  const first = w[0];
  const last = w[w.length - 1];
  const m = last.distM - first.distM;
  const ms = last.t - first.t;
  if (m < PACE_MIN_M || ms < PACE_MIN_MS) return null;
  return (ms / 1000 / m) * METERS_PER_MILE;
}

export type Signal = 'searching' | 'good' | 'weak' | 'lost';

/** How the signal is doing, for one line on the run screen. */
export function signalQuality(s: GpsState, nowT: number): Signal {
  if (!s.prev) return 'searching';
  if (nowT - s.prev.t > LOST_MS) return 'lost';
  if (s.rough >= WARM_UP_FIXES) return 'weak';
  return 'good';
}

/** Whether the distance is known to be short: part of the run was not measured. */
export function isShort(s: Pick<GpsState, 'partial' | 'restarts'>): boolean {
  return s.partial || s.restarts > 0;
}

// ---------- Kept on the phone mid-run ----------

const isNum = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
const isCount = (v: unknown): v is number => isNum(v, 100_000) && Number.isInteger(v);

/** What is kept while a run is in progress: totals only. No positions and no times of day. */
export function toDraft(s: GpsState): GpsDraft {
  return {
    distM: Math.round(s.distM * 10) / 10,
    movingMs: Math.round(s.movingMs),
    splits: s.splits.map((x) => ({ mi: x.mi, sec: x.sec })),
    splitStartMs: Math.round(s.splitStartMs),
    partial: s.partial,
    gaps: s.gaps,
    gapMs: Math.round(s.gapMs),
    restarts: s.restarts,
  };
}

/** A kept draft, rebuilt field by field, or null when any of it is wrong. Nothing that is not named here survives. */
export function cleanGpsDraft(raw: unknown): GpsDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const x = raw as Record<string, unknown>;
  if (!isNum(x.distM, MAX_DISTANCE_M) || !isNum(x.movingMs, MAX_CLOCK_MS) || !isNum(x.splitStartMs, MAX_CLOCK_MS)) return null;
  if (!isNum(x.gapMs, 24 * 60 * 60 * 1000) || !isCount(x.gaps) || !isCount(x.restarts) || typeof x.partial !== 'boolean') return null;
  if (!Array.isArray(x.splits) || x.splits.length > MAX_SPLITS) return null;
  const splits: Split[] = [];
  for (const raw of x.splits) {
    const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (!r || r.mi !== splits.length + 1 || !isNum(r.sec, MAX_CLOCK_MS / 1000) || r.sec <= 0) return null;
    splits.push({ mi: r.mi, sec: r.sec });
  }
  return {
    distM: x.distM,
    movingMs: x.movingMs,
    splits,
    splitStartMs: x.splitStartMs,
    partial: x.partial,
    gaps: x.gaps,
    gapMs: x.gapMs,
    restarts: x.restarts,
  };
}

/**
 * Pick a run's GPS totals back up after the app was closed. Where the runner
 * was is not known any more, and neither is how far they went meanwhile, so
 * the distance is marked as short and counting starts afresh from the next
 * good fix.
 */
export function fromDraft(raw: unknown): GpsState | null {
  const d = cleanGpsDraft(raw);
  if (!d) return null;
  return { ...initial(), ...d, partial: true, restarts: d.restarts + 1 };
}
