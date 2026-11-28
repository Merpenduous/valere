import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';

import { LocalStore, SupabaseStore, type Store } from './store';
import { supabase } from './supabase';

type AuthState = {
  ready: boolean;
  session: Session | null;
  /** True when using the app on this device only, without an account. */
  demo: boolean;
  store: Store | null;
  signInWithApple(): Promise<void>;
  signInWithGoogle(): Promise<void>;
  continueWithoutAccount(): void;
  signOut(): Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export class SignInCancelled extends Error {}

const googleWebClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const googleIosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
export const googleConfigured = Boolean(googleWebClientId) && Platform.OS !== 'web';

let googleReady = false;
async function google() {
  // Imported lazily so the app still loads where the native module is missing (web, Expo Go).
  const mod = await import('@react-native-google-signin/google-signin');
  if (!googleReady) {
    mod.GoogleSignin.configure({
      webClientId: googleWebClientId,
      iosClientId: googleIosClientId,
      scopes: ['profile', 'email'],
    });
    googleReady = true;
  }
  return mod;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(!supabase);
  const [session, setSession] = useState<Session | null>(null);
  const [demo, setDemo] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const store = useMemo<Store | null>(() => {
    if (supabase && session) return new SupabaseStore(supabase, session.user.id);
    if (demo) return new LocalStore();
    return null;
  }, [session, demo]);

  const value: AuthState = {
    ready,
    session,
    demo,
    store,

    async signInWithApple() {
      if (!supabase) throw new Error('Sign-in is not set up yet. See SETUP.md.');
      // Apple gets the hashed nonce; Supabase checks the raw one against it.
      const rawNonce = Crypto.randomUUID();
      const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
      let credential: AppleAuthentication.AppleAuthenticationCredential;
      try {
        credential = await AppleAuthentication.signInAsync({
          requestedScopes: [
            AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
            AppleAuthentication.AppleAuthenticationScope.EMAIL,
          ],
          nonce: hashedNonce,
        });
      } catch (e) {
        if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') throw new SignInCancelled();
        throw e;
      }
      if (!credential.identityToken) throw new Error('Apple did not return an identity token.');
      const { data, error } = await supabase.auth.signInWithIdToken({
        provider: 'apple',
        token: credential.identityToken,
        nonce: rawNonce,
      });
      if (error) throw error;
      // Apple only shares the name on the very first sign-in, so save it now.
      const name = [credential.fullName?.givenName, credential.fullName?.familyName].filter(Boolean).join(' ');
      if (name && data.user) {
        await supabase.from('profiles').update({ display_name: name }).eq('id', data.user.id);
      }
    },

    async signInWithGoogle() {
      if (!supabase) throw new Error('Sign-in is not set up yet. See SETUP.md.');
      if (!googleConfigured) throw new Error('Google sign-in is not set up yet. See SETUP.md.');
      const { GoogleSignin, isSuccessResponse } = await google();
      await GoogleSignin.hasPlayServices();
      const res = await GoogleSignin.signIn();
      if (!isSuccessResponse(res)) throw new SignInCancelled();
      const token = res.data.idToken;
      if (!token) throw new Error('Google did not return an ID token. Check the web client ID.');
      const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token });
      if (error) throw error;
    },

    continueWithoutAccount() {
      setDemo(true);
    },

    async signOut() {
      setDemo(false);
      if (!supabase) return;
      if (googleConfigured) {
        try {
          const { GoogleSignin } = await google();
          await GoogleSignin.signOut();
        } catch {
          // Not signed in with Google; nothing to do.
        }
      }
      await supabase.auth.signOut();
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** The store for the signed-in (or demo) user. Only use inside signed-in screens. */
export function useStore(): Store {
  const { store } = useAuth();
  if (!store) throw new Error('No store: user is not signed in');
  return store;
}
