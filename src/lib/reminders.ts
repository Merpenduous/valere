// Which reminders the phone should hold for the next two weeks, worked out
// from the plan, what was logged and what the person chose. Pure functions,
// plus reading and saving the choices on this device. Setting them on the
// phone is done in reminder-sync.
//
// The list is made as if nothing more is logged. Whenever something is (or the
// app is opened at all) it is made again from scratch, so a reminder for a
// workout already done never goes out, and a phone left alone goes quiet by
// itself after three.
import './local-storage';

import { storeChanged } from './changes';
import { COMEBACK_DAYS } from './coach';
import { daysBetween, readTime, weekdayOf } from './days';
import { missedDays, type SkippedDays } from './missed';
import { blackoutsOf, DAY_NAMES, isRunOnlyDay, mondayOf } from './plan';
import { dayParts, runsOf } from './run-plan';
import { dayDone } from './today';
import type { OnboardingAnswers, PlanDay, WeeklyPlan, WorkoutSession } from './types';

/** Times are minutes after midnight, on the person's own clock. */
export type ReminderSettings = {
  on: boolean;
  /** When reminders were last turned on, or back on after going quiet (ISO time). Only what came after it counts as ignored. */
  since: string | null;
  /** The time for every day. Null until they pick one. */
  time: number | null;
  /** False once they chose a time for each day. */
  sameTime: boolean;
  /** Their own time for a weekday, 0 = Monday. Used when `sameTime` is off. */
  own: Partial<Record<number, number>>;
  /** "If Monday falls through, I'll go Tuesday": the weekday missed, and the one to go instead. */
  backup: Partial<Record<number, number>>;
  /** Alert this phone when a partner sends a nudge. */
  nudges: boolean;
};

export type ReminderKind = 'main' | 'backup' | 'note';

export type Reminder = {
  /** One per date, so the same list always has the same ids. */
  id: string;
  at: Date;
  /** The local date it is for, as YYYY-MM-DD. */
  date: string;
  kind: ReminderKind;
  /** The plan day it is about, or null for the note after a break. */
  dayId: string | null;
  title: string;
  body: string;
};

export type LoggedReminder = { at: string; date: string; kind: ReminderKind };
/** What this phone was asked to show, so ignored reminders can be counted. */
export type ReminderLog = {
  /** Already shown, oldest first. */
  fired: LoggedReminder[];
  /** Waiting on the phone. */
  scheduled: LoggedReminder[];
  /** How many were ever shown. Keeps the wording moving along. */
  count: number;
};

/** 6 PM, until they pick a time. */
export const DEFAULT_TIME = 18 * 60;
/** How far ahead reminders are set. */
export const DAYS_AHEAD = 14;
/** After this many in a row with no workout that day, reminders stop. */
export const MAX_IGNORED = 3;
/** From 9 PM until 6 AM the phone stays quiet, unless they picked that time themselves. */
const QUIET_FROM = 21 * 60;
const QUIET_UNTIL = 6 * 60;
const NOTE_TIME = 9 * 60;
const KEPT = 12;
const MAX_NAME = 40;

export const NO_REMINDERS: ReminderSettings = { on: false, since: null, time: null, sameTime: true, own: {}, backup: {}, nudges: false };
export const NO_LOG: ReminderLog = { fired: [], scheduled: [], count: 0 };

type Input = {
  plan: WeeklyPlan;
  sessions: WorkoutSession[];
  answers?: Pick<OnboardingAnswers, 'blackoutDays'> | null;
  skipped?: SkippedDays | null;
  settings: ReminderSettings;
  log: ReminderLog;
  now: Date;
  /** For tests. The phone's own language and clock when left out. */
  locale?: string;
};

// ---------- Times and dates ----------

const pad = (n: number) => String(n).padStart(2, '0');

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The moment `minutes` after midnight on the date `days` after `from`, by the clock on the wall, so a clock change never moves it. */
function clockOn(from: Date, days: number, minutes: number): Date {
  return new Date(from.getFullYear(), from.getMonth(), from.getDate() + days, Math.floor(minutes / 60), minutes % 60);
}

/** "6 PM", "6:30 PM" or "18:00", the way the phone writes times. */
export function timeLabel(minutes: number, locale?: string): string {
  return clockOn(new Date(2026, 0, 5), 0, minutes)
    .toLocaleTimeString(locale ?? [], { hour: 'numeric', minute: '2-digit' })
    .replace(/[\u202f\u00a0]/g, ' ')
    .replace(/:00(?=\s?[ap])/i, '');
}

/** A time moved by some minutes, going round midnight. */
export function shiftTime(minutes: number, by: number): number {
  return (((minutes + by) % 1440) + 1440) % 1440;
}

/** The time shown and used for a weekday, and whether they chose it for that day. */
export function timeFor(settings: ReminderSettings, dayOfWeek: number): { minutes: number; picked: boolean } {
  const own = settings.sameTime ? undefined : settings.own[dayOfWeek];
  if (own !== undefined) return { minutes: own, picked: true };
  return { minutes: settings.time ?? DEFAULT_TIME, picked: settings.time !== null };
}

/** A time nobody picked never lands in the quiet hours: late ones come just before them, early ones just after. */
function outOfQuiet(minutes: number): number {
  return minutes >= QUIET_FROM ? QUIET_FROM - 15 : Math.max(minutes, QUIET_UNTIL);
}

/** A backup goes at the time of the day it stands in for. A time picked for Monday alone was not picked for Tuesday, so quiet hours still hold. */
function backupTime(settings: ReminderSettings, main: number): number {
  const { minutes, picked } = timeFor(settings, main);
  return picked && (settings.sameTime || settings.own[main] === undefined) ? minutes : outOfQuiet(minutes);
}

function mainTime(settings: ReminderSettings, dayOfWeek: number): number {
  const { minutes, picked } = timeFor(settings, dayOfWeek);
  return picked ? minutes : outOfQuiet(minutes);
}

/** The note after a break is for the morning, whatever time they train. */
function noteTime(settings: ReminderSettings): number {
  const { minutes } = timeFor(settings, 0);
  return minutes >= QUIET_UNTIL && minutes < 12 * 60 ? minutes : NOTE_TIME;
}

// ---------- What was ignored ----------

/** Moves the reminders whose time has come from waiting to shown. */
export function settleLog(log: ReminderLog, now: Date): ReminderLog {
  const due = log.scheduled.filter((r) => Date.parse(r.at) <= now.getTime());
  if (!due.length) return log;
  return {
    fired: [...log.fired, ...due].slice(-KEPT),
    scheduled: log.scheduled.filter((r) => !due.includes(r)),
    count: log.count + due.length,
  };
}

/** The dates a workout of any kind was finished, by when it was started. */
function trainedDates(sessions: WorkoutSession[]): Set<string> {
  return new Set(
    sessions.flatMap((s) => {
      const at = s.finishedAt ? readTime(s.startedAt) : null;
      return at ? [dateKey(at)] : [];
    }),
  );
}

/** Reminders in a row with nothing logged by the end of that day, newest back. Today's is still open until midnight. */
function ignoredInARow(settings: ReminderSettings, log: ReminderLog, sessions: WorkoutSession[], now: Date): { ignored: number; open: number } {
  const trained = trainedDates(sessions);
  const since = readTime(settings.since)?.getTime() ?? 0;
  const today = dateKey(now);
  let ignored = 0;
  let open = 0;
  for (const r of [...settleLog(log, now).fired].reverse()) {
    if (Date.parse(r.at) < since || trained.has(r.date)) break;
    if (r.date === today) open++;
    else ignored++;
  }
  return { ignored, open };
}

/** True once reminders went quiet by themselves. They stay that way until turned back on. */
export function remindersPaused(settings: ReminderSettings, log: ReminderLog, sessions: WorkoutSession[], now: Date): boolean {
  return settings.on && ignoredInARow(settings, log, sessions, now).ignored >= MAX_IGNORED;
}

// ---------- The words ----------

type Words = (name: string, time: string) => { title: string; body: string };

/** Taken in turn, so the same line never comes twice running. */
const WORKOUT_WORDS: Words[] = [
  (name, time) => ({ title: 'Workout day', body: `${name} is on for ${time}. Only 15 minutes? That counts too.` }),
  (name) => ({ title: 'Ready when you are', body: `${name} is up today. The short version counts just the same.` }),
  (name, time) => ({ title: 'Your time to train', body: `Your ${time} workout is ready: ${name}. A short one counts too.` }),
  (name) => ({ title: 'Today’s workout', body: `${name} is waiting in Valere. Pressed for time? 15 minutes counts.` }),
  (name) => ({ title: 'A good day for it', body: `Today is ${name}. Start with one set and see how it goes. Short ones count.` }),
];
// A short run doesn't tick the run off, so these don't say that it counts.
const RUN_WORDS: Words[] = [
  (name, time) => ({ title: 'Run day', body: `${name} is on for ${time}. Even a short one does you good.` }),
  (name) => ({ title: 'Ready when you are', body: `${name} is up today. Easy is fine, and so is short.` }),
  (name) => ({ title: 'A good day for it', body: `Today is for running: ${name}. Out the door is the hardest part, and a short one still helps.` }),
];
const BACKUP_WORDS: Words[] = [
  (name) => ({ title: 'Your backup day', body: `You kept today free for ${name}. Only 15 minutes? That counts too.` }),
  (name, time) => ({ title: 'Plan B is ready', body: `${name} is on for ${time} today. The short version counts just the same.` }),
];
const NOTE_WORDS = { title: 'A fresh week', body: 'Your plan is right where you left it. One short workout is a good way back in, whenever you’re ready.' };

function tidy(title: string, fallback: string): string {
  const name = title.replace(/\s+/g, ' ').trim();
  return name && name.length <= MAX_NAME ? name : fallback;
}

// ---------- The list ----------

/** The days someone could go instead of `main`: later the same week, with nothing planned on them and not blacked out. */
export function backupChoices(plan: Pick<WeeklyPlan, 'days'>, answers: Pick<OnboardingAnswers, 'blackoutDays'> | null | undefined, main: number): number[] {
  const taken = new Set([...plan.days.map((d) => d.dayOfWeek), ...blackoutsOf(answers)]);
  return [0, 1, 2, 3, 4, 5, 6].filter((d) => d > main && !taken.has(d));
}

/** What to remind about on the plan's own day, or null when there is nothing left to do on it. `date` is that day. */
function mainOn(date: Date, { plan, sessions, answers, skipped, now }: Input): { day: PlanDay; name: string; run: boolean } | null {
  const dow = weekdayOf(date);
  const day = plan.days.find((d) => d.dayOfWeek === dow);
  if (!day || blackoutsOf(answers).includes(dow)) return null;
  if (skipped?.week === mondayOf(date) && skipped.days.includes(day.id)) return null;
  if (dayDone(day, sessions, date, plan)) return null;
  const nextWeek = mondayOf(date) !== mondayOf(now);
  if (isRunOnlyDay(day)) {
    // Next week's runs are only settled when that week is opened: don't name this week's, and never expect a race twice.
    if (nextWeek && runsOf(plan).some((r) => r.kind === 'race')) return null;
    return { day, run: true, name: nextWeek ? 'Your run' : tidy(day.title, 'Your run') };
  }
  // The lifts are done already and the run is still to do.
  if (day.exercises.length && dayParts(day, sessions, date, plan).lifts) return { day, run: true, name: 'Your run' };
  return { day, run: false, name: tidy(day.title, 'Your workout') };
}

/** The lifting day that `date` is the backup for, when it was missed and is still open. The latest one, if there are two. */
function backupOn(date: Date, { plan, sessions, answers, skipped, settings }: Input): PlanDay | null {
  const dow = weekdayOf(date);
  if (blackoutsOf(answers).includes(dow) || plan.days.some((d) => d.dayOfWeek === dow)) return null;
  const skips = skipped?.week === mondayOf(date) ? skipped.days : [];
  return missedDays({ plan, sessions, answers, now: date }).filter((d) => settings.backup[d.dayOfWeek] === dow && !skips.includes(d.id)).pop() ?? null;
}

/**
 * The reminders for the next 14 days, soonest first, one a day at most.
 *
 * None on a day already trained, skipped or blacked out. A backup day only
 * when its main day was missed. No more than three without a workout. Ten days
 * after the last workout they stop, but for one note the Monday after.
 */
export function planReminders(input: Input): Reminder[] {
  const { plan, sessions, answers, skipped, settings, now, locale } = input;
  if (!settings.on || !plan.days.length) return [];
  const log = settleLog(input.log, now);
  const { ignored, open } = ignoredInARow(settings, log, sessions, now);
  const trained = trainedDates(sessions);
  const shown = new Set(log.fired.map((r) => r.date));
  // Time away counts from the last workout, or from turning reminders on when that came later.
  const starts = [readTime(settings.since) ?? now, ...sessions.flatMap((s) => (s.finishedAt ? (readTime(s.startedAt) ?? []) : []))].filter((d) => d <= now);
  const from = starts.length ? new Date(Math.max(...starts.map((d) => d.getTime()))) : now;

  const out: Reminder[] = [];
  const add = (r: Omit<Reminder, 'id' | 'date'>) => {
    const date = dateKey(r.at);
    out.push({ ...r, id: date, date });
  };

  for (let i = 0; i < DAYS_AHEAD && ignored + open + out.length < MAX_IGNORED; i++) {
    // Noon, so the date is never in doubt on a day the clocks change.
    const date = clockOn(now, i, 12 * 60);
    const key = dateKey(date);
    if (trained.has(key) || shown.has(key)) continue;
    const dow = weekdayOf(date);
    const turn = log.count + out.length;

    const away = daysBetween(from, date);
    if (away >= COMEBACK_DAYS) {
      const firstMonday = dow === 0 && away < COMEBACK_DAYS + 7;
      const at = clockOn(now, i, noteTime(settings));
      const skippedIt = skipped?.week === mondayOf(date) && plan.days.some((d) => d.dayOfWeek === dow && skipped.days.includes(d.id));
      if (firstMonday && at > now && !skippedIt && !blackoutsOf(answers).includes(dow)) add({ at, kind: 'note', dayId: null, ...NOTE_WORDS });
      continue;
    }

    const main = mainOn(date, input);
    if (main) {
      const minutes = mainTime(settings, dow);
      const at = clockOn(now, i, minutes);
      const words = main.run ? RUN_WORDS : WORKOUT_WORDS;
      if (at > now) add({ at, kind: 'main', dayId: main.day.id, ...words[turn % words.length](main.name, timeLabel(minutes, locale)) });
      continue;
    }
    const missed = backupOn(date, input);
    if (missed) {
      const minutes = backupTime(settings, missed.dayOfWeek);
      const at = clockOn(now, i, minutes);
      if (at > now) add({ at, kind: 'backup', dayId: missed.id, ...BACKUP_WORDS[turn % BACKUP_WORDS.length](tidy(missed.title, 'your workout'), timeLabel(minutes, locale)) });
    }
  }
  return out;
}

/** "Today at 6 PM", "Tomorrow at 6 PM", "Friday at 6 PM", and with the date once it is a week off. */
export function whenLabel(at: Date, now: Date, locale?: string): string {
  const days = daysBetween(now, at);
  const name = DAY_NAMES[weekdayOf(at)];
  const day = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days < 7 ? name : `${name}, ${at.toLocaleDateString(locale ?? [], { month: 'short', day: 'numeric' })},`;
  return `${day} at ${timeLabel(at.getHours() * 60 + at.getMinutes(), locale)}`;
}

// ---------- On this device ----------

/** What they chose. Starts "valere." so it is wiped with the rest when an account is deleted. */
export function remindersKey(userId: string): string {
  return `valere.reminders.${userId}`;
}
/** What this phone has shown and is waiting to show. */
export function reminderLogKey(userId: string): string {
  return `valere.reminderLog.${userId}`;
}

function readJson(key: string): Record<string, unknown> | null {
  try {
    const x: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

const isTime = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 1440;
const isDay = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 6;

/** A saved map from weekday to a number, without anything that doesn't fit. */
function byDay(x: unknown, ok: (v: unknown, day: number) => boolean): Partial<Record<number, number>> {
  const pairs = x && typeof x === 'object' ? Object.entries(x).map(([k, v]) => [Number(k), v] as const) : [];
  return Object.fromEntries(pairs.filter(([k, v]) => isDay(k) && ok(v, k)));
}

export function loadReminders(userId: string): ReminderSettings {
  const x = readJson(remindersKey(userId));
  if (!x) return NO_REMINDERS;
  return {
    on: x.on === true,
    since: typeof x.since === 'string' && readTime(x.since) ? x.since : null,
    time: isTime(x.time) ? x.time : null,
    sameTime: x.sameTime !== false,
    own: byDay(x.own, isTime),
    backup: byDay(x.backup, (v, main) => isDay(v) && v > main),
    nudges: x.nudges === true,
  };
}

/** Saves the choices and has the phone's reminders set again. False when this device can't keep them. */
export function saveReminders(userId: string, settings: ReminderSettings): boolean {
  const ok = writeJson(remindersKey(userId), settings);
  storeChanged('choices');
  return ok;
}

function loggedOnly(x: unknown): LoggedReminder[] {
  return (Array.isArray(x) ? x : []).flatMap((r: Partial<LoggedReminder> | null) =>
    r && typeof r.at === 'string' && readTime(r.at) && typeof r.date === 'string' && (r.kind === 'main' || r.kind === 'backup' || r.kind === 'note')
      ? [{ at: r.at, date: r.date, kind: r.kind }]
      : [],
  );
}

export function loadReminderLog(userId: string): ReminderLog {
  const x = readJson(reminderLogKey(userId));
  if (!x) return NO_LOG;
  return {
    fired: loggedOnly(x.fired),
    scheduled: loggedOnly(x.scheduled),
    count: Number.isInteger(x.count) && (x.count as number) >= 0 ? (x.count as number) : 0,
  };
}

export function saveReminderLog(userId: string, log: ReminderLog): void {
  // A phone that can't keep this can't count what was ignored either. It still never has more than three waiting.
  writeJson(reminderLogKey(userId), log);
}
