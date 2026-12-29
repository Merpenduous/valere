// Asking Val whether a plan someone put in is going to meet their goal, and
// reading the answer. Val's answer is looked over here before it is shown: the
// changed week has to be one Valere can run and that suits the person, and
// anything the phone knows is hard on a sore spot is said even if Val missed
// it. When Val can't answer, the phone's own check does, and says so.
import { httpsCallable } from 'firebase/functions';

import { cleanBackupPlan } from './data-transfer';
import { daysBetween } from './days';
import { firebase } from './firebase';
import { bringBackPlan, savePlanChange } from './keep-plan';
import { type OwnExercise, type OwnExerciseStore, sameName } from './own-exercises';
import { alternativeFor, blackoutsOf, mondayOf } from './plan';
import { planOf } from './plan-draft';
import { differences, factsOf, GOAL_WORDS, goalsFor, hardOn, type PlanAnswer, type PlanFacts, phoneCheck, type Verdict } from './plan-facts';
import { type AiRun, aiRunWeek, answersForCoach } from './run-ai';
import { hasRun } from './run-plan';
import { planRunWeek } from './run-program';
import type { Store } from './store';
import type { OnboardingAnswers, PlanDay, PlanExercise, Profile, WeeklyPlan, WorkoutSession } from './types';

// ---------- What is sent ----------

type SentPlanDay = {
  dayOfWeek: number;
  title: string;
  exercises: { name: string; sets: number; reps: number; timed: boolean; weightLb?: number; note?: string }[];
  cardio: { machine: string; name: string; minutes: number; distance?: number; note?: string }[];
};
export type CheckRequest = {
  answers: Omit<OnboardingAnswers, 'runner'>;
  check: { plan: SentPlanDay[]; facts: PlanFacts; target: { by: string; weeksAway: number } | null; runs: Omit<AiRun, 'index' | 'doneDay'>[] };
};

/** The days this week's runs would be on with these workouts, for someone on the running program. */
function runDaysWith(days: PlanDay[], answers: OnboardingAnswers, now: Date, sessions: WorkoutSession[]): number[] {
  if (!answers.runner) return [];
  const on = days.map((d) => d.dayOfWeek);
  return bringBackPlan(planOf(days, '', now), answers, on, now, sessions).plan.days.filter(hasRun).map((d) => d.dayOfWeek);
}

function weeksUntil(by: string, now: Date): number {
  return Math.max(0, Math.round(daysBetween(now, new Date(`${by}T12:00:00`)) / 7));
}

/**
 * Everything Val is sent, built field by field: the answers given at setup
 * (without the running profile), the plan as it was put in, what was counted
 * in it, the date if there is one, and this week's runs by kind and length.
 * Nothing that was logged goes with it.
 */
export function checkRequest(days: PlanDay[], answers: OnboardingAnswers, by: string | null, now: Date, sessions: WorkoutSession[]): CheckRequest {
  const runs = answers.runner
    ? (aiRunWeek(planRunWeek(answers.runner, answers, now).runs, { blackoutDays: [], longRunDay: null, raceDay: null, runDays: [], prevHardDay: null, latestLongRunDay: null, keepFreeDays: [] })?.runs ?? [])
    : [];
  return {
    answers: { ...answersForCoach(answers), goals: goalsFor(answers, now) },
    check: {
      plan: days.map((d) => ({
        dayOfWeek: d.dayOfWeek,
        title: d.title,
        exercises: d.exercises.map((e) => ({ name: e.name, sets: e.sets, reps: e.reps, timed: e.timed === true, ...(e.startWeightLb ? { weightLb: e.startWeightLb } : {}), ...(e.cue ? { note: e.cue.slice(0, 300) } : {}) })),
        cardio: (d.cardio ?? []).filter((c) => !c.run).map((c) => ({ machine: c.machine, name: c.name, minutes: c.minutes, ...(c.distance ? { distance: c.distance } : {}), ...(c.cue ? { note: c.cue.slice(0, 300) } : {}) })),
      })),
      facts: factsOf(days, runDaysWith(days, answers, now, sessions)),
      target: by ? { by, weeksAway: weeksUntil(by, now) } : null,
      runs: runs.map(({ kind, minutes, label, hard }) => ({ kind, minutes, label, hard })),
    },
  };
}

// ---------- What came back ----------

const VERDICTS: Verdict[] = ['fits', 'nearly', 'not_yet', 'cannot_say'];
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.trim() !== '').map((s) => s.trim().slice(0, 400)) : []);

/** Said when Val's own line can't be used. */
export function plainHeadline(verdict: Verdict, answers: Pick<OnboardingAnswers, 'goals'>): string {
  const goal = answers.goals.length ? answers.goals.map((g) => GOAL_WORDS[g]).join(' and ') : 'your goal';
  if (verdict === 'fits') return `This plan has what ${goal} needs.`;
  if (verdict === 'nearly') return `The base is right for ${goal}, and a few changes would help.`;
  if (verdict === 'not_yet') return `This plan is missing something ${goal} depends on.`;
  return 'Val needs to know a little more before judging this one.';
}

const RUNNING = /\b(?:run|runs|running|jog|jogging|tempo|intervals?|sprints?)\b/i;

/**
 * The changed week Val sent, as days Valere can use, or null when it isn't
 * one that can be offered. Exercises that were already there stay the
 * person's own, keep what they wrote about them, and never get heavier.
 */
export function readDays(raw: unknown, before: PlanDay[], answers: OnboardingAnswers, now: Date): PlanDay[] | null {
  if (!Array.isArray(raw)) return null;
  const plan = cleanBackupPlan({ weekStart: mondayOf(now), rationale: '', source: 'ai', days: raw.map((d) => (d && typeof d === 'object' ? { ...(d as object), id: undefined } : d)) });
  if (!plan) return null;
  const blocked = blackoutsOf(answers);
  // A day off is part of a plan. Val can't take the last one, or use a day that was blacked out.
  if (plan.days.some((d) => blocked.includes(d.dayOfWeek)) || (plan.days.length === 7 && before.length < 7)) return null;

  const days = plan.days
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek)
    .map((d): PlanDay => {
      const here = before.find((x) => x.dayOfWeek === d.dayOfWeek);
      const all = [...(here?.exercises ?? []), ...before.flatMap((x) => x.exercises)];
      const exercises: PlanExercise[] = [];
      for (const e of d.exercises) {
        const was = all.find((x) => sameName(x.name, e.name));
        if (exercises.some((x) => sameName(x.name, e.name))) continue;
        const sized = { ...e, sets: Math.min(10, Math.round(e.sets)), reps: Math.min(500, Math.round(e.reps)) };
        if (was) {
          const lighter = e.startWeightLb && was.startWeightLb ? Math.min(e.startWeightLb, was.startWeightLb) : was.startWeightLb;
          const { timed: _t, ...rest } = was;
          exercises.push({ ...rest, sets: sized.sets, reps: sized.reps, ...(e.timed ? { timed: true } : {}), startWeightLb: lighter });
          continue;
        }
        if (!hardOn(e.name, answers.limitations ?? [], answers.scannedEquipment).length) {
          exercises.push(sized);
          continue;
        }
        // Val put in something that is hard on a sore spot: a move like it that isn't, or nothing.
        const swap = alternativeFor(sized, { ...d, exercises: [...exercises, sized] }, answers);
        if (swap && !hardOn(swap.name, answers.limitations ?? [], answers.scannedEquipment).length) exercises.push(swap);
      }
      const cardio = (d.cardio ?? []).flatMap((c) => {
        const was = (here?.cardio ?? []).find((x) => x.name.trim().toLowerCase() === c.name.trim().toLowerCase());
        if (was) return [{ ...was, minutes: c.minutes, ...(c.distance ? { distance: c.distance } : {}) }];
        // The running program's runs are put on by the app, never by Val here.
        return answers.runner && RUNNING.test(c.name) ? [] : [{ ...c, own: true }];
      });
      return { id: `day-${d.dayOfWeek}`, dayOfWeek: d.dayOfWeek, title: d.title.trim() || here?.title || 'Workout', exercises, ...(cardio.length ? { cardio } : {}) };
    })
    .filter((d) => d.exercises.length > 0 || (d.cardio?.length ?? 0) > 0);
  return days.length && differences(before, days).length ? days : null;
}

/** Val's answer, or null when it isn't one. */
export function readAnswer(raw: unknown, before: PlanDay[], answers: OnboardingAnswers, runDays: number[], now: Date): PlanAnswer | null {
  if (!raw || typeof raw !== 'object') return null;
  const x = raw as Record<string, unknown>;
  if (!VERDICTS.includes(x.verdict as Verdict)) return null;
  let verdict = x.verdict as Verdict;
  const care = strings(x.care).slice(0, 4);
  const gaps = strings(x.gaps).slice(0, 4);
  const changes = (Array.isArray(x.changes) ? x.changes : [])
    .filter((c): c is { what: string; why: string } => !!c && typeof c.what === 'string' && c.what.trim() !== '')
    .map((c) => ({ what: c.what.trim(), why: typeof c.why === 'string' ? c.why.trim() : '' }))
    .slice(0, 5);

  // What the phone knows for certain is said either way.
  const said = [...care, ...gaps, ...changes.flatMap((c) => [c.what, c.why])].join(' ').toLowerCase();
  const missed = phoneCheck(before, answers, runDays, now).care.filter((line) => {
    const move = / can be hard on /.test(line) ? line.split(' can be hard on ')[0].toLowerCase() : null;
    if (move) return !said.includes(move);
    return /no day off/.test(line) ? !/\b(?:day off|rest day|free day|day free|day of rest)/.test(said) : /very heavy/.test(line) ? !/heav/.test(said) : false;
  });
  if (missed.length && verdict === 'fits') verdict = 'nearly';

  const headline = typeof x.headline === 'string' && x.headline.trim() && !(missed.length && x.verdict === 'fits') ? x.headline.trim() : plainHeadline(verdict, answers);
  return {
    by: 'val',
    verdict,
    headline,
    care: [...care, ...missed],
    good: strings(x.good).slice(0, 4),
    gaps,
    changes,
    missing: strings(x.missing).slice(0, 4),
    days: verdict === 'cannot_say' ? null : readDays(x.days, before, answers, now),
  };
}

// ---------- Asking ----------

export type Checked = {
  answer: PlanAnswer;
  /** What was asked, so the same plan isn't asked about twice. */
  key: string;
  /** Why the phone answered instead of Val. */
  instead?: 'no_account' | 'limit' | 'unreachable';
};

/** What a check would be asked with. The same key means the same answer still stands. */
export const checkKey = (days: PlanDay[], answers: OnboardingAnswers, by: string | null, now: Date, sessions: WorkoutSession[]): string => JSON.stringify(checkRequest(days, answers, by, now, sessions));

/** One call to Val, or the phone's own check when Val can't answer. It always comes back with something. */
export async function checkPlan(days: PlanDay[], answers: OnboardingAnswers, by: string | null, signedIn: boolean, sessions: WorkoutSession[], now = new Date()): Promise<Checked> {
  const request = checkRequest(days, answers, by, now, sessions);
  const key = JSON.stringify(request);
  const runDays = runDaysWith(days, answers, now, sessions);
  const phone = (instead: Checked['instead']): Checked => ({ answer: phoneCheck(days, answers, runDays, now), key, instead });
  if (!firebase || !signedIn) return phone('no_account');
  try {
    const call = httpsCallable<CheckRequest, { answer?: unknown }>(firebase.functions, 'checkPlan', { timeout: 120_000 });
    const { data } = await call(request);
    const answer = readAnswer(data?.answer, days, answers, runDays, now);
    return answer ? { answer, key } : phone('unreachable');
  } catch (e) {
    return phone((e as { code?: string }).code === 'functions/resource-exhausted' ? 'limit' : 'unreachable');
  }
}

/** A kept answer read back from the phone, or null when it isn't one. */
export function readChecked(raw: unknown): Checked | null {
  const x = raw as Partial<Checked> | null;
  const a = x?.answer;
  if (!x || typeof x.key !== 'string' || !a || !VERDICTS.includes(a.verdict) || ![a.care, a.good, a.gaps, a.changes, a.missing].every(Array.isArray)) return null;
  return x as Checked;
}

// ---------- Using it ----------

/** The note at the top of Plans. It names no weekday and no number of days, so it stays true when those change. */
export function noteFor(checked: Checked, changed: boolean, now: Date): string {
  const when = now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const who = checked.answer.by === 'val' ? 'Val' : 'Valentior';
  const verdict = checked.answer.verdict;
  const how = verdict === 'fits' ? 'and it fits your goal' : verdict === 'cannot_say' ? 'and needed to know more to judge it' : changed ? 'and the changes it suggested are in' : 'and suggested changes, which are not in it';
  return `You put this plan in yourself. ${who} checked it on ${when}, ${how}. Change anything you like.`;
}

/** The plan to save, and the answers that go with it. The days to train follow the plan, and a runner's runs go around it. */
export function planToUse(days: PlanDay[], rationale: string, answers: OnboardingAnswers, now: Date, sessions: WorkoutSession[]): { answers: OnboardingAnswers; plan: WeeklyPlan } {
  const on = days.map((d) => d.dayOfWeek).sort((a, b) => a - b);
  const { answers: next, plan } = bringBackPlan(planOf(days, rationale, now), answers, on, now, sessions);
  return { answers: next, plan };
}

/** Puts a plan in use, and any exercise Valere didn't know on the person's own list. */
export async function putInUse(store: Store, mine: OwnExerciseStore, profile: Pick<Profile, 'displayName' | 'answers'>, days: PlanDay[], own: OwnExercise[], rationale: string, now: Date): Promise<void> {
  if (!profile.answers) throw new Error('Set up your goal first.');
  // Read again, so runs already done this week keep their day.
  const sessions = profile.answers.runner ? await store.listSessions() : [];
  await savePlanChange(store, profile, planToUse(days, rationale, profile.answers, now, sessions));
  const names = days.flatMap((d) => [...d.exercises.map((e) => e.name), ...(d.cardio ?? []).map((c) => c.name)]);
  // The list is only for picking from, so a plan is never held up by it.
  await Promise.all(own.filter((e) => names.some((n) => sameName(n, e.name))).map((e) => mine.put(e).catch(() => undefined)));
}
