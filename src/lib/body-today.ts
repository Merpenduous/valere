// The top of Today: last night's sleep, the latest weigh-in, and every other
// body number there is. Pure functions only.
import { allMetrics, type BioData, type BioEntry, entriesFor, formatReading } from './biometrics';
import { daysBetween } from './days';
import { formatDuration, recentNights, type SleepEntry, type SleepSuggestion } from './sleep';

/** Names that fit three to a row on a small phone. */
const SHORT: Record<string, string> = { muscleMass: 'Muscle', water: 'Water', boneMass: 'Bone', restingHr: 'Resting HR', hrv: 'HRV', spo2: 'Oxygen' };

/** `name` is the full one, for screen readers. */
export type BodyNumber = { key: string; label: string; name: string; value: string; when: string; today: boolean };

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const shortDay = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Last night, when it has been saved. An older night is never passed off as last night. */
export function lastNight(entries: SleepEntry[], now: Date): SleepEntry | null {
  const [night] = recentNights(now.getTime(), 1);
  return entries.find((e) => e.night === night) ?? null;
}

export type SleepLine = { value: string; sub: string; state: 'saved' | 'check' | 'none' };

/** What the sleep box says: the saved night, or what the phone worked out and nobody has confirmed, or a way to add it. */
export function sleepLine(saved: SleepEntry | null, guess: SleepSuggestion | null): SleepLine {
  const night = saved ?? guess;
  if (!night) return { value: 'Add it', sub: 'Last night isn’t in yet', state: 'none' };
  const times = `${clock(night.bedtime)} to ${clock(night.wakeTime)}`;
  return saved
    ? { value: formatDuration(saved.minutes), sub: times, state: 'saved' }
    : { value: formatDuration(night.minutes), sub: `${times}. Tap to check it`, state: 'check' };
}

export type WeightLine = { value: string; sub: string; today: boolean; none: boolean };

/** "Today", "Yesterday" or "Dec 20". */
function dayLabel(at: string, now: Date): string {
  const ago = daysBetween(new Date(at), now);
  return ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : shortDay(new Date(at));
}

/** What the weight box says: "Today, down 0.8 lb". The change is against the weight before it, whatever day that was. */
export function weightLine(data: BioData, now: Date): WeightLine {
  const [latest, before] = entriesFor(data, 'weight');
  if (!latest) return { value: 'Add it', sub: 'No weight saved yet', today: false, none: true };
  const today = daysBetween(new Date(latest.at), now) === 0;
  const by = before ? Math.round((latest.value - before.value) * 10) / 10 : 0;
  const change = !before ? '' : by === 0 ? ', no change' : `, ${by > 0 ? 'up' : 'down'} ${Math.abs(by)} lb`;
  return { value: `${latest.value} lb`, sub: `${dayLabel(latest.at, now)}${change}`, today, none: false };
}

/**
 * Every other number that has been saved, each with its latest reading. The
 * ones taken most recently come first, so today's weigh-in fills the top row.
 */
export function otherNumbers(data: BioData, now: Date): BodyNumber[] {
  const day = (e: BioEntry) => daysBetween(new Date(e.at), now);
  return allMetrics(data)
    .filter((m) => m.key !== 'weight')
    .flatMap((def, order) => {
      const [latest] = entriesFor(data, def.key);
      return latest ? [{ def, latest, order }] : [];
    })
    .sort((a, b) => day(a.latest) - day(b.latest) || a.order - b.order)
    .map(({ def, latest }) => ({
      key: def.key,
      label: SHORT[def.key] ?? def.label,
      name: def.label,
      // Two numbers with a line between them can only be blood pressure.
      value: formatReading(def.pair ? { ...def, unit: '' } : def, latest),
      when: dayLabel(latest.at, now),
      today: day(latest) === 0,
    }));
}

