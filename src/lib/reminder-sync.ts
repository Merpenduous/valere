// Keeps the reminders waiting on this phone in step with lib/reminders. One
// function does it all: take ours away, set the new list. It can run any
// number of times and always ends in the same place.
import { onStoreChange } from './changes';
import { loadSkipped } from './missed';
import { getPermission, makeChannels, type Notifications, notifications, REMINDER_CHANNEL } from './notifications';
import { loadReminderLog, loadReminders, type LoggedReminder, planReminders, saveReminderLog, settleLog } from './reminders';
import type { Store } from './store';
import type { Profile, WeeklyPlan, WorkoutSession } from './types';

type SyncStore = Pick<Store, 'userId' | 'getPlan' | 'listSessions' | 'getProfile'>;

/** Every reminder Valere sets has an id that starts like this, so nothing else is ever touched. */
export const ID_PREFIX = 'valere-reminder.';
const LOCAL_USER = 'local';

/** Whose reminders this phone keeps. Null while nobody is signed in, so a sync that was already under way can't set any. */
let current: SyncStore | null = null;
/** The phone's own calls go one after another. Reading the plan is not in the line, so signing out never waits for the network. */
let line: Promise<unknown> = Promise.resolve();
/** What was read last, so moving a time by a few taps doesn't read every workout again for each one. Gone as soon as anything is saved. */
let known: { store: SyncStore; plan: WeeklyPlan; sessions: WorkoutSession[]; profile: Profile | null } | null = null;
/** Counts the times `known` was thrown away, so a slow read that began before a save is not kept after it. */
let version = 0;
let running = false;
let again = false;

function readAgain(): void {
  known = null;
  version++;
}

async function read(store: SyncStore): Promise<typeof known> {
  if (known?.store === store) return known;
  const at = version;
  const [plan, sessions, profile] = await Promise.all([store.getPlan(), store.listSessions(), store.getProfile()]);
  // With no signal the plan can come back empty.
  if (!plan) return null;
  const found = { store, plan, sessions, profile };
  if (at === version) known = found;
  return found;
}

function inLine<T>(job: () => Promise<T>): Promise<T> {
  const next = line.then(job, job);
  line = next.catch(() => undefined);
  return next;
}

/**
 * Takes the waiting reminders off the phone, and out of the log of whoever
 * they were for. One that was called off never came, so it must not count as
 * ignored when that person is back.
 */
async function cancelOurs(n: Notifications, now: Date, keep: (id: string) => boolean = () => false): Promise<void> {
  const waiting = await n.getAllScheduledNotificationsAsync();
  const ours = waiting.map((r) => r.identifier).filter((id) => id.startsWith(ID_PREFIX) && !keep(id));
  await Promise.all(ours.map((id) => n.cancelScheduledNotificationAsync(id)));
  // An id is the prefix, the person and the date.
  for (const userId of new Set(ours.map((id) => id.slice(ID_PREFIX.length, id.lastIndexOf('.'))))) dropWaiting(userId, now);
}

/** Nothing is waiting for this person any more. The ones already shown stay counted. */
function dropWaiting(userId: string, now: Date): void {
  const log = loadReminderLog(userId);
  if (log.scheduled.length) saveReminderLog(userId, { ...settleLog(log, now), scheduled: [] });
}

/** Whether a tapped reminder was this person's. One can sit in the phone's list after someone else has signed in. */
export function isReminderFor(userId: string, id: string): boolean {
  return id.startsWith(`${ID_PREFIX}${userId}.`);
}

async function clearFor(n: Notifications, userId: string, now: Date): Promise<void> {
  await cancelOurs(n, now);
  dropWaiting(userId, now);
}

async function sync(store: SyncStore, clock: () => Date): Promise<void> {
  const n = notifications();
  if (!n) return;
  const { userId } = store;
  const mine = () => current === store;
  if (!loadReminders(userId).on || (await getPermission()) !== 'granted') {
    await inLine(async () => {
      if (mine()) await clearFor(n, userId, clock());
    });
    return;
  }
  const found = await read(store);
  // What is already set was right when it was set, so it stays.
  if (!found) return;
  const { plan, sessions, profile } = found;
  await inLine(async () => {
    // Read here, so a choice made while the plan was loading is the one that counts.
    const settings = loadReminders(userId);
    if (!mine()) return;
    await makeChannels(n);
    // Read here too: on a slow connection the plan can take a while, and a time that went by meanwhile can't be set.
    const now = clock();
    const log = settleLog(loadReminderLog(userId), now);
    const list = planReminders({ plan, sessions, answers: profile?.answers, skipped: loadSkipped(userId), settings, log, now });
    await cancelOurs(n, now);
    const set: LoggedReminder[] = [];
    try {
      for (const r of list) {
        if (!mine()) break;
        await n.scheduleNotificationAsync({
          identifier: `${ID_PREFIX}${userId}.${r.id}`,
          content: { title: r.title, body: r.body, sound: 'default', data: { kind: 'reminder', about: r.kind, day: r.dayId } },
          trigger: { type: n.SchedulableTriggerInputTypes.DATE, date: r.at, channelId: REMINDER_CHANNEL },
        });
        set.push({ at: r.at.toISOString(), date: r.date, kind: r.kind });
      }
    } finally {
      // Whatever did get set is written down, even when one of them failed.
      if (mine()) saveReminderLog(userId, { ...log, scheduled: set });
    }
  });
}

/**
 * Sets this phone's reminders afresh. Several calls close together become one
 * more run after the one under way. Never throws: a phone that can't do it
 * now gets another go the next time the app is opened.
 */
export async function syncReminders(now: () => Date = () => new Date()): Promise<void> {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      const store = current;
      if (store) await sync(store, now).catch(() => undefined);
    } while (again);
  } finally {
    running = false;
  }
}

/** The app came back to the front: something may have changed on another phone, so everything is read again. */
export function syncOnReturn(): void {
  readAgain();
  syncReminders();
}

/** Starts keeping this person's reminders, and keeps them right after every save. Returns the way to stop listening. */
export function followStore(store: SyncStore): () => void {
  current = store;
  syncOnReturn();
  return onStoreChange((kind) => {
    if (kind === 'data') syncOnReturn();
    else syncReminders();
  });
}

/** Signing out or deleting the account: nothing of theirs stays waiting on this phone. */
export async function stopReminders(userId: string): Promise<void> {
  current = null;
  readAgain();
  const n = notifications();
  if (!n) return;
  await inLine(async () => {
    await clearFor(n, userId, new Date());
    // The ones already shown are this person's too, a partner's name among them.
    await n.dismissAllNotificationsAsync();
  }).catch(() => undefined);
}

/**
 * The app opened with nobody signed in. Reminders left by an account whose
 * sign-in ended on its own are cleared. Someone using Valere without an
 * account passes through here at every start, so theirs stay.
 */
export async function clearSignedOut(): Promise<void> {
  current = null;
  readAgain();
  const n = notifications();
  if (!n) return;
  await inLine(() => cancelOurs(n, new Date(), (id) => isReminderFor(LOCAL_USER, id))).catch(() => undefined);
}

/** One notification right now, to see what it looks like. */
export async function sendTest(): Promise<void> {
  const n = notifications();
  if (!n) return;
  await makeChannels(n);
  await n.scheduleNotificationAsync({
    content: { title: 'This is a test', body: 'Your reminders will look like this.', sound: 'default', data: { kind: 'test' } },
    trigger: { channelId: REMINDER_CHANNEL },
  });
}
