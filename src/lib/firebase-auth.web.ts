import type { FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';

/** In a browser, Firebase keeps the sign-in in IndexedDB by default. */
export function createAuth(app: FirebaseApp): Auth {
  return getAuth(app);
}
