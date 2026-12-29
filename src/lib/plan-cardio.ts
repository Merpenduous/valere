// Cardio as part of a workout: putting it in one on the plan, changing it,
// taking it out, and adding some to today's workout only. The lifts are never
// touched. Pure functions and one save.
import { cardioLogged, type DayLog } from './day-log';
import { cleanPlanCardio, machineSpec, parseDuration } from './cardio';
import type { Store } from './store';
import type { CardioEntry, CardioMachine, PlanCardio, PlanDay, WeeklyPlan, WorkoutSession } from './types';

/** The most cardio one workout can hold, runs included. The plan's own checks keep no more than this. */
export const MAX_CARDIO = 3;

/** A workout's cardio in the order it is done: what comes before the lifts, then the rest. `i` is its place on the plan day. */
export function cardioInOrder(day: Pick<PlanDay, 'cardio'>): { before: { c: PlanCardio; i: number }[]; after: { c: PlanCardio; i: number }[] } {
  const all = (day.cardio ?? []).map((c, i) => ({ c, i }));
  return { before: all.filter((x) => x.c.first && !x.c.run), after: all.filter((x) => !x.c.first || x.c.run) };
}

/** Whether there is room for more cardio in a workout. A day that is only a run belongs to the running program. */
export function canAddCardio(day: PlanDay): boolean {
  const list = day.cardio ?? [];
  return list.length < MAX_CARDIO && (day.exercises.length > 0 || list.some((c) => !c.run));
}

/** Whether a cardio item can come out. The only thing in a workout can't: that would leave an empty day. */
export function canRemoveCardio(day: PlanDay): boolean {
  return day.exercises.length > 0 || (day.cardio ?? []).length > 1;
}

// ---------- What is typed ----------

/** The goal as it is being typed. */
export type GoalForm = { machine: CardioMachine; time: string; distance: string; incline: string; first: boolean };

export const hasIncline = (machine: CardioMachine) => machineSpec(machine).fields.some((f) => f.key === 'inclinePct');
export const hasDistance = (machine: CardioMachine) => machineSpec(machine).fields.some((f) => f.key === 'distance');

export function goalForm(c: PlanCardio): GoalForm {
  return {
    machine: c.machine,
    time: c.minutes > 0 ? String(c.minutes) : '',
    distance: c.distance ? String(c.distance) : '',
    incline: c.inclinePct != null ? String(c.inclinePct) : '',
    first: c.first === true,
  };
}

/** The cardio to put in the plan, or what is still missing, in plain words. `was` is the item being changed, `name` what someone calls cardio of their own. */
export function goalFrom(form: GoalForm, was?: PlanCardio | null, name?: string): { item: PlanCardio } | { error: string } {
  const spec = machineSpec(form.machine);
  const time = form.time.trim();
  const far = hasDistance(spec.id) ? form.distance.trim().replace(',', '.') : '';
  const tilt = hasIncline(spec.id) ? form.incline.trim().replace(',', '.') : '';
  if (!time && !far) return { error: hasDistance(spec.id) ? 'Add a time or a distance to aim for.' : 'Add a time to aim for.' };
  const seconds = time ? parseDuration(time) : 0;
  if (seconds === null || (time && (seconds < 60 || seconds > 120 * 60))) return { error: 'The time should be from 1 to 120 minutes.' };
  const distance = far ? Number(far) : null;
  const most = spec.distanceUnit === 'm' ? 42200 : 100;
  if (distance !== null && !(distance > 0 && distance <= most)) return { error: `The distance should be a number up to ${most} ${spec.distanceUnit}.` };
  const incline = tilt ? Number(tilt) : null;
  const range = spec.fields.find((f) => f.key === 'inclinePct');
  if (incline !== null && range && !(incline >= range.min && incline <= range.max)) return { error: `The incline should be a number from ${range.min} to ${range.max}.` };
  const same = was && was.machine === spec.id;
  const item: PlanCardio = {
    machine: spec.id,
    // Val's name and tip stay while it is still the same machine.
    name: same ? was.name : (name ?? spec.label),
    minutes: Math.round(seconds / 60),
    inclinePct: incline,
    cue: same ? was.cue : '',
    ...(distance !== null ? { distance } : {}),
    ...(form.first ? { first: true } : {}),
    own: true,
  };
  return { item };
}

// ---------- On the plan ----------

/** The plan with one workout's cardio changed: `index` null adds, `item` null takes out. Every lift and every other day is left as it is. */
export function withCardio(plan: WeeklyPlan, dayId: string, index: number | null, item: PlanCardio | null): WeeklyPlan {
  return {
    ...plan,
    days: plan.days.map((d) => {
      if (d.id !== dayId) return d;
      const list = d.cardio ?? [];
      const cardio = index === null ? (item ? [...list, item] : list) : list.flatMap((c, i) => (i !== index ? [c] : item ? [item] : []));
      const { cardio: _was, ...rest } = d;
      return cardio.length ? { ...rest, cardio } : rest;
    }),
  };
}

const sameItem = (a: PlanCardio | undefined, b: PlanCardio | undefined) => JSON.stringify(cleanPlanCardio([a])) === JSON.stringify(cleanPlanCardio([b]));

/**
 * Saves a change to a workout's cardio. The plan is read again first, so a
 * change made since the page was opened (a swap, a new week's runs) is kept,
 * and nothing is saved when the workout is no longer the one that was opened.
 */
export async function saveCardio(store: Pick<Store, 'getPlan' | 'savePlan'>, opened: PlanDay, index: number | null, item: PlanCardio | null): Promise<WeeklyPlan> {
  const now = await store.getPlan();
  const day = now?.days.find((d) => d.id === opened.id);
  if (!now || !day || day.title !== opened.title || (index !== null && !sameItem(day.cardio?.[index], opened.cardio?.[index]))) {
    throw new Error('Your plan has changed since you opened this. Go back and try again.');
  }
  if (index === null && !canAddCardio(day)) throw new Error('This workout has all the cardio it can hold.');
  if (item === null && !canRemoveCardio(day)) throw new Error('This is the only thing in the workout, so it stays.');
  const plan = withCardio(now, day.id, index, item);
  await store.savePlan(plan);
  return plan;
}

// ---------- Today only ----------

/** Cardio added to today's workout is kept from here on, clear of the places the plan's own cardio uses. */
const EXTRA_FROM = 100;

/** Where the next bit of cardio that isn't on the plan goes. */
export function nextExtra(log: Pick<DayLog, 'cardio'> | null): number {
  return Math.max(EXTRA_FROM - 1, ...Object.keys(log?.cardio ?? {}).map(Number)) + 1;
}

export const isExtra = (index: number) => index >= EXTRA_FROM;

/** Cardio done with a workout that the plan didn't ask for: still on the phone (`index` says where), or saved with it already. */
export function extraCardio(day: PlanDay, log: DayLog | null, base: WorkoutSession | null): { index: number | null; entry: CardioEntry }[] {
  const planned = (day.cardio ?? []).map((_, i) => cardioLogged(day, i, null, base));
  const saved = (base?.cardio ?? []).filter((e) => !e.run && !planned.includes(e)).map((entry) => ({ index: null, entry }));
  const waiting = Object.keys(log?.cardio ?? {})
    .map(Number)
    .filter((i) => i >= (day.cardio?.length ?? 0))
    .sort((a, b) => a - b)
    .flatMap((index) => {
      const entry = cardioLogged(day, index, log, null);
      return entry ? [{ index, entry }] : [];
    });
  return [...saved, ...waiting];
}

/**
 * What was logged for a workout after its cardio at `index` is taken off the
 * plan. The ones after it move up a place with the plan, and one that was
 * already done is kept, as cardio the plan didn't ask for.
 */
export function afterRemoval(log: DayLog, index: number): DayLog {
  const cardio: DayLog['cardio'] = {};
  for (const [k, form] of Object.entries(log.cardio)) {
    const at = Number(k);
    if (at === index) cardio[nextExtra(log)] = form;
    else cardio[at > index && !isExtra(at) ? at - 1 : at] = form;
  }
  return { ...log, cardio };
}
