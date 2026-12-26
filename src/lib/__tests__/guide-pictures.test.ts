import { describe, expect, it, jest } from '@jest/globals';

import { GUIDE_TITLES, guideFor } from '../exercise-guides';

// The rules in docs/exercise-images.md that a machine can check. Whether the
// picture shows the move correctly is still a person's call.
// The app has no Node types, so the three file calls this needs are spelled out here.
const fs = jest.requireActual<{ existsSync(p: string): boolean; readFileSync(p: string): Uint8Array; readdirSync(p: string): string[] }>('fs');
const dir = `${(expect.getState().testPath ?? '').replace(/\\/g, '/').replace(/\/src\/lib\/__tests__\/.*$/, '')}/assets/guides`;
const fileFor = (title: string) => `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.png`;
const pictured = GUIDE_TITLES.filter((t) => guideFor(t).image !== undefined);

describe('guide pictures', () => {
  it('covers the five moves of the first starter workout', () => {
    for (const t of ['Goblet squat', 'Dumbbell bench press', 'Seated cable row', 'Romanian deadlift', 'Plank']) {
      expect(pictured).toContain(t);
    }
  });

  it.each(pictured)('%s: the file is named for the guide, is 1200 by 600, and is small', (title) => {
    const file = `${dir}/${fileFor(title)}`;
    expect(fs.existsSync(file)).toBe(true);
    const png = fs.readFileSync(file);
    expect(String.fromCharCode(png[1], png[2], png[3])).toBe('PNG');
    const size = new DataView(png.buffer, png.byteOffset, png.byteLength);
    expect(size.getUint32(16)).toBe(1200);
    expect(size.getUint32(20)).toBe(600);
    expect(png.length).toBeLessThanOrEqual(100 * 1024);
  });

  it.each(pictured)('%s: a screen reader hears both frames described', (title) => {
    const alt = guideFor(title).imageAlt ?? '';
    expect(alt).toMatch(/^Start: .+\. Finish: .+\.$/);
  });

  it('has no picture file that no guide uses', () => {
    const used = new Set(pictured.map(fileFor));
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png'));
    expect(files.filter((f) => !used.has(f))).toEqual([]);
  });
});
