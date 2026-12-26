// Draws the start-and-finish guide pictures as line art, to the format in
// docs/exercise-images.md: 1200 x 600, two frames, three colours, no words.
//
//   node scripts/draw-guide-pictures.mjs                 writes design/guide-pictures/<name>.svg
//   node scripts/draw-guide-pictures.mjs --png <chrome>  also writes assets/guides/<name>.png,
//                                                        drawn by the Chrome or Chromium at that path
//                                                        (needs the playwright-core package to be findable)
//
// Every figure is a side view, facing right, drawn from joint positions typed
// in below. Each frame is 600 wide and the floor is at y = 520. The near arm
// and leg are solid; the far ones are drawn behind as outlines, so a reviewer
// can count two of each.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const INK = '#0E1A2B';
const BLUE = '#2F5BFF';
const BG = '#F4F6F8';
const WHITE = '#FFFFFF';
const FLOOR = 520;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pts = (list) => list.map(([x, y]) => `${x},${y}`).join(' ');
const line = (list, colour, width) =>
  `<polyline points="${pts(list)}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
/** A limb on the far side of the body: an outline, so it reads as behind. */
const far = (list) => line(list, INK, 22) + line(list, WHITE, 12);
const near = (list) => line(list, INK, 22);

/** A dumbbell seen from the side: a short bar with a plate at each end, centred on the hand. */
function dumbbell([x, y], upright = false) {
  const bar = upright ? [[x, y - 26], [x, y + 26]] : [[x - 26, y], [x + 26, y]];
  const plate = (cx, cy) => (upright ? `<rect x="${cx - 20}" y="${cy - 9}" width="40" height="18" rx="5" fill="${BLUE}"/>` : `<rect x="${cx - 9}" y="${cy - 20}" width="18" height="40" rx="5" fill="${BLUE}"/>`);
  return line(bar, BLUE, 8) + plate(bar[0][0], bar[0][1]) + plate(bar[1][0], bar[1][1]);
}
/** A dumbbell seen end on, as it looks from the side when it is held across the body. */
const dumbbellEnd = ([x, y]) => `<circle cx="${x}" cy="${y}" r="22" fill="${BLUE}"/><circle cx="${x}" cy="${y}" r="7" fill="${WHITE}"/>`;

/**
 * One person. `p` holds the joints: head (centre), sh, hip, knee, ankle, toe,
 * elbow, hand, and optionally the far side's knee2, ankle2, toe2, elbow2, hand2.
 */
function person(p) {
  const leg = [p.hip, p.knee, p.ankle, p.toe];
  const arm = [p.sh, p.elbow, p.hand];
  const shift = ([x, y]) => [x + 10, y - 4];
  const leg2 = [p.hip, p.knee2 ?? shift(p.knee), p.ankle2 ?? shift(p.ankle), p.toe2 ?? shift(p.toe)];
  const arm2 = [p.sh, p.elbow2 ?? shift(p.elbow), p.hand2 ?? shift(p.hand)];
  return {
    behind: far(leg2) + far(arm2),
    body: near(leg) + line([p.sh, p.hip], INK, 34) + `<circle cx="${p.head[0]}" cy="${p.head[1]}" r="30" fill="${WHITE}" stroke="${INK}" stroke-width="10"/>`,
    arm: near(arm),
  };
}

/** One frame: floor, anything behind the person, the person, anything in front (the weight), the near arm on top. */
function frame({ p, back = '', front = '', floor = true }, dx) {
  const who = person(p);
  return `<g transform="translate(${dx} 0)">${floor ? line([[60, FLOOR], [540, FLOOR]], INK, 6) : ''}${back}${who.behind}${who.body}${front}${who.arm}</g>`;
}

const bench = (x1, x2, top) =>
  `<rect x="${x1}" y="${top}" width="${x2 - x1}" height="20" rx="8" fill="${BLUE}"/>` +
  line([[x1 + 40, top + 20], [x1 + 40, FLOOR]], BLUE, 10) +
  line([[x2 - 40, top + 20], [x2 - 40, FLOOR]], BLUE, 10);

const PICTURES = {
  'goblet-squat': {
    alt: 'Start: standing tall, holding one dumbbell upright against the chest. Finish: hips sat down between the heels, chest up, heels flat, dumbbell still at the chest.',
    start: {
      p: { head: [304, 148], sh: [300, 200], hip: [300, 325], knee: [304, 420], ankle: [300, 505], toe: [340, 510], elbow: [318, 268], hand: [344, 222] },
      front: dumbbell([350, 226], true),
    },
    finish: {
      p: { head: [322, 232], sh: [308, 284], hip: [246, 398], knee: [346, 404], ankle: [312, 505], toe: [352, 510], elbow: [334, 346], hand: [356, 300] },
      front: dumbbell([362, 304], true),
    },
  },
  'romanian-deadlift': {
    alt: 'Start: standing tall, dumbbells in front of the thighs. Finish: hips pushed back, knees slightly bent, back flat, dumbbells lowered close to the shins.',
    start: {
      p: { head: [304, 148], sh: [300, 200], hip: [300, 325], knee: [304, 420], ankle: [300, 505], toe: [340, 510], elbow: [312, 270], hand: [322, 336] },
      front: dumbbellEnd([324, 344]),
    },
    finish: {
      p: { head: [416, 268], sh: [368, 290], hip: [252, 338], knee: [290, 425], ankle: [296, 505], toe: [336, 510], elbow: [366, 356], hand: [364, 418] },
      front: dumbbellEnd([364, 428]),
    },
  },
  'dumbbell-bench-press': {
    alt: 'Start: lying on a flat bench, feet on the floor, dumbbells beside the chest with elbows bent. Finish: dumbbells pressed straight up over the chest, arms straight.',
    start: {
      p: { head: [176, 352], sh: [226, 366], hip: [372, 370], knee: [452, 372], ankle: [452, 505], toe: [492, 510], elbow: [252, 386], hand: [250, 330], elbow2: [264, 382], hand2: [262, 326] },
      back: bench(140, 420, 388),
      front: dumbbellEnd([250, 320]),
    },
    finish: {
      p: { head: [176, 352], sh: [226, 366], hip: [372, 370], knee: [452, 372], ankle: [452, 505], toe: [492, 510], elbow: [230, 296], hand: [232, 228], elbow2: [242, 292], hand2: [244, 224] },
      back: bench(140, 420, 388),
      front: dumbbellEnd([232, 218]),
    },
  },
  'seated-cable-row': {
    alt: 'Start: sitting tall on the row bench, feet on the platform, knees slightly bent, arms straight out holding the handle. Finish: handle pulled to the stomach, elbows driven back, back still tall.',
    start: {
      p: { head: [226, 226], sh: [222, 278], hip: [218, 400], knee: [330, 366], ankle: [420, 412], toe: [428, 372], elbow: [296, 312], hand: [366, 338] },
      back: bench(150, 300, 418) + line([[440, 350], [440, 440]], BLUE, 12) + line([[530, 280], [530, FLOOR]], BLUE, 12) + `<circle cx="530" cy="338" r="14" fill="${BLUE}"/>`,
      front: line([[366, 338], [530, 338]], BLUE, 5) + line([[366, 322], [366, 354]], BLUE, 10),
    },
    finish: {
      p: { head: [226, 226], sh: [222, 278], hip: [218, 400], knee: [330, 366], ankle: [420, 412], toe: [428, 372], elbow: [172, 344], hand: [256, 340] },
      back: bench(150, 300, 418) + line([[440, 350], [440, 440]], BLUE, 12) + line([[530, 280], [530, FLOOR]], BLUE, 12) + `<circle cx="530" cy="338" r="14" fill="${BLUE}"/>`,
      front: line([[256, 340], [530, 338]], BLUE, 5) + line([[256, 324], [256, 356]], BLUE, 10),
    },
  },
  plank: {
    alt: 'Start: forearms on the floor with elbows under the shoulders, knees down. Finish: feet stepped back onto the toes, a straight line from head to heels.',
    start: {
      p: { head: [428, 378], sh: [386, 408], hip: [262, 440], knee: [190, 500], ankle: [96, 478], toe: [84, 502], elbow: [388, 500], hand: [456, 502] },
    },
    finish: {
      p: { head: [470, 372], sh: [424, 392], hip: [280, 428], knee: [188, 458], ankle: [98, 486], toe: [104, 508], elbow: [426, 500], hand: [494, 502] },
    },
  },
};

const outSvg = path.join(root, 'design', 'guide-pictures');
const outPng = path.join(root, 'assets', 'guides');
fs.mkdirSync(outSvg, { recursive: true });
const svgs = {};
for (const [name, pic] of Object.entries(PICTURES)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600" viewBox="0 0 1200 600"><rect width="1200" height="600" fill="${BG}"/>${frame(pic.start, 0)}${frame(pic.finish, 600)}</svg>\n`;
  svgs[name] = svg;
  fs.writeFileSync(path.join(outSvg, `${name}.svg`), svg);
  console.log('drew', `${name}.svg`);
}

const png = process.argv.indexOf('--png');
if (png !== -1) {
  const chrome = process.argv[png + 1];
  if (!chrome) throw new Error('--png needs the path to a Chrome or Chromium program.');
  // Loaded this way so NODE_PATH can point at a playwright-core kept outside the app.
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  fs.mkdirSync(outPng, { recursive: true });
  const browser = await chromium.launch({ executablePath: chrome });
  const page = await browser.newPage({ viewport: { width: 1200, height: 600 }, deviceScaleFactor: 1 });
  for (const [name, svg] of Object.entries(svgs)) {
    await page.setContent(`<body style="margin:0">${svg}</body>`);
    await page.screenshot({ path: path.join(outPng, `${name}.png`), clip: { x: 0, y: 0, width: 1200, height: 600 } });
    console.log('wrote', `${name}.png`, Math.round(fs.statSync(path.join(outPng, `${name}.png`)).size / 1024), 'KB');
  }
  await browser.close();
}

// The words a screen reader says for each picture, for exercise-guides.ts.
export const PICTURE_ALT = Object.fromEntries(Object.entries(PICTURES).map(([name, pic]) => [name, pic.alt]));
