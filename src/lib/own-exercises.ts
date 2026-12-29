// Exercises someone adds themselves: a name, and whether it is weights or
// cardio. The list is only for picking one again. What was done is kept under
// its name in each workout, like any other move, so taking one off the list
// loses nothing.
import './local-storage';

import { collection, deleteField, doc, FieldPath, getDoc, setDoc, updateDoc } from 'firebase/firestore';

import { cardioEntries, MACHINES, MAX_CARDIO_NAME, ownCardioName, plannedKind } from './cardio';
import { PLAN_MAX_EXERCISES } from './data-transfer';
import { allDayLogs, saveDayLog } from './day-log';
import { exerciseKey } from './exercise-progress';
import { firebase } from './firebase';
import { startWith } from './last-time';
import { isRunOnlyDay, libraryMove } from './plan';
import { lastSetsFor } from './progress';
import { renameQuickButton } from './quick-buttons';
import type { SavedPlanStore } from './saved-plans';
import type { Store } from './store';
import type { CardioMachine, PlanDay, PlanExercise, WeeklyPlan, WorkoutSession } from './types';
import { clearDraft, dayDraftKey, loadDraft, saveDraft, type WorkoutDraftV2 } from './workout-draft';
import { planGained, planLost, renameMove, type WorkoutFlow } from './workout-flow';

export type OwnKind = 'weights' | 'cardio';
export type OwnExercise = { id: string; name: string; kind: OwnKind; addedAt: string };

export const MAX_OWN_NAME = MAX_CARDIO_NAME;
const MAX_OWN = 200;

// ---------- Where the list is kept ----------

/**
 * Signed in: one document, users/{uid}/private/ownExercises, with a field per
 * exercise. The rules let only the owner read or change anything in private/.
 * Demo mode (no account): this phone only.
 */
export interface OwnExerciseStore {
  /** By name. */
  list(): Promise<OwnExercise[]>;
  put(e: OwnExercise): Promise<void>;
  remove(id: string): Promise<void>;
}

export function ownExercisesFor(store: Pick<Store, 'social' | 'userId'>): OwnExerciseStore {
  return store.social && firebase ? new FirestoreOwn(store.userId) : new LocalOwn(store.userId);
}

/** The list read back from storage. Anything that isn't an exercise is left out. */
export function parseOwn(raw: unknown): OwnExercise[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const out: OwnExercise[] = [];
  for (const [id, value] of Object.entries(raw)) {
    const x = value as Partial<OwnExercise> | null;
    if (!x || typeof x.name !== 'string' || !x.name.trim() || (x.kind !== 'weights' && x.kind !== 'cardio')) continue;
    out.push({ id, name: x.name.trim().slice(0, MAX_OWN_NAME), kind: x.kind, addedAt: typeof x.addedAt === 'string' ? x.addedAt : '' });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

class FirestoreOwn implements OwnExerciseStore {
  constructor(private uid: string) {}

  private get ref() {
    return doc(collection(firebase!.db, 'users', this.uid, 'private'), 'ownExercises');
  }

  async list() {
    return parseOwn((await getDoc(this.ref)).data()?.exercises);
  }

  async put({ id, ...rest }: OwnExercise) {
    // Only this one's own field is written, so adding on two phones never loses one.
    await setDoc(this.ref, { exercises: { [id]: rest } }, { mergeFields: [new FieldPath('exercises', id)] });
  }

  async remove(id: string) {
    await updateDoc(this.ref, new FieldPath('exercises', id), deleteField());
  }
}

class LocalOwn implements OwnExerciseStore {
  constructor(private uid: string) {}

  // Starts "valere." so it is wiped with the rest when everything on the phone is erased.
  private get key() {
    return `valere.ownExercises.${this.uid}`;
  }

  private read(): Record<string, unknown> {
    try {
      const raw = JSON.parse(localStorage.getItem(this.key) ?? '{}') as unknown;
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  async list() {
    return parseOwn(this.read());
  }

  async put({ id, ...rest }: OwnExercise) {
    localStorage.setItem(this.key, JSON.stringify({ ...this.read(), [id]: rest }));
  }

  async remove(id: string) {
    const { [id]: _gone, ...rest } = this.read();
    localStorage.setItem(this.key, JSON.stringify(rest));
  }
}

// ---------- What a typed name means ----------

/** Two spellings of one name: "Push-ups" and "push up". The same rule Progress groups by. */
export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase() || (exerciseKey(a) !== '' && exerciseKey(a) === exerciseKey(b));

export type Picked =
  | { kind: 'weights'; exercise: PlanExercise; own: OwnExercise | null }
  | { kind: 'cardio'; machine: CardioMachine; name?: string; own: OwnExercise | null };

const MACHINE_WORDS: [CardioMachine, string[]][] = [
  ['treadmill', ['treadmill', 'treadmill walk', 'treadmill run']],
  ['bike', ['bike', 'exercise bike', 'stationary bike']],
  ['elliptical', ['elliptical', 'cross trainer']],
  ['rower', ['rower', 'rowing machine']],
  ['stairs', ['stair climber', 'stairmaster', 'stairs']],
];

function newOwn(name: string, kind: OwnKind, now: Date): OwnExercise {
  return { id: `e${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 8)}`, name, kind, addedAt: now.toISOString() };
}

/** A move of someone's own as it goes in a workout. The weight starts empty; last time's numbers fill in from then on. */
export function ownMove(name: string): PlanExercise {
  return { name, sets: 3, reps: 10, startWeightLb: 0, cue: '', own: true };
}

/**
 * What to do with a typed name. A name that is already there means the one
 * that is there, however it is spelled, so its history carries on: one of
 * their own, one of Valere's, a machine, or a move they have done before.
 * Only a new name joins the list (`own` is what to save, null when nothing is).
 */
export function pickByName(typed: string, kind: OwnKind, list: OwnExercise[], sessions: WorkoutSession[], now: Date): Picked | { error: string } {
  const name = typed.trim().replace(/\s+/g, ' ').slice(0, MAX_OWN_NAME);
  if (!/[\p{L}\p{N}]/u.test(name)) return { error: 'Give it a name.' };
  const have = list.find((e) => sameName(e.name, name));
  if (have && have.kind !== kind) return { error: `You already have ${have.name} under ${have.kind === 'cardio' ? 'Cardio' : 'Weights'}. Pick it there, or use another name.` };
  if (!have && list.length >= MAX_OWN) return { error: `Your list holds ${MAX_OWN} exercises. Remove one you no longer use first.` };

  if (kind === 'cardio') {
    if (have) return { kind, machine: 'other', name: have.name, own: null };
    const machine = MACHINE_WORDS.find(([, words]) => words.some((w) => sameName(w, name)))?.[0] ?? MACHINES.find((m) => sameName(m.label, name))?.id;
    if (machine) return { kind, machine, own: null };
    const done = cardioEntries(sessions).map((c) => ownCardioName(c.entry)).find((n) => n !== undefined && sameName(n, name));
    return { kind, machine: 'other', name: done ?? name, own: newOwn(done ?? name, kind, now) };
  }

  if (have) return { kind, exercise: ownMove(have.name), own: null };
  const known = libraryMove(name, sameName);
  if (known) return { kind, exercise: { ...known, own: true }, own: null };
  const done = sessions.flatMap((s) => s.sets).find((s) => sameName(s.exercise, name))?.exercise;
  if (done) {
    const last = lastSetsFor(sessions, done);
    // Always done without a weight: it stays that way, with no box to fill in.
    const bodyweight = last.every((s) => s.weightLb === null);
    return { kind, exercise: { ...ownMove(done), sets: Math.max(1, Math.min(6, last.length)), reps: Math.max(1, last[0]?.reps ?? 10), startWeightLb: bodyweight ? null : 0 }, own: newOwn(done, kind, now) };
  }
  return { kind, exercise: ownMove(name), own: newOwn(name, kind, now) };
}

/** Puts a cardio that something was changed to on the list, when it is a new name, so it can be renamed there like any other. */
export async function keepOwnCardio(store: Pick<Store, 'social' | 'userId'>, name: string, now: Date): Promise<void> {
  const mine = ownExercisesFor(store);
  const list = await mine.list();
  if (list.length < MAX_OWN && !list.some((e) => sameName(e.name, name))) await mine.put(newOwn(name, 'cardio', now));
}

// ---------- On the plan ----------

export const MAX_MOVES = PLAN_MAX_EXERCISES;

/** Whether a workout on the plan can have moves put in it. A day that is only a run belongs to the running program. */
export const canAddTo = (day: PlanDay) => !isRunOnlyDay(day);

/** Whether a move can come out: not when it is the only thing in the workout. */
export const canTakeOut = (day: PlanDay) => day.exercises.length > 1 || (day.cardio?.length ?? 0) > 0;

/** The plan with one workout's moves changed. Every other day is left as it is. */
export function withMoves(plan: WeeklyPlan, dayId: string, change: (list: PlanExercise[]) => PlanExercise[]): WeeklyPlan {
  return { ...plan, days: plan.days.map((d) => (d.id === dayId ? { ...d, exercises: change(d.exercises) } : d)) };
}

async function readDay(store: Pick<Store, 'getPlan'>, opened: PlanDay): Promise<{ plan: WeeklyPlan; day: PlanDay }> {
  const plan = await store.getPlan();
  const day = plan?.days.find((d) => d.id === opened.id);
  if (!plan || !day || day.title !== opened.title) throw new Error('Your plan has changed since you opened this. Go back and try again.');
  return { plan, day };
}

/** Changes your own workout under way on this phone along with its plan day, so ticked sets are never left behind. */
function carryDraft(me: string, was: PlanDay, change: (flow: WorkoutFlow) => WorkoutFlow): void {
  const draft = loadDraft(me, me, was);
  if (!draft) return;
  const flow = change(draft.flow);
  if (!flow.items.length) return clearDraft(me, me, was.id);
  saveDraft(me, me, { v: 2, planDayId: was.id, sessionId: draft.sessionId, startedAt: draft.startedAt, elapsedSeconds: draft.elapsedSeconds, flow, savedAt: new Date().toISOString() });
}

/** Puts a move at the end of a workout on the plan. The plan is read again first, so nothing else that changed is lost. */
export async function addToPlan(store: Pick<Store, 'getPlan' | 'savePlan' | 'userId'>, opened: PlanDay, exercise: PlanExercise, sessions: WorkoutSession[]): Promise<WeeklyPlan> {
  const { plan, day } = await readDay(store, opened);
  if (day.exercises.some((e) => sameName(e.name, exercise.name))) throw new Error(`${exercise.name} is already in this workout.`);
  if (day.exercises.length >= MAX_MOVES) throw new Error('This workout has all the exercises it can hold.');
  const next = withMoves(plan, day.id, (list) => [...list, exercise]);
  await store.savePlan(next);
  carryDraft(store.userId, day, (flow) => planGained(flow, exercise, startWith(sessions, null)));
  return next;
}

/** Changes the sets and reps of a move the person put in, or takes it out with `next` null. */
export async function changeOnPlan(store: Pick<Store, 'getPlan' | 'savePlan' | 'userId'>, opened: PlanDay, index: number, next: Pick<PlanExercise, 'sets' | 'reps'> | null): Promise<WeeklyPlan> {
  const { plan, day } = await readDay(store, opened);
  const was = opened.exercises[index];
  if (!was || day.exercises[index]?.name !== was.name) throw new Error('Your plan has changed since you opened this. Go back and try again.');
  if (!next && !canTakeOut(day)) throw new Error('This is the only thing in the workout, so it stays.');
  const changed = withMoves(plan, day.id, (list) => list.flatMap((e, i) => (i !== index ? [e] : next ? [{ ...e, sets: next.sets, reps: next.reps }] : [])));
  await store.savePlan(changed);
  if (!next) carryDraft(store.userId, day, (flow) => planLost(flow, index));
  return changed;
}

// ---------- Another name for one of them ----------

/** What is wrong with a new name, or null when it is free. A name with a history of its own is never taken over. */
export function renameProblem(typed: string, own: OwnExercise, list: OwnExercise[], sessions: WorkoutSession[]): string | null {
  const name = typed.trim();
  if (!/[\p{L}\p{N}]/u.test(name)) return 'Give it a name.';
  // Another spelling of its own name is fine.
  if (sameName(name, own.name)) return null;
  const taken =
    list.some((e) => e.id !== own.id && sameName(e.name, name)) ||
    (own.kind === 'weights'
      ? libraryMove(name, sameName) !== null || sessions.some((s) => s.sets.some((x) => sameName(x.exercise, name)))
      : MACHINES.some((m) => sameName(m.label, name)) || cardioEntries(sessions).some((c) => sameName(ownCardioName(c.entry) ?? '', name)));
  return taken ? `There’s already an exercise called ${name}.` : null;
}

/** A workout with one exercise under its new name, or null when it isn't in it. */
export function renamedSession(s: WorkoutSession, own: Pick<OwnExercise, 'name' | 'kind'>, to: string): WorkoutSession | null {
  if (own.kind === 'weights') {
    if (!s.sets.some((x) => sameName(x.exercise, own.name))) return null;
    return {
      ...s,
      title: s.extra && sameName(s.title, own.name) ? to : s.title,
      sets: s.sets.map((x) => (sameName(x.exercise, own.name) ? { ...x, exercise: to } : x)),
      ...(s.added ? { added: s.added.map((n) => (sameName(n, own.name) ? to : n)) } : {}),
    };
  }
  const hit = (name: string | undefined) => name !== undefined && sameName(name, own.name);
  if (!(s.cardio ?? []).some((c) => hit(ownCardioName(c)))) return null;
  return { ...s, title: hit(s.title) ? to : s.title, cardio: s.cardio!.map((c) => (hit(ownCardioName(c)) ? { ...c, name: to } : c)) };
}

/** A plan with one exercise under its new name, or null when it isn't on it. */
export function renamedPlan(plan: WeeklyPlan, own: Pick<OwnExercise, 'name' | 'kind'>, to: string): WeeklyPlan | null {
  let changed = false;
  const days = plan.days.map((d) => ({
    ...d,
    exercises: d.exercises.map((e) => {
      if (own.kind !== 'weights' || !sameName(e.name, own.name)) return e;
      changed = true;
      return { ...e, name: to };
    }),
    ...(d.cardio
      ? {
          cardio: d.cardio.map((c) => {
            if (own.kind !== 'cardio' || !sameName(plannedKind(c).name ?? '', own.name)) return c;
            changed = true;
            return { ...c, name: to };
          }),
        }
      : {}),
  }));
  return changed ? { ...plan, days } : null;
}

const AT_ONCE = 10;

/**
 * Gives one of someone's own exercises another name everywhere it is: every
 * workout it was done in, the plan, saved plans and what is on this phone. The
 * list is changed last, so when the connection drops part-way the old name is
 * still there to try again, and trying again only does what is left.
 */
export async function renameOwn(
  store: Pick<Store, 'listAllSessions' | 'updateSession' | 'getPlan' | 'savePlan' | 'userId'>,
  mine: OwnExerciseStore,
  saved: SavedPlanStore,
  own: OwnExercise,
  typed: string,
): Promise<OwnExercise> {
  const to = typed.trim().replace(/\s+/g, ' ').slice(0, MAX_OWN_NAME);
  const sessions = (await store.listAllSessions()).flatMap((s) => renamedSession(s, own, to) ?? []);
  for (let i = 0; i < sessions.length; i += AT_ONCE) await Promise.all(sessions.slice(i, i + AT_ONCE).map((s) => store.updateSession(s)));
  const plan = await store.getPlan();
  const next = plan && renamedPlan(plan, own, to);
  if (next) await store.savePlan(next);
  for (const s of await saved.list()) {
    const kept = renamedPlan(s.plan, own, to);
    if (kept) await saved.replace({ ...s, plan: kept });
  }
  renameOnPhone(store.userId, plan?.days ?? [], own, to);
  const after = { ...own, name: to };
  await mine.put(after);
  return after;
}

/** The workouts under way on this phone, yours and the ones you are logging for others. */
function renameOnPhone(me: string, days: PlanDay[], own: OwnExercise, to: string): void {
  if (own.kind === 'cardio') renameQuickButton(me, (name) => sameName(name, own.name), to);
  if (own.kind === 'weights') {
    for (const d of days) {
      try {
        const raw = localStorage.getItem(dayDraftKey(me, me, d.id));
        const draft = raw ? (JSON.parse(raw) as WorkoutDraftV2) : null;
        if (draft?.v === 2 && Array.isArray(draft.flow?.items)) localStorage.setItem(dayDraftKey(me, me, d.id), JSON.stringify({ ...draft, flow: renameMove(draft.flow, own.name, to) }));
      } catch {
        // Not a workout that can be read: leave it be.
      }
    }
  }
  for (const log of allDayLogs(me)) {
    const cardio = Object.fromEntries(
      Object.entries(log.cardio).map(([k, f]) => [k, own.kind === 'cardio' && sameName(ownCardioName(f) ?? '', own.name) ? { ...f, name: to } : f]),
    );
    saveDayLog(me, { ...log, cardio, flow: log.flow && own.kind === 'weights' ? renameMove(log.flow, own.name, to) : log.flow });
  }
}
