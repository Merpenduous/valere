// How a pace and a night's sleep are written on a chart: neither is a plain
// number with a unit after it.
import type { Wording } from '@/components/trend-chart';
import { paceLabel } from '@/lib/run-log';
import { formatDuration } from '@/lib/sleep';

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

/** Seconds a mile. */
export const PACE: Wording = {
  say: paceLabel,
  tick: clock,
  steps: [15, 30, 60, 120, 300, 600],
  change: (by) => `${clock(Math.abs(by))} a mile ${by < 0 ? 'quicker' : 'slower'}`,
  flip: true,
};

/** Minutes a night. */
export const HOURS: Wording = {
  say: (v) => formatDuration(Math.round(v)),
  tick: (v) => `${Math.round((v / 60) * 10) / 10}h`,
  steps: [30, 60, 120, 180, 240],
  change: (by) => `${by > 0 ? 'Up' : 'Down'} ${formatDuration(Math.abs(Math.round(by)))} a night`,
};
