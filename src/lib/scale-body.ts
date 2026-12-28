// Body numbers from a smart scale's reading. The scale shows these on its own
// screen but doesn't send them, and its maker's formula isn't public, so these
// are estimates: a published formula for lean mass (Sun and others, 2003, from
// hand-to-foot resistance), scaled a little to line up with one such scale's
// screen. Good for following a trend, not a medical measurement.
import { LB_PER_KG, type WeighIn } from './weigh-in';

/** What the formulas need to know. Kept private to the person; see scale-profile.ts. */
export type ScaleBody = { male: boolean; heightCm: number; age: number };

/** Lines the published formula up with the scale's screen. */
const SCREEN = 1.073;
/** Shares of lean mass that are water and bone on that screen. */
const WATER = 0.733;
const BONE = 0.0671;
/** The formulas were made for adults. */
export const ADULT = 18;

function leanKg(who: ScaleBody, kg: number, ohms: number): number {
  const h = who.heightCm ** 2 / ohms;
  return SCREEN * ((who.male ? -10.68 + 0.65 * h + 0.26 * kg : -9.53 + 0.69 * h + 0.17 * kg) + 0.02 * ohms);
}

/** Body fat, water, muscle and bone. Empty for anyone under 18, and when the reading doesn't fit the person. */
export function bodyNumbers(who: ScaleBody, kg: number, ohms: number | undefined): Omit<WeighIn, 'at' | 'weightLb'> {
  if (ohms === undefined || who.age < ADULT) return {};
  const lean = leanKg(who, kg, ohms);
  const fat = 100 * (1 - lean / kg);
  if (!(fat >= 3 && fat <= 65)) return {};
  return {
    bodyFatPct: fat,
    waterPct: (100 * WATER * lean) / kg,
    muscleLb: lean * (1 - BONE) * LB_PER_KG,
    boneLb: lean * BONE * LB_PER_KG,
  };
}

export function bmi(heightCm: number, weightLb: number): number {
  return Math.round((weightLb / LB_PER_KG / (heightCm / 100) ** 2) * 10) / 10;
}

/** Feet and inches as typed, in centimeters. Null when they aren't a height. */
export function heightFrom(feet: string, inches: string): number | null {
  const ft = Number(feet.trim() || NaN);
  const inch = inches.trim() === '' ? 0 : Number(inches.trim().replace(',', '.'));
  if (!Number.isInteger(ft) || !Number.isFinite(inch) || inch < 0 || inch >= 12) return null;
  const cm = Math.round((ft * 12 + inch) * 2.54 * 10) / 10;
  return cm >= 90 && cm <= 230 ? cm : null;
}

/** Back to feet and inches, to the nearest half inch, for the form. */
export function feetAndInches(cm: number): { feet: string; inches: string } {
  const half = Math.round((cm / 2.54) * 2) / 2;
  return { feet: String(Math.floor(half / 12)), inches: String(half % 12) };
}
