// From what the scale said to what Valere keeps.
import type { BioData, BioEntry } from './biometrics';
import { bodyNumbers, type ScaleBody } from './scale-body';
import type { Reading, StoredReading } from './scale-session';
import { LB_PER_KG, lastWeight, looksLikeYou, newReadings, type WeighIn } from './weigh-in';

export function toWeighIn(who: ScaleBody, r: Reading, at: number): WeighIn {
  return { at: new Date(at).toISOString(), weightLb: r.kg * LB_PER_KG, ...bodyNumbers(who, r.kg, r.ohms) };
}

/** The clock on a scale that has lost power starts again years ago, so its times can't be trusted. */
const OLDEST = Date.UTC(2020, 0, 1);

/**
 * The older weigh-ins on the scale worth offering: only ones that look like this
 * person, aren't in Valere yet and weren't turned down before. The scale keeps
 * everyone's, so the rest are never shown.
 */
export function storedForYou(who: ScaleBody, data: BioData, stored: StoredReading[], skipped: string[], now: number): WeighIn[] {
  const last = lastWeight(data);
  const seen = new Set<string>(skipped);
  const out: WeighIn[] = [];
  for (const s of stored) {
    if (s.at < OLDEST || s.at > now + 60_000) continue;
    const w = toWeighIn(who, s, s.at);
    if (seen.has(w.at) || looksLikeYou(last, w.weightLb, w.at) !== true) continue;
    seen.add(w.at);
    // One already saved can lack its body numbers. That isn't worth asking about.
    if (newReadings(data, [w]).some((e) => e.metric === 'weight')) out.push(w);
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** "Down 0.8 lb since Mar 2", against the last weight before this one. Null when there isn't one. */
export function sinceLast(last: BioEntry | null, weightLb: number): string | null {
  if (!last) return null;
  const change = Math.round((Math.round(weightLb * 10) / 10 - last.value) * 10) / 10;
  const day = new Date(last.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return change === 0 ? `The same as ${day}` : `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)} lb since ${day}`;
}
