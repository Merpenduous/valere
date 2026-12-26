// The setup questions, one per step: what each step needs before it can move
// on, how taps change the answers, and what is saved at the end. Pure
// functions only; the screen just draws the step it is on.
import { parseBirthYear } from './coach';
import { blackoutsOf, DAY_NAMES, scheduleDays, scheduleFor } from './plan';
import type { Equipment, Experience, Goal, Limitation, OnboardingAnswers, PlanDay, PlanExercise, WeeklyPlan } from './types';

export const GOALS: { id: Goal; label: string; desc: string }[] = [
  { id: 'strength', label: 'Get stronger', desc: 'Lift more, feel capable every day' },
  { id: 'muscle', label: 'Build muscle', desc: 'Add size and shape' },
  { id: 'fat_loss', label: 'Lose fat', desc: 'Pair lifting with simple habits' },
  { id: 'health', label: 'Feel healthier', desc: 'Energy, sleep, mood, mobility' },
  { id: 'event', label: 'Train for something', desc: 'A hike, a race, a sport season' },
];

// ---------- The steps ----------

export const STEPS = ['goals', 'experience', 'where', 'days', 'minutes', 'limits', 'name'] as const;
export type Step = (typeof STEPS)[number];

/** Everything picked so far. One object for all the steps, so going back finds every answer where it was left. */
export type Draft = {
  goals: Goal[];
  goalNote: string;
  experience: Experience;
  equipment: Equipment;
  daysPerWeek: OnboardingAnswers['daysPerWeek'];
  /** In the order they were picked: the oldest pick is the one a new day replaces. */
  trainingDays: number[];
  minutes: OnboardingAnswers['minutes'];
  limitations: Limitation[];
  name: string;
  /** As typed. */
  birthYear: string;
  /** Go on to the running setup once the plan is saved. */
  running: boolean;
};

/**
 * Where setup starts. Someone setting up again finds their last answers
 * filled in, minus any day they have blacked out since.
 */
export function startDraft(name: string, answers?: OnboardingAnswers | null): Draft {
  const daysPerWeek = answers?.daysPerWeek ?? 3;
  return {
    goals: answers?.goals ?? [],
    goalNote: answers?.goalNote ?? '',
    experience: answers?.experience ?? 'new',
    equipment: answers?.equipment ?? 'gym',
    daysPerWeek,
    trainingDays: scheduleFor({ daysPerWeek, trainingDays: answers?.trainingDays, blackoutDays: answers?.blackoutDays }),
    minutes: answers?.minutes ?? 45,
    limitations: answers?.limitations ?? [],
    name,
    birthYear: answers?.birthYear ? String(answers.birthYear) : '',
    running: false,
  };
}

/** The step after this one, or null on the last. */
export function nextStep(step: Step): Step | null {
  return STEPS[STEPS.indexOf(step) + 1] ?? null;
}

/** The step before this one, or null on the first, where going back leaves setup. */
export function previousStep(step: Step): Step | null {
  return STEPS[STEPS.indexOf(step) - 1] ?? null;
}

/** "Step 2 of 7", and how full the bar is. */
export function stepProgress(step: Step): { number: number; of: number; value: number } {
  const number = STEPS.indexOf(step) + 1;
  return { number, of: STEPS.length, value: number / STEPS.length };
}

/** Something typed for the year that isn't one. Leaving it empty is fine. */
export function badBirthYear(text: string): boolean {
  return text.trim() !== '' && parseBirthYear(text) === null;
}

/** Whether a step has what it needs. Only the goal and the days can be short of it; the rest start with an answer or can be left empty. */
export function canMoveOn(step: Step, draft: Draft, blackouts: number[]): boolean {
  if (step === 'goals') return hasReason(draft.goals, draft.goalNote);
  if (step === 'days') return draft.trainingDays.length === daysNeeded(draft.daysPerWeek, blackouts);
  if (step === 'name') return !badBirthYear(draft.birthYear);
  return true;
}

/** A goal picked, or a line in their own words. */
export function hasReason(goals: Goal[], note: string): boolean {
  return goals.length > 0 || note.trim() !== '';
}

// ---------- Taps ----------

/** Up to two goals: a third replaces the oldest. */
export function toggleGoal(goals: Goal[], goal: Goal): Goal[] {
  return goals.includes(goal) ? goals.filter((g) => g !== goal) : [...goals, goal].slice(-2);
}

/** Days to pick: the number a week, or every open day when there are fewer. */
export function daysNeeded(daysPerWeek: number, blackouts: number[]): number {
  return Math.min(daysPerWeek, 7 - blackouts.length);
}

/** A new number of days starts from the usual spread for it. The same number again leaves the picks alone. */
export function chooseDayCount(draft: Draft, daysPerWeek: Draft['daysPerWeek'], blackouts: number[]): Draft {
  if (daysPerWeek === draft.daysPerWeek) return draft;
  return { ...draft, daysPerWeek, trainingDays: scheduleFor({ daysPerWeek, blackoutDays: blackouts }) };
}

/** Picks or drops a day. With enough picked already, a new day replaces the oldest pick. A blacked-out day can't be picked. */
export function toggleTrainingDay(draft: Draft, day: number, blackouts: number[]): Draft {
  if (blackouts.includes(day)) return draft;
  const trainingDays = draft.trainingDays.includes(day)
    ? draft.trainingDays.filter((d) => d !== day)
    : [...draft.trainingDays, day].slice(-daysNeeded(draft.daysPerWeek, blackouts));
  return { ...draft, trainingDays };
}

export function toggleLimit(limits: Limitation[], limit: Limitation): Limitation[] {
  return limits.includes(limit) ? limits.filter((l) => l !== limit) : [...limits, limit];
}

// ---------- What is saved ----------

/**
 * The answers to save. Setting up again changes only what setup asks about:
 * blacked-out days, scanned gym equipment and the running program are carried
 * over from the answers already saved.
 */
export function answersFrom(draft: Draft, saved?: OnboardingAnswers | null): OnboardingAnswers {
  const { goalNote: _old, ...kept } = saved ?? {};
  const goalNote = draft.goalNote.trim();
  const blackouts = blackoutsOf(saved);
  return {
    ...kept,
    goals: draft.goals,
    ...(goalNote ? { goalNote } : {}),
    experience: draft.experience,
    birthYear: parseBirthYear(draft.birthYear),
    daysPerWeek: draft.daysPerWeek,
    trainingDays: [...draft.trainingDays].sort((a, b) => a - b),
    minutes: draft.minutes,
    equipment: draft.equipment,
    limitations: draft.limitations,
    ...(blackouts.length ? { blackoutDays: blackouts } : {}),
  };
}

// ---------- While Val builds, and after ----------

function listOf(words: string[]): string {
  return words.length <= 2 ? words.join(' and ') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

const WHERE: Record<Equipment, string> = { gym: 'at a gym', dumbbells: 'at home with dumbbells', bodyweight: 'with no equipment' };

/** What the plan is being built around, in their own answers, to read while it is built. */
export function planBasis(answers: OnboardingAnswers): string[] {
  const days = scheduleFor(answers);
  const lines = [`${days.length} days a week: ${listOf(days.map((d) => DAY_NAMES[d]))}`, `About ${answers.minutes} minutes each, ${WHERE[answers.equipment]}`];
  if (answers.limitations.length) lines.push(`Going easy on your ${listOf(answers.limitations)}`);
  if (answers.runner) lines.push('Your runs, placed around your lifting days');
  return lines;
}

/** The first workout to do on a new plan: today's, or the next one up. Lifting days come before days that are only a run. */
export function firstWorkout(plan: Pick<WeeklyPlan, 'days'>, now: Date): { day: PlanDay; when: string } | null {
  const lifts = scheduleDays(plan);
  const days = [...(lifts.length ? lifts : plan.days)].sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  if (!days.length) return null;
  const today = (now.getDay() + 6) % 7;
  const day = days.find((d) => d.dayOfWeek >= today) ?? days[0];
  return { day, when: day.dayOfWeek === today ? 'Today' : day.dayOfWeek === (today + 1) % 7 ? 'Tomorrow' : DAY_NAMES[day.dayOfWeek] };
}

/** "3 sets of 10", "3 sets of 30 seconds". */
export function setsLabel(e: Pick<PlanExercise, 'sets' | 'reps' | 'timed'>): string {
  return `${e.sets} set${e.sets === 1 ? '' : 's'} of ${e.reps}${e.timed ? ' seconds' : ''}`;
}
