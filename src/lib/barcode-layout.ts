// How big a barcode is drawn. A scanner needs every bar to be a whole number of
// the screen's own dots, or some come out a dot fatter than others, and it needs
// clear white at both ends.
import { type Barcode, barWidths } from './barcode';
import { qrSquares } from './barcode-qr';

export type Box = { left: number; top: number; width: number; height: number };
export type Drawing = {
  /** The whole picture in points, white around it included. */
  width: number;
  height: number;
  /** Dark boxes, in points from its top left corner. */
  boxes: Box[];
  /** Drawn along the length of the phone, for a barcode too long to fit across it. */
  sideways: boolean;
  /** Its thinnest lines are thinner than a scanner may manage, because it is long and the screen is small. */
  thin: boolean;
};

/** Clear space at each end, in modules: ten for lines, four for a QR code, as their standards ask. */
const QUIET_LINES = 10;
const QUIET_QR = 4;
/** Under this many points to the thinnest line, about a quarter of a millimeter, it is worth turning a barcode along the phone. */
const COMFORTABLE = 1.5;
/** Under this many, about a fifth of a millimeter, it may not scan at all. */
const THIN = 1.2;
/** Kinds drawn with narrow and wide lines only. The wide ones may be anything from about twice to three times the narrow. */
const TWO_WIDTHS: ReadonlySet<string> = new Set(['code39', 'codabar', 'itf']);
const LEAST_WIDE = 2.25;
const MAX_BAR_HEIGHT = 230;

type Fit = { narrow: number; wide: number | null; total: number };

/**
 * The biggest size, in whole dots, that fits this length. A barcode with only
 * two widths of line can give up a little of its wide lines to make the narrow
 * ones wider, and those are the hard ones to read.
 */
function fit(run: number[], length: number, twoWidths: boolean): Fit | null {
  const modules = run.reduce((a, b) => a + b, 0);
  const plain = Math.floor(length / (modules + QUIET_LINES * 2));
  if (!twoWidths) return plain < 1 ? null : { narrow: plain, wide: null, total: modules * plain };
  const wides = run.filter((w) => w > 1).length;
  const narrows = run.length - wides + QUIET_LINES * 2;
  for (let n = Math.floor(length / (narrows + wides * LEAST_WIDE)); n >= 1; n--) {
    const wide = Math.min(n * 3, Math.floor((length - n * narrows) / wides));
    if (wide >= n * LEAST_WIDE) return { narrow: n, wide, total: n * (run.length - wides) + wide * wides };
  }
  return null;
}

/**
 * Lays a barcode out for a space this wide and tall, in points, on a screen
 * with this many dots to a point. Null when it can't be drawn at all.
 */
export function layoutBarcode(barcode: Barcode, space: { width: number; height: number }, dots: number): Drawing | null {
  const across = Math.floor(space.width * dots);
  const down = Math.floor(space.height * dots);

  if (barcode.kind === 'qr') {
    const squares = qrSquares(barcode.value);
    if (!squares) return null;
    const n = squares.length + QUIET_QR * 2;
    const m = Math.floor(Math.min(across, down) / n);
    if (m < 1) return null;
    const margin = Math.floor((across - n * m) / 2) + QUIET_QR * m;
    const boxes: Box[] = [];
    squares.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        if (!row[x]) continue;
        const from = x;
        while (row[x + 1]) x++;
        boxes.push({ left: (margin + from * m) / dots, top: ((y + QUIET_QR) * m) / dots, width: ((x - from + 1) * m) / dots, height: m / dots });
      }
    });
    return { width: across / dots, height: (n * m) / dots, boxes, sideways: false, thin: m / dots < THIN };
  }

  const run = barWidths(barcode);
  if (!run) return null;
  const two = TWO_WIDTHS.has(barcode.kind);
  const upright = fit(run, across, two);
  const long = fit(run, down, two);
  const sideways = (upright?.narrow ?? 0) / dots < COMFORTABLE && (long?.narrow ?? 0) > (upright?.narrow ?? 0);
  const size = sideways ? long : upright;
  if (!size) return null;

  const deepest = Math.min(MAX_BAR_HEIGHT, space.width * 0.55);
  const [length, depth] = sideways ? [down, Math.min(across, Math.round(MAX_BAR_HEIGHT * dots))] : [across, Math.min(down, Math.round(deepest * dots))];
  const side = sideways ? Math.floor((across - depth) / 2) : 0;
  let at = Math.floor((length - size.total) / 2);
  const boxes: Box[] = [];
  run.forEach((w, i) => {
    const thick = w > 1 && size.wide !== null ? size.wide : w * size.narrow;
    if (i % 2 === 0) {
      boxes.push(
        sideways
          ? { left: side / dots, top: at / dots, width: depth / dots, height: thick / dots }
          : { left: at / dots, top: 0, width: thick / dots, height: depth / dots },
      );
    }
    at += thick;
  });
  return { width: across / dots, height: (sideways ? length : depth) / dots, boxes, sideways, thin: size.narrow / dots < THIN };
}
