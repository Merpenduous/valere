// Deleting workouts: one of them, or the whole plan. The plan is read again
// first, sets that were ticked and never finished go into the history, and
// what this phone had noted down about the workouts goes with them. Nothing
// that was logged is ever deleted here.
import './local-storage';

import { allDayLogs, cardioEntriesOf, clearDayLog, dayLogsFor, howMuch, mineFor, mineToSave, mineUnsaved, saveDayLog, theirsToSave, type ToSave } from './day-log';
import { dropExtraDays } from './extra-day';
import { hasWorkouts, runsOnly, sameWorkouts, savePlanChange, withoutWorkout } from './keep-plan';
import { saveLeftovers } from './leftovers';
import { runDraftDayId } from './run-draft';
import { OPEN_RUN_ID } from './run-timer';
import { dateKey } from './sleep';
import type { Store } from './store';
import { forgetToday, notePlan } from './today-data';
import type { PlanDay, Profile, WeeklyPlan, WorkoutSession } from './types';
import { clearDraft } from './workout-draft';

/** Why it stopped, said whole. Trying the same thing again would not help. */
export class StopError extends Error {}

export const RUN_UNDER_WAY = 'You have a planned run under way. Finish it or throw it away first, then delete.';

/** A planned run that was started and not saved yet. Its plan can't go from under it. A run of any length has no plan to lose. */
export function plannedRunUnderWay(userId: string): boolean {
  const id = runDraftDayId(userId, userId);
  return id !== null && id !== OPEN_RUN_ID;
}

// ---------- Ticked and never finished ----------

/** What was ticked for a workout on this phone and isn't in anyone's history yet: yours, and anyone's you logged for. */
function unfinishedFor(day: PlanDay, me: string, sessions: WorkoutSession[], now: Date): ToSave[] {
  const logs = dayLogsFor(allDayLogs(me), day.id, dateKey(now), now.getTime()).filter((l) => l.unsaved);
  const log = logs.find((l) => l.userId === me) ?? null;
  const mine = mineFor(day, me, sessions, now, (e) => ({ weightLb: e.startWeightLb, reps: e.reps }));
  const out: ToSave[] = [];
  if (mineUnsaved(mine) || log) {
    // It ended when it was last worked on, not when it is saved here.
    const ended = mine.startedAt ? Date.parse(mine.startedAt) + Math.max(60, mine.elapsedSeconds) * 1000 : Date.parse(log!.savedAt);
    const own = mineToSave(day, me, mine, log, new Date(Math.min(ended, now.getTime())).toISOString());
    if (own) out.push(own);
  }
  for (const l of logs) {
    const theirs = l.userId === me ? null : theirsToSave(l, me, l.savedAt);
    if (theirs) out.push(theirs);
  }
  return out;
}

/** What is about to be saved to the history first, in a few words ("3 sets", "2 sets and cardio for Mia"), or null when nothing is waiting. */
export function unfinishedLine(days: PlanDay[], me: string, sessions: WorkoutSession[], now: Date): string | null {
  const parts = days
    .flatMap((day) => unfinishedFor(day, me, sessions, now))
    .map((s) => `${howMuch(s.session.sets.length, cardioEntriesOf(s.log).length)}${s.session.userId === me ? '' : ` for ${s.name}`}`);
  return parts.length ? parts.join(', ') : null;
}

/** Saves what was ticked. Anything that can't be saved stops here, so nothing is deleted over it. Returns the history as it is now. */
async function saveUnfinished(store: Store, plan: WeeklyPlan, days: PlanDay[], sessions: WorkoutSession[], now: Date): Promise<WorkoutSession[]> {
  const me = store.userId;
  // From another day first. Their names come from the plan, which is about to change.
  const left = await saveLeftovers(store, plan, sessions, dateKey(now), now.getTime()).catch(() => []);
  let latest = left.length ? await store.listSessions() : sessions;
  let saved = false;
  for (const day of days) {
    for (const s of unfinishedFor(day, me, latest, now)) {
      try {
        await (s.change ? store.updateSession(s.session) : store.saveSession(s.session));
      } catch {
        throw new Error(`Couldn’t save what was ticked for ${s.name === 'You' ? 'you' : s.name}, so nothing was deleted. Check your signal.`);
      }
      saved = true;
      if (s.session.userId === me) {
        clearDraft(me, me, day.id);
        clearDayLog(me, me, day.id);
      } else if (s.log) saveDayLog(me, { ...s.log, unsaved: false, again: true });
    }
  }
  if (saved) latest = await store.listSessions();
  return latest;
}

// ---------- Deleting ----------

type Now = { profile: Profile | null; plan: WeeklyPlan; sessions: WorkoutSession[] };

/** Everything as it is now. Stops when the plan isn't the one that was on the screen: it may have been changed on another phone. */
async function readAgain(store: Store, opened: WeeklyPlan): Promise<Now> {
  if (plannedRunUnderWay(store.userId)) throw new StopError(RUN_UNDER_WAY);
  const [profile, plan, sessions] = await Promise.all([store.getProfile(), store.getPlan(), store.listSessions()]);
  if (!plan || !sameWorkouts(plan, opened)) throw new StopError('Your plan has changed since you opened this. Close this and look again.');
  return { profile, plan, sessions };
}

/** What the phone kept about workouts that are gone: half-done ones, ones put on a date by hand, and the gym reminder's notes. */
function tidy(store: Store, gone: PlanDay[], plan: WeeklyPlan | null, sessions: WorkoutSession[], now: Date): void {
  const me = store.userId;
  for (const day of gone) clearDraft(me, me, day.id);
  dropExtraDays(
    me,
    gone.map((d) => d.id),
    dateKey(now),
  );
  forgetToday();
  notePlan(me, plan, sessions, now);
}

/** Takes one workout out of the plan for good. The last one can't go this way: that is deleting the plan. */
export async function deleteWorkout(store: Store, opened: WeeklyPlan, dayId: string, now: Date): Promise<WeeklyPlan> {
  const { profile, plan, sessions } = await readAgain(store, opened);
  const day = plan.days.find((d) => d.id === dayId);
  if (!day) throw new StopError('That workout isn’t in your plan any more. Close this and look again.');
  const latest = await saveUnfinished(store, plan, [day], sessions, now);
  const next = withoutWorkout(plan, profile?.answers ?? null, dayId, now, latest);
  if (!hasWorkouts(next.plan)) throw new StopError('This is your only workout. Delete your plan instead.');
  if (profile && next.answers) await savePlanChange(store, profile, { answers: next.answers, plan: next.plan });
  else await store.savePlan(next.plan);
  tidy(store, [day], next.plan, latest, now);
  return next.plan;
}

/**
 * Deletes the plan in use. Someone on the running program either keeps it,
 * and the plan becomes just this week's runs, or stops it with the plan. A
 * running program never goes on with no plan to put its runs on.
 */
export async function deletePlan(store: Store, opened: WeeklyPlan, keepRuns: boolean, now: Date): Promise<void> {
  const { profile, plan, sessions } = await readAgain(store, opened);
  const latest = await saveUnfinished(store, plan, plan.days, sessions, now);
  const answers = profile?.answers ?? null;
  if (keepRuns && answers?.runner) {
    const runs = runsOnly(plan, answers, now, latest);
    await store.savePlan(runs);
    tidy(store, plan.days, runs, latest, now);
    return;
  }
  if (profile && answers?.runner) await store.saveProfile(profile.displayName, { ...answers, runner: null });
  try {
    await store.deletePlan();
  } catch (e) {
    if (profile && answers?.runner) await store.saveProfile(profile.displayName, answers).catch(() => undefined);
    throw e;
  }
  tidy(store, plan.days, null, latest, now);
}
