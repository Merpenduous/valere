// Rest between sets. The time left always comes from the clock, never from
// counting ticks, so it is right after the phone locks or the app has been in
// the background. Pure functions only: the screen passes in "now".
import { liftKind } from './coach';
import { slotOf } from './plan';

export type Rest = {
  startedAt: number;
  /** Wall-clock time the rest is over, in milliseconds. */
  endsAt: number;
};

/**
 * How long to rest after a set, in seconds: two minutes for the big weighted
 * leg and hip lifts, a minute for small moves and core, 90 seconds for the
 * rest. Leg moves with no weight on them take less out of you, so they get 90.
 */
export function restSecondsFor(move: { name: string; timed?: boolean; weightLb: number | null }): number {
  if (move.timed || slotOf(move.name) === 'core') return 60;
  const kind = liftKind(move.name);
  if (kind === 'small') return 60;
  return kind === 'lower' && (move.weightLb ?? 0) > 0 ? 120 : 90;
}

export function startRest(now: number, seconds: number): Rest {
  return { startedAt: now, endsAt: now + seconds * 1000 };
}

/** Whole seconds left, 0 once it is over. A phone clock set back never makes a rest longer than it was. */
export function restLeft(rest: Rest, now: number): number {
  const left = Math.min(rest.endsAt - now, rest.endsAt - rest.startedAt);
  return Math.max(0, Math.ceil(left / 1000));
}

/** More rest. After the time is up it counts from now, so "+30 s" always gives 30 seconds. */
export function addRest(rest: Rest, now: number, seconds: number): Rest {
  return { ...rest, endsAt: Math.max(rest.endsAt, now) + seconds * 1000 };
}

/** The "rest is over" line stays up this long, so someone coming back to the phone still sees it. */
export const REST_OVER_MS = 60 * 1000;

export function restGone(rest: Rest, now: number): boolean {
  return now - rest.endsAt > REST_OVER_MS;
}

/** A buzz only makes sense at the moment the rest ends, not when the phone is picked up minutes later. */
export function buzzDue(rest: Rest, now: number): boolean {
  return now >= rest.endsAt && now - rest.endsAt < 2000;
}

/** Seconds spent on the workout: what an earlier sitting had, plus the clock time since this one began. */
export function workoutSeconds(before: number, openedAt: number, now: number): number {
  const since = Number.isFinite(now - openedAt) ? Math.max(0, now - openedAt) : 0;
  return Math.max(0, before) + Math.floor(since / 1000);
}
