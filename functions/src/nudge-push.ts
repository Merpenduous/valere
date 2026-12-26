// A partner's nudge, sent on to the other person's phone. What to send and
// when not to are worked out here, with the database and the network passed in,
// so it can be tested without either. index.ts plugs in the real ones.

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
/** Matches NUDGE_CHANNEL in the app's src/lib/notifications.ts. Android shows nothing for a channel the phone doesn't have. */
const CHANNEL = 'nudges';
/** A nudge that can't be delivered within six hours is not worth waking a phone for. It is still in the app. */
const TTL_SECONDS = 6 * 60 * 60;
const TIMEOUT_MS = 10_000;

/** What a phone saves about itself at users/{uid}/private/push. */
export type PushAddress = { token: string; offsetMin: number };

export type NudgePushDeps = {
  /** The group's members, or null when it is gone. */
  members(groupId: string): Promise<string[] | null>;
  address(uid: string): Promise<PushAddress | null>;
  displayName(uid: string): Promise<string>;
  /** Takes the one alert `from` may send `to` on `day`. False when it was taken already, even a moment ago. */
  claim(from: string, to: string, day: string): Promise<boolean>;
  /** Forgets this address, but not a newer one saved since. */
  forget(uid: string, token: string): Promise<void>;
  fetch: typeof fetch;
};

export type NudgeOutcome = 'sent' | 'bad-nudge' | 'not-members' | 'no-address' | 'already-today' | 'gone' | 'failed';

/** Reads the saved address, or null when it isn't one Expo made. */
export function readAddress(x: Record<string, unknown> | undefined): PushAddress | null {
  const token = x?.token;
  if (typeof token !== 'string' || token.length > 200 || !/^Expo(nent)?PushToken\[[^\]\s]+\]$/.test(token)) return null;
  const offset = x?.offsetMin;
  // Clocks run from 12 hours behind UTC to 14 ahead.
  return { token, offsetMin: typeof offset === 'number' && offset >= -720 && offset <= 840 ? offset : 0 };
}

/** Today's date where the phone is. */
export function dayAt(now: Date, offsetMin: number): string {
  return new Date(now.getTime() + offsetMin * 60_000).toISOString().slice(0, 10);
}

/** "Sam says it’s time to train", the same words the app uses. */
export function nudgeMessage(token: string, displayName: string) {
  const first = [...(displayName.trim().split(/\s+/)[0] ?? '')].slice(0, 30).join('') || 'Your partner';
  return {
    to: token,
    title: `${first} says it’s time to train`,
    body: 'Your workout is ready in Valere. A short one counts too.',
    sound: 'default',
    channelId: CHANNEL,
    ttl: TTL_SECONDS,
    data: { kind: 'nudge' },
  };
}

type Ticket = { status?: string; details?: { error?: string } };

/**
 * Sends one nudge on. Never throws: the nudge itself is already saved and
 * waiting in the app, so a failed alert is only ever a missing extra, and it
 * is not tried again.
 */
export async function pushNudge(groupId: string, nudge: { from?: unknown; to?: unknown } | undefined, deps: NudgePushDeps, now: Date): Promise<NudgeOutcome> {
  try {
    const { from, to } = nudge ?? {};
    if (typeof from !== 'string' || typeof to !== 'string' || !from || !to || from === to) return 'bad-nudge';
    // Checked again here: either one may have left since it was sent.
    const members = await deps.members(groupId);
    if (!members?.includes(from) || !members.includes(to)) return 'not-members';
    const address = await deps.address(to);
    if (!address) return 'no-address';
    const name = await deps.displayName(from).catch(() => '');
    // Last thing before sending, so nothing else can fail after today's one is used up.
    if (!(await deps.claim(from, to, dayAt(now, address.offsetMin)))) return 'already-today';

    const res = await deps.fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(nudgeMessage(address.token, name)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return 'failed';
    const { data } = (await res.json()) as { data?: Ticket | Ticket[] };
    const ticket = Array.isArray(data) ? data[0] : data;
    if (ticket?.status === 'ok') return 'sent';
    if (ticket?.details?.error === 'DeviceNotRegistered') {
      // Valere was removed from that phone, or its alerts were turned off.
      await deps.forget(to, address.token);
      return 'gone';
    }
    return 'failed';
  } catch {
    return 'failed';
  }
}
