// Writes functions/src/guide-names.ts, the server's copy of the guide titles,
// from the app's guide library (src/lib/exercise-guides.ts).
//
//   node scripts/write-guide-names.mjs
//
// Run it after adding, renaming or removing a guide, and commit the result.
// The Jest test guide-names-sync fails until the copy matches the library.
// Needs Node 22.18 or newer, which reads the TypeScript file directly.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The guides load their pictures with require, which only the app's bundler
// understands. The names don't need them, so stand in for it here.
globalThis.require = () => 0;
const { GUIDE_TITLES_BY_NEED } = await import('../src/lib/exercise-guides.ts');

const list = (titles) => titles.map((t) => `    ${JSON.stringify(t)},\n`).join('');

const out = `// Written by scripts/write-guide-names.mjs from the app's guide library
// (src/lib/exercise-guides.ts). Do not edit by hand: change the guides, then
// run  node scripts/write-guide-names.mjs  from the repo root.

/** Every exercise the app has a written how-to guide for, by the least equipment it needs. */
export const GUIDE_NAMES = {
  bodyweight: [
${list(GUIDE_TITLES_BY_NEED.bodyweight)}  ],
  dumbbells: [
${list(GUIDE_TITLES_BY_NEED.dumbbells)}  ],
  gym: [
${list(GUIDE_TITLES_BY_NEED.gym)}  ],
} as const;
`;

const file = fileURLToPath(new URL('../functions/src/guide-names.ts', import.meta.url));
writeFileSync(file, out);
const count = Object.values(GUIDE_TITLES_BY_NEED).flat().length;
console.log(`Wrote ${count} guide names to functions/src/guide-names.ts`);
