import { describe, expect, it } from '@jest/globals';

// The server's checked-in copy of the guide titles. It has no imports of its own, so it loads here as it is.
import { GUIDE_NAMES } from '../../../functions/src/guide-names';
import { GUIDE_TITLES, GUIDE_TITLES_BY_NEED } from '../exercise-guides';

// The server cannot import from src/, so it keeps a copy of the guide titles
// for Val's prompts. This test is what keeps the copy honest: it fails when
// the copy and the guide library differ in any name, group or order.
//
// After adding, renaming or removing a guide, write the copy again with
//   node scripts/write-guide-names.mjs
// and commit it. The deployed functions pick it up at their next deploy; until
// then Val may use a name the app has since dropped, which still opens a guide
// by matching its words, or general steps.
describe('the server’s copy of the guide titles', () => {
  it('is exactly what the guide library says (run node scripts/write-guide-names.mjs if not)', () => {
    expect(GUIDE_NAMES).toEqual(GUIDE_TITLES_BY_NEED);
    expect(Object.keys(GUIDE_NAMES)).toEqual(['bodyweight', 'dumbbells', 'gym']);
    expect(Object.values(GUIDE_NAMES).flat()).toHaveLength(GUIDE_TITLES.length);
  });

  it('holds only names that are safe to put in a prompt as a plain comma list', () => {
    for (const title of GUIDE_TITLES) expect(title).toMatch(/^[A-Za-z][A-Za-z -]{1,39}$/);
  });
});
