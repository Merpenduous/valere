// Counting days on the person's own calendar. Everything here goes by local
// dates, never by hours, so a clock change or a late-night workout never
// shifts a day.
import { mondayOf } from './plan';

/** Calendar days from one moment to another: 0 on the same date, 1 the next day. Negative when `to` is earlier. */
export function daysBetween(from: Date, to: Date): number {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((day(to) - day(from)) / 86_400_000);
}

/** 0 = Monday ... 6 = Sunday. */
export function weekdayOf(date: Date): number {
  return (date.getDay() + 6) % 7;
}

/** The date a weekday (0 = Monday) falls on in the week that holds `now`, at midnight. */
export function dateInWeek(dayOfWeek: number, now: Date): Date {
  const [y, m, d] = mondayOf(now).split('-').map(Number);
  return new Date(y, m - 1, d + dayOfWeek);
}

/** A saved ISO time as a date, or null when it can't be read. */
export function readTime(iso: string | null | undefined): Date | null {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}
