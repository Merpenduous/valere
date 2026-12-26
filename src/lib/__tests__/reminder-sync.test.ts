import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { storeChanged } from '../changes';
import { skipDay } from '../missed';
import { clearSignedOut, followStore, isReminderFor, stopReminders, syncOnReturn, syncReminders } from '../reminder-sync';
import { loadReminderLog, NO_REMINDERS, type ReminderSettings, remindersPaused, saveReminders } from '../reminders';
import type { PlanDay, WeeklyPlan, WorkoutSession } from '../types';

jest.mock('../local-storage', () => ({}));

type Request = { identifier: string; content: { title: string; data: Record<string, unknown> }; trigger: { type: string; date: Date; channelId: string } };
// A phone that remembers what it was asked to show.
const mockPhone = {
  here: true,
  permission: 'granted',
  waiting: new Map<string, Request>(),
  failAt: 0,
  scheduled: 0,
  channels: 0,
  dismissed: 0,
  onSchedule: null as null | (() => void),
};
jest.mock('../notifications', () => ({
  REMINDER_CHANNEL: 'reminders',
  notifications: () =>
    mockPhone.here
      ? {
          SchedulableTriggerInputTypes: { DATE: 'date' },
          getAllScheduledNotificationsAsync: async () => [...mockPhone.waiting.values()],
          dismissAllNotificationsAsync: async () => void mockPhone.dismissed++,
          cancelScheduledNotificationAsync: async (id: string) => void mockPhone.waiting.delete(id),
          scheduleNotificationAsync: async (r: Request) => {
            mockPhone.scheduled++;
            if (mockPhone.scheduled === mockPhone.failAt) throw new Error('no');
            mockPhone.waiting.set(r.identifier, r);
            mockPhone.onSchedule?.();
            return r.identifier;
          },
        }
      : null,
  getPermission: async () => mockPhone.permission,
  makeChannels: async () => void mockPhone.channels++,
}));

const kept = new Map<string, string>();
let now = new Date(2026, 10, 23, 9);
const clock = () => now;
const day = (dow: number): PlanDay => ({ id: `day-${dow}`, dayOfWeek: dow, title: 'Full body A', exercises: [{ name: 'Goblet squat', sets: 3, reps: 10, startWeightLb: 20, cue: '' }] });
const plan: WeeklyPlan = { weekStart: '2026-10-05', startedOn: new Date(2026, 9, 5).toISOString(), rationale: '', source: 'rules', days: [day(0), day(2), day(4)] };
const settings = (extra: Partial<ReminderSettings> = {}): ReminderSettings => ({ ...NO_REMINDERS, on: true, since: new Date(2026, 10, 20).toISOString(), ...extra });

function person(userId = 'u') {
  const p = {
    userId,
    plan: plan as WeeklyPlan | null,
    sessions: [] as WorkoutSession[],
    getPlan: async () => p.plan,
    listSessions: async () => p.sessions,
    getProfile: async () => null,
  };
  return p;
}
const did = (when: Date, planDayId: string): WorkoutSession => ({ id: 's', userId: 'u', loggedBy: 'u', planDayId, title: 'W', startedAt: when.toISOString(), finishedAt: when.toISOString(), sets: [{ exercise: 'x', setIndex: 0, weightLb: 1, reps: 1 }] });
const settle = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};
const ids = () => [...mockPhone.waiting.keys()].sort();
let stop: (() => void) | null = null;
/** Follow someone without the first run using the real clock. */
async function follow(p: ReturnType<typeof person>) {
  stop?.();
  stop = followStore(p);
  await settle();
}

beforeEach(() => {
  kept.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  now = new Date(2026, 10, 23, 9);
  jest.useFakeTimers({ now, doNotFake: ['queueMicrotask', 'nextTick'] });
  Object.assign(mockPhone, { here: true, permission: 'granted', waiting: new Map(), failAt: 0, scheduled: 0, channels: 0, dismissed: 0, onSchedule: null });
});
afterEach(async () => {
  stop?.();
  stop = null;
  await stopReminders('nobody');
  jest.useRealTimers();
});

describe('syncReminders', () => {
  it('sets the list, and running it again changes nothing', async () => {
    saveReminders('u', settings());
    await follow(person());
    const first = ids();
    expect(first).toEqual(['valere-reminder.u.2026-11-23', 'valere-reminder.u.2026-11-25', 'valere-reminder.u.2026-11-27']);
    const [r] = mockPhone.waiting.values();
    expect(r.trigger).toEqual({ type: 'date', date: new Date(2026, 10, 23, 18), channelId: 'reminders' });
    expect(r.content.data).toEqual({ kind: 'reminder', about: 'main', day: 'day-0' });
    await syncReminders(clock);
    await syncReminders(clock);
    expect(ids()).toEqual(first);
    expect(loadReminderLog('u').scheduled).toHaveLength(3);
  });

  it('leaves everything that isn’t a Valere reminder alone', async () => {
    mockPhone.waiting.set('something-else', { identifier: 'something-else' } as Request);
    saveReminders('u', settings());
    await follow(person());
    saveReminders('u', settings({ on: false }));
    await settle();
    expect(ids()).toEqual(['something-else']);
  });

  it('runs again after a save, so today’s goes once the workout is logged', async () => {
    const p = person();
    saveReminders('u', settings());
    await follow(p);
    p.sessions = [did(now, 'day-0')];
    storeChanged();
    await settle();
    expect(ids()[0]).toBe('valere-reminder.u.2026-11-25');
  });

  it('runs again after a day is skipped', async () => {
    saveReminders('u', settings());
    await follow(person());
    skipDay('u', 'day-0', now, null);
    await settle();
    expect(ids()[0]).toBe('valere-reminder.u.2026-11-25');
  });

  it('does nothing at all where the phone can’t', async () => {
    mockPhone.here = false;
    saveReminders('u', settings());
    await follow(person());
    await expect(syncReminders(clock)).resolves.toBeUndefined();
    await expect(stopReminders('u')).resolves.toBeUndefined();
    await expect(clearSignedOut()).resolves.toBeUndefined();
    expect(mockPhone.scheduled).toBe(0);
  });

  it('takes the reminders away when the phone stops allowing them', async () => {
    saveReminders('u', settings());
    await follow(person());
    mockPhone.permission = 'denied';
    await syncReminders(clock);
    expect(ids()).toEqual([]);
    expect(loadReminderLog('u').scheduled).toEqual([]);
  });

  it('leaves what is set when the plan can’t be read', async () => {
    const p = person();
    saveReminders('u', settings());
    await follow(p);
    const before = ids();
    p.plan = null;
    syncOnReturn();
    await settle();
    p.getPlan = async () => {
      throw new Error('offline');
    };
    syncOnReturn();
    await settle();
    expect(ids()).toEqual(before);
  });

  it('writes down only the ones that were set when the phone refuses one, and is right again next time', async () => {
    mockPhone.failAt = 2;
    saveReminders('u', settings());
    await follow(person());
    expect(ids()).toHaveLength(1);
    expect(loadReminderLog('u').scheduled).toHaveLength(1);
    await syncReminders(clock);
    expect(ids()).toHaveLength(3);
  });

  it('counts the ones that came and went, and stops after three', async () => {
    saveReminders('u', settings());
    await follow(person());
    now = new Date(2026, 10, 28, 9);
    jest.setSystemTime(now);
    await syncReminders(clock);
    expect(ids()).toEqual([]);
    expect(loadReminderLog('u')).toMatchObject({ count: 3, scheduled: [] });
    // Turned back on: a new start.
    saveReminders('u', settings({ since: now.toISOString() }));
    await settle();
    expect(ids()).toHaveLength(3);
  });

  it('reads the plan and workouts again after a save or a return to the app, not for a new time', async () => {
    const p = person();
    let reads = 0;
    p.listSessions = async () => {
      reads++;
      return p.sessions;
    };
    saveReminders('u', settings());
    await follow(p);
    expect(reads).toBe(1);
    for (const time of [420, 480, 540]) {
      saveReminders('u', settings({ time }));
      await settle();
    }
    expect(reads).toBe(1);
    expect([...mockPhone.waiting.values()].every((r) => r.trigger.date.getHours() === 9)).toBe(true);
    storeChanged();
    await settle();
    syncOnReturn();
    await settle();
    expect(reads).toBe(3);
  });

  it('makes calls close together into one more run', async () => {
    saveReminders('u', settings());
    await follow(person());
    const channels = mockPhone.channels;
    const first = syncReminders(clock);
    for (let i = 0; i < 10; i++) storeChanged();
    await first;
    await settle();
    expect(mockPhone.channels - channels).toBe(2);
    expect(ids()).toHaveLength(3);
  });
});

describe('signing out', () => {
  it('leaves nothing waiting, and later saves set nothing', async () => {
    saveReminders('u', settings());
    await follow(person());
    await stopReminders('u');
    expect(ids()).toEqual([]);
    expect(loadReminderLog('u').scheduled).toEqual([]);
    // Nor does a shown one stay in the phone's list for the next person.
    expect(mockPhone.dismissed).toBe(1);
    storeChanged();
    await settle();
    expect(ids()).toEqual([]);
  });

  it('wins over a run that is already under way', async () => {
    saveReminders('u', settings());
    let release: (v: null) => void = () => undefined;
    const p = person();
    p.getProfile = () => new Promise((resolve) => (release = resolve));
    stop = followStore(p);
    await settle();
    await stopReminders('u');
    release(null);
    await settle();
    expect(ids()).toEqual([]);
    // And part-way through setting them.
    mockPhone.onSchedule = () => {
      mockPhone.onSchedule = null;
      stopReminders('u');
    };
    await follow(person());
    await settle();
    expect(ids()).toEqual([]);
  });

  it('gives the next person only their own', async () => {
    saveReminders('u', settings());
    await follow(person());
    saveReminders('v', settings({ time: 420 }));
    await follow(person('v'));
    expect(ids().every((id) => id.startsWith('valere-reminder.v.'))).toBe(true);
    expect(ids()).toHaveLength(3);
  });

  it('never counts a reminder that was called off as ignored', async () => {
    const back = new Date(2026, 11, 7, 9);
    // The sign-in ended on its own, and once more because someone else signed in on a phone used without an account.
    for (const [who, called] of [['u', () => clearSignedOut()], ['local', () => follow(person('v'))]] as const) {
      saveReminders(who, settings());
      await follow(person(who));
      expect(loadReminderLog(who).scheduled).toHaveLength(3);
      await called();
      expect(loadReminderLog(who).scheduled).toEqual([]);
      expect(remindersPaused(settings(), loadReminderLog(who), [], back)).toBe(false);
    }
  });

  it('knows whose a tapped reminder was', () => {
    expect(isReminderFor('u', 'valere-reminder.u.2026-11-23')).toBe(true);
    expect(isReminderFor('v', 'valere-reminder.u.2026-11-23')).toBe(false);
    expect(isReminderFor('u', 'valere-reminder.u2.2026-11-23')).toBe(false);
  });

  it('an app that opens signed out clears an account’s, and keeps those of someone with no account', async () => {
    saveReminders('u', settings());
    await follow(person());
    await clearSignedOut();
    expect(ids()).toEqual([]);
    saveReminders('local', settings());
    await follow(person('local'));
    await clearSignedOut();
    expect(ids()).toHaveLength(3);
  });
});
