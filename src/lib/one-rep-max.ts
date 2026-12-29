// The one place for one-rep max math: what share of a max a number of reps is,
// and what max a set points to. Pure numbers, no app types, so any screen can
// use it.

/**
 * How much of a one-rep max most people can lift for this many reps: the
 * NSCA's Training Load Chart, which lists 1 to 10 and 12. Past 12 the chart
 * stops, and 60% at 20 and 50% at 30 are the commonly printed estimates.
 */
const CHART: [reps: number, share: number][] = [
  [1, 1],
  [2, 0.95],
  [3, 0.93],
  [4, 0.9],
  [5, 0.87],
  [6, 0.85],
  [7, 0.83],
  [8, 0.8],
  [9, 0.77],
  [10, 0.75],
  [12, 0.7],
  [20, 0.6],
  [30, 0.5],
];

/**
 * The most reps an estimate is made from, counting the ones left in the tank.
 * The chart itself stops at 12, and estimates from higher counts drift.
 */
export const MAX_ESTIMATE_REPS = 12;

/** The share of a one-rep max that can be lifted for `reps` reps, from 1 down to 0.5. */
export function shareForReps(reps: number): number {
  if (!(reps > 1)) return 1;
  for (let i = 1; i < CHART.length; i++) {
    const [hi, low] = CHART[i];
    if (reps > hi) continue;
    const [lo, high] = CHART[i - 1];
    return high + ((reps - lo) / (hi - lo)) * (low - high);
  }
  return 0.5;
}

/**
 * The one-rep max a set points to, in pounds, or null when it can't say: no
 * weight, no reps, or too many reps to go by. `left` is how many more reps the
 * person thinks they had in them.
 */
export function estimateOneRepMax(weightLb: number | null, reps: number, left = 0): number | null {
  if (weightLb === null || !(weightLb > 0) || !(reps >= 1) || !(left >= 0) || reps + left > MAX_ESTIMATE_REPS) return null;
  return weightLb / shareForReps(reps + left);
}
