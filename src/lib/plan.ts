import type {
  Effort,
  Equipment,
  Goal,
  Limitation,
  OnboardingAnswers,
  PlanCardio,
  PlanDay,
  PlanExercise,
  ScannedEquipment,
  WeeklyPlan,
} from './types';

/**
 * Rule-based plan builder. Used when the AI plan service is not configured or
 * fails, and as the reference the AI output is validated against.
 */

type Slot = 'squat' | 'push' | 'pull' | 'hinge' | 'single_leg' | 'core' | 'press';

type LibraryEntry = Omit<PlanExercise, 'sets' | 'reps'> & {
  reps: number;
  timed?: boolean;
  avoid?: Limitation[];
};

const LIB: Record<Equipment, Record<Slot, LibraryEntry[]>> = {
  gym: {
    squat: [
      { name: 'Goblet squat', reps: 10, startWeightLb: 20, cue: 'Chest up, sit between your heels, drive the floor away.', avoid: ['knees'] },
      { name: 'Box goblet squat', reps: 10, startWeightLb: 20, cue: 'Sit back until you touch the box, then stand tall.' },
    ],
    push: [
      { name: 'Dumbbell bench press', reps: 10, startWeightLb: 15, cue: 'Shoulder blades pinched, lower to your chest with control.', avoid: ['shoulders'] },
      { name: 'Incline push-up', reps: 10, startWeightLb: null, cue: 'Hands on a bench, body in one straight line.' },
    ],
    pull: [
      { name: 'Seated cable row', reps: 12, startWeightLb: 40, cue: 'Pull elbows back, squeeze your shoulder blades.' },
      { name: 'Lat pulldown', reps: 10, startWeightLb: 50, cue: 'Pull the bar to your upper chest, elbows down.' },
    ],
    hinge: [
      { name: 'Romanian deadlift', reps: 10, startWeightLb: 30, cue: 'Soft knees, push hips back, flat back.', avoid: ['back'] },
      { name: 'Glute bridge', reps: 12, startWeightLb: null, cue: 'Squeeze glutes at the top, ribs down.' },
    ],
    single_leg: [
      { name: 'Step-up', reps: 8, startWeightLb: 10, cue: 'Whole foot on the box, push through the heel.', avoid: ['knees'] },
      { name: 'Split squat', reps: 8, startWeightLb: null, cue: 'Long stance, back knee straight down.', avoid: ['knees'] },
      { name: 'Hip thrust', reps: 10, startWeightLb: 30, cue: 'Upper back on the bench, chin tucked.' },
    ],
    press: [
      { name: 'Seated dumbbell shoulder press', reps: 10, startWeightLb: 10, cue: 'Press straight up, don’t arch your back.', avoid: ['shoulders'] },
      { name: 'Cable face pull', reps: 12, startWeightLb: 20, cue: 'Pull toward your forehead, thumbs back.' },
    ],
    core: [
      { name: 'Plank', reps: 30, timed: true, startWeightLb: null, cue: 'Squeeze glutes, push the floor away.' },
      { name: 'Dead bug', reps: 8, startWeightLb: null, cue: 'Low back stays pressed into the floor.' },
    ],
  },
  dumbbells: {
    squat: [
      { name: 'Goblet squat', reps: 10, startWeightLb: 15, cue: 'Chest up, sit between your heels.', avoid: ['knees'] },
      { name: 'Chair goblet squat', reps: 10, startWeightLb: 15, cue: 'Tap the chair, then stand tall.' },
    ],
    push: [
      { name: 'Floor press', reps: 10, startWeightLb: 15, cue: 'Elbows at 45°, pause on the floor.' },
      { name: 'Incline push-up', reps: 10, startWeightLb: null, cue: 'Hands on a counter, straight line.' },
    ],
    pull: [
      { name: 'One-arm dumbbell row', reps: 10, startWeightLb: 15, cue: 'Hand on a chair, pull to your hip.' },
    ],
    hinge: [
      { name: 'Dumbbell Romanian deadlift', reps: 10, startWeightLb: 20, cue: 'Hips back, dumbbells close to your legs.', avoid: ['back'] },
      { name: 'Glute bridge', reps: 12, startWeightLb: null, cue: 'Squeeze glutes at the top.' },
    ],
    single_leg: [
      { name: 'Reverse lunge', reps: 8, startWeightLb: null, cue: 'Step back, front knee over the ankle.', avoid: ['knees'] },
      { name: 'Single-leg glute bridge', reps: 8, startWeightLb: null, cue: 'Keep hips level.' },
    ],
    press: [
      { name: 'Seated dumbbell shoulder press', reps: 10, startWeightLb: 8, cue: 'Press straight up.', avoid: ['shoulders'] },
      { name: 'Dumbbell lateral raise', reps: 12, startWeightLb: 5, cue: 'Lead with your elbows, stop at shoulder height.' },
    ],
    core: [
      { name: 'Plank', reps: 30, timed: true, startWeightLb: null, cue: 'Squeeze glutes, push the floor away.' },
      { name: 'Dead bug', reps: 8, startWeightLb: null, cue: 'Low back stays down.' },
    ],
  },
  bodyweight: {
    squat: [
      { name: 'Bodyweight squat', reps: 12, startWeightLb: null, cue: 'Sit back, chest up.', avoid: ['knees'] },
      { name: 'Chair squat', reps: 10, startWeightLb: null, cue: 'Tap the chair, then stand.' },
    ],
    push: [
      { name: 'Incline push-up', reps: 10, startWeightLb: null, cue: 'Hands on a counter, straight line.' },
    ],
    pull: [
      { name: 'Towel row', reps: 12, startWeightLb: null, cue: 'Towel around a sturdy post, lean back and pull.' },
      { name: 'Prone Y raise', reps: 10, startWeightLb: null, cue: 'Lying face down, lift arms in a Y.' },
    ],
    hinge: [
      { name: 'Glute bridge', reps: 12, startWeightLb: null, cue: 'Squeeze glutes at the top.' },
    ],
    single_leg: [
      { name: 'Reverse lunge', reps: 8, startWeightLb: null, cue: 'Step back softly.', avoid: ['knees'] },
      { name: 'Single-leg glute bridge', reps: 8, startWeightLb: null, cue: 'Keep hips level.' },
    ],
    press: [
      { name: 'Pike push-up', reps: 6, startWeightLb: null, cue: 'Hips high, head toward the floor.', avoid: ['shoulders'] },
      { name: 'Wall slide', reps: 10, startWeightLb: null, cue: 'Back and arms against the wall.' },
    ],
    core: [
      { name: 'Plank', reps: 30, timed: true, startWeightLb: null, cue: 'Squeeze glutes.' },
      { name: 'Dead bug', reps: 8, startWeightLb: null, cue: 'Low back stays down.' },
    ],
  },
};

const DAY_A: Slot[] = ['squat', 'push', 'pull', 'hinge', 'core', 'press'];
const DAY_B: Slot[] = ['hinge', 'pull', 'press', 'single_leg', 'core', 'push'];

export const SCHEDULES: Record<OnboardingAnswers['daysPerWeek'], number[]> = {
  2: [0, 3],
  3: [0, 2, 4],
  4: [0, 1, 3, 4],
  5: [0, 1, 2, 3, 4],
};

function validDays(days: number[] | undefined): number[] {
  return [...new Set(days ?? [])].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
}

/** Days the person blacked out, cleaned up and sorted. */
export function blackoutsOf(answers: Pick<OnboardingAnswers, 'blackoutDays'> | null | undefined): number[] {
  return validDays(answers?.blackoutDays);
}

/** Fewest open days a week can have, so there is always somewhere to train. */
export const MIN_OPEN_DAYS = 2;

/** Gap in days between two weekdays, going around the week. */
function gap(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, 7 - d);
}

/**
 * Top `chosen` up to `n` days from `open`, each time taking the open day
 * farthest from the days already chosen (earliest day on a tie).
 */
function spread(n: number, open: number[], chosen: number[]): number[] {
  const out = [...chosen];
  while (out.length < n) {
    let best = -1;
    let bestGap = -1;
    for (const d of open) {
      if (out.includes(d)) continue;
      const g = out.length ? Math.min(...out.map((c) => gap(c, d))) : 7;
      if (g > bestGap) {
        best = d;
        bestGap = g;
      }
    }
    if (best < 0) break;
    out.push(best);
  }
  return out.sort((a, b) => a - b);
}

/**
 * The days to train: the person's own picks when they match the days per week,
 * otherwise the default spread for that count. Blacked-out days are never
 * used: a blacked-out pick or default day is swapped for the open day farthest
 * from the others, and with too few open days the week gets fewer sessions.
 */
export function scheduleFor(answers: Pick<OnboardingAnswers, 'daysPerWeek' | 'trainingDays' | 'blackoutDays'>): number[] {
  const blocked = new Set(blackoutsOf(answers));
  const open = [0, 1, 2, 3, 4, 5, 6].filter((d) => !blocked.has(d));
  const n = Math.min(answers.daysPerWeek, open.length);
  const picked = validDays(answers.trainingDays).filter((d) => !blocked.has(d));
  if (picked.length === n) return picked;
  // Picks that only fell short because of a blackout are kept, and topped up.
  const lostToBlackout = validDays(answers.trainingDays).length === answers.daysPerWeek && picked.length < n;
  if (lostToBlackout) return spread(n, open, picked);
  const preset = SCHEDULES[answers.daysPerWeek];
  if (preset.every((d) => !blocked.has(d))) return preset;
  return spread(n, open, preset.filter((d) => !blocked.has(d)));
}

/**
 * Answers with the schedule worked out, so the AI coach is asked for exactly
 * the days the person can train (picks kept, blacked-out days left out).
 */
export function withSchedule(answers: OnboardingAnswers): OnboardingAnswers {
  if (!answers.trainingDays?.length && !blackoutsOf(answers).length) return answers;
  const trainingDays = scheduleFor(answers);
  const daysPerWeek = Math.max(2, Math.min(answers.daysPerWeek, trainingDays.length)) as OnboardingAnswers['daysPerWeek'];
  return { ...answers, daysPerWeek, trainingDays };
}

/**
 * A day that is only a run from the running program: no lifts, and no cardio
 * but planned runs. Run days are placed around the lifting days by the
 * running program, so they are not part of the lifting schedule.
 */
export function isRunOnlyDay(day: Pick<PlanDay, 'exercises' | 'cardio'>): boolean {
  return day.exercises.length === 0 && Boolean(day.cardio?.length) && day.cardio!.every((c) => c.run);
}

/** The days the lifting schedule is made of: every day that is not only a run. */
export function scheduleDays(plan: Pick<WeeklyPlan, 'days'>): PlanDay[] {
  return plan.days.filter((d) => !isRunOnlyDay(d));
}

/**
 * Move a plan's sessions onto the chosen days, keeping their order. Used when
 * the AI coach returns a plan on different days than the person picked.
 * Run-only days are not sessions of the schedule: they are neither counted
 * nor cut off.
 */
export function applySchedule(plan: WeeklyPlan, answers: OnboardingAnswers): WeeklyPlan {
  if (!answers.trainingDays?.length && !blackoutsOf(answers).length) return plan;
  const schedule = scheduleFor(answers);
  const runDays = plan.days.filter(isRunOnlyDay);
  const days = scheduleDays(plan).sort((a, b) => a.dayOfWeek - b.dayOfWeek).slice(0, schedule.length);
  if (days.length !== schedule.length) return plan;
  return moveDays({ ...plan, days: runDays.length ? [...days, ...runDays] : days }, schedule);
}

/**
 * Put a plan's sessions on new weekdays, keeping their order. `schedule`
 * must have one day per session. Run-only days stay where they are; when a
 * session lands on one, the run joins that session's cardio so no run is
 * lost. (The running program then places the runs afresh, see run-plan.)
 */
export function moveDays(plan: WeeklyPlan, schedule: number[]): WeeklyPlan {
  const target = [...schedule].sort((a, b) => a - b);
  const runDays = plan.days.filter(isRunOnlyDay);
  const days = scheduleDays(plan).sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  if (days.length !== target.length) return plan;
  const moved = days.map((d, i) => ({ ...d, id: `day-${target[i]}`, dayOfWeek: target[i] }));
  if (!runDays.length) return { ...plan, days: moved };
  const merged = moved.map((d) => {
    const runs = runDays.filter((r) => r.dayOfWeek === d.dayOfWeek).flatMap((r) => r.cardio ?? []);
    return runs.length ? { ...d, cardio: [...(d.cardio ?? []), ...runs] } : d;
  });
  const kept = runDays.filter((r) => !target.includes(r.dayOfWeek));
  return { ...plan, days: [...merged, ...kept].sort((a, b) => a.dayOfWeek - b.dayOfWeek) };
}

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function exercisesPerSession(minutes: OnboardingAnswers['minutes']): number {
  return minutes === 30 ? 4 : minutes === 45 ? 5 : 6;
}

/**
 * Library-shaped moves for one slot from the machines the person scanned,
 * minus any that hit a listed limitation. First scanned machine first.
 */
function scannedFor(slot: Slot, scanned: ScannedEquipment[] | undefined, limitations: Limitation[]): LibraryEntry[] {
  const seen = new Set<string>();
  const out: LibraryEntry[] = [];
  for (const item of scanned ?? []) {
    for (const e of item.exercises) {
      const key = e.name.toLowerCase();
      if (e.slot !== slot || seen.has(key) || (e.hardOn ?? []).some((a) => limitations.includes(a))) continue;
      seen.add(key);
      out.push({ name: e.name, reps: e.reps, timed: e.timed, startWeightLb: e.startWeightLb, cue: e.cue, avoid: e.hardOn });
    }
  }
  return out;
}

/**
 * The move for one slot. Scanned machines come first, so the plan uses what
 * the person's gym actually has; `variant` picks a different scanned move for
 * the B day when there are two.
 */
export function pickExercise(
  equipment: Equipment,
  slot: Slot,
  limitations: Limitation[],
  scanned?: ScannedEquipment[],
  variant = 0,
): LibraryEntry {
  const fromScans = scannedFor(slot, scanned, limitations);
  if (fromScans.length) return fromScans[variant % fromScans.length];
  const options = LIB[equipment][slot];
  return options.find((o) => !(o.avoid ?? []).some((a) => limitations.includes(a))) ?? options[options.length - 1];
}

function setsFor(answers: OnboardingAnswers): number {
  // Absolute beginners start with 2 working sets so the first weeks feel doable.
  return answers.experience === 'new' && answers.minutes === 30 ? 2 : 3;
}

/** Monday of the week containing `date`, as YYYY-MM-DD (local time). */
export function mondayOf(date: Date): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - offset);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function buildRulePlan(answers: OnboardingAnswers, today = new Date()): WeeklyPlan {
  const count = exercisesPerSession(answers.minutes);
  const sets = setsFor(answers);
  const days: PlanDay[] = scheduleFor(answers).map((dow, i) => {
    const variant = i % 2 === 0 ? 'A' : 'B';
    const slots = (variant === 'A' ? DAY_A : DAY_B).slice(0, count);
    return {
      id: `day-${dow}`,
      dayOfWeek: dow,
      title: `Full body ${variant}`,
      exercises: slots.map((slot) => {
        const e = pickExercise(answers.equipment, slot, answers.limitations, answers.scannedEquipment, i % 2);
        return {
          name: e.name,
          sets,
          reps: e.reps,
          timed: e.timed,
          startWeightLb: e.startWeightLb,
          cue: e.cue,
        };
      }),
    };
  });

  const n = days.length;
  const limits = answers.limitations.length
    ? ` Moves are chosen to go easy on your ${answers.limitations.join(' and ')}.`
    : '';
  const used = new Set(days.flatMap((d) => d.exercises.map((e) => e.name.toLowerCase())));
  const machines = (answers.scannedEquipment ?? [])
    .filter((m) => m.exercises.some((e) => used.has(e.name.toLowerCase())))
    .map((m) => m.name);
  const gym = machines.length ? ` It uses the gear you scanned: ${machines.slice(0, 3).join(', ')}.` : '';
  return {
    weekStart: mondayOf(today),
    startedOn: today.toISOString(),
    source: 'rules',
    days,
    rationale:
      `${n} full-body days, about ${answers.minutes} minutes each. Full-body sessions are the quickest way to learn the main lifts. ` +
      `Weights start light on purpose so you can learn good form first.${limits}${gym}`,
  };
}

/** Basic sanity check for a plan that came back from the AI service. */
export function isValidPlan(plan: unknown): plan is WeeklyPlan {
  if (!plan || typeof plan !== 'object') return false;
  const p = plan as WeeklyPlan;
  return (
    typeof p.rationale === 'string' &&
    Array.isArray(p.days) &&
    p.days.length > 0 &&
    p.days.every(
      (d) =>
        typeof d.title === 'string' &&
        Number.isInteger(d.dayOfWeek) &&
        d.dayOfWeek >= 0 &&
        d.dayOfWeek <= 6 &&
        Array.isArray(d.exercises) &&
        // A day may be cardio only.
        (d.exercises.length > 0 || (Array.isArray(d.cardio) && d.cardio.length > 0)) &&
        d.exercises.every((e) => typeof e.name === 'string' && e.sets > 0 && e.reps > 0),
    )
  );
}

/**
 * Next session's weight from how the last one felt.
 * Easy: add a step. Just right: keep it. Hard: drop a step.
 */
export function nextWeight(last: number | null, effort: Effort, step = 5): number | null {
  if (last === null) return null;
  if (effort === 'easy') return last + step;
  if (effort === 'hard') return Math.max(0, last - step);
  return last;
}

/** Equipment whose moves also work with what the person has. A gym has dumbbells and floor space. */
const USABLE: Record<Equipment, Equipment[]> = {
  gym: ['gym', 'dumbbells', 'bodyweight'],
  dumbbells: ['dumbbells', 'bodyweight'],
  bodyweight: ['bodyweight'],
};

/** Keyword guesses for exercises that came from the AI coach and aren't in the library. */
const SLOT_HINTS: [RegExp, Slot][] = [
  [/lunge|step-?up|split squat|single-leg|bulgarian/i, 'single_leg'],
  [/squat/i, 'squat'],
  [/deadlift|bridge|hip thrust|hinge|good morning|swing/i, 'hinge'],
  [/shoulder|overhead|lateral raise|face pull|pike|wall slide/i, 'press'],
  [/row|pull-?down|pull-?up|chin-?up|y raise/i, 'pull'],
  [/bench|push-?up|chest|floor press|dip/i, 'push'],
  [/plank|dead bug|bird dog|carry|crunch|hollow|core/i, 'core'],
];

/** The movement a named exercise trains, or null when it can't be told. */
export function slotOf(name: string, scanned?: ScannedEquipment[]): Slot | null {
  const lower = name.toLowerCase();
  for (const item of scanned ?? []) {
    const hit = item.exercises.find((e) => e.name.toLowerCase() === lower);
    if (hit && hit.slot !== 'other') return hit.slot;
  }
  for (const eq of Object.keys(LIB) as Equipment[]) {
    for (const slot of Object.keys(LIB[eq]) as Slot[]) {
      if (LIB[eq][slot].some((e) => e.name.toLowerCase() === lower)) return slot;
    }
  }
  return SLOT_HINTS.find(([re]) => re.test(name))?.[1] ?? null;
}

/** A move Valere knows by this name, as it would be put in a workout, or null. `same` tells two names for one move apart. */
export function libraryMove(name: string, same: (a: string, b: string) => boolean): PlanExercise | null {
  for (const eq of Object.keys(LIB) as Equipment[]) {
    for (const slot of Object.keys(LIB[eq]) as Slot[]) {
      const e = LIB[eq][slot].find((x) => same(x.name, name));
      if (e) return { name: e.name, sets: 3, reps: e.reps, ...(e.timed ? { timed: true } : {}), startWeightLb: e.startWeightLb, cue: e.cue };
    }
  }
  return null;
}

/**
 * A similar exercise to put in place of `current`: same movement pattern, fits
 * the person's equipment and limitations, and not already in the session.
 * Repeated calls cycle through the options. Returns null when there is none.
 */
export function alternativeFor(
  current: PlanExercise,
  day: PlanDay,
  answers: Pick<OnboardingAnswers, 'equipment' | 'limitations' | 'scannedEquipment'>,
): PlanExercise | null {
  const slot = slotOf(current.name, answers.scannedEquipment);
  if (!slot) return null;
  // Moves on the person's scanned machines come first, then the library.
  const options: LibraryEntry[] = scannedFor(slot, answers.scannedEquipment, answers.limitations);
  const seen = new Set(options.map((o) => o.name.toLowerCase()));
  for (const eq of USABLE[answers.equipment]) {
    for (const e of LIB[eq][slot]) {
      const key = e.name.toLowerCase();
      if (seen.has(key) || (e.avoid ?? []).some((a) => answers.limitations.includes(a))) continue;
      seen.add(key);
      options.push(e);
    }
  }
  const inDay = new Set(day.exercises.map((e) => e.name.toLowerCase()));
  const at = options.findIndex((o) => o.name.toLowerCase() === current.name.toLowerCase());
  for (let step = 1; step <= options.length; step++) {
    const next = options[(Math.max(at, -1) + step + options.length) % options.length];
    if (!inDay.has(next.name.toLowerCase())) {
      return {
        name: next.name,
        sets: current.sets,
        reps: next.reps,
        timed: next.timed,
        startWeightLb: next.startWeightLb,
        cue: next.cue,
      };
    }
  }
  return null;
}

/**
 * Up to `max` similar moves to choose from, in the order repeated swaps would
 * give them. Empty when there is nothing that fits.
 */
export function alternativesFor(
  current: PlanExercise,
  day: PlanDay,
  answers: SwapAnswers,
  max = 3,
): PlanExercise[] {
  const out: PlanExercise[] = [];
  while (out.length < max) {
    // Each one found joins the day, so the next call moves on past it.
    const next = alternativeFor(current, { ...day, exercises: [...day.exercises, ...out] }, answers);
    if (!next) break;
    out.push(next);
  }
  return out;
}

/** What similar moves are chosen by. */
export type SwapAnswers = Pick<OnboardingAnswers, 'equipment' | 'limitations' | 'scannedEquipment'>;

/**
 * What to choose swaps by in the middle of a workout. Without the person's own
 * answers (a group mate's are private) their shared sore spots still rule out
 * moves that hurt, and they are taken to be in a gym, since they pick from a
 * few themselves. With neither, null: better no offer than one that hurts.
 */
export function swapAnswersFrom(
  answers: SwapAnswers | null | undefined,
  coach: { limitations?: Limitation[] } | null | undefined,
): SwapAnswers | null {
  if (answers) return { equipment: answers.equipment ?? 'gym', limitations: answers.limitations ?? [], scannedEquipment: answers.scannedEquipment };
  return coach?.limitations ? { equipment: 'gym', limitations: coach.limitations } : null;
}

/** The plan with one exercise in one day replaced. */
export function replaceExercise(plan: WeeklyPlan, dayId: string, index: number, next: PlanExercise): WeeklyPlan {
  return {
    ...plan,
    days: plan.days.map((d) =>
      d.id === dayId ? { ...d, exercises: d.exercises.map((e, i) => (i === index ? next : e)) } : d,
    ),
  };
}

/** Day of the plan scheduled for `date`, or the next upcoming one this week. */
export function todaysDay(plan: WeeklyPlan, date = new Date()): { day: PlanDay; isToday: boolean } | null {
  if (!plan.days.length) return null;
  const dow = (date.getDay() + 6) % 7;
  const exact = plan.days.find((d) => d.dayOfWeek === dow);
  if (exact) return { day: exact, isToday: true };
  const next = plan.days.find((d) => d.dayOfWeek > dow) ?? plan.days[0];
  return { day: next, isToday: false };
}

// ---------- Cardio in the starter plan ----------

/** Goals that call for some cardio on top of the lifts. */
const CARDIO_GOALS: Goal[] = ['fat_loss', 'health', 'event'];

/**
 * The cardio finisher Val adds to each day of the starter plan, or null when
 * the person's goals are only strength or muscle.
 */
export function ruleCardio(answers: Pick<OnboardingAnswers, 'goals' | 'minutes' | 'equipment' | 'limitations'>): PlanCardio | null {
  if (!answers.goals.some((g) => CARDIO_GOALS.includes(g))) return null;
  const minutes = answers.minutes === 30 ? 10 : answers.minutes === 45 ? 12 : 15;
  if (answers.equipment !== 'gym') {
    return {
      machine: 'outdoor',
      name: 'Brisk walk',
      minutes,
      inclinePct: null,
      cue: 'Walk like you’re running a little late. Breathing harder, but you can still talk.',
    };
  }
  if (answers.limitations.includes('knees')) {
    return {
      machine: 'bike',
      name: 'Easy bike ride',
      minutes,
      inclinePct: null,
      cue: 'Light resistance and smooth circles. Seat high enough that your knee stays a little bent at the bottom.',
    };
  }
  return {
    machine: 'treadmill',
    name: 'Incline walk',
    minutes,
    inclinePct: answers.limitations.includes('back') ? 3 : 6,
    cue: 'Brisk walk around 3 mph without holding the rails. Breathing harder, but you can still talk.',
  };
}

/**
 * The starter plan with Val's cardio finisher on each day. On 30 minute days
 * the last strength move makes room for it.
 */
export function withRuleCardio(plan: WeeklyPlan, answers: OnboardingAnswers): WeeklyPlan {
  const cardio = ruleCardio(answers);
  if (!cardio) return plan;
  const why = answers.goals.includes('fat_loss') ? 'burn a little extra' : answers.goals.includes('event') ? 'build your engine' : 'keep your heart healthy';
  return {
    ...plan,
    days: plan.days.map((d) => ({
      ...d,
      exercises: answers.minutes === 30 && d.exercises.length > 3 ? d.exercises.slice(0, -1) : d.exercises,
      cardio: [cardio],
    })),
    rationale: `${plan.rationale} Each day ends with ${cardio.minutes} minutes of ${cardio.name.toLowerCase()} to ${why}.`,
  };
}
