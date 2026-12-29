// Which entry the Progress tab's picker was left on, kept on the device so it
// is still there next time. Never uploaded. One per person, and wiped with
// everything else Valere keeps on the phone (the key starts "valere.").
import './local-storage';

/** Where the picked entry is kept on the device, one per person. Starts "valere." so it is wiped with the rest when an account is deleted. */
export function progressPickKey(userId: string): string {
  return `valere.progressPick.${userId}`;
}

const MAX_ID = 200;

/** The remembered pick, or null when there is none or storage can't be read. */
export function loadProgressPick(userId: string): string | null {
  try {
    const raw = localStorage.getItem(progressPickKey(userId));
    return typeof raw === 'string' && raw.length > 0 && raw.length <= MAX_ID && /^(lift:.+|running|cardio:[a-z]+|cardio:other~.+)$/.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

const newKey = (userId: string) => `valere.progressPickNew.${userId}`;

/** Remembers the pick. With `open`, Progress goes straight to that exercise's own page. A device that can't save it just forgets. */
export function saveProgressPick(userId: string, id: string, open = false): void {
  try {
    if (id.length > MAX_ID) return;
    localStorage.setItem(progressPickKey(userId), id);
    localStorage.setItem(newKey(userId), open ? 'open' : 'show');
  } catch {
    // Nothing to do: the next visit shows the most recent exercise.
  }
}

/** The pick, only the first time it is asked for after being made: something was just logged, so Progress opens where it shows. */
export function takeNewPick(userId: string): { id: string; open: boolean } | null {
  try {
    const how = localStorage.getItem(newKey(userId));
    if (how === null) return null;
    localStorage.removeItem(newKey(userId));
    const id = loadProgressPick(userId);
    return id === null ? null : { id, open: how === 'open' };
  } catch {
    return null;
  }
}
