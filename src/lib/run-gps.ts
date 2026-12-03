// Measuring a run from the phone's location: which fixes to believe, how far
// they add up to, mile splits, moving time and pace. Pure functions only.
// Nothing here reads the time, touches the network or imports from Expo, so
// the same code is exact in tests.
//
// Privacy: where the runner is never leaves this module's in-memory state. The
// only coordinates kept are the last counted point (`anchor`), the last
// believed fix (`prev`) and three smoothed positions (`smooth`, `slow`,
// `base`), and `toDraft` drops all of them: nothing that says where a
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
/** Movement smaller than this (or than the fix's own uncertainty, see below) is taken to be jitter, not running. */
export const MIN_MOVE_M = 5;
/**
 * A step is counted once it is this many times the fix's reported uncertainty
 * from the last counted point (and never less than `MIN_MOVE_M`). Short steps
 * between rough fixes add the sideways wobble to the distance.
 */
export const STEP_ACC_FACTOR = 0.75;
/**
 * Positions are smoothed over about this long before distance is measured
 * between them. Raw fixes wobble by a few metres even standing still, and
 * adding up the wobble is how a tracker invents distance. The cost is a few
 * metres lost at each sharp turn-around.
 */
export const SMOOTH_MS = 2_000;
/** Faster than this between two fixes is a jump, not a runner (about 3:20 a mile). */
export const MAX_SPEED_MPS = 8;
/**
 * ...after allowing for how uncertain the two fixes say they are: this many
 * times the sum of their accuracy radii. Two rough fixes some metres apart
 * are ordinary noise, not a jump. (Fixes that scatter further than they say
 * they can are still thrown out, and enough of them still mark the run as
 * short: a phone that understates its uncertainty is not measuring well.)
 */
export const JUMP_ACC_FACTOR = 1;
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

// Standing still. A phone that is not moving still reports positions that
// wander by metres, and adding the wander up invents distance. So nothing is
// counted until the position has really gone somewhere: the "still gate".
// It compares a quick average of the position (`slow`) with a much slower one
// (`base`). While someone moves, the quick one runs ahead of the slow one by
// their speed times the difference in the two averaging times; while they
// stand, both settle on the same spot however the fixes wander.
/** The quick average looks back about this long. */
export const GATE_FAST_MS = 7_000;
/** The slow average looks back about this long while standing still... */
export const GATE_SLOW_MS = 60_000;
/** ...and this long once moving, so that stopping is noticed within about a minute. */
export const GATE_SLOW_MOVING_MS = 20_000;
/**
 * Standing turns into moving when the quick average is further from the slow
 * one than this many times the fix's reported uncertainty...
 */
export const STILL_ACC_FACTOR = 1.25;
/** ...and never less than this. */
export const STILL_MIN_M = 8;
/**
 * Running back and forth over a short stretch hardly moves the quick average
 * at all. So standing also turns into moving when the lightly smoothed
 * position itself (`smooth`) is this many times the reported uncertainty
 * from the slow average, and never less than `FAR_MIN_M`: too far for
 * wobble, however brief. Half as far is enough to stay moving.
 */
export const FAR_ACC_FACTOR = 2.5;
export const FAR_MIN_M = 12;
/** Moving turns back into standing when the two averages have been this close (about 0.3 m/s)... */
export const STOP_DRIFT_M = 3;
/** ...for this long. Running back and forth brings them together for a moment at every turn. */
export const STOP_HOLD_MS = 10_000;
/**
 * Phones that report their own speed (from the satellite signal, not from the
 * positions) know very well when they are not moving. Below this the runner
 * is standing, and at `MOVING_MPS` or more they are moving, whatever the
 * positions say. Only believed from a phone that has reported a real speed
 * during this run: some report 0 for "don't know".
 */
export const STILL_SPEED_MPS = 0.3;
/** A reported speed at or above this shows the phone's speed readings are real. */
export const SPEED_ALIVE_MPS = 1;
/** Reported speed is smoothed over about this long. */
export const SPEED_SMOOTH_MS = 4_000;
/** "Pace now" looks back this far... */
export const PACE_WINDOW_MS = 30_000;
/** ...and needs this much ground and this much time in it before it says anything. */
export const PACE_MIN_M = 20;
export const PACE_MIN_MS = 8_000;
/** No fix for this long (while not paused) and the signal is lost. */
export const LOST_MS = 20_000;

// Times that cannot be right. A fix carries its own time, and one wrong time
// must never stop the fixes after it from being used.
/** A fix stamped later than this after the moment it arrived is not believed. */
export const FUTURE_FIX_MS = 10_000;
/** Nor is one stamped longer ago than this (fixes can arrive late in batches, but not this late). */
export const MAX_FIX_AGE_MS = 10 * 60_000;
/** A fix this far behind the newest one seen is not just late or out of order... */
export const RESYNC_MS = 10_000;
/** ...and this many of those in a row mean the phone's clock moved: counting starts again from them. */
export const STALE_TO_RESYNC = 3;
/** The run clock standing still for longer than this between two fixes was a pause. */
export const PAUSE_SLACK_MS = 1_000;

// Never measuring for ever. The run screen switches location off when either is reached.
/** Paused for this long: location goes off (and the screen may sleep). It comes back on when the run is resumed. */
export const PAUSE_GPS_OFF_MS = 15 * 60_000;
/** This long after the timer started, location goes off for good, however often the run was paused and resumed. */
export const GPS_WALL_CAP_MS = 6 * 60 * 60_000;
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

/**
 * One reading from the phone. `t` is the reading's own time in ms, not when
 * it arrived. `speed` is the phone's own speed reading in m/s, when it gives
 * one (null, missing or negative when it does not).
 */
export type Fix = { t: number; lat: number; lon: number; acc: number | null; speed?: number | null };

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
  | 'failed'
  /** Stopped (the screen was left, the run ended) before it had started. Nothing is on. */
  | 'cancelled';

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
  /** The last fix believed, whether or not it moved the distance on, with its uncertainty and the run clock at it. */
  prev: (Point & { acc: number; clockMs: number }) | null;
  /** Where the runner is taken to be: the believed fixes with the wobble smoothed out. Distance is measured to this. */
  smooth: Point | null;
  /** The still gate's quick and slow averages of the position (see `GATE_FAST_MS`), and the time of the fix they began from. */
  slow: Point | null;
  base: Point | null;
  gateSince: number;
  /** The still gate: false while the runner is taken to be standing, and nothing is counted. */
  moving: boolean;
  /** While moving: since when the two averages have been close together, or null when they are apart. */
  calmSince: number | null;
  /** The phone's own speed, smoothed, and whether its speed readings have proved real. */
  speed: number | null;
  speedSeen: boolean;
  /** Fixes in a row stamped well before the newest one seen. */
  stale: number;
  /** The run clock when GPS was switched back on mid-run, until the first fix after it is counted from. */
  dark: number | null;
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
    slow: null,
    base: null,
    gateSince: 0,
    moving: false,
    calmSince: null,
    speed: null,
    speedSeen: false,
    stale: 0,
    dark: null,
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

/** Longitude brought back into -180..180. */
function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/**
 * The point a fraction `k` of the way from `from` to `to`, at time `t`. The
 * short way round: across the 180° line the longitudes differ by nearly 360
 * while the points are metres apart.
 */
function toward(from: { lat: number; lon: number }, to: { lat: number; lon: number }, k: number, t: number): Point {
  return { t, lat: from.lat + k * (to.lat - from.lat), lon: wrapLon(from.lon + k * wrapLon(to.lon - from.lon)) };
}

/** Start counting again from this fix, with nothing added for the way here. Standing, until the positions say otherwise. */
function reanchor(s: GpsState, fix: Fix & { acc: number }, clockMs: number): GpsState {
  const at = { t: fix.t, lat: fix.lat, lon: fix.lon };
  return {
    ...s,
    anchor: { ...at, clockMs },
    prev: { ...at, acc: fix.acc, clockMs },
    smooth: at,
    slow: at,
    base: at,
    gateSince: fix.t,
    moving: false,
    calmSince: null,
    jumps: 0,
    window: [{ t: fix.t, distM: s.distM }],
  };
}

/** A stretch that was not measured: the distance is now a lower bound and later miles cannot be timed. */
function unmeasured(s: GpsState, ms: number): GpsState {
  return { ...s, partial: true, gaps: s.gaps + 1, gapMs: s.gapMs + Math.max(0, ms) };
}

/** Nothing to count from: the next usable fixes find the runner afresh. */
function unanchored(s: GpsState): GpsState {
  return { ...s, anchor: null, slow: null, base: null, moving: false, calmSince: null, jumps: 0, window: [] };
}

/**
 * Take one fix into account.
 *
 * `clockMs` is the run clock's moving time at the fix (pauses taken out), so
 * mile splits are in the same time as the run's logged duration. `paused` is
 * true while the run clock is paused or the planned run is over: nothing is
 * counted then, and what is walked meanwhile is not added afterwards.
 * `receivedAt` is the phone's clock when the fix arrived, when the caller
 * knows it: a fix stamped impossibly against it is not believed.
 */
export function addFix(state: GpsState, fix: Fix, clockMs: number, paused: boolean, receivedAt?: number): GpsState {
  // 1. Nonsense never reaches the totals.
  if (!validFix(fix) || !Number.isFinite(clockMs) || clockMs < 0 || clockMs > MAX_CLOCK_MS) return state;
  const arrived = typeof receivedAt === 'number' && Number.isFinite(receivedAt) ? receivedAt : null;
  // 2. A time that cannot be right. The fix is dropped whole, and it does not become "the newest fix seen":
  //    one wrong time must not make every fix after it look late.
  if (arrived !== null && (fix.t > arrived + FUTURE_FIX_MS || fix.t < arrived - MAX_FIX_AGE_MS)) {
    return { ...state, rejected: state.rejected + 1 };
  }
  let s: GpsState = state;
  // 3. Fixes can arrive late and in batches. Each is placed by its own time; one from the past is dropped.
  if (s.lastFixT !== null && fix.t <= s.lastFixT) {
    const behind = s.lastFixT - fix.t;
    if (behind <= RESYNC_MS) return s;
    // Far behind. It is the newest fix seen that is wrong when the phone's clock says so (it was set back), or
    // when fix after fix comes in behind it. Then counting starts again from here: a few seconds are lost, not the run.
    const clockMoved = arrived !== null && s.lastFixT > arrived + FUTURE_FIX_MS;
    if (!clockMoved && s.stale + 1 < STALE_TO_RESYNC) return { ...s, stale: s.stale + 1 };
    s = { ...unanchored(s), prev: null, smooth: null, warm: 0, gaps: s.gaps + 1 };
  }
  s = { ...s, lastFixT: fix.t, stale: 0 };
  const here = { t: fix.t, lat: fix.lat, lon: fix.lon };
  const usable = usableAccuracy(fix.acc);

  // 4. Paused. This comes before everything else: nothing is counted, a rough fix is not "a lost signal", and there
  //    is nothing to count from when the run starts again, so what is walked meanwhile is never added.
  if (paused) {
    s = unanchored(s);
    if (!usable) return { ...s, rejected: s.rejected + 1, rough: s.rough + 1, warm: 0 };
    return { ...s, rough: 0, warm: s.warm + 1, prev: { ...here, acc: fix.acc as number, clockMs }, smooth: here };
  }

  // 5. Too rough to use.
  if (!usableAccuracy(fix.acc)) return { ...s, rejected: s.rejected + 1, rough: s.rough + 1, warm: 0 };
  s = { ...s, rough: 0, warm: s.warm + 1 };
  const acc = fix.acc;
  const good = { ...fix, acc };

  // 6. The run clock stood still since the last believed fix: the run was paused in between, even if no fix came
  //    during the pause. A pause the runner chose is not a gap in the signal, and nothing is counted across it.
  if (s.anchor && s.prev && fix.t - s.prev.t - (clockMs - s.prev.clockMs) > PAUSE_SLACK_MS) s = unanchored(s);

  // 7. Nothing to count from yet: wait for the signal to settle, then start from here.
  if (!s.anchor || !s.prev || !s.smooth || !s.slow || !s.base) {
    if (s.warm < WARM_UP_FIXES && acc > SHARP_ACCURACY_M) return s;
    // GPS was switched back on mid-run and took a while to find the runner: that stretch was not measured.
    if (s.dark !== null && clockMs - s.dark > GAP_MS) s = unmeasured(s, clockMs - s.dark);
    return { ...reanchor(s, good, clockMs), dark: null, accepted: s.accepted + 1 };
  }

  const { anchor, prev, smooth: was, slow: slowWas, base: baseWas } = s;
  const sincePrev = fix.t - prev.t;
  const fromPrev = haversineM(prev, fix);

  // 8. A jump no runner makes, even allowing for how rough the two fixes say they are. One bad fix is ignored;
  //    several in a row mean the old position was the bad one.
  if (fromPrev > MAX_SPEED_MPS * (sincePrev / 1000) + Math.max(MIN_MOVE_M, JUMP_ACC_FACTOR * (acc + prev.acc))) {
    if (s.jumps + 1 < JUMPS_TO_REANCHOR) return { ...s, jumps: s.jumps + 1, rejected: s.rejected + 1 };
    return { ...unmeasured(reanchor(s, good, clockMs), sincePrev), rejected: s.rejected + 1 };
  }
  s = { ...s, jumps: 0, accepted: s.accepted + 1 };

  const gap = sincePrev > GAP_MS;

  // 9. A long silence. Still in the same place: they stood there. Anywhere else: that stretch is not known, so it is not guessed.
  if (sincePrev > LONG_GAP_MS) {
    if (fromPrev < GAP_STILL_M) return reanchor(s, good, clockMs);
    return unmeasured(reanchor(s, good, clockMs), sincePrev);
  }

  // 10. Smooth the wobble out. After a gap the old smoothed position says nothing about now.
  const k = gap ? 1 : 1 - Math.exp(-sincePrev / SMOOTH_MS);
  const smooth = toward(was, fix, k, fix.t);
  const d = haversineM(anchor, smooth);

  // 11. Standing or moving? (See "Standing still" above.) The phone's own speed, where it has proved real, settles
  //     it either way; otherwise it is how far the quick average of the position has got from the slow one.
  let { speed, speedSeen } = s;
  if (typeof fix.speed === 'number' && Number.isFinite(fix.speed) && fix.speed >= 0) {
    speedSeen = speedSeen || fix.speed >= SPEED_ALIVE_MPS;
    speed = speed === null || gap ? fix.speed : speed + (1 - Math.exp(-sincePrev / SPEED_SMOOTH_MS)) * (fix.speed - speed);
  } else speed = null;
  const bySpeed = speedSeen && speed !== null ? (speed < STILL_SPEED_MPS ? 'standing' : speed >= MOVING_MPS ? 'moving' : null) : null;
  // Both averages begin from a single fix, which may itself be metres out. For their first few seconds they are plain
  // averages of every fix so far, so that first fix weighs no more than the ones after it.
  const age = prev.t - s.gateSince;
  const share = (ms: number) => Math.max(1 - Math.exp(-sincePrev / ms), age < GATE_FAST_MS ? sincePrev / (age + 2 * sincePrev) : 0);
  const slow = toward(slowWas, fix, share(GATE_FAST_MS), fix.t);
  let base = toward(baseWas, fix, share(s.moving ? GATE_SLOW_MOVING_MS : GATE_SLOW_MS), fix.t);
  const drift = haversineM(base, slow);
  const far = haversineM(base, smooth);
  const farEnough = Math.max(FAR_MIN_M, FAR_ACC_FACTOR * acc);
  let { moving, calmSince } = s;
  if (!moving) {
    moving = bySpeed === 'moving' || (bySpeed !== 'standing' && (drift > Math.max(STILL_MIN_M, STILL_ACC_FACTOR * acc) || far > farEnough));
  } else {
    calmSince = bySpeed === 'moving' || drift >= STOP_DRIFT_M || far >= farEnough / 2 ? null : (calmSince ?? prev.t);
    if (bySpeed === 'standing' || (calmSince !== null && fix.t - calmSince >= STOP_HOLD_MS)) moving = false;
  }
  if (!moving) calmSince = null;
  // Stopped: moving again has to be shown afresh from here.
  if (s.moving && !moving) base = slow;
  s = { ...s, prev: { ...here, acc, clockMs }, smooth, slow, base, moving, calmSince, speed, speedSeen };
  const window = gap ? [{ t: fix.t, distM: s.distM }] : pushWindow(s.window, fix.t, s.distM);

  // 12. Not far enough from the last counted point to be sure it is movement. The point stays, so slow progress
  //     still adds up. While standing on it, its time moves on, so time stood still is not in the next stretch.
  const near = d < Math.max(MIN_MOVE_M, STEP_ACC_FACTOR * acc);
  if (!moving) return { ...s, anchor: near ? { ...anchor, t: fix.t, clockMs } : anchor, window };
  if (near) return { ...s, window };

  // 13. Count it. Across a short gap, or from where the runner stood, this is the straight line, which is never more than was run.
  const before = s.distM;
  const distM = Math.min(MAX_DISTANCE_M, before + d);
  const segMs = fix.t - anchor.t;
  const stride = !gap && segMs > 0 && d / (segMs / 1000) >= MOVING_MPS;
  // Moving time is measured on the run clock, so it can never come to more than the run's own time.
  const clockSeg = Math.max(0, clockMs - anchor.clockMs);
  s = {
    ...s,
    distM,
    movingMs: s.movingMs + (stride ? Math.min(segMs, clockSeg) : 0),
    gaps: s.gaps + (gap ? 1 : 0),
    gapMs: s.gapMs + (gap ? sincePrev : 0),
  };

  // 14. Mile splits: where in this stretch each mile mark fell, by straight proportion.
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
    window: gap ? [{ t: fix.t, distM }] : pushWindow(s.window, fix.t, distM),
  };
}

function pushWindow(window: GpsState['window'], t: number, distM: number): GpsState['window'] {
  return [...window.filter((w) => t - w.t <= PACE_WINDOW_MS), { t, distM }];
}

/** Several fixes at once, oldest first, as the phone hands them over. */
export function addFixes(
  state: GpsState,
  fixes: Fix[],
  clockAt: (t: number) => { clockMs: number; paused: boolean },
  receivedAt?: number,
): GpsState {
  let s = state;
  for (const fix of [...fixes].sort((a, b) => a.t - b.t)) {
    if (!validFix(fix)) continue;
    const { clockMs, paused } = clockAt(fix.t);
    s = addFix(s, fix, clockMs, paused, receivedAt);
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
  // Either way round: a last fix far ahead of now is no more a live signal than one far behind.
  if (Math.abs(nowT - s.prev.t) > LOST_MS) return 'lost';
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

// ---------- Switching location off and on mid-run ----------

/**
 * GPS was switched off for a while (a long pause) and is on again. Where the
 * runner is has to be found afresh. `clockMs` is the run clock now: if the
 * first fix that can be counted from comes more than a short gap later, what
 * was run meanwhile was not measured and the run is marked as short.
 */
export function restarted(s: GpsState, clockMs: number): GpsState {
  const fresh = initial();
  return {
    ...s,
    anchor: null,
    prev: null,
    smooth: null,
    slow: null,
    base: null,
    moving: false,
    calmSince: null,
    speed: null,
    stale: 0,
    warm: 0,
    jumps: 0,
    rough: 0,
    lastFixT: null,
    window: fresh.window,
    dark: Number.isFinite(clockMs) ? Math.max(0, clockMs) : 0,
  };
}

/**
 * Whether location should be on for a run whose timer started at `startedAt`
 * and has been paused since `pausedAt` (null when it is going):
 *  - 'on': measure.
 *  - 'paused_long': paused for `PAUSE_GPS_OFF_MS`. Off until the run is resumed.
 *  - 'over': `GPS_WALL_CAP_MS` since the start. Off for good.
 * A clock set back gives negative times, which count as no time at all.
 */
export function trackingDue(clock: { startedAt: number; pausedAt: number | null }, now: number): 'on' | 'paused_long' | 'over' {
  if (now - clock.startedAt >= GPS_WALL_CAP_MS) return 'over';
  if (clock.pausedAt !== null && now - clock.pausedAt >= PAUSE_GPS_OFF_MS) return 'paused_long';
  return 'on';
}
