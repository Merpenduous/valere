import * as Linking from 'expo-linking';
import { useEffect, useRef, useSyncExternalStore } from 'react';

import { heldInvite, holdInvite, onHeldInvite, readInvite } from './invite';

/** The invite waiting for an account, if any. */
export function useHeldInvite(): string | null {
  return useSyncExternalStore(onHeldInvite, () => heldInvite(), () => null);
}

const hold = (url: string | null) => {
  const code = readInvite(url);
  if (code) holdInvite(code);
};

/**
 * Keeps an invite link opened while nobody is signed in, since the join screen
 * can't be reached yet. Signed in, the link opens that screen by itself.
 */
export function useHoldInviteLinks(ready: boolean, signedIn: boolean) {
  // The link the app was started with only counts for whoever was, or wasn't, signed in then.
  const started = useRef(false);
  useEffect(() => {
    if (!ready) return;
    const first = !started.current;
    started.current = true;
    if (signedIn) return;
    if (first) Linking.getInitialURL().then(hold, () => undefined);
    const sub = Linking.addEventListener('url', (e) => hold(e.url));
    return () => sub.remove();
  }, [ready, signedIn]);
}
