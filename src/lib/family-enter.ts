import { router } from 'expo-router';

import type { Store } from './store';

/**
 * Opens the family after joining or starting one. Someone with a workout plan
 * lands on the Family tab. A relative who came only for this skips the workout
 * questions and gets the family space as their whole app.
 */
export async function enterFamily(store: Store): Promise<void> {
  const profile = await store.getProfile().catch(() => null);
  router.dismissAll();
  if (profile?.answers) router.navigate('/family');
  else router.replace('/family/home');
}
