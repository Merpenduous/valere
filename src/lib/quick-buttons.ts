// The one or two cardio buttons on Today. Everyone starts with the run; holding
// one down swaps it for any cardio. Kept on the device only.
import './local-storage';

import { type CardioForm, MAX_CARDIO_NAME, machineSpec, ownCardioName } from './cardio';

/** Whether this app has the live run map. Without it the run button opens the run to be logged, like the others. */
export const TRACKS_RUNS: boolean = false;

export const MAX_QUICK = 2;

/** A run, or any other cardio by its name. A name is all it takes: it is looked up again each time it is tapped. */
export type QuickButton = { run: true } | { name: string };

export const START: QuickButton[] = [{ run: true }];

/** Starts "valere." so it is wiped with the rest. */
export function quickButtonsKey(userId: string): string {
  return `valere.quickButtons.${userId}`;
}

const nameOf = (b: QuickButton) => ('run' in b ? null : b.name.toLowerCase());
export const sameButton = (a: QuickButton, b: QuickButton) => nameOf(a) === nameOf(b);

function clean(raw: unknown): QuickButton[] {
  if (!Array.isArray(raw)) return [];
  const out: QuickButton[] = [];
  for (const x of raw as (Partial<{ run: unknown; name: unknown }> | null)[]) {
    const name = typeof x?.name === 'string' ? x.name.trim().slice(0, MAX_CARDIO_NAME) : '';
    const b: QuickButton | null = x?.run === true ? { run: true } : name ? { name } : null;
    if (b && out.length < MAX_QUICK && !out.some((o) => sameButton(o, b))) out.push(b);
  }
  return out;
}

/** The buttons picked on this phone, or null when none ever were. */
export function pickedQuickButtons(userId: string): QuickButton[] | null {
  try {
    const list = clean(JSON.parse(localStorage.getItem(quickButtonsKey(userId)) ?? 'null'));
    return list.length ? list : null;
  } catch {
    return null;
  }
}

/** Keeps them, and returns what is on now, saved or not. There is always at least one. */
export function saveQuickButtons(userId: string, list: QuickButton[]): QuickButton[] {
  const next = clean(list);
  if (!next.length) return START;
  try {
    localStorage.setItem(quickButtonsKey(userId), JSON.stringify(next));
  } catch {
    // A phone that can't save it starts from the run again next time.
  }
  return next;
}

/** The buttons with the one at `at` changed to another. One place past the end adds it. Picking what the other one is swaps nothing in twice. */
export function withButton(list: QuickButton[], at: number, b: QuickButton): QuickButton[] {
  if (list.some((x, i) => i !== at && sameButton(x, b))) return list;
  return (at < list.length ? list.map((x, i) => (i === at ? b : x)) : [...list, b]).slice(0, MAX_QUICK);
}

/** What was picked in the list, as a button. */
export function asButton(p: Pick<CardioForm, 'machine' | 'name'>): QuickButton {
  return p.machine === 'outdoor' ? { run: true } : { name: ownCardioName(p) ?? machineSpec(p.machine).label };
}

export function quickLabel(b: QuickButton): string {
  if ('run' in b) return TRACKS_RUNS ? 'Track a run' : 'Run';
  return b.name;
}

/** The button follows an activity that was given another name. */
export function renameQuickButton(userId: string, is: (name: string) => boolean, to: string): void {
  const list = pickedQuickButtons(userId);
  if (list?.some((b) => !('run' in b) && is(b.name))) saveQuickButtons(userId, list.map((b) => (!('run' in b) && is(b.name) ? { name: to } : b)));
}
