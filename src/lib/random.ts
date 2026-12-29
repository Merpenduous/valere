// The encryption packages ask the system for random numbers the way browsers
// give them. Phones have a source as good, under another name. Import this
// before any of them.
import { getRandomValues } from 'expo-crypto';

type WithCrypto = { crypto?: { getRandomValues?: unknown } };
const g = globalThis as unknown as WithCrypto;
if (typeof g.crypto?.getRandomValues !== 'function') {
  const source = { getRandomValues };
  if (g.crypto) Object.assign(g.crypto, source);
  else Object.defineProperty(globalThis, 'crypto', { value: source, configurable: true, writable: true });
}

export function randomBytes(n: number): Uint8Array {
  return getRandomValues(new Uint8Array(n));
}
