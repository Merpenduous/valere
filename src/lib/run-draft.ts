// A run in progress on the timer, kept on the device so a reload, a phone call
// or the app being closed mid-run doesn't lose it. Never uploaded. Cleared
// when the run is saved or discarded, and wiped with everything else Valere
// keeps on the phone when an account is deleted (the key starts "valere.").
import './local-storage';

import { cleanPlanRun, isRunMachine } from './run';
import { cleanGpsDraft, type GpsDraft } from './run-gps';
import { RUN_MAX_SEC, type RunClock } from './run-timer';
import type { CardioMachine, PlanRun } from './types';

export type RunDraft = {
  /** 2 when the run is being measured with GPS. */
  v: 1 | 2;
  /** The plan day the run belongs to. */
  planDayId: string;
  run: PlanRun;
  clock: RunClock;
  /** Outside or on the treadmill. */
  machine: Extract<CardioMachine, 'outdoor' | 'treadmill'>;
  /** The strength workout saved just before the run, when the run is added to it. */
  baseSessionId: string | null;
  savedAt: string;
  /**
   * A run measured with GPS: the totals so far (metres, moving time, mile
   * splits, gaps). Numbers only. Where the runner is or has been is never
   * written here, so after the app is closed the stretch run meanwhile cannot
   * be worked out and is not guessed.
   */
  gps?: GpsDraft;
};

/** Drafts older than this are dropped: nobody resumes yesterday's run. */
export const RUN_DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;
/** A little slack for a phone clock that was corrected after the draft was written. */
const CLOCK_SLACK_MS = 5 * 60 * 1000;
const MAX_ID = 200;
const MAX_SKIPS = 1000;

/** One draft per person being logged for, per device user. */
export function runDraftKey(userId: string, loggedBy: string): string {
  return `valere.runDraft.${loggedBy}.${userId}`;
}

type Raw = Record<string, unknown>;

function record(raw: unknown): Raw | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Raw) : null;
}

function isMs(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

function cleanClock(raw: unknown, now: number): RunClock | null {
  const x = record(raw);
  if (!x) return null;
  const { startedAt, pausedAt, pausedTotalMs, skippedMs, skips } = x;
  if (!isMs(startedAt) || startedAt <= 0 || startedAt > now + CLOCK_SLACK_MS) return null;
  if (pausedAt !== null && !(isMs(pausedAt) && pausedAt >= startedAt && pausedAt <= now + CLOCK_SLACK_MS)) return null;
  if (!isMs(pausedTotalMs) || pausedTotalMs > RUN_DRAFT_MAX_AGE_MS) return null;
  if (!isMs(skippedMs) || skippedMs > RUN_MAX_SEC * 1000) return null;
  if (typeof skips !== 'number' || !Number.isInteger(skips) || skips < 0 || skips > MAX_SKIPS) return null;
  return { startedAt, pausedAt: pausedAt as number | null, pausedTotalMs, skippedMs, skips };
}

/**
 * A draft read from the phone, rebuilt field by field, or null when any part
 * of it is missing, wrong or too old. Nothing that isn't named here survives.
 */
export function cleanRunDraft(raw: unknown, now: number = Date.now()): RunDraft | null {
  const x = record(raw);
  if (!x || (x.v !== 1 && x.v !== 2)) return null;
  if (typeof x.planDayId !== 'string' || !x.planDayId || x.planDayId.length > MAX_ID) return null;
  if (typeof x.savedAt !== 'string') return null;
  const saved = Date.parse(x.savedAt);
  if (!Number.isFinite(saved) || now - saved > RUN_DRAFT_MAX_AGE_MS || saved > now + CLOCK_SLACK_MS) return null;
  const run = cleanPlanRun(x.run);
  const clock = cleanClock(x.clock, now);
  if (!run || !clock || !isRunMachine(x.machine)) return null;
  // The run can't have started longer ago than a draft is kept.
  if (now - clock.startedAt > RUN_DRAFT_MAX_AGE_MS) return null;
  const base = x.baseSessionId;
  // GPS totals that do not check out are dropped; the timer part of the draft is still good.
  const gps = x.v === 2 ? cleanGpsDraft(x.gps) : null;
  return {
    v: gps ? 2 : 1,
    planDayId: x.planDayId,
    run,
    clock,
    machine: x.machine,
    baseSessionId: typeof base === 'string' && base && base.length <= MAX_ID ? base : null,
    savedAt: new Date(saved).toISOString(),
    ...(gps ? { gps } : {}),
  };
}

function readRaw(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** The run in progress for this plan day, if there is one worth resuming. */
export function loadRunDraft(userId: string, loggedBy: string, planDayId: string, now: number = Date.now()): RunDraft | null {
  const d = cleanRunDraft(readRaw(runDraftKey(userId, loggedBy)), now);
  return d && d.planDayId === planDayId ? d : null;
}

export function saveRunDraft(userId: string, loggedBy: string, draft: RunDraft): void {
  try {
    localStorage.setItem(runDraftKey(userId, loggedBy), JSON.stringify(draft));
  } catch {
    // Storage full or unavailable: the run still works, it just won't resume.
  }
}

export function clearRunDraft(userId: string, loggedBy: string): void {
  try {
    localStorage.removeItem(runDraftKey(userId, loggedBy));
  } catch {
    // ignore
  }
}

/** The plan day id of a resumable run, if any (for "Resume run" labels). */
export function runDraftDayId(userId: string, loggedBy: string, now: number = Date.now()): string | null {
  return cleanRunDraft(readRaw(runDraftKey(userId, loggedBy)), now)?.planDayId ?? null;
}

// ---------- GPS on or off ----------

/**
 * Whether this person last chose to measure runs with GPS on this phone. A
 * choice, not a permission: the phone is still asked. Kept per person, like
 * the draft: one person turning GPS on does not turn it on for the next
 * person to sign in on the same phone.
 */
export function runGpsKey(userId: string): string {
  return `valere.runGps.${userId}`;
}

export function loadRunGpsChoice(userId: string): boolean {
  try {
    return !!userId && localStorage.getItem(runGpsKey(userId)) === '1';
  } catch {
    return false;
  }
}

export function saveRunGpsChoice(userId: string, on: boolean): void {
  if (!userId) return;
  try {
    localStorage.setItem(runGpsKey(userId), on ? '1' : '0');
  } catch {
    // Not remembered: they are asked again next time.
  }
}
