// What a Fitdays-family smart scale (Lepulse and others) says over Bluetooth,
// and what it needs to hear. Pure, so it is tested without a scale.
//
// Every message is 20 bytes: a counter, a length, a part number (0 or 1), a
// type, the contents, and a check in the last byte, whose low 5 bits are the
// sum of the bytes from the type onward. The types:
//   A1  hello, sent on connecting: the scale wants to know who is on it
//   A2  the weight while it settles, then once it is steady
//   A3  the result. A body reading needs a second message (part 1)
//   A4  an older weigh-in kept on the scale, also in two parts
// The body reading is the electrical resistance of the trunk and each limb at
// two frequencies. The scale works out its own screen and doesn't send that, so
// body fat and the rest are worked out in scale-body.ts.

/** The Bluetooth service this family of scales offers. */
export const SCALE_SERVICE = 'ffb0';
/** Where the scale listens. */
export const SCALE_INBOX = 'ffb1';

export type ScaleMessage =
  | { kind: 'hello'; first: number; unitFlag: number }
  | { kind: 'weight'; kg: number; steady: boolean }
  | { kind: 'result'; kg: number; ohms?: number }
  | { kind: 'stored'; kg: number; at: number };

const HELLO = 0xa1;
const WEIGHT = 0xa2;
const RESULT = 0xa3;
const STORED = 0xa4;

function low5(d: readonly number[], from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += d[i];
  return sum & 0x1f;
}

function checks(d: readonly number[]): boolean {
  return d.length === 20 && (d[19] & 0x1f) === low5(d, 3, 19);
}

function u16(d: readonly number[], at: number): number {
  return (d[at] << 8) | d[at + 1];
}

/** Grams in the low 19 bits of three bytes. */
function kgAt(d: readonly number[], at: number): number {
  return (((d[at] << 16) | (d[at + 1] << 8) | d[at + 2]) & 0x07ffff) / 1000;
}

/** Reads one message, or null when it isn't one Valere knows. The second half of a result is read by bodyOhms. */
export function readMessage(d: readonly number[]): ScaleMessage | null {
  if (!checks(d) || d[2] !== 0) return null;
  switch (d[3]) {
    case HELLO:
      return { kind: 'hello', first: d[0], unitFlag: d[19] & 0x20 };
    case WEIGHT:
      return { kind: 'weight', kg: kgAt(d, 6), steady: d[4] === 4 };
    case RESULT: {
      // A short result has one resistance in it. A long one starts the list bodyOhms reads.
      const ohms = u16(d, 9);
      return { kind: 'result', kg: kgAt(d, 5), ...(d[1] <= 0x10 && ohms >= 200 && ohms <= 1200 ? { ohms } : {}) };
    }
    case STORED:
      return { kind: 'stored', kg: kgAt(d, 9), at: (d[4] * 0x1000000 + (d[5] << 16) + (d[6] << 8) + d[7]) * 1000 };
    default:
      return null;
  }
}

/** Whether this is the second half of the message before it. */
export function isSecondHalf(first: readonly number[] | null, second: readonly number[]): boolean {
  return !!first && checks(first) && first[2] === 0 && checks(second) && second[2] === 1 && first[0] === second[0] && first[1] === second[1];
}

/**
 * Hand-to-foot resistance in ohms from the two halves of a result, or null when
 * there is no good reading, like in socks or with a hand off the handle.
 */
export function bodyOhms(first: readonly number[] | null, second: readonly number[]): number | null {
  if (!first || !isSecondHalf(first, second)) return null;
  const start = first[1] === 0x1a && first[3] === RESULT ? 9 : first[1] === 0x1e && first[3] === STORED ? 13 : null;
  if (start === null) return null;
  const raw = [...first.slice(start, 19), ...second.slice(3, 19)];
  // Trunk then four limbs, in tenths of an ohm, at one frequency and then the other.
  const v = Array.from({ length: 10 }, (_, i) => u16(raw, i * 2) / 10);
  const halves = [v.slice(0, 5), v.slice(5)].map(([trunk, ...limbs]) => ({ trunk, limbs }));
  if (!halves.every((h) => h.trunk >= 5 && h.trunk <= 100 && h.limbs.every((l) => l >= 80 && l <= 900))) return null;
  const whole = halves.map((h) => h.trunk + h.limbs.reduce((a, b) => a + b, 0) / 2);
  return Math.round(((whole[0] + whole[1]) / 2) * 100) / 100;
}

function frame(type: number, body: number[], counter: number, unitFlag: number): number[] {
  const d = [counter & 0xff, body.length + 1, 0, type, ...body, ...Array<number>(15 - body.length).fill(0)];
  return [...d, low5(d, 3, 19) | unitFlag];
}

export type OnTheScale = { male: boolean; heightCm: number; age: number };

/**
 * The answer to a scale's hello: who is on it, which starts the body reading.
 * It repeats the scale's own unit setting, so the screen stays in pounds or
 * kilograms, and never asks the scale to erase anything.
 */
export function introduce(hello: { first: number; unitFlag: number }, who: OnTheScale, now: number): number[][] {
  const s = Math.floor(now / 1000);
  const age = Math.max(0, Math.min(99, who.age));
  const body = [
    (s >>> 24) & 0xff, (s >>> 16) & 0xff, (s >>> 8) & 0xff, s & 0xff,
    1, 0x4a, 0, 0, 0, 0, Math.round(who.heightCm), 0, 0, (who.male ? 0x80 : 0) | age, 0x2f,
  ];
  return [frame(0xb0, [hello.first, 0], 0, hello.unitFlag), frame(0xba, body, 1, hello.unitFlag)];
}

/** A Bluetooth id in the short form when it has one, so iPhone and Android spellings match. */
export function shortUuid(uuid: string): string {
  const u = uuid.toLowerCase();
  return /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/.exec(u)?.[1] ?? u;
}

/** Whether something heard over Bluetooth is a scale Valere can try. */
export function looksLikeScale(services: readonly string[] | undefined): boolean {
  return (services ?? []).some((s) => shortUuid(s) === SCALE_SERVICE);
}
