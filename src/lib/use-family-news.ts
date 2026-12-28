import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { hasNews, onSeen } from './family-seen';
import { familyStoreFor } from './family-store';
import type { Store } from './store';

const EVERY_MS = 5 * 60 * 1000;

/** True when someone in your family has posted since you last looked. Checked on opening, on coming back, and now and then. Quiet about errors. */
export function useFamilyNews(main: Store): boolean {
  const [news, setNews] = useState(false);

  const look = useCallback(async () => {
    const store = familyStoreFor(main);
    if (!store) return;
    try {
      const families = await store.list();
      setNews(hasNews(main.userId, await store.latest(families)));
      // Someone has gone, and any phone still in can change the family's key. The sooner one does, the sooner people can post.
      for (const f of families.filter((x) => x.rekey)) await store.unlock(f);
    } catch {
      // No signal: leave the dot as it was.
    }
  }, [main]);

  useEffect(() => {
    // Its own timer, so the first look never holds up the screen being drawn.
    const first = setTimeout(look, 0);
    const again = setInterval(look, EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') look();
    });
    const stop = onSeen(look);
    return () => {
      stop();
      clearTimeout(first);
      clearInterval(again);
      sub.remove();
    };
  }, [look]);

  return news;
}
