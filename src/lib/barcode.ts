// Barcodes, with no camera and no screen: what each kind looks like, how to
// draw one, and how to read one back from the widths of its bars.
//
// A barcode is kept as what was read from it, never as a guess at it. A Code
// 128 barcode keeps its own symbol numbers, so the one drawn has the same bars
// as the one scanned, hidden control symbols and leading zeros included.

export type LineKind = 'code128' | 'code39' | 'codabar' | 'itf' | 'ean13' | 'ean8' | 'upca' | 'upce';
export type BarcodeKind = LineKind | 'qr';

export type Barcode = {
  kind: BarcodeKind;
  /** Exactly what a scanner reads. Codabar keeps its start and stop letters. */
  value: string;
  /** Code 128 only: every symbol from the start to the check symbol. */
  codes?: number[];
};

export const KIND_NAME: Record<BarcodeKind, string> = {
  code128: 'Code 128',
  code39: 'Code 39',
  codabar: 'Codabar',
  itf: 'Interleaved 2 of 5',
  ean13: 'EAN-13',
  ean8: 'EAN-8',
  upca: 'UPC-A',
  upce: 'UPC-E',
  qr: 'QR code',
};

/** Kinds with no check digit of their own: more looks at the photo have to agree before one is believed. */
export const UNCHECKED: ReadonlySet<BarcodeKind> = new Set<BarcodeKind>(['code39', 'codabar', 'itf']);

const widths = (s: string) => s.split(' ').map((p) => p.split('').map(Number));

// ---------- What each kind looks like: bar, space, bar, space… in modules ----------

const C128 = widths(
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 ' +
    '223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 ' +
    '112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 ' +
    '311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 ' +
    '122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
    '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232',
);
const C128_STOP = [2, 3, 3, 1, 1, 1, 2];
const START_A = 103;
const START_C = 105;

const DIGIT_L = widths('3211 2221 2122 1411 1132 1231 1114 1312 1213 3112');
const DIGIT_G = DIGIT_L.map((p) => [...p].reverse());
/** Which left-hand digits of an EAN-13 use the G shapes; this is where its first digit is kept. */
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
/** The same for UPC-E with number system 0. System 1 swaps L and G. This is where its check digit is kept. */
const UPCE_PARITY = ['GGGLLL', 'GGLGLL', 'GGLLGL', 'GGLLLG', 'GLGGLL', 'GLLGGL', 'GLLLGG', 'GLGLGL', 'GLGLLG', 'GLLGLG'];

// The next three are drawn with narrow and wide lines only.
const wide = (map: Record<string, string>) => Object.entries(map).map(([char, p]) => ({ char, wide: p.split('').map((c) => c === 'w') }));

const CODE39 = wide({
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw', '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn', '9': 'nnwwnnwnn', A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn',
  G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn', K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww',
  O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn', U: 'wwnnnnnnw', V: 'nwwnnnnnw',
  W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn', Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', $: 'nwnwnwnnn',
  '/': 'nwnwnnnwn', '+': 'nwnnnwnwn', '%': 'nnnwnwnwn', '*': 'nwnnwnwnn',
});
const CODABAR = wide({
  '0': 'nnnnnww', '1': 'nnnnwwn', '2': 'nnnwnnw', '3': 'wwnnnnn', '4': 'nnwnnwn', '5': 'wnnnnwn', '6': 'nwnnnnw', '7': 'nwnnwnn', '8': 'nwwnnnn',
  '9': 'wnnwnnn', '-': 'nnnwwnn', $: 'nnwwnnn', ':': 'wnnnwnw', '/': 'wnwnnnw', '.': 'wnwnwnn', '+': 'nnwnwnw', A: 'nnwwnwn', B: 'nwnwnnw',
  C: 'nnnwnww', D: 'nnnwwwn',
});
const ITF = wide({ '0': 'nnwwn', '1': 'wnnnw', '2': 'nwnnw', '3': 'wwnnn', '4': 'nnwnw', '5': 'wnwnn', '6': 'nwwnn', '7': 'nnnww', '8': 'wnnwn', '9': 'nwnwn' });

// ---------- Check digits ----------

/** The check digit for an EAN or UPC number, given every digit before it. */
export function eanCheck(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) sum += Number(digits[digits.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

/** A UPC-E number (8 digits) written out as the 12-digit UPC-A it stands for. */
export function upceToUpca(v: string): string {
  const [s, a, b, c, d, e, f, check] = v;
  const body = f <= '2' ? `${a}${b}${f}0000${c}${d}${e}` : f === '3' ? `${a}${b}${c}00000${d}${e}` : f === '4' ? `${a}${b}${c}${d}00000${e}` : `${a}${b}${c}${d}${e}0000${f}`;
  return s + body + check;
}

const goodEan = (v: string) => eanCheck(v.slice(0, -1)) === Number(v.slice(-1));

// ---------- Code 128 ----------

function code128Check(codes: number[]): number {
  return codes.reduce((sum, c, i) => sum + c * Math.max(1, i), 0) % 103;
}

/** The words in a run of Code 128 symbols (start and check symbols included), or null when they make no sense. A function-1 symbol after the first place reads as a group separator, the way scanners send it. */
export function code128Text(codes: number[]): string | null {
  if (codes.length < 3 || codes[0] < START_A || codes[0] > START_C) return null;
  if (codes.slice(1).some((c) => !Number.isInteger(c) || c < 0 || c > 102)) return null;
  if (code128Check(codes.slice(0, -1)) !== codes[codes.length - 1]) return null;
  let set = 'ABC'[codes[0] - START_A];
  let shift = false;
  let high = false;
  let highNext = false;
  let out = '';
  for (const [i, c] of codes.slice(1, -1).entries()) {
    const now = shift ? (set === 'A' ? 'B' : 'A') : set;
    shift = false;
    if (c === 102) {
      if (i > 0) out += '\u001d';
    } else if (now === 'C') {
      if (c < 100) out += String(c).padStart(2, '0');
      else set = c === 100 ? 'B' : 'A';
    } else if (c < 96) {
      const plain = now === 'A' && c >= 64 ? c - 64 : c + 32;
      out += String.fromCharCode(plain + (high !== highNext ? 128 : 0));
      highNext = false;
    } else if (c === 98) shift = true;
    else if (c === 99) set = 'C';
    else if (c === (now === 'A' ? 101 : 100)) {
      // Function 4: the next character, or everything from here on, is from the accented half.
      if (highNext) high = !high;
      highNext = !highNext;
    } else if (c === 100) set = 'B';
    else if (c === 101) set = 'A';
    // 96 and 97 (functions 3 and 2) are messages to the scanner, not part of the value.
  }
  return out.length ? out : null;
}

// ---------- Drawing ----------

const NARROW = 1;
const WIDE = 3;
const lines = (flags: boolean[]) => flags.map((w) => (w ? WIDE : NARROW));

function characters(value: string, table: { char: string; wide: boolean[] }[]): number[] | null {
  const out: number[] = [];
  for (const ch of value) {
    const row = table.find((r) => r.char === ch);
    if (!row) return null;
    if (out.length) out.push(NARROW);
    out.push(...lines(row.wide));
  }
  return out;
}

/** The bars and spaces of a barcode, in modules, starting and ending with a bar. Null when it can't be drawn (a QR code is not made of lines). */
export function barWidths(b: Barcode): number[] | null {
  const v = b.value;
  switch (b.kind) {
    case 'code128':
      return b.codes && code128Text(b.codes) === v ? [...b.codes.flatMap((c) => C128[c]), ...C128_STOP] : null;
    case 'code39':
      return v && !v.includes('*') ? characters(`*${v}*`, CODE39) : null;
    case 'codabar':
      return /^[A-D][^A-D]+[A-D]$/.test(v) ? characters(v, CODABAR) : null;
    case 'itf': {
      if (!/^(\d\d)+$/.test(v)) return null;
      const out = [1, 1, 1, 1];
      for (let i = 0; i < v.length; i += 2) {
        const bars = lines(ITF[Number(v[i])].wide);
        const gaps = lines(ITF[Number(v[i + 1])].wide);
        bars.forEach((w, k) => out.push(w, gaps[k]));
      }
      return [...out, WIDE, 1, 1];
    }
    case 'upca':
      return /^\d{12}$/.test(v) ? barWidths({ kind: 'ean13', value: `0${v}` }) : null;
    case 'ean13': {
      if (!/^\d{13}$/.test(v) || !goodEan(v)) return null;
      const parity = EAN_PARITY[Number(v[0])];
      const left = [...v.slice(1, 7)].flatMap((d, i) => (parity[i] === 'L' ? DIGIT_L : DIGIT_G)[Number(d)]);
      return [1, 1, 1, ...left, 1, 1, 1, 1, 1, ...[...v.slice(7)].flatMap((d) => DIGIT_L[Number(d)]), 1, 1, 1];
    }
    case 'ean8': {
      if (!/^\d{8}$/.test(v) || !goodEan(v)) return null;
      const half = (s: string) => [...s].flatMap((d) => DIGIT_L[Number(d)]);
      return [1, 1, 1, ...half(v.slice(0, 4)), 1, 1, 1, 1, 1, ...half(v.slice(4)), 1, 1, 1];
    }
    case 'upce': {
      if (!/^[01]\d{7}$/.test(v) || !goodEan(upceToUpca(v))) return null;
      const parity = UPCE_PARITY[Number(v[7])];
      const digits = [...v.slice(1, 7)].flatMap((d, i) => ((parity[i] === 'L') === (v[0] === '0') ? DIGIT_L : DIGIT_G)[Number(d)]);
      return [1, 1, 1, ...digits, 1, 1, 1, 1, 1, 1];
    }
    case 'qr':
      return null;
  }
}

// ---------- Reading ----------

type Shape = { index: number; w: number[]; total: number };
const shapes = (list: number[][]): Shape[] => list.map((w, index) => ({ index, w, total: w.reduce((a, b) => a + b, 0) }));
/** Lines are printed anywhere from two to three times as wide as the narrow ones, so each is tried at three widths. */
const lineShapes = (table: { wide: boolean[] }[]): Shape[] =>
  [2, 2.5, 3].flatMap((wideLine) => shapes(table.map((r) => r.wide.map((w) => (w ? wideLine : 1)))));

const S128 = shapes(C128);
const SDIGIT = shapes([...DIGIT_L, ...DIGIT_G]);
const S39 = lineShapes(CODE39);
const SCODABAR = lineShapes(CODABAR);
const SITF = lineShapes(ITF);

/**
 * How far some measured widths are from a shape, in modules per line. Ink
 * spreads and photos blur, which makes every bar fatter and every space
 * thinner by the same amount. The distance from one edge to the next edge of
 * the same sort isn't touched by that, so it counts for more.
 */
function distance(run: ArrayLike<number>, from: number, step: number, shape: Shape, unit: number): number {
  const { w } = shape;
  let plain = 0;
  let paired = 0;
  for (let i = 0; i < w.length; i++) {
    const here = run[from + i * step] / unit;
    plain += Math.abs(here - w[i]);
    if (i + 1 < w.length) paired += Math.abs(here + run[from + (i + 1) * step] / unit - w[i] - w[i + 1]);
  }
  return paired / (w.length - 1) + (0.3 * plain) / w.length;
}

const MAX_DISTANCE = 0.55;

/** The one shape these widths are, or -1 when none is close or two are as close. */
function match(run: ArrayLike<number>, from: number, step: number, list: Shape[], max = MAX_DISTANCE): number {
  const n = list[0].w.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += run[from + i * step];
  let best = -1;
  let bestAt = Infinity;
  let next = Infinity;
  for (const s of list) {
    const d = distance(run, from, step, s, sum / s.total);
    if (d < bestAt) {
      if (best !== s.index) next = bestAt;
      bestAt = d;
      best = s.index;
    } else if (s.index !== best && d < next) next = d;
  }
  return bestAt <= max && next - bestAt > 0.06 ? best : -1;
}

/** Whether every one of these lines is about one module wide. */
function guard(run: ArrayLike<number>, from: number, n: number, unit: number): boolean {
  for (let i = 0; i < n; i++) if (run[from + i] > unit * 1.9 || run[from + i] < unit * 0.3) return false;
  return true;
}

function read128(run: number[]): Barcode | null {
  if (run.length < 25 || run.length % 6 !== 1) return null;
  const n = (run.length - 7) / 6;
  const codes: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = match(run, i * 6, 1, S128);
    if (c < 0 || (i === 0) !== c >= START_A) return null;
    codes.push(c);
  }
  const stop = shapes([C128_STOP])[0];
  const width = run.slice(-7).reduce((a, b) => a + b, 0);
  if (distance(run, n * 6, 1, stop, width / stop.total) > MAX_DISTANCE) return null;
  const value = code128Text(codes);
  return value === null ? null : { kind: 'code128', value, codes };
}

function readEan(run: number[]): Barcode | null {
  const kind = run.length === 59 ? 'ean13' : run.length === 43 ? 'ean8' : run.length === 33 ? 'upce' : null;
  if (!kind) return null;
  const unit = run.reduce((a, b) => a + b, 0) / (kind === 'ean13' ? 95 : kind === 'ean8' ? 67 : 51);
  const digits = (from: number, n: number) => Array.from({ length: n }, (_, i) => match(run, from + i * 4, 1, SDIGIT));
  const text = (list: number[]) => list.map((d) => d % 10).join('');
  const parity = (list: number[]) => list.map((d) => (d < 10 ? 'L' : 'G')).join('');
  if (!guard(run, 0, 3, unit)) return null;

  if (kind === 'upce') {
    if (!guard(run, 27, 6, unit)) return null;
    const six = digits(3, 6);
    if (six.includes(-1)) return null;
    const p = parity(six);
    const zero = UPCE_PARITY.indexOf(p);
    const one = UPCE_PARITY.indexOf(p.replace(/[LG]/g, (c) => (c === 'L' ? 'G' : 'L')));
    if (zero < 0 && one < 0) return null;
    const value = `${zero >= 0 ? 0 : 1}${text(six)}${zero >= 0 ? zero : one}`;
    return goodEan(upceToUpca(value)) ? { kind, value } : null;
  }

  const half = kind === 'ean13' ? 6 : 4;
  if (!guard(run, 3 + half * 4, 5, unit) || !guard(run, run.length - 3, 3, unit)) return null;
  const left = digits(3, half);
  const right = digits(8 + half * 4, half);
  // On the right the digits are L shapes with the colors swapped, which measures the same.
  if (left.includes(-1) || right.includes(-1) || right.some((d) => d >= 10)) return null;
  if (kind === 'ean8') {
    const value = text(left) + text(right);
    return left.every((d) => d < 10) && goodEan(value) ? { kind, value } : null;
  }
  const first = EAN_PARITY.indexOf(parity(left));
  if (first < 0) return null;
  const value = `${first}${text(left)}${text(right)}`;
  if (!goodEan(value)) return null;
  // A UPC-A is an EAN-13 that starts with 0: the very same bars, printed with 12 digits.
  return first === 0 ? { kind: 'upca', value: value.slice(1) } : { kind, value };
}

/** Kinds where every character is so many lines with a gap after it. */
function readSpaced(run: number[], n: number, list: Shape[], table: { char: string }[]): string | null {
  if ((run.length + 1) % (n + 1) !== 0) return null;
  let out = '';
  let size = 0;
  for (let i = 0; i < run.length; i += n + 1) {
    const c = match(run, i, 1, list);
    if (c < 0) return null;
    const width = run.slice(i, i + n).reduce((a, b) => a + b, 0);
    // Neighbors are the same size, and the gap between two is never as wide as a character.
    if (size && (width > size * 1.6 || width < size / 1.6)) return null;
    if (i + n < run.length && run[i + n] > width * 0.4) return null;
    size = width;
    out += table[c].char;
  }
  return out;
}

function read39(run: number[]): Barcode | null {
  const s = run.length >= 29 ? readSpaced(run, 9, S39, CODE39) : null;
  return s && /^\*[^*]+\*$/.test(s) ? { kind: 'code39', value: s.slice(1, -1) } : null;
}

function readCodabar(run: number[]): Barcode | null {
  // At least four characters between the start and stop letters: shorter ones turn up by chance in print.
  const s = run.length >= 47 ? readSpaced(run, 7, SCODABAR, CODABAR) : null;
  return s && /^[A-D][^A-D]+[A-D]$/.test(s) ? { kind: 'codabar', value: s } : null;
}

function readItf(run: number[]): Barcode | null {
  // At least six digits, for the same reason.
  if (run.length < 37 || run.length % 10 !== 7) return null;
  const pairs = (run.length - 7) / 10;
  const narrow = (run[0] + run[1] + run[2] + run[3]) / 4;
  if (!guard(run, 0, 4, narrow)) return null;
  const end = run.length - 3;
  if (run[end] < narrow * 1.5 || run[end] > narrow * 4 || run[end + 1] > narrow * 1.9 || run[end + 2] > narrow * 1.9 || run[end] < run[end + 2] * 1.3) return null;
  let value = '';
  for (let p = 0; p < pairs; p++) {
    const bar = match(run, 4 + p * 10, 2, SITF);
    const gap = match(run, 5 + p * 10, 2, SITF);
    if (bar < 0 || gap < 0) return null;
    value += `${bar}${gap}`;
  }
  return { kind: 'itf', value };
}

/** Reads one barcode from the widths of its bars and spaces, first bar to last bar, either way round. */
export function readWidths(run: number[]): Barcode | null {
  const one = (r: number[]) => readEan(r) ?? read128(r) ?? read39(r) ?? readCodabar(r) ?? readItf(r);
  return one(run) ?? one([...run].reverse());
}

/** Whether two barcodes would scan as the same thing. */
export function sameBarcode(a: Barcode, b: Barcode): boolean {
  return a.kind === b.kind && a.value === b.value && (a.codes ?? []).join() === (b.codes ?? []).join();
}

/** The value as it is printed under a barcode: without Codabar's start and stop letters or anything that can't be seen. */
export function printedValue(b: Barcode): string {
  const v = b.kind === 'codabar' ? b.value.slice(1, -1) : b.value;
  return v.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
}
