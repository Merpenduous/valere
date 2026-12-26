// What each sharing switch means, in one place, so Partners, the join screen
// and the health screens all say the same thing. The rules that enforce it are
// in firestore.rules; the server side in functions/src/index.ts.
import { Alert } from 'react-native';

import type { Sharing, SharingKey } from './types';

export const SHARING_ORDER: SharingKey[] = ['progress', 'log', 'workouts', 'health'];

export const SHARING_INFO: Record<SharingKey, { title: string; short: string; detail: string; sensitive: boolean }> = {
  progress: {
    title: 'Weekly progress',
    short: 'Progress',
    detail: 'When you trained and how many workouts you’ve done this week. No sets or weights.',
    sensitive: false,
  },
  log: {
    title: 'Let them log for me',
    short: 'Log for',
    detail: 'Members can add workouts to your history from their phone when you train together. It doesn’t let them read your past sets.',
    sensitive: false,
  },
  workouts: {
    title: 'Full workouts and plan',
    short: 'Workouts',
    detail:
      'Your plan, every set, rep and weight, how your workouts felt, and your runs with any notes you write on them, plus your age, experience and sore spots so their phone suggests the right weights for you.',
    sensitive: true,
  },
  health: {
    title: 'Health data',
    short: 'Health',
    detail: 'Your sleep and body measurements, like weight and blood pressure.',
    sensitive: true,
  },
};

/** True if anything beyond the basics is being shared, so a consent tick is needed. */
export function needsConsent(s: Sharing): boolean {
  return SHARING_ORDER.some((k) => s[k] && SHARING_INFO[k].sensitive);
}

/** Asks before turning on a sensitive kind of sharing. Resolves true to go ahead. */
export function confirmSharing(key: SharingKey, groupName: string): Promise<boolean> {
  const info = SHARING_INFO[key];
  if (!info.sensitive) return Promise.resolve(true);
  return new Promise((resolve) => {
    Alert.alert(
      `Share your ${info.title.toLowerCase()} with ${groupName}?`,
      `Everyone in ${groupName} will be able to see: ${info.detail} You can turn this off at any time.`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Share', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
