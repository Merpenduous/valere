import { getScreenEvents, hasScreenEventAccess, screenEventsSupported } from '../../modules/screen-events';
import { type SleepSuggestion, suggestSleep, windowEnd, windowStart } from './sleep';

/**
 * What the phone makes of `nights` (newest first), from when its screen went
 * off and was unlocked. Empty where a phone can't tell or isn't allowed to. The
 * events are read here and go nowhere.
 */
export async function guessNights(nights: string[], now: number = Date.now()): Promise<SleepSuggestion[]> {
  if (!nights.length || !screenEventsSupported() || !hasScreenEventAccess()) return [];
  const from = windowStart(nights[nights.length - 1]) - 2 * 3600_000;
  const events = await getScreenEvents(from, now);
  return nights
    .map((n) => suggestSleep(n, events.filter((e) => e.time <= windowEnd(n))))
    .filter((s): s is SleepSuggestion => s !== null);
}
