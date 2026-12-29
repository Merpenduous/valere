import './local-storage';

import { arrayUnion, collection, deleteField, doc, FieldPath, getDoc, getDocs, limit, orderBy, query, setDoc, Timestamp, updateDoc } from 'firebase/firestore';

import { cleanBackupPlan } from './data-transfer';
import { firebase } from './firebase';
import { planToKeep, sameWorkouts, workoutsOf } from './keep-plan';
import type { Store } from './store';
import type { Limitation, WeeklyPlan } from './types';

/** A plan someone kept to use again. */
export type SavedPlan = {
  id: string;
  name: string;
  /** ISO time it was saved. */
  savedAt: string;
  /** The workouts, without any week's runs. */
  plan: WeeklyPlan;
  /** The sore spots the plan was made round, so using it later can point out a new one. */
  limitations?: Limitation[];
};

/** A plan that was replaced. The account keeps every plan it has had. */
export type EarlierPlan = {
  id: string;
  /** ISO time the next plan took its place. */
  until: string;
  plan: WeeklyPlan;
};

/**
 * Where saved plans are kept.
 *
 * Signed in: one document, users/{uid}/private/savedPlans, with a field per
 * plan, and `hidden`, the earlier plans they deleted from the list. The rules let only the owner read or change anything in private/, so
 * groups never see saved plans, even when they can see the plan in use. It is
 * deleted with the account.
 *
 * Demo mode (no account): this phone only.
 */
export interface SavedPlanStore {
  /** Newest first. */
  list(): Promise<SavedPlan[]>;
  add(saved: SavedPlan): Promise<void>;
  /** Puts a plan back over the one with the same id. */
  replace(saved: SavedPlan): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Plans that were in use before the current one, newest first. Empty in demo mode, which keeps only the current plan. */
  earlier(current: WeeklyPlan | null, saved: SavedPlan[]): Promise<EarlierPlan[]>;
  /** Stops these workouts being listed as a plan they had before. The plan in use is never listed there anyway. */
  forget(plan: WeeklyPlan): Promise<void>;
}

/** Enough for anyone, and well inside what one document can hold. */
export const MAX_SAVED_PLANS = 30;
export const MAX_PLAN_NAME = 40;
/** Every swap saves the plan again, so this many saves go back a handful of plans. */
const EARLIER_LOOKED_THROUGH = 60;
const MAX_EARLIER = 5;

export function savedPlansFor(store: Pick<Store, 'social' | 'userId'>): SavedPlanStore {
  return store.social && firebase ? new FirestoreSavedPlans(store.userId) : new LocalSavedPlans(store.userId);
}

const LIMITATIONS: Limitation[] = ['knees', 'back', 'shoulders'];

/** Saved plans read back from storage. Anything that isn't a plan is left out, so one bad entry never hides the rest. */
export function parseSavedPlans(raw: unknown): SavedPlan[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const out: SavedPlan[] = [];
  for (const [id, value] of Object.entries(raw)) {
    const x = value as Partial<SavedPlan> | null;
    const plan = cleanBackupPlan(x?.plan);
    if (!x || !plan || typeof x.name !== 'string' || !x.name.trim()) continue;
    const at = typeof x.savedAt === 'string' && !Number.isNaN(Date.parse(x.savedAt)) ? x.savedAt : new Date(0).toISOString();
    out.push({
      id,
      name: x.name.slice(0, MAX_PLAN_NAME),
      savedAt: at,
      plan,
      ...(Array.isArray(x.limitations) ? { limitations: LIMITATIONS.filter((l) => x.limitations!.includes(l)) } : {}),
    });
  }
  return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

// ---------- Names ----------

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** What is wrong with a name, or null when it is fine. `id` is the plan being renamed, which may keep its own name. */
export function nameProblem(name: string, saved: SavedPlan[], id?: string): string | null {
  if (!name.trim()) return 'Give it a name.';
  if (saved.some((s) => s.id !== id && sameName(s.name, name))) return 'You already have a plan with that name.';
  return null;
}

/** "3-day plan, Dec 28", with a number after it when that name is taken. */
export function suggestName(plan: WeeklyPlan, saved: SavedPlan[], now: Date): string {
  const base = `${workoutsOf(plan).length}-day plan, ${now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  let name = base;
  for (let n = 2; saved.some((s) => sameName(s.name, name)); n++) name = `${base} (${n})`;
  return name;
}

/** The saved plan that already has these very workouts, if there is one. */
export function savedAs(plan: WeeklyPlan | null | undefined, saved: SavedPlan[]): SavedPlan | null {
  return plan ? (saved.find((s) => sameWorkouts(s.plan, plan)) ?? null) : null;
}

export function newSavedPlan(plan: WeeklyPlan, name: string, limitations: Limitation[] | undefined, now: Date): SavedPlan {
  return {
    id: `p${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim().slice(0, MAX_PLAN_NAME),
    savedAt: now.toISOString(),
    // Through JSON, so a move without a `timed` never leaves an undefined behind for storage to trip on.
    plan: JSON.parse(JSON.stringify(planToKeep(plan))) as WeeklyPlan,
    ...(limitations ? { limitations: [...limitations] } : {}),
  };
}

/** Sore spots someone has told Val about since a plan was saved. Plans that don't say what they were made round give none. */
export function newLimitations(saved: Pick<SavedPlan, 'limitations'>, now: Limitation[] | undefined): Limitation[] {
  return saved.limitations ? (now ?? []).filter((l) => !saved.limitations!.includes(l)) : [];
}

/** Save a copy of the plan in use, unless these workouts are saved already. */
export async function keepCopy(plans: SavedPlanStore, plan: WeeklyPlan, limitations: Limitation[] | undefined, now: Date): Promise<void> {
  const saved = await plans.list();
  if (savedAs(plan, saved)) return;
  await plans.add(newSavedPlan(plan, suggestName(plan, saved, now), limitations, now));
}

// ---------- Earlier plans ----------

/** One plan as the account kept it. `plan` is null where a plan was deleted. */
export type PlanVersion = { id: string; at: string | null; plan: unknown };

/**
 * The plans someone had before, out of every version the account kept. A plan
 * is saved again for each swap, move or new week, so versions of one plan
 * (they share the day it started) count once, as it last was. The plan in
 * use, plans that are saved already, ones that were deleted from the list
 * (`hidden`) and repeats are left out. A version with no plan in it is where
 * a plan was deleted, so the one before it ended there.
 *
 * `versions` are newest first.
 */
export function earlierPlans(versions: PlanVersion[], current: WeeklyPlan | null, saved: SavedPlan[], hidden: string[] = [], most = MAX_EARLIER): EarlierPlan[] {
  const out: EarlierPlan[] = [];
  const gone: WeeklyPlan[] = [];
  const startOf = (p: WeeklyPlan) => p.startedOn ?? `${p.rationale}|${workoutsOf(p).length}`;
  let newer: { start: string; at: string | null } | null = null;
  for (const v of versions) {
    if (v.plan === null) {
      newer = { start: '', at: v.at };
      continue;
    }
    const plan = cleanBackupPlan(v.plan);
    if (!plan) continue;
    const start = startOf(plan);
    const until: string | null = newer?.at ?? null;
    const isLast: boolean = newer !== null && newer.start !== start;
    newer = { start, at: v.at };
    if (!isLast || !until || !workoutsOf(plan).length) continue;
    if (current && sameWorkouts(plan, current)) continue;
    if (saved.some((s) => sameWorkouts(s.plan, plan)) || out.some((e) => sameWorkouts(e.plan, plan)) || gone.some((g) => sameWorkouts(g, plan))) continue;
    if (hidden.includes(v.id)) {
      gone.push(plan);
      continue;
    }
    out.push({ id: v.id, until, plan });
    if (out.length === most) break;
  }
  return out;
}

// ---------- Storage ----------

export class TooManyPlansError extends Error {
  constructor() {
    super(`You have ${MAX_SAVED_PLANS} saved plans, which is the most Valentior keeps. Delete one you no longer use, then save this one.`);
  }
}

class FirestoreSavedPlans implements SavedPlanStore {
  constructor(private uid: string) {}

  private get ref() {
    return doc(firebase!.db, 'users', this.uid, 'private', 'savedPlans');
  }

  async list() {
    const snap = await getDoc(this.ref);
    return parseSavedPlans(snap.data()?.plans);
  }

  async add(saved: SavedPlan) {
    if ((await this.list()).length >= MAX_SAVED_PLANS) throw new TooManyPlansError();
    await this.replace(saved);
  }

  async replace({ id, ...rest }: SavedPlan) {
    // Only this plan's own field is written, so saving on two phones never loses one.
    await setDoc(this.ref, { plans: { [id]: rest } }, { mergeFields: [new FieldPath('plans', id)] });
  }

  async rename(id: string, name: string) {
    await updateDoc(this.ref, new FieldPath('plans', id, 'name'), name.trim().slice(0, MAX_PLAN_NAME));
  }

  async remove(id: string) {
    await updateDoc(this.ref, new FieldPath('plans', id), deleteField());
  }

  private async versions(): Promise<PlanVersion[]> {
    const snap = await getDocs(query(collection(firebase!.db, 'users', this.uid, 'plans'), orderBy('createdAt', 'desc'), limit(EARLIER_LOOKED_THROUGH)));
    return snap.docs.map((d) => {
      const x = d.data();
      return { id: d.id, at: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : null, plan: x.plan };
    });
  }

  private async hidden(): Promise<string[]> {
    const ids: unknown = (await getDoc(this.ref)).data()?.hidden;
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
  }

  async earlier(current: WeeklyPlan | null, saved: SavedPlan[]) {
    const [versions, hidden] = await Promise.all([this.versions(), this.hidden()]);
    return earlierPlans(versions, current, saved, hidden);
  }

  async forget(plan: WeeklyPlan) {
    const [versions, hidden] = await Promise.all([this.versions(), this.hidden()]);
    const ids = earlierPlans(versions, null, [], hidden, Infinity).flatMap((e) => (sameWorkouts(e.plan, plan) ? [e.id] : []));
    // Merged in, so the saved plans in the same document are left alone.
    if (ids.length) await setDoc(this.ref, { hidden: arrayUnion(...ids) }, { merge: true });
  }
}

class LocalSavedPlans implements SavedPlanStore {
  constructor(private uid: string) {}

  // Starts "valere." so it is wiped with the rest when everything on the phone is erased.
  private get key() {
    return `valere.savedPlans.${this.uid}`;
  }

  private read(): Record<string, unknown> {
    try {
      const raw = JSON.parse(localStorage.getItem(this.key) ?? '{}') as unknown;
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  private write(all: Record<string, unknown>) {
    localStorage.setItem(this.key, JSON.stringify(all));
  }

  async list() {
    return parseSavedPlans(this.read());
  }

  async add(saved: SavedPlan) {
    if ((await this.list()).length >= MAX_SAVED_PLANS) throw new TooManyPlansError();
    await this.replace(saved);
  }

  async replace({ id, ...rest }: SavedPlan) {
    this.write({ ...this.read(), [id]: rest });
  }

  async rename(id: string, name: string) {
    const all = this.read();
    if (all[id]) this.write({ ...all, [id]: { ...(all[id] as object), name: name.trim().slice(0, MAX_PLAN_NAME) } });
  }

  async remove(id: string) {
    const { [id]: _gone, ...rest } = this.read();
    this.write(rest);
  }

  async earlier() {
    return [];
  }

  async forget() {
    // Only the plan in use is kept on the phone, so there is no list to take it off.
  }
}
