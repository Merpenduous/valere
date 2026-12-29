// A workout put on a date by hand: "Are you working out tomorrow?" on a day
// with nothing planned. The weekly plan itself is not changed. Kept on the
// device only, like skipped days.
import './local-storage';

/** One workout of the plan, on one date (YYYY-MM-DD). */
export type ExtraDay = { date: string; dayId: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Where they are kept on the device, one list per person. Starts "valere." so it is wiped with the rest. */
export function extraDaysKey(userId: string): string {
  return `valere.extraDays.${userId}`;
}

/** The ones for `today` (YYYY-MM-DD) and later, or none when storage can't be read. */
export function loadExtraDays(userId: string, today: string): ExtraDay[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(extraDaysKey(userId)) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((e: Partial<ExtraDay> | null): e is ExtraDay => !!e && typeof e.date === 'string' && DATE.test(e.date) && typeof e.dayId === 'string')
      .filter((e) => e.date >= today)
      .map(({ date, dayId }) => ({ date, dayId }));
  } catch {
    return [];
  }
}

/** Puts a workout on a date, or takes it off with null. Returns what is on now, saved or not. */
export function setExtraDay(userId: string, date: string, dayId: string | null, current: ExtraDay[]): ExtraDay[] {
  const next = [...current.filter((e) => e.date !== date), ...(dayId ? [{ date, dayId }] : [])];
  try {
    localStorage.setItem(extraDaysKey(userId), JSON.stringify(next));
  } catch {
    // A device that can't save it asks again next time.
  }
  return next;
}

/** Workouts taken out of the plan come off any date they were put on by hand. */
export function dropExtraDays(userId: string, dayIds: string[], today: string): void {
  const all = loadExtraDays(userId, today);
  const left = all.filter((e) => !dayIds.includes(e.dayId));
  if (left.length === all.length) return;
  try {
    localStorage.setItem(extraDaysKey(userId), JSON.stringify(left));
  } catch {
    // One left behind points at nothing, and shows nothing.
  }
}
