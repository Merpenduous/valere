// Pictures made to look like phone photos of keytags: tilted, blurred, grainy
// and unevenly lit. Their barcodes were drawn by a different program (zxing-cpp),
// so this doesn't only check Valere against itself. The numbers are made up.
import { describe, expect, it } from '@jest/globals';

import { drawsTheSame } from '../gym-barcode';
import { qrSquares, squaresToGray } from '../barcode-qr';
import { type GrayImage, readBarcode } from '../barcode-read';
import { base64Bytes, jpegToGray } from '../photo-pixels';
import { keytagPhoto, keytagValues } from '../testing/keytag-photos';

const values = keytagValues();
const photo = (kind: string) => jpegToGray(base64Bytes(keytagPhoto(kind)));

const picture = (width: number, height: number, at: (x: number, y: number) => number): GrayImage => {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = Math.max(0, Math.min(255, at(x, y)));
  return { width, height, data };
};

describe('reading a barcode in a photo', () => {
  for (const [kind, value] of Object.entries(values)) {
    it(`reads the ${kind} tag exactly, and Valentior can draw it`, () => {
      const found = readBarcode(photo(kind));
      expect(found).toMatchObject({ kind, value });
      expect(drawsTheSame(found!)).toBe(true);
    });
  }

  it('reads one with the photo turned on its side or upside down', () => {
    const p = photo('code128');
    const side = picture(p.height, p.width, (x, y) => p.data[(p.height - 1 - x) * p.width + y]);
    const over = picture(p.width, p.height, (x, y) => p.data[(p.height - 1 - y) * p.width + (p.width - 1 - x)]);
    expect(readBarcode(side)?.value).toBe(values.code128);
    expect(readBarcode(over)?.value).toBe(values.code128);
  });

  it('reads QR codes without the phone’s own text decoder, which knows fewer kinds of text than a browser’s', () => {
    const { TextDecoder: decoder, TextEncoder: encoder } = globalThis;
    Object.assign(globalThis, { TextDecoder: undefined, TextEncoder: undefined });
    try {
      expect(readBarcode(photo('qr'))).toEqual({ kind: 'qr', value: values.qr });
      for (const value of ['0004821', 'https://example.com/m?id=0004821&p=100%', 'José 000417', '会員 000417']) {
        expect(readBarcode(squaresToGray(qrSquares(value)!))).toEqual({ kind: 'qr', value });
      }
    } finally {
      Object.assign(globalThis, { TextDecoder: decoder, TextEncoder: encoder });
    }
  });

  it('finds nothing where there is no barcode', () => {
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    expect(readBarcode(picture(360, 270, () => 200))).toBeNull();
    expect(readBarcode(picture(360, 270, () => rand() * 255))).toBeNull();
    // Even stripes, like a vent or a stack of plates.
    expect(readBarcode(picture(360, 270, (x) => (Math.floor(x / 9) % 2 ? 230 : 30)))).toBeNull();
    // Rows of marks about the size of print.
    expect(readBarcode(picture(360, 270, (x, y) => (y % 24 < 14 && Math.sin(x * 0.9) + Math.sin(x * 0.37 + y) > 0.4 ? 40 : 235)))).toBeNull();
  });

  it('never gives part of a barcode that runs out of the photo', () => {
    for (const kind of ['code128', 'itf']) {
      const p = photo(kind);
      for (const share of [0.55, 0.7]) {
        const cut = picture(Math.floor(p.width * share), p.height, (x, y) => p.data[y * p.width + x]);
        // Nothing, or all of it when the cut missed the bars.
        expect([undefined, values[kind]]).toContain(readBarcode(cut)?.value);
      }
    }
  });
});
