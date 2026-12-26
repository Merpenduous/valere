// Workout reminders, through the phone's own calendar.
//
// Valere has no way to raise an alert itself without a new app-store build,
// so a reminder is a repeating calendar event with an alert on it: one per
// training day, at the time the person picks. The calendar app does the
// reminding, it works with the app closed, and the person can see, move or
// delete the events like any others.
import './local-storage';
import { DAY_NAMES } from './plan';
import { roughMinutes } from './today';
import type { PlanDay, WeeklyPlan } from './types';

export type ReminderSettings = {
  /** Minutes after midnight that the workout starts, e.g. 18:00 is 1080. */
  startMinute: number;
  /** How long before the start the alert sounds. 0 is at the start. */
  leadMinutes: 0 | 15 | 30 | 60;
};

export const DEFAULT_REMINDERS: ReminderSettings = { startMinute: 18 * 60, leadMinutes: 30 };
export const LEAD_CHOICES: ReminderSettings['leadMinutes'][] = [0, 15, 30, 60];
/** Times offered as one-tap choices, as minutes after midnight. */
export const TIME_CHOICES = [6 * 60 + 30, 12 * 60, 17 * 60 + 30, 19 * 60];
const STEP = 15;

/** "6:30 am", "12:00 pm", "7:00 pm". */
export function timeLabel(minute: number): string {
  const m = ((Math.round(minute) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** Earlier or later by a quarter of an hour, wrapping round midnight. */
export function stepTime(minute: number, steps: number): number {
  return (((Math.round(minute / STEP) + steps) * STEP) % 1440 + 1440) % 1440;
}

export function leadLabel(lead: ReminderSettings['leadMinutes']): string {
  return lead === 0 ? 'At the start' : lead === 60 ? '1 hour before' : `${lead} min before`;
}

export type Reminder = {
  dayOfWeek: number;
  dayName: string;
  /** What the calendar event is called. */
  title: string;
  /** The line on the event: what the workout is and how long it takes. */
  note: string;
  startMinute: number;
  /** Length of the calendar event, in minutes. */
  lengthMinutes: number;
  /** When the alert sounds, e.g. "5:30 pm". */
  alertAt: string;
};

const lengthOf = (day: PlanDay) => (day.exercises.length ? Math.max(20, roughMinutes(day)) : 30);

/** One reminder for each day of the plan that has something on it, Monday first. */
export function remindersFor(plan: WeeklyPlan | null, settings: ReminderSettings): Reminder[] {
  if (!plan) return [];
  return plan.days
    .filter((d) => d.exercises.length > 0 || (d.cardio?.length ?? 0) > 0)
    .slice()
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek)
    .map((d) => {
      const length = lengthOf(d);
      const what = d.exercises.length ? `${d.exercises.length} exercises, about ${length} minutes.` : 'Cardio day.';
      return {
        dayOfWeek: d.dayOfWeek,
        dayName: DAY_NAMES[d.dayOfWeek],
        title: `Valere: ${d.title}`,
        note: `${what} Open Valere and tap Start. Short on time? The short version still counts.`,
        startMinute: settings.startMinute,
        lengthMinutes: length,
        alertAt: timeLabel(settings.startMinute - settings.leadMinutes),
      };
    });
}

/** "Mon, Wed and Fri at 6:00 pm, with an alert 30 min before." */
export function reminderSummary(plan: WeeklyPlan | null, settings: ReminderSettings): string {
  const list = remindersFor(plan, settings).map((r) => r.dayName.slice(0, 3));
  if (!list.length) return 'Your plan has no workout days yet.';
  const days = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  const alert = settings.leadMinutes === 0 ? 'with an alert at the start' : `with an alert ${leadLabel(settings.leadMinutes).toLowerCase()}`;
  return `${days} at ${timeLabel(settings.startMinute)}, ${alert}.`;
}

// ---------- The calendar file ----------

const ICS_DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const two = (n: number) => String(n).padStart(2, '0');
/** Local "floating" time, so 6 pm stays 6 pm wherever the phone is. */
const stamp = (d: Date) => `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}T${two(d.getHours())}${two(d.getMinutes())}00`;
const utcStamp = (d: Date) =>
  `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}T${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z`;
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Calendar files wrap long lines at 75 characters, continuing on a line that starts with a space. */
function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    out.push(rest.slice(0, 74));
    rest = ` ${rest.slice(74)}`;
  }
  out.push(rest);
  return out.join('\r\n');
}

/**
 * The calendar file: one event per training day, repeating every week, each
 * with an alert. Every event keeps the same id from one file to the next, so
 * adding the file again after changing the time moves the events in calendars
 * that honour ids, instead of doubling them.
 */
export function buildCalendarFile(plan: WeeklyPlan | null, settings: ReminderSettings, now: Date = new Date()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Valere//Workout reminders//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Valere workouts'];
  const today = (now.getDay() + 6) % 7; // Monday is 0, as in the plan.
  for (const r of remindersFor(plan, settings)) {
    // The first one is the next time that weekday comes round, today included.
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ((r.dayOfWeek - today + 7) % 7), Math.floor(r.startMinute / 60), r.startMinute % 60);
    const end = new Date(start.getTime() + r.lengthMinutes * 60000);
    lines.push(
      'BEGIN:VEVENT',
      `UID:valere-workout-${ICS_DAYS[r.dayOfWeek].toLowerCase()}@valere.app`,
      `DTSTAMP:${utcStamp(now)}`,
      `SEQUENCE:${Math.floor(now.getTime() / 60000)}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(end)}`,
      `RRULE:FREQ=WEEKLY;BYDAY=${ICS_DAYS[r.dayOfWeek]}`,
      `SUMMARY:${esc(r.title)}`,
      `DESCRIPTION:${esc(r.note)}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${esc(r.title)}`,
      `TRIGGER:-PT${settings.leadMinutes}M`,
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

// ---------- Kept on the phone ----------

const key = (userId: string) => `valere.reminders.${userId}`;

export function loadReminderSettings(userId: string): ReminderSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(key(userId)) ?? 'null') as Partial<ReminderSettings> | null;
    if (!raw) return DEFAULT_REMINDERS;
    const start = Number(raw.startMinute);
    const lead = LEAD_CHOICES.find((l) => l === raw.leadMinutes);
    return {
      startMinute: Number.isFinite(start) && start >= 0 && start < 1440 ? Math.round(start) : DEFAULT_REMINDERS.startMinute,
      leadMinutes: lead ?? DEFAULT_REMINDERS.leadMinutes,
    };
  } catch {
    return DEFAULT_REMINDERS;
  }
}

export function saveReminderSettings(userId: string, settings: ReminderSettings): void {
  try {
    localStorage.setItem(key(userId), JSON.stringify(settings));
  } catch {
    // Storage full or blocked: the choice just isn't remembered.
  }
}
