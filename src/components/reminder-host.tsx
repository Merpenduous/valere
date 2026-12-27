import { router, usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { notifications } from '@/lib/notifications';
import { refreshPushToken } from '@/lib/push-token';
import { clearSignedOut, followStore, isReminderFor, syncOnReturn } from '@/lib/reminder-sync';
import type { Store } from '@/lib/store';

const kindOf = (data: Record<string, unknown> | undefined) => data?.kind;

// With the app open, a reminder has nothing to add. A partner's nudge does.
notifications()?.setNotificationHandler({
  handleNotification: async (notification) => {
    const show = kindOf(notification.request.content.data) !== 'reminder';
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
  },
});

/**
 * Screens with something half done on them. A tapped notification never takes
 * anyone off one. A how-to and a question open over a workout, which is still
 * there underneath, so they count too.
 */
const BUSY = ['/workout', '/run', '/group-log', '/group/log', '/onboarding', '/runner', '/cardio', '/about-you', '/feedback/new', '/how-to', '/ask'];

/**
 * Keeps this phone's reminders right while the app is open, and opens the
 * right screen when a notification is tapped, also when the tap is what
 * started the app. Draws nothing.
 */
export function ReminderHost({ store }: { store: Store | null }) {
  const pathname = usePathname();
  const at = useRef(pathname);
  useEffect(() => {
    at.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (!store) {
      clearSignedOut();
      return;
    }
    const stop = followStore(store);
    if (store.social) refreshPushToken(store.userId);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncOnReturn();
    });
    return () => {
      stop();
      sub.remove();
    };
  }, [store]);

  const userId = store?.userId;
  useEffect(() => {
    const n = notifications();
    if (!n || userId === undefined) return;
    type Tap = NonNullable<ReturnType<typeof n.getLastNotificationResponse>>;
    const open = (tap: Tap) => {
      // Dealt with once: the same tap is not acted on again the next time this runs.
      n.clearLastNotificationResponse();
      const data = tap.notification.request.content.data;
      // Only what Valere itself sends is acted on, and never a link from inside it.
      if (kindOf(data) !== 'reminder' && kindOf(data) !== 'nudge') return;
      if (kindOf(data) === 'reminder' && !isReminderFor(userId, tap.notification.request.identifier)) return;
      if (BUSY.some((p) => at.current === p || at.current.startsWith(`${p}/`))) return;
      router.dismissTo('/');
      // The backup day's workout is another day's, so it is opened itself. Anything else leads Today already.
      if (data?.about === 'backup' && typeof data.day === 'string') router.push({ pathname: '/workout', params: { day: data.day } });
    };
    const last = n.getLastNotificationResponse();
    if (last) open(last);
    const sub = n.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [userId]);

  return null;
}
