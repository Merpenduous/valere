import { describe, expect, it } from '@jest/globals';

import { GUIDE_TITLES, guideFor } from '../exercise-guides';

// Node's file calls, without its types (the app does not install them). Paths are from the repo root, where jest runs.
type Bytes = { length: number; readUInt32BE(at: number): number };
type Files = { readdirSync(dir: string): string[]; readFileSync(path: string, encoding?: string): string & Bytes };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readdirSync, readFileSync }: Files = require('fs');

const DIR = 'assets/guides';
const source: string = readFileSync('src/lib/exercise-guides.ts', 'utf8');
const wired = [...source.matchAll(/image: require\('\.\.\/\.\.\/assets\/guides\/([^']+)'\)/g)].map((m) => m[1]);
const pictureOf = (name: string) => guideFor(name).image;

/** The moves in the starter plan library (LIB in plan.ts) when the pictures were drawn. */
const STARTER_MOVES = [
  'Goblet squat', 'Box goblet squat', 'Dumbbell bench press', 'Incline push-up', 'Seated cable row', 'Lat pulldown',
  'Romanian deadlift', 'Glute bridge', 'Step-up', 'Split squat', 'Hip thrust', 'Seated dumbbell shoulder press',
  'Cable face pull', 'Plank', 'Dead bug', 'Chair goblet squat', 'Floor press', 'One-arm dumbbell row',
  'Dumbbell Romanian deadlift', 'Reverse lunge', 'Single-leg glute bridge', 'Dumbbell lateral raise',
  'Bodyweight squat', 'Chair squat', 'Towel row', 'Prone Y raise', 'Pike push-up', 'Wall slide',
];

describe('guide pictures', () => {
  it('has a picture for every move in the starter plan library', () => {
    for (const name of STARTER_MOVES) {
      expect([name, pictureOf(name) != null]).toEqual([name, true]);
      expect([name, guideFor(name).imageAlt]).toEqual([name, expect.stringMatching(/Start: .+ Finish: .+\.$/)]);
    }
  });

  it('shows the picture for spellings of the same move', () => {
    for (const name of ['Goblet squats', 'GOBLET SQUAT', 'Incline push ups', 'DB lateral raises', 'Dead bugs', 'Forearm plank']) {
      expect([name, pictureOf(name) != null]).toEqual([name, true]);
    }
  });

  it('gives the steps but no picture to a different move that shares a guide', () => {
    const others = [
      'Squat', 'Kettlebell goblet squat', 'Bench squat', 'Box squat', 'Barbell Romanian deadlift', 'Stiff-leg deadlift', 'Barbell hip thrust',
      'Glute bridge march', 'Dumbbell split squat', 'Dumbbell reverse lunge', 'Lunge', 'Wall push-up', 'Kneeling lat pulldown', 'Dumbbell row',
      'Standing shoulder press', 'Overhead press', 'Seated lateral raise', 'Cable lateral raise', 'Plank shoulder taps', 'Door row', 'Prone cobra',
    ];
    for (const name of others) {
      const guide = guideFor(name);
      expect([name, guide.general ?? false, guide.image, guide.imageAlt]).toEqual([name, false, undefined, undefined]);
    }
  });

  it('never gives general steps a picture', () => {
    expect(guideFor('Zercher thing').image).toBeUndefined();
  });

  it('draws the weighted seat squats holding the dumbbell', () => {
    expect(guideFor('Chair squat').imageAlt).toMatch(/arms reaching forward/);
    expect(guideFor('Box goblet squat').imageAlt).toMatch(/box, holding one dumbbell/);
    expect(guideFor('Chair goblet squat').imageAlt).toMatch(/chair, holding one dumbbell/);
  });

  it('names each guide picture after its guide', () => {
    for (const title of GUIDE_TITLES) {
      if (pictureOf(title) == null) continue;
      expect(wired).toContain(`${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`);
    }
  });

  it('uses each file once, and each is 1200 x 600 and within budget', () => {
    expect([...wired].sort()).toEqual(readdirSync(DIR).sort());
    for (const file of wired) {
      const png = readFileSync(`${DIR}/${file}`);
      expect([file, png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([file, 1200, 600]);
      expect([file, png.length <= 60 * 1024]).toEqual([file, true]);
    }
  });
});
