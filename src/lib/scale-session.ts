// One connection to the scale, from its hello to the finished weigh-in. Kept
// apart from Bluetooth itself (scale-link.ts) so it is tested without either.
import type { ScaleBody } from './scale-body';
import { bodyOhms, introduce, isSecondHalf, readMessage } from './scale-protocol';

export type Reading = { kg: number; ohms?: number };
export type StoredReading = Reading & { at: number };

/** How long after the result to wait for a body reading that hasn't come, and once it has. */
const WAIT_FOR_BODY_MS = 25_000;
const WAIT_MORE_MS = 3_000;

export class ScaleSession {
  /** The weight on the way, for the screen. */
  live: { kg: number; steady: boolean } | null = null;
  /** Older weigh-ins the scale passed on. Anyone's in the house. */
  stored: StoredReading[] = [];
  /** At least one message made sense, so this is a scale Valere can read. */
  understood = false;

  private steadyKg: number | null = null;
  private result: Reading | null = null;
  private resultAt = 0;
  private greeted = false;
  private before: readonly number[] | null = null;
  private storedFirst: { kg: number; at: number } | null = null;

  constructor(
    private who: ScaleBody,
    private send: (frames: number[][]) => void,
    private now: () => number = Date.now,
  ) {}

  message(data: readonly number[]) {
    const ohms = bodyOhms(this.before, data);
    const second = isSecondHalf(this.before, data);
    this.before = data;
    if (second) {
      if (this.storedFirst) this.keepStored(ohms);
      else if (this.result && ohms !== null) this.result = { ...this.result, ohms };
      return;
    }
    const m = readMessage(data);
    if (!m) return;
    this.understood = true;
    this.keepStored(null);
    switch (m.kind) {
      case 'hello':
        if (!this.greeted) {
          this.greeted = true;
          this.send(introduce(m, this.who, this.now()));
        }
        return;
      case 'weight':
        // Stepping back on after the result is someone starting over, not a change to it.
        if (this.result) return;
        this.live = { kg: m.kg, steady: m.steady };
        if (m.steady) this.steadyKg = m.kg;
        return;
      case 'result':
        if (!this.result) this.resultAt = this.now();
        this.result = { ...this.result, kg: m.kg, ...(m.ohms ? { ohms: m.ohms } : {}) };
        this.live = { kg: m.kg, steady: true };
        return;
      case 'stored':
        this.storedFirst = { kg: m.kg, at: m.at };
    }
  }

  private keepStored(ohms: number | null) {
    if (this.storedFirst) this.stored.push({ ...this.storedFirst, ...(ohms !== null ? { ohms } : {}) });
    this.storedFirst = null;
  }

  /** The weight is final and only the body reading is still to come. */
  get waitingForBody(): boolean {
    return (this.result !== null || this.steadyKg !== null) && this.result?.ohms === undefined;
  }

  /** Everything is in, or has had long enough to come. */
  get complete(): boolean {
    if (!this.result) return false;
    return this.now() - this.resultAt > (this.result.ohms === undefined ? WAIT_FOR_BODY_MS : WAIT_MORE_MS);
  }

  /** The weigh-in, or the steady weight if the scale went quiet before finishing. Null when nobody stood still on it. */
  finish(): Reading | null {
    this.keepStored(null);
    return this.result ?? (this.steadyKg !== null ? { kg: this.steadyKg } : null);
  }
}
