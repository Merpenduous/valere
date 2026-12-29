// What can be counted in a plan, and the check the phone can do on its own.
//
// The counts go to Val with the plan, so it judges from numbers that were
// added up rather than guessed. The phone's own check uses the same counts and
// a few plain rules. It is what someone gets with no account, with no signal,
// or before the server can answer, and it always says that is what it is.
//
// The rules are general ones for people who are new to lifting: work your
// legs, push and pull, on two or more days, and leave a day free. They are
// lenient on purpose. Valere's own starter plans have to pass them (there is a
// test for that), or the app would be arguing with itself.
import { planGoal } from './cardio';
import { ageFrom, liftKind } from './coach';
import { GUIDE_TITLES_BY_NEED, guideTitleFor } from './exercise-guides';
import { alternativeFor, DAY_NAMES, exercisesPerSession, libraryMove, pickExercise, ruleCardio, slotOf } from './plan';
import { sameName } from './own-exercises';
import { restSecondsFor } from './rest-timer';
import type { Goal, Limitation, OnboardingAnswers, PlanDay, PlanExercise } from './types';

export type Part = 'legs' | 'push' | 'pull' | 'core' | 'other';

/** Names people write that the plan builder's own matching doesn't know. */
const HINTS: [RegExp, Part][] = [
  [/\b(?:leg|hack|sled)\s*press\b|\brdl\b|leg curl|leg extension|hamstring curl|clean|snatch|thruster|wall sit|pull-?\s?through|glute|kettlebell/i, 'legs'],
  [/\bohp\b|\bpec\b|chest|\bfl(?:y|ye|ys|yes|ies)\b|landmine|arnold|military/i, 'push'],
  [/\blats?\b|pull-?\s?over|pull-?\s?apart|face pull|inverted/i, 'pull'],
  [/sit-?\s?up|leg raise|knee raise|ab wheel|roll-?\s?out|russian twist|pallof|wood\s?chop|superman|hold\b/i, 'core'],
];

/** What a move mostly trains. Curls, calf raises and the like are 'other': good to have, but not what a week is built on. */
export function partOf(name: string): Part {
  const hint = HINTS.find(([re]) => re.test(name))?.[1];
  if (hint && !(hint === 'push' && /reverse/i.test(name))) return hint;
  if (liftKind(name) === 'small' && !/face pull/i.test(name)) return 'other';
  switch (slotOf(name)) {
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

// ---------- Counting ----------

export type PlanFacts = {
  liftingDays: number;
  /** Days with anything on them, runs from the running program included. */
  activeDays: number;
  /** Sets a week. */
  sets: Record<Part, number>;
  /** Days a week each part is trained. */
  days: Record<Part, number>;
  /** Planned minutes of cardio a week, not counting the running program. Cardio with only a distance is worked out at an easy pace. */
  cardioMinutes: number;
  /** About how long each workout takes, in minutes, rests included. */
  minutes: { dayOfWeek: number; minutes: number }[];
};

const SECONDS_A_REP = 4;
/** An easy pace, for cardio that only has a distance: about 13 minutes a mile on foot, 5 on a bike, 8 minutes per 1500 m rowed. */
function cardioMinutesOf(c: NonNullable<PlanDay['cardio']>[number]): number {
  if (c.minutes > 0) return c.minutes;
  const d = c.distance ?? 0;
  return Math.round(c.machine === 'rower' ? (d / 1500) * 8 : c.machine === 'bike' ? d * 5 : d * 13);
}

export function minutesOf(day: Pick<PlanDay, 'exercises' | 'cardio'>): number {
  const lifting = day.exercises.reduce((sum, e) => {
    const work = e.timed ? e.reps : e.reps * SECONDS_A_REP;
    return sum + e.sets * (work + restSecondsFor({ name: e.name, timed: e.timed, weightLb: e.startWeightLb }));
  }, 0);
  return Math.round(lifting / 60) + (day.cardio ?? []).filter((c) => !c.run).reduce((sum, c) => sum + cardioMinutesOf(c), 0);
}

/** `runDays` are the days this week's runs from the running program are on. */
export function factsOf(days: PlanDay[], runDays: number[] = []): PlanFacts {
  const zero = (): Record<Part, number> => ({ legs: 0, push: 0, pull: 0, core: 0, other: 0 });
  const sets = zero();
  const on = zero();
  for (const d of days) {
    const seen = new Set<Part>();
    for (const e of d.exercises) {
      const part = partOf(e.name);
      sets[part] += e.sets;
      seen.add(part);
    }
    seen.forEach((p) => on[p]++);
  }
  return {
    liftingDays: days.filter((d) => d.exercises.length > 0).length,
    activeDays: new Set([...days.map((d) => d.dayOfWeek), ...runDays]).size,
    sets,
    days: on,
    cardioMinutes: days.reduce((sum, d) => sum + (d.cardio ?? []).filter((c) => !c.run).reduce((s, c) => s + cardioMinutesOf(c), 0), 0),
    minutes: days.map((d) => ({ dayOfWeek: d.dayOfWeek, minutes: minutesOf(d) })),
  };
}

// ---------- Moves that don't suit someone ----------

/** Moves that commonly bother a sore spot, for names the plan builder's library doesn't have. */
const HARD_ON: Record<Limitation, RegExp> = {
  knees: /(?<!box |chair )squat|lunge|leg extension|step-?\s?up|jump|box jump|thruster|burpee/i,
  back: /dead\s?lift|\brdl\b|good morning|bent[\s-]?over|barbell row|pendlay|swing|sit-?\s?up|clean|snatch/i,
  shoulders: /overhead press|\bohp\b|shoulder press|military|push press|upright row|\bdips?\b|behind the neck|bench press|^bench$|snatch|jerk|handstand|pike/i,
};
/** Gentler versions of the same moves. */
const EASIER = /\b(?:box|chair|wall|assisted|trap bar|glute|chest-supported|supported|seated cable|machine row)\b/i;

/** The sore spots a move is hard on, out of the ones someone told Val about. */
export function hardOn(name: string, limitations: Limitation[], scanned: OnboardingAnswers['scannedEquipment'] = []): Limitation[] {
  const hit = (scanned ?? []).flatMap((m) => m.exercises).find((e) => sameName(e.name, name));
  if (hit) return limitations.filter((l) => hit.hardOn?.includes(l));
  return limitations.filter((l) => HARD_ON[l].test(name) && !EASIER.test(name));
}

/** Whether a move needs gear someone said they don't have. A move Valere doesn't know is taken to be fine. */
export function needsMore(name: string, answers: Pick<OnboardingAnswers, 'equipment' | 'scannedEquipment'>): boolean {
  if (answers.equipment === 'gym' || (answers.scannedEquipment ?? []).some((m) => m.exercises.some((e) => sameName(e.name, name)))) return false;
  // These have ways to be done at home, so they are never called wrong.
  if (/pull-?\s?up|chin-?\s?up|\bdips?\b|inverted|band|kettlebell/i.test(name)) return false;
  const dumbbells = answers.equipment === 'dumbbells';
  if (dumbbells && /dumbbell|\bdb\b/i.test(name)) return false;
  const title = guideTitleFor(name);
  if (!title) return false;
  return GUIDE_TITLES_BY_NEED.gym.includes(title) || (!dumbbells && GUIDE_TITLES_BY_NEED.dumbbells.includes(title));
}

// ---------- What was changed ----------

const amount = (e: Pick<PlanExercise, 'sets' | 'reps' | 'timed'>) => `${e.sets} × ${e.reps}${e.timed ? ' sec' : ''}`;

/**
 * Every difference between two weeks, a line each, worked out from the plans
 * themselves. It is what is shown before a changed plan is used, so nothing
 * changes that wasn't said.
 */
export function differences(before: PlanDay[], after: PlanDay[]): string[] {
  const lines: string[] = [];
  const at = (days: PlanDay[], dow: number) => days.find((d) => d.dayOfWeek === dow);
  for (let dow = 0; dow < 7; dow++) {
    const [was, now] = [at(before, dow), at(after, dow)];
    const day = DAY_NAMES[dow];
    if (!was && !now) continue;
    if (!was) {
      lines.push(`${day}: new workout, ${now!.title}.`);
      continue;
    }
    if (!now) {
      lines.push(`${day}: ${was.title} comes off.`);
      continue;
    }
    const gone = was.exercises.filter((e) => !now.exercises.some((x) => sameName(x.name, e.name)));
    const come = now.exercises.filter((e) => !was.exercises.some((x) => sameName(x.name, e.name)));
    gone.forEach((e, i) => lines.push(come[i] ? `${day}: ${come[i].name} (${amount(come[i])}) in place of ${e.name}.` : `${day}: ${e.name} comes off.`));
    come.slice(gone.length).forEach((e) => lines.push(`${day}: add ${e.name}, ${amount(e)}.`));
    for (const e of now.exercises) {
      const old = was.exercises.find((x) => sameName(x.name, e.name));
      if (!old) continue;
      if (amount(old) !== amount(e)) lines.push(`${day}: ${e.name}, ${amount(e)} instead of ${amount(old)}.`);
      if (old.startWeightLb && !e.startWeightLb) lines.push(`${day}: ${e.name}, a lighter weight than ${old.startWeightLb} lb. You pick it on the day.`);
      if ((old.startWeightLb ?? 0) !== (e.startWeightLb ?? 0) && e.startWeightLb) lines.push(`${day}: ${e.name} starts at ${e.startWeightLb} lb${old.startWeightLb ? ` instead of ${old.startWeightLb}` : ''}.`);
    }
    const key = (c: NonNullable<PlanDay['cardio']>[number]) => c.name.trim().toLowerCase();
    const [cardioWas, cardioNow] = [was.cardio ?? [], now.cardio ?? []];
    for (const c of cardioNow) {
      const old = cardioWas.find((x) => key(x) === key(c));
      if (!old) lines.push(`${day}: add ${c.name.toLowerCase()}, ${planGoal(c)}.`);
      else if (planGoal(old) !== planGoal(c)) lines.push(`${day}: ${c.name.toLowerCase()}, ${planGoal(c)} instead of ${planGoal(old)}.`);
    }
    for (const c of cardioWas) if (!cardioNow.some((x) => key(x) === key(c))) lines.push(`${day}: ${c.name.toLowerCase()} comes off.`);
  }
  return lines;
}

// ---------- The answer ----------

export type Verdict = 'fits' | 'nearly' | 'not_yet' | 'cannot_say';

export type PlanAnswer = {
  /** Who checked it: Val, or the few rules on the phone. */
  by: 'val' | 'phone';
  verdict: Verdict;
  headline: string;
  /** Health and safety, said before anything else. */
  care: string[];
  /** What the plan already does for the goal. */
  good: string[];
  /** What it is short of. */
  gaps: string[];
  changes: { what: string; why: string }[];
  /** What would have to be known to say more. */
  missing: string[];
  /** The week with the changes made, or null when there is nothing to change. */
  days: PlanDay[] | null;
};

const PART_NAME: Record<'legs' | 'push' | 'pull', string> = { legs: 'your legs', push: 'pushing (chest and shoulders)', pull: 'pulling (your back)' };
const PART_SLOT = { legs: 'squat', push: 'push', pull: 'pull' } as const;
export const GOAL_WORDS: Record<Goal, string> = { strength: 'getting stronger', muscle: 'building muscle', fat_loss: 'losing fat', health: 'feeling healthier', event: 'your event' };

const list = (words: string[]) => (words.length <= 2 ? words.join(' and ') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** Under this many sets a week, a part is only being touched. Two half-hour workouts a week have room for a little less. */
const THIN_SETS = 3;
const thinFor = (liftingDays: number, minutes: number) => (liftingDays <= 2 && minutes <= 30 ? 2 : THIN_SETS);
/** Where more sets stop being the obvious next step for someone building muscle. */
const PLENTY_SETS = 10;
const HEALTH_MINUTES = 150;

/** Goals to judge by. Nobody under 18 is told whether a plan will make them lose weight: theirs is judged as being active and strong. */
export function goalsFor(answers: Pick<OnboardingAnswers, 'goals' | 'birthYear'>, now: Date): Goal[] {
  const age = ageFrom(answers.birthYear, now);
  const goals = answers.goals ?? [];
  return age !== null && age < 18 ? [...new Set(goals.map((g) => (g === 'fat_loss' ? 'health' : g)))] : goals;
}

function toLibrary(e: ReturnType<typeof pickExercise>, sets: number): PlanExercise {
  return { name: e.name, sets, reps: e.reps, ...(e.timed ? { timed: true } : {}), startWeightLb: e.startWeightLb, cue: e.cue };
}

/** The phone's own check. `running` is true when the running program is putting runs on the week as well. */
export function phoneCheck(days: PlanDay[], answers: OnboardingAnswers, runDays: number[], now: Date): PlanAnswer {
  const facts = factsOf(days, runDays);
  const goals = goalsFor(answers, now);
  const age = ageFrom(answers.birthYear, now);
  const running = !!answers.runner;
  const care: string[] = [];
  const good: string[] = [];
  const gaps: string[] = [];
  const changes: PlanAnswer['changes'] = [];
  const missing: string[] = [];
  let level = 0; // 0 fits, 1 nearly, 2 not yet
  const short = (by: 1 | 2, line: string) => {
    level = Math.max(level, by);
    gaps.push(line);
  };
  let next = days;
  const edit = (dow: number, change: (d: PlanDay) => PlanDay) => {
    next = next.map((d) => (d.dayOfWeek === dow ? change(d) : d));
  };

  // Moves that don't suit this person come out first, so what is counted afterwards is what they will do.
  const seen = new Set<string>();
  for (const d of days) {
    for (const e of d.exercises) {
      const sore = hardOn(e.name, answers.limitations ?? [], answers.scannedEquipment);
      const gear = !sore.length && needsMore(e.name, answers);
      if (!sore.length && !gear) continue;
      const now_ = next.find((x) => x.dayOfWeek === d.dayOfWeek)!;
      const swap = alternativeFor(e, now_, answers);
      const usable = swap && !hardOn(swap.name, answers.limitations ?? [], answers.scannedEquipment).length ? swap : null;
      const line = sore.length ? `${e.name} can be hard on sore ${list(sore)}, which you told Val about.` : `${e.name} needs gear you said you don’t have.`;
      if (!seen.has(line)) (sore.length ? care : gaps).push(line);
      if (!seen.has(line) && usable) changes.push({ what: `Do ${usable.name} in place of ${e.name}`, why: sore.length ? `It trains the same thing and is easier on your ${list(sore)}.` : 'It trains the same thing with what you have.' });
      seen.add(line);
      level = Math.max(level, 1);
      if (usable) edit(d.dayOfWeek, (x) => ({ ...x, exercises: x.exercises.map((m) => (m.name === e.name ? { ...usable, sets: e.sets } : m)) }));
    }
  }

  const lifts = goals.some((g) => g === 'strength' || g === 'muscle');
  const moves = goals.some((g) => g === 'fat_loss' || g === 'health') || (goals.includes('event') && running);
  const judged = goals.filter((g) => g !== 'event' || running);
  const parts = ['legs', 'push', 'pull'] as const;
  const none = parts.filter((p) => facts.sets[p] === 0);
  const least = thinFor(facts.liftingDays, answers.minutes);
  const thin = parts.filter((p) => facts.sets[p] > 0 && facts.sets[p] < least);

  if (judged.length) {
    if (facts.liftingDays >= 2) good.push(`You lift on ${facts.liftingDays} days a week. Two or more is what builds strength.`);
    else if (facts.liftingDays === 1) short(lifts ? 2 : 1, 'You lift on one day a week. Two or more is where people build strength, rather than hold on to it.');
    else short(lifts ? 2 : 1, lifts ? 'There is no lifting in it, and that is what your goal runs on.' : 'There is no strength work in it. Two short sessions a week make a real difference to how you feel.');

    if (facts.liftingDays && none.length) {
      short(lifts && none.length > 1 ? 2 : 1, `Nothing in it trains ${list(none.map((p) => PART_NAME[p]))}.`);
    } else if (facts.liftingDays && !thin.length) good.push('It works your legs, pushing and pulling, so nothing big is left out.');
    if (thin.length) short(1, `There is very little for ${list(thin.map((p) => PART_NAME[p]))}: under ${least} sets a week.`);
    for (const p of facts.liftingDays ? [...none, ...thin] : []) {
      const lifting = next.filter((d) => d.exercises.length > 0 && !d.exercises.some((e) => partOf(e.name) === p));
      const room = [...lifting].sort((a, b) => a.exercises.length - b.exercises.length).slice(0, 2);
      if (!room.length) continue;
      const added: { name: string; day: string }[] = [];
      room.forEach((d, i) => {
        const pick = toLibrary(pickExercise(answers.equipment, PART_SLOT[p], answers.limitations ?? [], answers.scannedEquipment, i), 3);
        if (hardOn(pick.name, answers.limitations ?? [], answers.scannedEquipment).length || d.exercises.some((e) => sameName(e.name, pick.name))) return;
        added.push({ name: pick.name, day: DAY_NAMES[d.dayOfWeek] });
        edit(d.dayOfWeek, (x) => ({ ...x, exercises: [...x.exercises, pick] }));
      });
      // "Seated cable row on Monday and Wednesday", with each move named once.
      const names = [...new Set(added.map((a) => a.name))].map((n) => `${n} on ${list(added.filter((a) => a.name === n).map((a) => a.day))}`);
      if (names.length) changes.push({ what: `Add ${list(names)}`, why: `So ${PART_NAME[p]} ${p === 'legs' ? 'get' : 'gets'} trained too.` });
    }

    if (moves) {
      const aim = goals.includes('fat_loss') ? 'losing fat' : 'your heart and energy';
      if (running) good.push('Your running plan covers the cardio.');
      else if (facts.cardioMinutes > 0) {
        good.push(`It has about ${facts.cardioMinutes} minutes of cardio a week.`);
        // Said, not counted against it: it is a target to grow toward.
        if (facts.cardioMinutes < HEALTH_MINUTES) gaps.push(`Health guidelines aim for ${HEALTH_MINUTES} minutes a week of moving that gets you breathing harder. Walks on your free days count.`);
      } else {
        short(facts.liftingDays ? 1 : 2, `There is no cardio in it, and that helps with ${aim}.`);
        const finisher = ruleCardio(answers);
        const where = next.filter((d) => d.exercises.length > 0).slice(0, 3);
        if (finisher && where.length) {
          where.forEach((d) => edit(d.dayOfWeek, (x) => ({ ...x, cardio: [...(x.cardio ?? []), { ...finisher, own: true }] })));
          changes.push({ what: `End ${where.length === 1 ? 'the workout' : `${where.length} workouts`} with ${finisher.minutes} minutes of ${finisher.name.toLowerCase()}`, why: `It gets you moving without another day out of your week.` });
        }
      }
    }
    if (goals.includes('muscle') && level < 2) {
      const fewest = Math.min(...parts.map((p) => facts.sets[p]));
      if (fewest >= least && fewest < PLENTY_SETS && answers.experience !== 'new') gaps.push(`Your least-trained part gets ${fewest} sets a week. Working up toward ${PLENTY_SETS} is the next step once this feels easy.`);
    }
  }

  // Things that go for any goal.
  if (facts.activeDays === 7) {
    level = Math.max(level, 1);
    care.push('There is no day off in it. Muscle is built on the days you rest, so leave at least one day free.');
    changes.push({ what: 'Take one day off the week', why: 'You choose which one. Val leaves that to you.' });
  } else if (answers.experience === 'new' && facts.liftingDays >= 6) {
    level = Math.max(level, 1);
    care.push(`${facts.liftingDays} lifting days a week is a lot to start with. Three gives a new lifter nearly everything, and is easier to keep up.`);
  }
  const heavy = days.flatMap((d) => d.exercises).filter((e) => !e.timed && e.reps <= 3 && partOf(e.name) !== 'other' && partOf(e.name) !== 'core' && !libraryMove(e.name, sameName)?.timed && !/carry|walk|get-?\s?up/i.test(e.name));
  if (heavy.length && (answers.experience === 'new' || (age !== null && (age < 18 || age >= 65)))) {
    level = Math.max(level, 1);
    care.push(`Sets of 3 or fewer (${list([...new Set(heavy.map((e) => e.name))].slice(0, 3))}) mean very heavy weights. Sets of 8 to 10 are a safer way to learn a lift.`);
    changes.push({ what: 'Do sets of 8 on the heavy lifts', why: 'You still get stronger, with weights you can control.' });
    next = next.map((d) => ({ ...d, exercises: d.exercises.map((e) => (heavy.some((h) => h.name === e.name && e.reps <= 3) ? { ...e, reps: 8, sets: Math.min(e.sets, 3), startWeightLb: null } : e)) }));
    next = next.map((d) => ({ ...d, exercises: d.exercises.map((e) => (heavy.some((h) => h.name === e.name) && e.startWeightLb === null ? { ...e, startWeightLb: libraryMove(e.name, sameName)?.startWeightLb ?? 0 } : e)) }));
  }
  const long = facts.minutes.filter((m) => m.minutes > answers.minutes * 1.35 && m.minutes >= answers.minutes + 15);
  if (long.length) {
    level = Math.max(level, 1);
    const most = long.reduce((a, b) => (b.minutes > a.minutes ? b : a));
    gaps.push(`${DAY_NAMES[most.dayOfWeek]} looks like about ${Math.round(most.minutes / 5) * 5} minutes with rests, and you said ${answers.minutes}. About ${exercisesPerSession(answers.minutes)} exercises fit.`);
  }

  if (goals.includes('event') && !running) missing.push(answers.goalNote ? `This quick check can’t judge a plan for “${answers.goalNote.trim().slice(0, 80)}”.` : 'What you’re training for, and when it is.');
  if (!goals.length) missing.push(answers.goalNote ? `This quick check can’t judge a goal in your own words (“${answers.goalNote.trim().slice(0, 80)}”). It can once you also pick one from the list.` : 'What you want from your training.');

  const about = list(judged.map((g) => GOAL_WORDS[g]));
  const verdict: Verdict = !judged.length ? 'cannot_say' : level === 0 ? 'fits' : level === 1 ? 'nearly' : 'not_yet';
  const headline =
    verdict === 'cannot_say'
      ? 'There isn’t enough here to say whether it meets your goal.'
      : verdict === 'fits'
        ? `It has what a plan for ${about} needs.`
        : verdict === 'nearly'
          ? `The base is good for ${about}, and a few changes would help.`
          : `It’s missing something ${about} depends on.`;
  const changed = differences(days, next).length > 0;
  return { by: 'phone', verdict, headline, care, good, gaps, changes, missing, days: changed ? next : null };
}
