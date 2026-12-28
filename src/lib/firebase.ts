import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getFirestore, initializeFirestore, type Firestore } from 'firebase/firestore';
import { getFunctions, type Functions } from 'firebase/functions';
import type { Auth } from 'firebase/auth';

import { createAuth } from './firebase-auth';

const config = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

/**
 * Null when the Firebase keys are not set. The app then runs in demo mode:
 * data stays on the device and sign-in and groups are unavailable.
 */
export type Backend = { app: FirebaseApp; auth: Auth; db: Firestore; functions: Functions };

function init(): Backend | null {
  if (!config.apiKey || !config.projectId || !config.appId) return null;
  const existing = getApps().length > 0;
  const app = existing ? getApp() : initializeApp(config);
  return {
    app,
    auth: createAuth(app, existing),
    // Optional fields (like a blank goal note) are left out instead of failing the write.
    db: existing ? getFirestore(app) : initializeFirestore(app, { ignoreUndefinedProperties: true }),
    functions: getFunctions(app, process.env.EXPO_PUBLIC_FIREBASE_FUNCTIONS_REGION ?? 'us-central1'),
  };
}

/** Where family pictures and videos are kept. They are sent and opened with the person's own sign-in, never through a public link. */
export const mediaBase = `https://firebasestorage.googleapis.com/v0/b/${config.storageBucket}/o`;

export const firebase = init();
export const backendConfigured = firebase !== null;
