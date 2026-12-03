import { describe, expect, it } from '@jest/globals';

import { GUIDE_TITLES, GUIDE_TITLES_BY_NEED, guideFor, guideTitleFor, hasWrittenGuide, planGuideCoverage } from '../exercise-guides';
import { buildRulePlan } from '../plan';
import type { Equipment, OnboardingAnswers, PlanDay, WeeklyPlan } from '../types';

/**
 * Names the way an AI coach or a gym scan tends to write them (plurals,
 * db/kb/bb, "seated", "incline", machine variants), each with the title of
 * the written guide it must open. Grouped by guide so a wrong match is easy
 * to spot.
 */
const EXPECTED: Record<string, string[]> = {
  'Goblet squat': ['Goblet squats', 'DB goblet squat', 'KB goblet squat', 'Kettlebell goblet squat', 'Dumbbell squat', 'Dumbbell sumo squat'],
  'Box or chair squat': ['Box squats', 'Goblet box squat', 'Squat to chair', 'Squat to box', 'Sit-to-stand', 'Chair sit to stand'],
  'Bodyweight squat': ['Squats', 'Air squats', 'Bodyweight squats', 'Body-weight squat'],
  'Barbell back squat': ['Back squats', 'BB back squat', 'Barbell squat', 'Barbell back squats'],
  'Front squat': ['Front squats', 'Barbell front squat'],
  'Leg press': ['Leg press machine', 'Seated leg press', 'Horizontal leg press', 'Leg presses', 'Leg press (single-leg)'],
  'Hack squat': ['Hack squat machine', 'Hack squats'],
  'Smith machine squat': ['Smith squat', 'Smith machine squats'],
  'Wall sit': ['Wall sits', 'Wall squat hold'],
  'Romanian deadlift': ['RDL', 'DB RDL', 'Dumbbell RDLs', 'Dumbbell Romanian deadlifts', 'Barbell Romanian deadlift', 'Stiff-leg deadlift', 'Stiff-legged deadlift'],
  Deadlift: ['Deadlifts', 'Conventional deadlift', 'Barbell deadlift', 'Dumbbell deadlift', 'Kettlebell deadlift'],
  'Trap bar deadlift': ['Trap-bar deadlift', 'Hex bar deadlift', 'Trap bar deadlifts'],
  'Sumo deadlift': ['Sumo deadlifts', 'KB sumo deadlift', 'Kettlebell sumo deadlift', 'Barbell sumo deadlift', 'BB sumo deadlift'],
  'Good morning': ['Good mornings', 'Bodyweight good morning', 'Barbell good mornings'],
  'Glute bridge': ['Glute bridges', 'Hip bridge', 'Banded glute bridge', 'Barbell glute bridge', 'Glute bridge hold'],
  'Single-leg glute bridge': ['Single leg glute bridges', 'Single-leg bridge', 'One-leg glute bridge'],
  'Hip thrust': ['Hip thrusts', 'Barbell hip thrust', 'Dumbbell hip thrust', 'Hip thrust machine'],
  'Kettlebell swing': ['Kettlebell swings', 'KB swing', 'Russian kettlebell swing'],
  'Back extension': ['Back extensions', 'Hyperextensions', '45-degree back extension', 'Roman chair back extension'],
  'Leg curl': ['Leg curls', 'Seated leg curl', 'Lying leg curl', 'Lying hamstring curls', 'Hamstring curl machine', 'Prone leg curl'],
  'Cable pull-through': ['Cable pull-throughs', 'Pull through'],
  'Step-up': ['Step-ups', 'Step ups', 'Dumbbell step-ups', 'Box step-up', 'DB step up'],
  'Split squat': ['Split squats', 'Dumbbell split squat', 'Static lunge'],
  'Bulgarian split squat': ['Bulgarian split squats', 'DB Bulgarian split squat', 'Rear-foot-elevated split squat'],
  'Reverse lunge': ['Reverse lunges', 'Dumbbell reverse lunge', 'Lunges', 'Dumbbell lunges', 'Back lunge'],
  'Walking lunge': ['Walking lunges', 'DB walking lunge', 'Forward lunge'],
  'Lateral lunge': ['Lateral lunges', 'Side lunge', 'Dumbbell lateral lunge'],
  'Squat jump': ['Squat jumps', 'Jump squat', 'Jump squats', 'Dumbbell jump squat'],
  'Leg extension': ['Leg extensions', 'Seated leg extension', 'Leg extension machine', 'Quad extension'],
  'Hip abduction': ['Hip abduction machine', 'Seated hip abduction', 'Abductor machine'],
  'Hip adduction': ['Hip adduction machine', 'Seated hip adduction', 'Adductor machine'],
  'Donkey kick': ['Donkey kicks', 'Quadruped hip extension', 'Dumbbell donkey kickback'],
  Clamshell: ['Clamshells', 'Banded clamshell', 'Clam shells'],
  'Side-lying leg raise': ['Side-lying leg raises', 'Side leg raises', 'Side-lying hip abduction'],
  'Lateral band walk': ['Banded lateral walk', 'Lateral band walks', 'Monster walk', 'Band side steps', 'Banded side step'],
  'Calf raise': ['Calf raises', 'Standing calf raise', 'Seated calf raises', 'Seated calf raise machine', 'Dumbbell calf raise', 'Calf raises (seated)'],
  'Dumbbell bench press': ['DB bench press', 'Dumbbell bench', 'Dumbbell chest press', 'Flat dumbbell press', 'Flat DB bench press'],
  'Barbell bench press': ['Bench press', 'BB bench press', 'Barbell bench', 'Flat bench press'],
  'Incline dumbbell press': ['Incline DB press', 'Incline dumbbell bench press', 'Incline DB bench press', 'Incline bench press', 'Incline press'],
  'Floor press': ['Dumbbell floor press', 'DB floor press', 'Floor presses'],
  'Push-up': ['Push-ups', 'Pushups', 'Push ups', 'Press-ups', 'Standard push-up'],
  'Incline push-up': ['Incline push-ups', 'Incline pushup', 'Wall push-ups', 'Counter push-up', 'Bench push-ups', 'Hands-elevated push-up'],
  'Knee push-up': ['Knee push-ups', 'Kneeling push-ups', 'Push-ups (knees)', 'Push ups on knees'],
  'Machine chest press': ['Chest press machine', 'Seated chest press', 'Chest press', 'Seated chest press machine'],
  'Chest fly': ['Pec deck', 'Pec deck fly', 'Machine fly', 'Machine chest fly', 'Dumbbell flyes', 'Dumbbell flies', 'Pec fly machine'],
  'Cable crossover': ['Cable crossovers', 'Cable fly', 'Cable flyes', 'Cable chest fly'],
  Dip: ['Dips', 'Assisted dips', 'Assisted dip machine', 'Tricep dips', 'Bench dips'],
  'Triceps pushdown': ['Triceps pushdowns', 'Tricep pushdown', 'Tricep rope pushdown', 'Cable tricep push-down', 'Rope push-downs'],
  'Overhead triceps extension': ['Overhead tricep extension', 'DB overhead triceps extension', 'Triceps extensions', 'Skull crushers', 'Cable triceps extension'],
  'Triceps kickback': ['Tricep kickbacks', 'Dumbbell triceps kickback', 'DB tricep kickback', 'Dumbbell kickback', 'DB kickbacks'],
  'Seated cable row': ['Seated cable rows', 'Seated row', 'Seated rows', 'Cable row', 'Low cable row', 'Cable seated row'],
  'Lat pulldown': ['Lat pulldowns', 'Lat pull-down', 'Lat pull down', 'Lat pulldown machine', 'Wide-grip lat pulldown', 'Cable lat pulldown', 'Pulldowns'],
  'Straight-arm pulldown': ['Straight arm pulldown', 'Straight-arm lat pulldown', 'Cable straight-arm pulldowns'],
  'One-arm dumbbell row': ['Dumbbell rows', 'DB row', 'Single-arm DB row', 'Single arm dumbbell rows', 'One arm row', 'One-arm DB row'],
  'Bent-over row': ['Bent over rows', 'Barbell row', 'BB row', 'Bent-over barbell row', 'Bent-over dumbbell row', 'Bentover row'],
  'Machine row': ['Machine rows', 'Seated machine row', 'Seated row machine', 'Chest-supported row', 'Chest supported machine row', 'T-bar row', 'T bar rows'],
  'Chest-supported dumbbell row': ['Chest supported dumbbell rows', 'Chest-supported DB row', 'Incline dumbbell row', 'Incline bench DB row'],
  'Inverted row': ['Inverted rows', 'TRX row', 'TRX rows', 'Ring rows', 'Suspension row', 'Australian pull-up row'],
  'Towel row': ['Towel rows', 'Doorway row'],
  'Pull-up': ['Pull-ups', 'Pullups', 'Pull ups', 'Chin-ups', 'Chin ups', 'Negative pull-ups'],
  'Assisted pull-up': ['Assisted pull-ups', 'Assisted pull up machine', 'Assisted chin-ups', 'Band-assisted pull-ups', 'Machine-assisted pull-up'],
  'Band row': ['Band rows', 'Resistance band row', 'Banded row', 'Seated band row'],
  'Band pull-apart': ['Band pull-aparts', 'Band pull apart', 'Banded pull-aparts', 'Resistance band pull-apart'],
  'Prone Y raise': ['Prone Y raises', 'Y raise', 'Prone Y'],
  'Face pull': ['Face pulls', 'Cable face pull', 'Rope face pulls', 'Band face pull', 'Banded face pulls'],
  'Reverse fly': ['Reverse flyes', 'Reverse flies', 'Rear delt fly', 'Rear delt flyes', 'DB reverse fly', 'Reverse pec deck', 'Rear delt fly machine'],
  'Biceps curl': ['Bicep curls', 'Biceps curls', 'DB curls', 'Dumbbell bicep curl', 'Barbell curl', 'BB curl', 'EZ-bar curl', 'Cable curls', 'Seated dumbbell curl'],
  'Hammer curl': ['Hammer curls', 'DB hammer curl', 'Dumbbell hammer curls'],
  Shrug: ['Shrugs', 'Dumbbell shrugs', 'DB shrug', 'Barbell shrug'],
  'Seated dumbbell shoulder press': ['Shoulder press', 'DB shoulder press', 'Seated DB shoulder press', 'Dumbbell shoulder presses', 'Overhead press', 'Dumbbell overhead press', 'Seated dumbbell press', 'Dumbbell OHP', 'Seated DB OHP'],
  'Barbell overhead press': ['Military press', 'Barbell OHP', 'OHP', 'Standing barbell overhead press', 'BB overhead press'],
  'Machine shoulder press': ['Shoulder press machine', 'Seated machine shoulder press', 'Seated shoulder press machine', 'Machine shoulder presses', 'Machine OHP'],
  'Arnold press': ['Arnold presses', 'DB Arnold press', 'Seated Arnold press'],
  'Lateral raise': ['Lateral raises', 'DB lateral raises', 'Side lateral raise', 'Lat raises', 'DB lat raise', 'Cable lateral raise', 'Seated lateral raise', 'Machine lateral raise'],
  'Front raise': ['Front raises', 'DB front raise', 'Plate front raise'],
  'Pike push-up': ['Pike push-ups', 'Pike pushup'],
  'Wall slide': ['Wall slides', 'Wall angels'],
  'Landmine press': ['Landmine presses', 'Half-kneeling landmine press'],
  Plank: ['Planks', 'Forearm plank', 'Front plank', 'Plank hold', 'Plank shoulder taps'],
  'Side plank': ['Side planks', 'Side plank (knees)', 'Side plank hold'],
  'Dead bug': ['Dead bugs', 'Deadbug', 'Dead-bug'],
  'Bird dog': ['Bird dogs', 'Bird-dog', 'Birddog'],
  Crunch: ['Crunches', 'Sit-ups', 'Situps', 'Ab crunch', 'Curl-up'],
  'Bicycle crunch': ['Bicycle crunches', 'Bicycles', 'Bicycle', 'Bicycle kicks', 'Air bicycle'],
  'Reverse crunch': ['Reverse crunches'],
  'Hollow hold': ['Hollow body hold', 'Hollow holds'],
  'Russian twist': ['Russian twists', 'Weighted Russian twist', 'Seated twist', 'Seated Russian twist'],
  'Pallof press': ['Pallof presses', 'Cable Pallof press', 'Band Pallof press', 'Banded anti-rotation press'],
  'Cable woodchop': ['Cable woodchops', 'Wood chop', 'Cable wood chops', 'Woodchopper', 'Band woodchop'],
  'Knee raise': ['Knee raises', 'Hanging knee raises', 'Hanging leg raise', 'Lying leg raises', 'Leg raises', 'Captain’s chair knee raise'],
  'Mountain climber': ['Mountain climbers'],
  'Farmer carry': ['Farmer’s carry', "Farmer's carry", 'Farmers walk', 'Farmer walk', 'Suitcase carry', 'DB farmer carry', 'Loaded carry'],
  Superman: ['Supermans', 'Superman hold'],
  Burpee: ['Burpees'],
  'Jumping jack': ['Jumping jacks', 'Star jumps'],
};

const CASES = Object.entries(EXPECTED).flatMap(([title, names]) => names.map((name) => [name, title] as const));

describe('guide coverage for names a coach writes', () => {
  it('covers a broad list', () => {
    expect(CASES.length).toBeGreaterThan(350);
    expect(new Set(CASES.map(([name]) => name.toLowerCase())).size).toBe(CASES.length);
  });

  it('opens the right written guide for each name', () => {
    const wrong = CASES.filter(([name, title]) => guideTitleFor(name) !== title).map(([name, title]) => `${name}: wanted ${title}, got ${guideTitleFor(name)}`);
    expect(wrong).toEqual([]);
  });

  it('has names for every written guide, and every title opens itself', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual([...GUIDE_TITLES].sort());
    for (const title of GUIDE_TITLES) {
      expect([title, guideTitleFor(title)]).toEqual([title, title]);
      // The way a coach writes it mid-sentence, and shouted.
      expect([title, guideTitleFor(title.toLowerCase())]).toEqual([title, title]);
      expect([title, guideTitleFor(title.toUpperCase())]).toEqual([title, title]);
    }
  });

  it('gives no two guides the same title', () => {
    expect(new Set(GUIDE_TITLES.map((t) => t.toLowerCase())).size).toBe(GUIDE_TITLES.length);
  });

  it('still leaves moves it has no guide for to the general steps', () => {
    for (const name of ['Glute kickback machine', 'Cable glute kickback', 'Upright row', 'Zercher thing', 'Rotary torso machine', '']) {
      expect([name, guideTitleFor(name)]).toEqual([name, null]);
      expect(guideFor(name).general).toBe(true);
    }
  });

  it('keeps a guide away from a different move that shares its words', () => {
    // Each of these once opened the guide named in the comment.
    const general = [
      // Bicycle crunch: a bike in a strength list is not a floor crunch.
      'Stationary bicycle', 'Recumbent bicycle', 'Upright bicycle', 'Bicycle ride',
      // Russian twist: machine, cable and stretch twists are not the floor move.
      'Seated torso twist machine', 'Seated twist machine', 'Seated cable twist', 'Seated spinal twist',
      // Triceps kickback
      'Dumbbell glute kickback',
      // Lateral band walk
      'Treadmill lateral walk', 'Lateral bear walk',
      // Cable woodchop: the steps set up a pulley.
      'Dumbbell woodchop', 'Medicine ball woodchop',
      // Hollow hold
      'Hollow rock', 'Hollow body rock',
      // Good morning and Donkey kick: the written steps are the free-standing and floor versions.
      'Smith machine good morning', 'Cable good morning', 'Cable donkey kick', 'Smith machine donkey kick',
      // Push-up
      'Leg press ups',
    ];
    for (const name of general) {
      expect([name, guideTitleFor(name)]).toEqual([name, null]);
      expect(guideFor(name).general).toBe(true);
    }
    // A bike, machine or cable name gets the general steps for that equipment, not the floor ones.
    expect(guideFor('Seated cable twist').gear).toBe(guideFor('Rotary torso machine').gear);
    expect(guideFor('Cable good morning').gear).toBe(guideFor('Cable glute kickback').gear);
    expect(guideFor('Dumbbell woodchop').gear).toBe(guideFor('Dumbbell Zercher thing').gear);
    // Barbell-only words stay off the dumbbell and machine presses, and the other way round.
    expect(guideTitleFor('Kettlebell OHP')).toBe('Seated dumbbell shoulder press');
    expect(guideTitleFor('Smith machine OHP')).toBe('Barbell overhead press');
  });

  it('writes the weighted variants into the steps it sends them to', () => {
    const sumo = guideFor('Barbell sumo deadlift');
    expect(sumo.steps.join(' ')).toMatch(/barbell sits over the middle of your feet/);
    expect(sumo.steps.join(' ')).toMatch(/hands inside your knees/);
    expect(sumo.safety.join(' ')).toMatch(/raise it on a step or a weight plate/);
    expect(guideFor('Barbell good morning').steps.join(' ')).toMatch(/across your upper back, not on your neck/);
    expect(guideFor('Dumbbell jump squat').gear).toMatch(/no-weight version/);
    expect(guideFor('Cable woodchop').steps.join(' ')).not.toMatch(/back foot/);
  });
});

describe('guide titles by equipment', () => {
  it('puts every guide in exactly one group, in library order', () => {
    const all = [...GUIDE_TITLES_BY_NEED.bodyweight, ...GUIDE_TITLES_BY_NEED.dumbbells, ...GUIDE_TITLES_BY_NEED.gym];
    expect([...all].sort()).toEqual([...GUIDE_TITLES].sort());
    for (const group of Object.values(GUIDE_TITLES_BY_NEED)) {
      expect(group).toEqual(GUIDE_TITLES.filter((t) => group.includes(t)));
      expect(group.length).toBeGreaterThan(10);
    }
  });

  it('never asks for more equipment than the starter plans do for the same move', () => {
    const base: OnboardingAnswers = { goals: ['health'], experience: 'new', daysPerWeek: 3, minutes: 60, equipment: 'gym', limitations: [] };
    const covers: Record<Equipment, Equipment[]> = { bodyweight: ['bodyweight'], dumbbells: ['bodyweight', 'dumbbells'], gym: ['bodyweight', 'dumbbells', 'gym'] };
    for (const equipment of ['dumbbells', 'bodyweight'] as Equipment[]) {
      for (const daysPerWeek of [2, 3, 4, 5] as const) {
        for (const limitations of [[], ['knees', 'back', 'shoulders']] as OnboardingAnswers['limitations'][]) {
          const plan = buildRulePlan({ ...base, equipment, daysPerWeek, limitations }, new Date('2026-11-30T12:00:00'));
          for (const e of plan.days.flatMap((d) => d.exercises)) {
            const title = guideTitleFor(e.name)!;
            const need = (Object.keys(GUIDE_TITLES_BY_NEED) as Equipment[]).find((k) => GUIDE_TITLES_BY_NEED[k].includes(title))!;
            expect([e.name, equipment, covers[equipment].includes(need)]).toEqual([e.name, equipment, true]);
          }
        }
      }
    }
  });
});

describe('planGuideCoverage', () => {
  const day = (id: string, names: string[]): PlanDay => ({
    id,
    dayOfWeek: 0,
    title: 'Full body',
    exercises: names.map((name) => ({ name, sets: 3, reps: 10, startWeightLb: null, cue: 'Slow.' })),
    cardio: [{ machine: 'treadmill', name: 'Zercher treadmill thing', minutes: 10, cue: 'Easy.' }],
  });
  const plan = (days: PlanDay[]): WeeklyPlan => ({ weekStart: '2026-11-30', rationale: '', source: 'ai', days });

  it('counts each strength name once and lists the ones with only general steps', () => {
    const p = plan([day('a', ['Goblet squats', 'DB bench press', 'Glute kickback machine']), day('b', ['Goblet squats', 'Zercher thing', ' Lat pulldown '])]);
    expect(planGuideCoverage(p)).toEqual({ total: 5, specific: 3, general: ['Glute kickback machine', 'Zercher thing'] });
  });

  it('agrees with hasWrittenGuide and leaves the plan alone', () => {
    const p = plan([day('a', ['Goblet squats', 'Upright row'])]);
    const before = JSON.stringify(p);
    const c = planGuideCoverage(p);
    expect(c.general.every((n) => !hasWrittenGuide(n))).toBe(true);
    expect(c.specific + c.general.length).toBe(c.total);
    expect(JSON.stringify(p)).toBe(before);
  });

  it('is full for every starter plan, and empty for no plan', () => {
    const base: OnboardingAnswers = { goals: ['health'], experience: 'new', daysPerWeek: 3, minutes: 60, equipment: 'gym', limitations: [] };
    for (const equipment of ['gym', 'dumbbells', 'bodyweight'] as Equipment[]) {
      const c = planGuideCoverage(buildRulePlan({ ...base, equipment }, new Date('2026-11-30T12:00:00')));
      expect(c.total).toBeGreaterThan(3);
      expect(c).toMatchObject({ specific: c.total, general: [] });
    }
    expect(planGuideCoverage(null)).toEqual({ total: 0, specific: 0, general: [] });
    expect(planGuideCoverage({ days: [] })).toEqual({ total: 0, specific: 0, general: [] });
    // A cardio-only day from an old plan with no exercises list.
    expect(planGuideCoverage({ days: [{ id: 'x', dayOfWeek: 1, title: 'Run' } as unknown as PlanDay] })).toEqual({ total: 0, specific: 0, general: [] });
  });
});
