// Finds the scale, listens to one weigh-in and lets go of the scale again.
// Bluetooth comes in as a ScaleLink, so this is tested with a pretend one.
import type { ScaleBody } from './scale-body';
import { type Reading, ScaleSession, type StoredReading } from './scale-session';

export type LinkReady = 'ready' | 'denied' | 'off' | 'unsupported';

export type OpenScale = { send(frames: number[][]): Promise<void>; close(): Promise<void> };

export interface ScaleLink {
  /** False on the web and in an app built before Valere could read a scale. */
  available: boolean;
  /** Asks for permission if needed, and checks Bluetooth is on. */
  prepare(): Promise<LinkReady>;
  /** Calls back with the id of each scale heard. Resolves to a way to stop. */
  scan(onFound: (id: string) => void): Promise<() => Promise<void>>;
  /** Connects and starts listening, or throws if that takes too long. Null when it isn't a scale after all. */
  open(id: string, onMessage: (data: number[]) => void, onGone: () => void): Promise<OpenScale | null>;
}

export type ReaderState =
  | { step: 'starting' }
  | { step: 'denied' | 'off' | 'unsupported' }
  | { step: 'looking' }
  /** Nothing heard for a while. */
  | { step: 'silent' }
  | { step: 'connecting' }
  | { step: 'weighing'; kg: number | null; steady: boolean; waitingForBody: boolean }
  /** `reading` is null when the scale had only older weigh-ins to pass on. */
  | { step: 'done'; reading: Reading | null; at: number; stored: StoredReading[] }
  | { step: 'failed'; why: 'dropped' | 'not-understood' };

/** A scale wakes for under a minute, so this is several tries' worth of stepping on. */
const LOOK_FOR_MS = 120_000;
const QUIET_FOR_MS = 60_000;
const TICK_MS = 500;

export class ScaleReader {
  private stopped = false;
  private hurry = false;

  constructor(
    private link: ScaleLink,
    private who: ScaleBody,
    private onState: (s: ReaderState) => void,
    private now: () => number = Date.now,
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** Lets go of the scale. Nothing more is reported. */
  stop() {
    this.stopped = true;
  }

  /** Keep the weight as it is instead of waiting for the body reading. */
  finishNow() {
    this.hurry = true;
  }

  private tell(s: ReaderState) {
    if (!this.stopped) this.onState(s);
  }

  async run(): Promise<void> {
    try {
      this.tell({ step: 'starting' });
      const ready = await this.link.prepare();
      if (this.stopped) return;
      if (ready !== 'ready') return this.tell({ step: ready });
      const id = await this.find();
      if (this.stopped) return;
      if (!id) return this.tell({ step: 'silent' });
      this.tell({ step: 'connecting' });
      await this.listen(id);
    } catch {
      // Scales go to sleep quickly, so a lost connection is ordinary. The screen says to step on again.
      this.tell({ step: 'failed', why: 'dropped' });
    }
  }

  private async find(): Promise<string | null> {
    this.tell({ step: 'looking' });
    let id: string | null = null;
    const stopScan = await this.link.scan((found) => {
      id ??= found;
    });
    try {
      const until = this.now() + LOOK_FOR_MS;
      while (!id && !this.stopped && this.now() < until) await this.sleep(TICK_MS / 5);
      return id;
    } finally {
      // Phones connect more reliably once they stop looking.
      await stopScan();
    }
  }

  private async listen(id: string): Promise<void> {
    let gone = false;
    let heardAt = this.now();
    // Its hello can arrive before connecting has finished, so what to say back waits for the way to say it.
    const toSend: number[][] = [];
    const session = new ScaleSession(this.who, (frames) => toSend.push(...frames), this.now);
    const show = () =>
      this.tell({ step: 'weighing', kg: session.live?.kg ?? null, steady: session.live?.steady ?? false, waitingForBody: session.waitingForBody });

    const scale = await this.link.open(
      id,
      (data) => {
        heardAt = this.now();
        session.message(data);
        show();
      },
      () => {
        gone = true;
      },
    );
    if (!scale) return this.tell({ step: 'failed', why: 'not-understood' });

    try {
      show();
      while (!this.stopped && !gone && !session.complete && this.now() - heardAt < QUIET_FOR_MS) {
        if (this.hurry && session.waitingForBody) break;
        if (toSend.length) {
          // The weight still comes if the scale won't listen.
          await scale.send(toSend.splice(0)).catch(() => undefined);
        }
        await this.sleep(TICK_MS / 5);
      }
    } finally {
      await scale.close();
    }
    if (this.stopped) return;
    const reading = session.finish();
    if (reading || session.stored.length) this.tell({ step: 'done', reading, at: this.now(), stored: session.stored });
    else this.tell({ step: 'failed', why: session.understood ? 'dropped' : 'not-understood' });
  }
}
