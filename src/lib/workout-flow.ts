// A workout in progress: its moves in the order they are being done, and what
// happens when one is swapped, put off until later, or the whole thing is cut
// down to the short version. Pure functions only. Sets that are ticked are
// never lost and never renamed, whatever else changes around them.
import { shortMoves } from './short-workout';
import type { Effort, LoggedSet, PlanDay, PlanExercise, ScannedEquipment } from './types';

export type SetRow = { weightLb: number | null; reps: number; done: boolean };

/** One move in the workout. */
export type FlowItem = {
  exercise: PlanExercise;
  rows: SetRow[];
  effort: Effort | null;
  /** Its place in the plan day. A move swapped in keeps the place of the one it replaced. */
  slot: number;
  /** The plan's own move, when this one was swapped in for it. */
  from?: PlanExercise;
};

export type WorkoutFlow = {
  /** The plan day's move names, in order, so a paused workout never lands on a changed plan. */
  planNames: string[];
  items: FlowItem[];
  index: number;
  /** The short version is being done. */
  short: boolean;
};

/** What to start a move at. `sets` are last time's, one by one; a set past the end of them starts like the last one. */
export type Load = { weightLb: number | null; reps: number; sets?: { weightLb: number | null; reps: number }[] };
export type LoadFor = (exercise: PlanExercise) => Load;

const sameMove = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const isOpen = (item: FlowItem) => item.rows.some((r) => !r.done);
/** `n` sets still to do. */
export const newRows = (n: number, load: Load): SetRow[] =>
  Array.from({ length: n }, (_, i) => {
    const at = load.sets?.[i] ?? load;
    return { weightLb: at.weightLb, reps: at.reps, done: false };
  });

export function startFlow(day: Pick<PlanDay, 'exercises'>, loadFor: LoadFor): WorkoutFlow {
  return {
    planNames: day.exercises.map((e) => e.name),
    index: 0,
    short: false,
    items: day.exercises.map((exercise, slot) => ({
      exercise,
      slot,
      effort: null,
      rows: newRows(Math.max(1, exercise.sets), loadFor(exercise)),
    })),
  };
}

// ---------- Sets ----------

/**
 * Change the weight on one set. The sets right after it that had the same
 * weight and are not done yet follow, so a new weight is set once. One that
 * was heavier or lighter last time keeps its own, and so do the ones after it.
 * Reps stay as they are: a set that went short says nothing about the next one.
 */
export function withWeight<R extends { weightLb: number | null; done: boolean }>(rows: R[], at: number, weightLb: number): R[] {
  const was = rows[at]?.weightLb;
  let end = at + 1;
  while (end < rows.length && (rows[end].done || rows[end].weightLb === was)) end++;
  return rows.map((r, i) => (i === at || (i > at && i < end && !r.done) ? { ...r, weightLb } : r));
}

/** Put one weight and count on every set still to do. A move with a weight box keeps it: 0 when the idea is bodyweight. */
export function withLoad<R extends { weightLb: number | null; reps: number; done: boolean }>(rows: R[], load: { weightLb: number | null; reps: number }): R[] {
  return rows.map((r) => (r.done ? r : { ...r, weightLb: load.weightLb ?? (r.weightLb === null ? null : 0), reps: load.reps }));
}

/** Whether a set still to do has another weight or count than this. */
export function differs(rows: { weightLb: number | null; reps: number; done: boolean }[], load: { weightLb: number | null; reps: number }): boolean {
  return rows.some((r) => !r.done && ((r.weightLb ?? 0) !== (load.weightLb ?? 0) || r.reps !== load.reps));
}

/** Whether Val's words about a first weight still fit: not once another one was typed, or found with a try-out set. */
export function startsAt(idea: { weightLb: number | null; change: string }, rows: { weightLb: number | null }[]): boolean {
  return idea.change !== 'start' || idea.weightLb === null || rows.some((r) => r.weightLb === idea.weightLb);
}

export function withReps<R extends { reps: number }>(rows: R[], at: number, reps: number): R[] {
  return rows.map((r, i) => (i === at ? { ...r, reps } : r));
}

/**
 * A weight or a count typed on the keyboard, or null when it isn't one yet
 * (an empty box, a lone dot). A comma works as the decimal point. The limits
 * are the ones the workout editor uses.
 */
export function typedAmount(text: string, kind: 'weight' | 'count'): number | null {
  const raw = text.trim().replace(',', '.');
  if (!/^\d*\.?\d*$/.test(raw) || !/\d/.test(raw)) return null;
  const n = Number(raw);
  if (kind === 'weight') return n <= 2000 ? Math.round(n * 100) / 100 : null;
  return Number.isInteger(n) && n <= 500 ? n : null;
}

/** One set in plain words: "20 lb × 10", "10 reps", "30 seconds". */
export function setLabel(row: { weightLb: number | null; reps: number }, timed?: boolean): string {
  const count = timed ? `${row.reps} seconds` : `${row.reps} ${row.reps === 1 ? 'rep' : 'reps'}`;
  if (!row.weightLb) return count;
  return timed ? `${row.weightLb} lb, ${count}` : `${row.weightLb} lb × ${row.reps}`;
}

function changeRows(flow: WorkoutFlow, change: (rows: SetRow[]) => SetRow[]): WorkoutFlow {
  return { ...flow, items: flow.items.map((item, i) => (i === flow.index ? { ...item, rows: change(item.rows) } : item)) };
}

export function setWeight(flow: WorkoutFlow, at: number, weightLb: number): WorkoutFlow {
  return changeRows(flow, (rows) => withWeight(rows, at, weightLb));
}

export function setReps(flow: WorkoutFlow, at: number, reps: number): WorkoutFlow {
  return changeRows(flow, (rows) => withReps(rows, at, reps));
}

/** Use Val's idea on the sets still to do. */
export function setLoad(flow: WorkoutFlow, load: { weightLb: number | null; reps: number }): WorkoutFlow {
  return changeRows(flow, (rows) => withLoad(rows, load));
}

/** Tick a set, or take the tick back. */
export function toggleSet(flow: WorkoutFlow, at: number): WorkoutFlow {
  return changeRows(flow, (rows) => rows.map((r, i) => (i === at ? { ...r, done: !r.done } : r)));
}

export function addSet(flow: WorkoutFlow): WorkoutFlow {
  return changeRows(flow, (rows) => [...rows, { ...rows[rows.length - 1], done: false }]);
}

export function setEffort(flow: WorkoutFlow, effort: Effort): WorkoutFlow {
  return { ...flow, items: flow.items.map((item, i) => (i === flow.index ? { ...item, effort } : item)) };
}

export function goTo(flow: WorkoutFlow, index: number): WorkoutFlow {
  return { ...flow, index: Math.max(0, Math.min(index, flow.items.length - 1)) };
}

export function setsDone(flow: WorkoutFlow): number {
  return flow.items.reduce((n, item) => n + item.rows.filter((r) => r.done).length, 0);
}

export function setsLeft(flow: WorkoutFlow): number {
  return flow.items.reduce((n, item) => n + item.rows.filter((r) => !r.done).length, 0);
}

/**
 * When to ask how hard it was: `now` right after the last set is ticked,
 * `early` when some sets are done and the person may be stopping there.
 */
export function effortAsk(item: FlowItem): 'none' | 'early' | 'now' | 'answered' {
  if (!item.rows.some((r) => r.done)) return 'none';
  if (item.effort) return 'answered';
  return isOpen(item) ? 'early' : 'now';
}

/** The ticked sets as they are saved, each under the move it was done on. */
export function loggedSets(flow: WorkoutFlow): LoggedSet[] {
  const sets: LoggedSet[] = [];
  for (const item of flow.items) {
    item.rows.forEach((r, setIndex) => {
      if (r.done) sets.push({ exercise: item.exercise.name, setIndex, weightLb: r.weightLb, reps: r.reps, effort: item.effort });
    });
  }
  return sets;
}

// ---------- Swap and do it later ----------

/** A move can be swapped while it has a set left to do. */
export function canSwap(flow: WorkoutFlow): boolean {
  return isOpen(flow.items[flow.index]);
}

/**
 * Do `next` instead of the current move for the sets that are left. Sets
 * already ticked stay with the old move, under its own name. Going back to a
 * move that still has ticked sets in the workout hands it the remaining ones.
 */
export function swapMove(flow: WorkoutFlow, next: PlanExercise, loadFor: LoadFor): WorkoutFlow {
  const cur = flow.items[flow.index];
  const done = cur.rows.filter((r) => r.done);
  const left = cur.rows.length - done.length;
  if (!left || sameMove(cur.exercise.name, next.name)) return flow;
  const kept = done.length ? [{ ...cur, rows: done }] : [];

  const back = flow.items.findIndex((item) => sameMove(item.exercise.name, next.name));
  if (back >= 0) {
    const items = flow.items.flatMap((item, i) => {
      if (i === flow.index) return kept;
      if (i !== back) return [item];
      const tail = item.rows[item.rows.length - 1];
      return [{ ...item, rows: [...item.rows, ...newRows(left, tail)] }];
    });
    return { ...flow, items, index: items.findIndex((item) => sameMove(item.exercise.name, next.name)) };
  }

  const original = cur.from ?? cur.exercise;
  const fresh: FlowItem = {
    exercise: next,
    slot: cur.slot,
    effort: null,
    rows: newRows(left, loadFor(next)),
    ...(sameMove(original.name, next.name) ? {} : { from: original }),
  };
  const items = flow.items.flatMap((item, i) => (i === flow.index ? [...kept, fresh] : [item]));
  return { ...flow, items, index: flow.index + kept.length };
}

/** Worth offering when something else can be done first and this move still has sets left. */
export function canDoLater(flow: WorkoutFlow): boolean {
  return flow.index < flow.items.length - 1 && isOpen(flow.items[flow.index]);
}

/** Move the current move to the end, with whatever is ticked on it. The next one takes its place. */
export function doLater(flow: WorkoutFlow): WorkoutFlow {
  if (!canDoLater(flow)) return flow;
  const items = flow.items.filter((_, i) => i !== flow.index);
  return { ...flow, items: [...items, flow.items[flow.index]] };
}

/** The plan was changed to use the swapped-in move from now on, so this workout belongs to the new plan. */
export function planNowUses(flow: WorkoutFlow, slot: number, name: string): WorkoutFlow {
  return {
    ...flow,
    planNames: flow.planNames.map((n, i) => (i === slot ? name : n)),
    items: flow.items.map((item) => {
      if (item.slot !== slot || !sameMove(item.exercise.name, name)) return item;
      const { from: _from, ...rest } = item;
      return rest;
    }),
  };
}

// ---------- Moves of your own, on top of the plan's ----------

/** Places from here on are for moves put in for this workout only, clear of the plan's own places. */
export const ADDED_SLOT = 100;

export const isAdded = (item: Pick<FlowItem, 'slot'>) => item.slot >= ADDED_SLOT;

/** The workout with one more move at the end, just for today. The same workout when it is in there already. */
export function addMove(flow: WorkoutFlow, exercise: PlanExercise, loadFor: LoadFor): WorkoutFlow {
  if (flow.items.some((i) => sameMove(i.exercise.name, exercise.name))) return flow;
  const slot = Math.max(ADDED_SLOT - 1, ...flow.items.map((i) => i.slot)) + 1;
  return { ...flow, items: [...flow.items, { exercise, slot, effort: null, rows: newRows(Math.max(1, exercise.sets), loadFor(exercise)) }] };
}

/** Takes a move put in for today out again. One with ticked sets stays, and so does one of the plan's. */
export function dropMove(flow: WorkoutFlow, name: string): WorkoutFlow {
  const items = flow.items.filter((i) => !(isAdded(i) && sameMove(i.exercise.name, name) && !i.rows.some((r) => r.done)));
  return { ...flow, items, index: Math.max(0, Math.min(flow.index, items.length - 1)) };
}

/** The names of the moves put in for today that were done, for the saved workout. */
export function addedNames(flow: WorkoutFlow): string[] {
  return flow.items.filter((i) => isAdded(i) && i.rows.some((r) => r.done)).map((i) => i.exercise.name);
}

/** The plan day got a move at its end while this workout was under way, so the workout gets it too. */
export function planGained(flow: WorkoutFlow, exercise: PlanExercise, loadFor: LoadFor): WorkoutFlow {
  const slot = flow.planNames.length;
  const planNames = [...flow.planNames, exercise.name];
  if (flow.items.some((i) => sameMove(i.exercise.name, exercise.name))) {
    return { ...flow, planNames, items: flow.items.map((i) => (sameMove(i.exercise.name, exercise.name) ? { ...i, slot } : i)) };
  }
  return { ...flow, planNames, items: [...flow.items, { exercise, slot, effort: null, rows: newRows(Math.max(1, exercise.sets), loadFor(exercise)) }] };
}

/** The plan day lost its move at `slot` while this workout was under way. Sets already ticked on it stay in the workout. */
export function planLost(flow: WorkoutFlow, slot: number): WorkoutFlow {
  let extra = Math.max(ADDED_SLOT - 1, ...flow.items.map((i) => i.slot));
  const items = flow.items.flatMap((i) => {
    if (i.slot !== slot) return [isAdded(i) || i.slot < slot ? i : { ...i, slot: i.slot - 1 }];
    const done = i.rows.filter((r) => r.done);
    return done.length ? [{ ...i, slot: ++extra, rows: done }] : [];
  });
  return { ...flow, planNames: flow.planNames.filter((_, i) => i !== slot), items, index: Math.max(0, Math.min(flow.index, items.length - 1)) };
}

/** The same workout with one move called something else, on the plan and in it. */
export function renameMove(flow: WorkoutFlow, from: string, to: string): WorkoutFlow {
  return {
    ...flow,
    planNames: flow.planNames.map((n) => (sameMove(n, from) ? to : n)),
    items: flow.items.map((i) => (sameMove(i.exercise.name, from) ? { ...i, exercise: { ...i.exercise, name: to } } : i)),
  };
}

// ---------- The short version ----------

/**
 * Cut what is left down to the short version: one set each of the main moves.
 * Ticked sets all stay, and a move already begun is not asked for again.
 */
export function toShort(flow: WorkoutFlow, scanned?: ScannedEquipment[]): WorkoutFlow {
  if (flow.short) return flow;
  const started = flow.items.flatMap((item, i) => (item.rows.some((r) => r.done) ? [i] : []));
  const keep = shortMoves(flow.items.map((item) => item.exercise), started, scanned);
  // A move the person put in themselves is wanted, so it stays.
  const wanted = flow.items.flatMap((item, i) => (isAdded(item) && !keep.includes(i) ? [i] : []));
  const items = [...keep, ...wanted].map((i) => {
    const item = flow.items[i];
    return { ...item, rows: started.includes(i) ? item.rows.filter((r) => r.done) : item.rows.slice(0, 1) };
  });
  const next = items.findIndex(isOpen);
  return { ...flow, items, short: true, index: next >= 0 ? next : items.length - 1 };
}

/** Back to the full workout: the sets and moves the short version left out are there to do again. */
export function toFull(flow: WorkoutFlow, full: FlowItem[]): WorkoutFlow {
  if (!flow.short) return flow;
  const items = [...flow.items];
  for (const base of full) {
    const mine = items.flatMap((item, i) => (item.slot === base.slot ? [i] : []));
    if (!mine.length) {
      items.push(base);
      continue;
    }
    const missing = base.rows.length - mine.reduce((n, i) => n + items[i].rows.length, 0);
    if (missing <= 0) continue;
    const at = mine[mine.length - 1];
    const rows = items[at].rows;
    items[at] = { ...items[at], rows: [...rows, ...newRows(missing, rows[rows.length - 1])] };
  }
  return { ...flow, items, short: false };
}

/** Only near the start, and only when it would really be shorter. */
const SHORTEN_UNTIL_SETS = 3;

export function canShorten(flow: WorkoutFlow, scanned?: ScannedEquipment[]): boolean {
  return !flow.short && setsDone(flow) <= SHORTEN_UNTIL_SETS && setsLeft(toShort(flow, scanned)) < setsLeft(flow);
}
