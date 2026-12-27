import { describe, expect, it } from '@jest/globals';

import { type Barcode, barWidths, code128Text, eanCheck, printedValue, readWidths } from '../barcode';
import { layoutBarcode } from '../barcode-layout';
import { type GrayImage, readBarcode } from '../barcode-read';

/** Code 128 symbols with the check symbol worked out. */
const c128 = (...codes: number[]): number[] => [...codes, codes.reduce((s, c, i) => s + c * Math.max(1, i), 0) % 103];
const letters = (s: string) => [...s].map((c) => c.charCodeAt(0) - 32);
const START_A = 103;
const START_B = 104;
const START_C = 105;

function code128(codes: number[]): Barcode {
  const value = code128Text(codes);
  if (value === null) throw new Error('not a Code 128');
  return { kind: 'code128', value, codes };
}

// Made-up numbers. Zeros at the front are the ones that get lost when a barcode is treated as a number.
const SAMPLES: Record<string, Barcode> = {
  'Code 128, pairs of digits': code128(c128(START_C, 0, 0, 12, 34, 56)),
  'Code 128, letters': code128(c128(START_B, ...letters('GYM-000417'))),
  'Code 128, digits written one at a time': code128(c128(START_B, ...letters('00012345'))),
  'Code 128, switching from pairs to letters': code128(c128(START_C, 0, 12, 34, 100, ...letters('7a'))),
  'Code 128, capitals set with a shifted letter': code128(c128(START_A, ...letters('AB'), 98, ...letters('c'), ...letters('D'))),
  'Code 128 with a hidden marker in front': code128(c128(START_C, 102, 0, 12, 34)),
  'Code 128, 30 digits': code128(c128(START_C, 0, ...Array.from({ length: 14 }, (_, i) => i * 7))),
  'Code 39': { kind: 'code39', value: '0004821' },
  'Code 39 with letters and marks': { kind: 'code39', value: 'FIT-07 $/+%.' },
  Codabar: { kind: 'codabar', value: 'A0012345678B' },
  'Codabar with marks': { kind: 'codabar', value: 'C12-$:/.+34D' },
  'Interleaved 2 of 5': { kind: 'itf', value: '0000123456' },
  'EAN-13': { kind: 'ean13', value: `400638133393${eanCheck('400638133393')}` },
  'EAN-8': { kind: 'ean8', value: `0123456${eanCheck('0123456')}` },
  'UPC-A': { kind: 'upca', value: `00123456789${eanCheck('00123456789')}` },
  'UPC-E': { kind: 'upce', value: '01234565' },
  // 1-234565 stands for 1-23456-00005.
  'UPC-E, the other number system': { kind: 'upce', value: `1234565${eanCheck('12345600005')}` },
};

/** The boxes as a screen would show them, one byte a dot. */
function onScreen(barcode: Barcode, space: { width: number; height: number }, dots: number): { img: GrayImage; sideways: boolean; exact: boolean } {
  const d = layoutBarcode(barcode, space, dots);
  if (!d) throw new Error('not drawn');
  const width = Math.round(d.width * dots);
  const height = Math.round(d.height * dots);
  const data = new Uint8Array(width * height).fill(255);
  let exact = true;
  for (const b of d.boxes) {
    const [x, y, w, h] = [b.left, b.top, b.width, b.height].map((v) => v * dots);
    if ([x, y, w, h].some((v) => Math.abs(v - Math.round(v)) > 1e-6)) exact = false;
    for (let j = Math.round(y); j < Math.round(y + h); j++) data.fill(0, j * width + Math.round(x), j * width + Math.round(x + w));
  }
  return { img: { width, height, data }, sideways: d.sideways, exact };
}

describe('drawing a barcode and reading it back', () => {
  for (const [name, barcode] of Object.entries(SAMPLES)) {
    it(`gives the very same one: ${name}`, () => {
      const run = barWidths(barcode)!;
      expect(readWidths(run)).toEqual(barcode);
      // Held upside down.
      expect(readWidths([...run].reverse())).toEqual(barcode);
    });

    it(`still reads when ink has spread and the lines are a little uneven: ${name}`, () => {
      const run = barWidths(barcode)!.map((w, i) => w * 5 + (i % 2 === 0 ? 1 : -1) + ((i * 7) % 5) * 0.15);
      expect(readWidths(run)).toEqual(barcode);
    });
  }

  it('keeps zeros at the front', () => {
    expect(SAMPLES['Code 128, pairs of digits'].value).toBe('0000123456');
    expect(readWidths(barWidths(SAMPLES['Code 39'])!)?.value).toBe('0004821');
    expect(readWidths(barWidths(SAMPLES['Interleaved 2 of 5'])!)?.value).toBe('0000123456');
    expect(readWidths(barWidths(SAMPLES['UPC-A'])!)?.value).toHaveLength(12);
  });

  it('keeps a marker that can’t be seen, so a scanner treats the copy like the tag', () => {
    const marked = SAMPLES['Code 128 with a hidden marker in front'];
    const plain = code128(c128(START_C, 0, 12, 34));
    expect(marked.value).toBe(plain.value);
    expect(barWidths(marked)).not.toEqual(barWidths(plain));
    expect(readWidths(barWidths(marked)!)?.codes).toEqual(marked.codes);
  });

  it('refuses a number whose check digit is wrong instead of drawing it', () => {
    expect(barWidths({ kind: 'ean13', value: '4006381333930' })).toBeNull();
    expect(barWidths({ kind: 'upca', value: '001234567890' })).toBeNull();
    expect(barWidths({ kind: 'code128', value: '1234', codes: [START_C, 12, 34, 5] })).toBeNull();
    expect(barWidths({ kind: 'code128', value: '1235', codes: c128(START_C, 12, 34) })).toBeNull();
    expect(barWidths({ kind: 'itf', value: '123' })).toBeNull();
    expect(barWidths({ kind: 'code39', value: 'lower' })).toBeNull();
  });

  it('shows the number the way it is printed on the tag', () => {
    expect(printedValue(SAMPLES.Codabar)).toBe('0012345678');
    expect(printedValue(SAMPLES['Code 128, letters'])).toBe('GYM-000417');
  });
});

describe('on the screen', () => {
  // The space left for the barcode on small, common and large phones, with their dots to a point.
  const PHONES = [
    [320, 260, 2],
    [390, 440, 3],
    [411.4, 470, 2.625],
  ] as const;
  const QR: Barcode[] = [
    { kind: 'qr', value: '000123456789' },
    { kind: 'qr', value: 'https://example.com/m/0004821?t=Ab9' },
    { kind: 'qr', value: 'José 000417' },
  ];

  for (const [width, height, dots] of PHONES) {
    it(`reads back the same from every dot, ${width} wide`, () => {
      for (const barcode of [...Object.values(SAMPLES), ...QR]) {
        const { img, exact } = onScreen(barcode, { width, height }, dots);
        expect(exact).toBe(true);
        expect(readBarcode(img)).toEqual(barcode);
      }
    });
  }

  it('leaves the clear space scanners need at both ends', () => {
    for (const barcode of Object.values(SAMPLES)) {
      const d = layoutBarcode(barcode, { width: 390, height: 440 }, 3)!;
      const narrow = Math.min(...d.boxes.map((b) => (d.sideways ? b.height : b.width)));
      const from = Math.min(...d.boxes.map((b) => (d.sideways ? b.top : b.left)));
      const to = Math.max(...d.boxes.map((b) => (d.sideways ? b.top + b.height : b.left + b.width)));
      expect(from).toBeGreaterThanOrEqual(narrow * 10 - 1e-6);
      expect((d.sideways ? d.height : d.width) - to).toBeGreaterThanOrEqual(narrow * 10 - 1e-6);
    }
  });

  it('turns a long barcode along the phone, where its lines can be wider', () => {
    const long: Barcode = { kind: 'code39', value: 'MEMBER-00012345678901' };
    const d = layoutBarcode(long, { width: 390, height: 480 }, 3)!;
    expect(d.sideways).toBe(true);
    expect(d.thin).toBe(false);
    expect(readBarcode(onScreen(long, { width: 390, height: 480 }, 3).img)).toEqual(long);
    expect(layoutBarcode(SAMPLES['Code 128, pairs of digits'], { width: 390, height: 480 }, 3)!.sideways).toBe(false);
  });

  it('says so when the screen is too small to draw the lines wide enough', () => {
    const long: Barcode = { kind: 'code39', value: 'MEMBER-000123456789' };
    expect(layoutBarcode(long, { width: 320, height: 260 }, 2)).toMatchObject({ thin: true });
    expect(layoutBarcode(SAMPLES['Code 39'], { width: 320, height: 260 }, 2)).toMatchObject({ thin: false });
  });
});
