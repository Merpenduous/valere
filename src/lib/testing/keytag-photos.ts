// The made-up keytag photos in __tests__/fixtures/keytags, for tests.
import { jest } from '@jest/globals';

// Only what is used here, so the app doesn't take on Node's types.
type Fs = { readFileSync(path: string): { toString(encoding: 'base64' | 'utf8'): string } };
declare const __dirname: string;

const file = (name: string) => jest.requireActual<Fs>('node:fs').readFileSync(`${__dirname}/../__tests__/fixtures/keytags/${name}`);

/** A tag's photo, by the kind of barcode on it. */
export const keytagPhoto = (kind: string): string => file(`${kind}.jpg`).toString('base64');
/** What each one holds, by kind. */
export const keytagValues = (): Record<string, string> => JSON.parse(file('values.json').toString('utf8'));

/** A made-up photo of a phone showing an invite QR code, tilted and with some glare. */
export const invitePhoto = (): Uint8Array => new Uint8Array(jest.requireActual<{ readFileSync(path: string): Uint8Array }>('node:fs').readFileSync(`${__dirname}/../__tests__/fixtures/invite.jpg`));
