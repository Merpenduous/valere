// Finds a barcode in a photo. Plain math on brightness, so it needs no camera
// code of its own, no signal, and the photo never leaves the phone.
//
// Lines are drawn across the photo at many angles. Along each one the edges
// between dark and light give the widths of the bars, and lib/barcode reads
// those. One line can be wrong (a scratch, a shadow), so several have to agree.
import { type Barcode, readWidths, sameBarcode, UNCHECKED } from './barcode';
import { readQr } from './barcode-qr';

/** A picture as brightness only: one byte a pixel, 0 black to 255 white. */
export type GrayImage = { width: number; height: number; data: Uint8Array };

/** Lines across the photo at each angle. */
const LINES = 48;
/** Where one line reads something, the ones this many pixels either side are read too: a small tag has few lines across it. */
const BESIDE = [-15, -10, -5, 5, 10, 15];
/** Lines in agreement after which those extra ones aren't needed. */
const PLENTY = 8;
/** Straight and sideways first, then the tilts in between. */
const FIRST_ANGLES = [0, 90];
const TILTS = [10, -10, 100, 80, 20, -20, 110, 70, 30, -30, 120, 60, 45, -45];
/** Below this much difference between dark and light there is nothing to read. */
const MIN_CONTRAST = 24;
/** How many bars and spaces make up "around it" when looking for the white at each end. */
const NEAR = 16;
/** Longest sides a QR code is looked for at. Smaller first: shrinking evens out grain, which QR reading minds most. */
const QR_SIDES = [800, 480, 1200];

/** The picture made smaller, each new pixel the average of the ones it covers. */
function shrink(img: GrayImage, side: number): GrayImage {
  const by = Math.ceil(Math.max(img.width, img.height) / side);
  if (by <= 1) return img;
  const width = Math.floor(img.width / by);
  const height = Math.floor(img.height / by);
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let j = 0; j < by; j++) for (let i = 0; i < by; i++) sum += img.data[(y * by + j) * img.width + x * by + i];
      data[y * width + x] = sum / (by * by);
    }
  }
  return { width, height, data };
}

/**
 * Brightness along one line, each point averaged with its neighbors on either
 * side to calm specks. Nearly all of the work of reading a photo happens here,
 * so it is written for speed: no calls inside the loop.
 */
function sample(img: GrayImage, x0: number, y0: number, dx: number, dy: number, n: number): Float32Array {
  const { width, height, data } = img;
  const right = width - 1.001;
  const bottom = height - 1.001;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = x0 + dx * i;
    const y = y0 + dy * i;
    let sum = 0;
    for (let k = -2; k <= 2; k++) {
      // Between four pixels, weighted by how near each one is.
      let px = x - dy * k;
      let py = y + dx * k;
      px = px < 0 ? 0 : px > right ? right : px;
      py = py < 0 ? 0 : py > bottom ? bottom : py;
      const ix = px | 0;
      const iy = py | 0;
      const fx = px - ix;
      const fy = py - iy;
      const at = iy * width + ix;
      sum += (data[at] * (1 - fx) + data[at + 1] * fx) * (1 - fy) + (data[at + width] * (1 - fx) + data[at + width + 1] * fx) * fy;
    }
    out[i] = sum / 5;
  }
  return out;
}

/**
 * Where a line crosses from light to dark and back, to a fraction of a pixel.
 * Each crossing is halfway between the brightest and darkest points on either
 * side of it, so a shadow across the tag or a slight blur doesn't move it much.
 * Returns the edges, and whether the first one goes into the dark.
 */
function edges(line: Float32Array): { at: number[]; intoDark: boolean } {
  // How much light and dark differ near each point, so faint print in a dim corner still counts.
  const block = 32;
  const lows: number[] = [];
  const highs: number[] = [];
  for (let b = 0; b * block < line.length; b++) {
    let lo = 255;
    let hi = 0;
    for (let i = b * block; i < Math.min(line.length, (b + 1) * block); i++) {
      if (line[i] < lo) lo = line[i];
      if (line[i] > hi) hi = line[i];
    }
    lows.push(lo);
    highs.push(hi);
  }
  // Looks a little way to each side: the middle of a wide bar is all one shade, and its grain is not an edge.
  const needs = lows.map((_, b) => {
    const from = Math.max(0, b - 3);
    return Math.max(MIN_CONTRAST / 2, (Math.max(...highs.slice(from, b + 4)) - Math.min(...lows.slice(from, b + 4))) * 0.22);
  });

  // Turning points: each is a real change of direction, not a wobble.
  const turns: number[] = [];
  let min = 0;
  let max = 0;
  let going = 0;
  for (let i = 1; i < line.length; i++) {
    const need = needs[(i / block) | 0];
    if (line[i] > line[max]) max = i;
    if (line[i] < line[min]) min = i;
    if (going >= 0 && line[max] - line[i] > need) {
      turns.push(max);
      going = -1;
      min = i;
    } else if (going <= 0 && line[i] - line[min] > need) {
      turns.push(min);
      going = 1;
      max = i;
    }
  }
  if (turns.length) turns.push(going > 0 ? max : min);

  const at: number[] = [];
  for (let t = 0; t + 1 < turns.length; t++) {
    const mid = (line[turns[t]] + line[turns[t + 1]]) / 2;
    const down = line[turns[t]] > line[turns[t + 1]];
    let i = turns[t];
    while (i < turns[t + 1] && (down ? line[i + 1] > mid : line[i + 1] < mid)) i++;
    const step = line[i + 1] - line[i];
    at.push(i + (step ? (mid - line[i]) / step : 0));
  }
  return { at, intoDark: turns.length > 1 && line[turns[0]] > line[turns[1]] };
}

/** Cuts a line's bars into stretches with clear white on both sides, each of which might be a barcode. */
function stretches(line: Float32Array): number[][] {
  const { at, intoDark } = edges(line);
  // First edge into the dark, so bars are at even places.
  const e = intoDark ? at : at.slice(1);
  const run = e.slice(1).map((x, i) => x - e[i]);
  const mean = (from: number, to: number) => {
    let s = 0;
    for (let i = from; i < to; i++) s += run[i];
    return s / (to - from);
  };
  const cuts = [-1];
  for (let i = 1; i < run.length; i += 2) {
    // No space inside a barcode is three times as wide as the bars and spaces around it. The white around one is.
    const after = i + 1 + NEAR <= run.length ? mean(i + 1, i + 1 + NEAR) : Infinity;
    const before = i >= NEAR ? mean(i - NEAR, i) : Infinity;
    if (run[i] > 3 * Math.min(after, before)) cuts.push(i);
  }
  cuts.push(run.length % 2 ? run.length : run.length - 1);
  const out: number[][] = [];
  for (let c = 0; c + 1 < cuts.length; c++) {
    const s = run.slice(cuts[c] + 1, cuts[c + 1]);
    if (s.length >= 25 && s.length <= 700 && s.length % 2 === 1) out.push(s);
  }
  return out;
}

type Vote = { barcode: Barcode; count: number };

/** Kinds that check themselves need fewer lines to agree. A UPC-E has so little in it that it needs one more. */
const needed = (b: Barcode) => (UNCHECKED.has(b.kind) ? 4 : b.kind === 'upce' || b.kind === 'ean8' ? 3 : 2);

/** The barcode enough lines agree on, when nothing else comes close. */
function winner(votes: Vote[]): Barcode | null {
  const [first, second] = [...votes].sort((a, b) => b.count - a.count);
  return first && first.count >= needed(first.barcode) && first.count >= 3 * (second?.count ?? 0) ? first.barcode : null;
}

/** Reads every line at one angle into the votes. */
function readAngle(img: GrayImage, degrees: number, votes: Vote[]): void {
  const { width: w, height: h } = img;
  const a = (degrees * Math.PI) / 180;
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  // How far the picture reaches across these lines, measured from its middle.
  const reach = (Math.abs(dy) * w + Math.abs(dx) * h) / 2;
  /** Counts what one line reads. True when it read something that still needs more lines to back it up. */
  const readLine = (off: number): boolean => {
    const cx = w / 2 - dy * off;
    const cy = h / 2 + dx * off;
    // The part of the line inside the picture.
    let from = -Infinity;
    let to = Infinity;
    for (const [c, d, max] of [
      [cx, dx, w - 1],
      [cy, dy, h - 1],
    ]) {
      if (Math.abs(d) < 1e-9) {
        if (c < 0 || c > max) return false;
        continue;
      }
      const t = [-c / d, (max - c) / d].sort((x, y) => x - y);
      from = Math.max(from, t[0]);
      to = Math.min(to, t[1]);
    }
    const n = Math.floor(to - from);
    if (n < 60) return false;
    let more = false;
    for (const run of stretches(sample(img, cx + dx * from, cy + dy * from, dx, dy, n))) {
      const barcode = readWidths(run);
      if (!barcode) continue;
      const seen = votes.find((v) => sameBarcode(v.barcode, barcode));
      if (seen) seen.count++;
      else votes.push({ barcode, count: 1 });
      if ((seen?.count ?? 1) < PLENTY) more = true;
    }
    return more;
  };
  for (let l = 0; l < LINES; l++) {
    const off = ((l + 0.5) / LINES) * 2 * reach - reach;
    if (readLine(off)) BESIDE.forEach((b) => readLine(off + b));
  }
}

/** Finds a QR code in a photo, and nothing else. */
export function readQrPhoto(img: GrayImage): Barcode | null {
  for (const side of QR_SIDES) {
    const qr = readQr(shrink(img, side));
    if (qr) return qr;
  }
  return null;
}

/** The barcode or QR code in a picture, or null when there isn't one that can be read for certain. */
export function readBarcode(img: GrayImage): Barcode | null {
  const votes: Vote[] = [];
  for (const angle of FIRST_ANGLES) readAngle(img, angle, votes);
  const straight = winner(votes);
  if (straight) return straight;
  const qr = readQrPhoto(img);
  if (qr) return qr;
  for (const angle of TILTS) {
    readAngle(img, angle, votes);
    const found = winner(votes);
    if (found) return found;
  }
  return null;
}
