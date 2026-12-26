// The short version of a workout, for a day with only about 15 minutes in it:
// the main lifts, one set of each. It counts the same as the full one.
import { slotOf } from './plan';
import type { PlanExercise, ScannedEquipment } from './types';

/** How many moves a short workout has. With warming up and moving between them it comes to about 15 minutes. */
export const SHORT_MOVES = 4;

type Part = 'legs' | 'push' | 'pull' | 'core' | 'other';

function partOf(name: string, scanned?: ScannedEquipment[]): Part {
  switch (slotOf(name, scanned)) {
    case 'squat':
    case 'hinge':
    case 'single_leg':
      return 'legs';
    case 'push':
    case 'press':
      return 'push';
    case 'pull':
      return 'pull';
    case 'core':
      return 'core';
    default:
      return 'other';
  }
}

/**
 * Which moves of a day to keep, as their places in the list, in the day's own
 * order: one for the legs, one push, one pull, then core, then whatever comes
 * next until there are four. The first move of each kind wins, because plans
 * put the main lifts first. `started` are moves already begun: they are
 * always kept, and count toward the four.
 */
export function shortMoves(
  exercises: Pick<PlanExercise, 'name'>[],
  started: number[] = [],
  scanned?: ScannedEquipment[],
): number[] {
  const parts = exercises.map((e) => partOf(e.name, scanned));
  const picked = new Set(started.filter((i) => i >= 0 && i < exercises.length));
  for (const want of ['legs', 'push', 'pull', 'core'] as const) {
    if (picked.size >= SHORT_MOVES) break;
    if ([...picked].some((i) => parts[i] === want)) continue;
    const at = parts.indexOf(want);
    if (at >= 0) picked.add(at);
  }
  for (let i = 0; i < exercises.length && picked.size < SHORT_MOVES; i++) picked.add(i);
  return [...picked].sort((a, b) => a - b);
}
