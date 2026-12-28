import { router } from 'expo-router';

import type { Store } from './store';

/**
 * Opens the family after joining, starting or leaving one. Someone with a
 * workout plan lands on the Family tab. A relative who came only for this skips
 * the workout questions and gets the family space as their whole app.
 */
export async function enterFamily(store: Store): Promise<void> {
  // Not being able to ask is not the same as having no plan. "/" works out where to go once it can.
  const profile = await store.getProfile().catch(() => undefined);
  router.dismissAll();
  if (profile === undefined) router.replace('/');
  else if (profile?.answers) router.navigate('/family');
  else router.replace('/family/home');
}
