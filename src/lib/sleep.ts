/** A screen event read on the phone. Only these four kinds; never which apps were used. */
export type ScreenEvent = { kind: 'screenOn' | 'screenOff' | 'unlock' | 'lock'; time: number };

/** One night's sleep, keyed by the date of the evening it started (YYYY-MM-DD, local time). */
export type SleepEntry = {
  night: string;
  bedtime: number;
  wakeTime: number;
  minutes: number;
  source: 'phone' | 'manual';
  /** Last time the phone was put down that night, when the window came from the phone. */
  phoneDown?: number | null;
  /** First unlock the next morning. */
  phoneUp?: number | null;
  /** Brief phone checks during the night. */
  wakeUps?: number | null;
  /** How rested you felt, 1 to 5. */
  rested?: number | null;
};

/** What the phone suggests for a night, before you confirm it. */
export type SleepSuggestion = {
  night: string;
  phoneDown: number;
  phoneUp: number;
  bedtime: number;
  wakeTime: number;
  minutes: number;
  wakeUps: number;
};

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Uses shorter than this (checking the time) don't end the night by themselves. */
export const BRIEF_USE_MS = 3 * MIN;
/** From this hour, any unlock is the first unlock of the morning, however short. */
export const MORNING_HOUR = 6;
/** From this hour until MORNING_HOUR, a quick look is the start of the morning unless the phone is then left alone. */
export const EARLY_HOUR = 4;
/** Left alone this long after an early look, you went back to sleep. */
export const BACK_TO_SLEEP_MS = HOUR;
/** Lying awake: a use up to this long, between these hours, with the phone left alone before and after. */
const AWAKE_SPELL_MS = 15 * MIN;
const AWAKE_SPELL_HOUR = 2;
const QUIET_BEFORE_SPELL_MS = 2 * HOUR;
/** A screen-off gap shorter than this isn't a night's sleep. */
export const MIN_NIGHT_MS = 3 * HOUR;
/** Most people take a little while to fall asleep after putting the phone down. */
export const FALL_ASLEEP_MS = 15 * MIN;
/** Look for the night between 6 PM and 2 PM the next day. */
const WINDOW_START_HOUR = 18;
const WINDOW_HOURS = 20;

function pad(n: number) {
  return String(n).padStart(2, '0');
}

/** The local calendar date of a time, as YYYY-MM-DD. */
export function dateKey(t: number | Date): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The night a time belongs to: before 2 PM counts as the previous evening. */
export function nightOf(t: number): string {
  const d = new Date(t);
  if (d.getHours() < WINDOW_START_HOUR - 4) d.setDate(d.getDate() - 1);
  return dateKey(d);
}

/** 6 PM on the evening of `night`, local time. */
export function windowStart(night: string): number {
  const [y, m, d] = night.split('-').map(Number);
  return new Date(y, m - 1, d, WINDOW_START_HOUR, 0, 0, 0).getTime();
}

export function windowEnd(night: string): number {
  const start = new Date(windowStart(night));
  start.setHours(start.getHours() + WINDOW_HOURS);
  return start.getTime();
}

/** A clock hour on the morning after `night`, local time. */
function morningAt(night: string, hour: number): number {
  const [y, m, d] = night.split('-').map(Number);
  return new Date(y, m - 1, d + 1, hour, 0, 0, 0).getTime();
}

/** The previous `count` nights, most recent first, as of `now`. Last night is only included once it's morning. */
export function recentNights(now: number, count: number): string[] {
  const out: string[] = [];
  const d = new Date(now);
  // Before 4 AM, last night isn't over yet.
  d.setDate(d.getDate() - 1);
  if (new Date(now).getHours() < 4) d.setDate(d.getDate() - 1);
  for (let i = 0; i < count; i++) {
    out.push(dateKey(d));
    d.setDate(d.getDate() - 1);
  }
  return out;
}

/** A stretch of phone use. `unlocked` is set when it began with an unlock, not just the screen turning on. */
type Use = { start: number; end: number; unlocked?: true };

/**
 * Turns screen events into stretches when the phone was in use. A use starts
 * when the phone is unlocked, or when the screen turns on while the phone is
 * still unlocked (it locks a while after the screen goes off, or has no lock
 * screen). It ends when the screen turns off. A locked screen that lights up
 * for a notification isn't use.
 */
export function usesFrom(events: ScreenEvent[], rangeStart: number, rangeEnd: number): Use[] {
  const sorted = [...events].sort((a, b) => a.time - b.time);
  const hasLock = sorted.some((e) => e.kind === 'unlock' || e.kind === 'lock');
  // Without lock events there's no telling when the phone locked again, so only unlocks count.
  const reportsLocking = sorted.some((e) => e.kind === 'lock');
  let open = !hasLock;
  const uses: Use[] = [];
  let current: { start: number; unlocked?: true } | null = null;
  for (const e of sorted) {
    if (e.kind === 'screenOn') {
      if (open && current === null) current = { start: e.time };
    } else if (e.kind === 'unlock') {
      if (!current?.unlocked) current = { start: e.time, unlocked: true };
      open = reportsLocking;
    } else {
      if (e.kind === 'lock') open = false;
      if (current !== null) {
        uses.push({ ...current, end: e.time });
        current = null;
      }
    }
  }
  // Still in use when the range ends (for example, reading this screen now).
  if (current !== null) uses.push({ ...current, end: Math.max(current.start, rangeEnd) });
  return uses.filter((u) => u.end >= rangeStart && u.start <= rangeEnd);
}

/**
 * Finds the night: the longest stretch between 6 PM and 2 PM without getting up
 * and using the phone. Suggests sleep from 15 minutes after the phone went down
 * until the first unlock of the morning.
 *
 * A use of 3 minutes or more ends the night, except a short one in the small
 * hours with the phone left alone before and after. A quicker look depends on
 * the time: before 4 AM it's a check during the night, from 6 AM it's the first
 * unlock, and in between it's the first unlock unless the phone was then left
 * alone for an hour.
 */
export function suggestSleep(night: string, events: ScreenEvent[]): SleepSuggestion | null {
  const ws = windowStart(night);
  const we = windowEnd(night);
  const all = usesFrom(events, ws, we);
  if (all.length === 0) return null;
  const early = morningAt(night, EARLY_HOUR);
  const morning = morningAt(night, MORNING_HOUR);
  const spellFrom = morningAt(night, AWAKE_SPELL_HOUR);

  const long = all.filter((u) => u.end - u.start >= BRIEF_USE_MS);
  const real = long.filter((u, i) => {
    if (u.start < spellFrom || u.start >= early || u.end - u.start > AWAKE_SPELL_MS) return true;
    const quietBefore = u.start - (long[i - 1]?.end ?? ws);
    const quietAfter = (long[i + 1]?.start ?? we) - u.end;
    return quietBefore < QUIET_BEFORE_SPELL_MS || quietAfter < BACK_TO_SLEEP_MS;
  });
  const checks = all.filter((u) => !real.includes(u));

  // Candidate nights between real uses, clipped to the window.
  const bounds: Use[] = [{ start: ws, end: ws }, ...real, { start: we, end: we }];
  let best: { down: number; up: number; wakeUps: number } | null = null;
  for (let i = 0; i < bounds.length - 1; i++) {
    let down = Math.max(ws, bounds[i].end);
    let up = Math.min(we, bounds[i + 1].start);
    // A gap that touches the window start has no known phone-down.
    if (down <= ws) continue;
    const inside = checks.filter((c) => c.start >= down && c.end <= up);

    // One last look right after putting the phone down moves phone-down later.
    for (const c of inside) {
      if (c.start - down <= 20 * MIN) down = c.end;
    }

    // Quick looks that could be the first unlock: real unlocks, after a night's worth of quiet.
    const looks = inside.filter((c) => c.unlocked && c.start - down >= MIN_NIGHT_MS);
    up = looks.find((c) => c.start >= morning)?.start ?? up;
    // An earlier look belongs to the morning too if the phone wasn't left alone in between.
    for (const c of looks.reverse()) {
      if (c.start >= up) continue;
      if (c.start < early || up - c.end >= BACK_TO_SLEEP_MS) break;
      up = c.start;
    }

    // Never picked up again by the end of the window: no known first unlock.
    if (up >= we || up - down < MIN_NIGHT_MS) continue;
    if (!best || up - down > best.up - best.down) {
      best = { down, up, wakeUps: inside.filter((c) => c.start > down && c.start < up).length };
    }
  }
  if (!best) return null;

  const { down, up, wakeUps } = best;
  const bedtime = Math.min(down + FALL_ASLEEP_MS, up);
  return {
    night,
    phoneDown: down,
    phoneUp: up,
    bedtime,
    wakeTime: up,
    minutes: Math.round((up - bedtime) / MIN),
    wakeUps,
  };
}

export function minutesBetween(bedtime: number, wakeTime: number): number {
  return Math.max(0, Math.round((wakeTime - bedtime) / MIN));
}

/** "7h 25m" */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** Average minutes slept and typical bed and wake times (minutes after 6 PM / midnight) over recent entries. */
export function sleepSummary(entries: SleepEntry[]) {
  const recent = [...entries].sort((a, b) => (a.night < b.night ? 1 : -1)).slice(0, 7);
  if (recent.length === 0) return null;
  const avg = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) / xs.length);
  return { nights: recent.length, avgMinutes: avg(recent.map((e) => e.minutes)), last: recent[0] };
}

/**
 * A starting point for typing in a night by hand: your usual times if you have
 * logged a few nights, otherwise 11 PM to 7 AM.
 */
export function defaultWindow(night: string, entries: SleepEntry[]): { bedtime: number; wakeTime: number } {
  const ws = windowStart(night);
  const recent = [...entries].sort((a, b) => (a.night < b.night ? 1 : -1)).slice(0, 7);
  if (recent.length === 0) return { bedtime: ws + 5 * HOUR, wakeTime: ws + 13 * HOUR };
  const offset = (e: SleepEntry, t: number) => t - windowStart(e.night);
  const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const round = (ms: number) => Math.round(ms / (5 * MIN)) * 5 * MIN;
  return {
    bedtime: ws + round(avg(recent.map((e) => offset(e, e.bedtime)))),
    wakeTime: ws + round(avg(recent.map((e) => offset(e, e.wakeTime)))),
  };
}

export function cleanSleep(e: SleepEntry): SleepEntry {
  const rested = e.rested != null && e.rested >= 1 && e.rested <= 5 ? Math.round(e.rested) : null;
  return {
    night: e.night,
    bedtime: Math.round(e.bedtime),
    wakeTime: Math.round(e.wakeTime),
    minutes: minutesBetween(e.bedtime, e.wakeTime),
    source: e.source === 'phone' ? 'phone' : 'manual',
    phoneDown: e.phoneDown != null ? Math.round(e.phoneDown) : null,
    phoneUp: e.phoneUp != null ? Math.round(e.phoneUp) : null,
    wakeUps: e.wakeUps != null ? Math.max(0, Math.round(e.wakeUps)) : null,
    rested,
  };
}
