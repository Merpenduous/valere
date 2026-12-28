// A pretend scale for tests: it builds the messages a real one sends. Every
// weight and resistance used with it is made up.
import type { OpenScale, ScaleLink } from '../scale-reader';

export function message(counter: number, length: number, part: number, type: number | null, body: number[], unitFlag = 0): number[] {
  const inside = [...(type === null ? [] : [type]), ...body];
  const d = [counter, length, part, ...inside, ...Array<number>(16 - inside.length).fill(0)];
  return [...d, (d.slice(3).reduce((a, b) => a + b, 0) & 0x1f) | unitFlag];
}

const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const u24 = (n: number) => [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const grams = (kg: number) => Math.round(kg * 1000);

export const hello = (unitFlag = 0x20) => message(7, 0x10, 0, 0xa1, [], unitFlag);
export const weight = (kg: number, steady = false) => message(1, 0x10, 0, 0xa2, [steady ? 4 : 1, 0, ...u24(grams(kg))]);

/** Trunk then four limbs, in ohms, at each of two frequencies. */
export type Limbs = [number[], number[]];
/** Adds up to 500 ohms hand to foot. */
export const LIMBS: Limbs = [
  [20, 250, 250, 230, 230],
  [20, 250, 250, 230, 230],
];

function halves(counter: number, length: number, type: number, head: number[], limbs: Limbs): [number[], number[]] {
  const list = limbs.flat().flatMap((o) => u16(Math.round(o * 10)));
  const room = 15 - head.length;
  return [message(counter, length, 0, type, [...head, ...list.slice(0, room)]), message(counter, length, 1, null, list.slice(room))];
}

export const result = (kg: number, limbs: Limbs = LIMBS) => halves(3, 0x1a, 0xa3, [0, ...u24(grams(kg)), 0], limbs);
export const shortResult = (kg: number, ohms = 0) => message(3, 0x10, 0, 0xa3, [0, ...u24(grams(kg)), 0, ...u16(ohms)]);
export const stored = (kg: number, atMs: number, limbs: Limbs = LIMBS) =>
  halves(4, 0x1e, 0xa4, [...u32(Math.floor(atMs / 1000)), 0, ...u24(grams(kg)), 0], limbs);

/** A clock that only moves when something waits on it. */
export class FakeClock {
  time: number;
  private due: { at: number; go: () => void }[] = [];
  constructor(start = Date.UTC(2026, 2, 2, 12)) {
    this.time = start;
  }
  now = () => this.time;
  sleep = (ms: number) => new Promise<void>((go) => this.due.push({ at: this.time + ms, go }));
  at(ms: number, go: () => void) {
    this.due.push({ at: this.time + ms, go });
  }
  /** Runs until `done` is true or the time is up, letting everything that is due happen in order. */
  async run(done: () => boolean, forMs = 300_000): Promise<void> {
    const end = this.time + forMs;
    for (;;) {
      for (let i = 0; i < 20; i++) await Promise.resolve();
      if (done()) return;
      this.due.sort((a, b) => a.at - b.at);
      const next = this.due.shift();
      if (!next || next.at > end) return;
      this.time = Math.max(this.time, next.at);
      next.go();
    }
  }
}

/** Bluetooth with one scale on it, which says each line of `says` so many milliseconds after it is connected to. */
export class FakeLink implements ScaleLink {
  available = true;
  ready: 'ready' | 'denied' | 'off' | 'unsupported' = 'ready';
  heardAfter: number | null = 1000;
  /** Milliseconds after connecting that the scale hangs up. */
  hangsUp: number | null = null;
  isScale = true;
  opensWith: Error | null = null;
  sent: number[][] = [];
  scanning = false;
  open_ = false;

  constructor(
    private clock: FakeClock,
    public says: [number, number[]][] = [],
  ) {}

  async prepare() {
    return this.ready;
  }
  async scan(onFound: (id: string) => void) {
    this.scanning = true;
    if (this.heardAfter !== null) this.clock.at(this.heardAfter, () => this.scanning && onFound('scale-1'));
    return async () => {
      this.scanning = false;
    };
  }
  async open(_id: string, onMessage: (d: number[]) => void, onGone: () => void): Promise<OpenScale | null> {
    if (this.opensWith) throw this.opensWith;
    if (!this.isScale) return null;
    this.open_ = true;
    for (const [ms, d] of this.says) this.clock.at(ms, () => this.open_ && onMessage(d));
    if (this.hangsUp !== null) this.clock.at(this.hangsUp, onGone);
    return {
      send: async (frames) => void this.sent.push(...frames),
      close: async () => {
        this.open_ = false;
      },
    };
  }
}
