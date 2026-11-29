import type { ScannedEquipment, ScanResult } from './types';

function newId(): string {
  return `eq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Turn what Val saw into saved equipment, ready to add to the profile. */
export function toSaved(items: ScanResult['items'], now = new Date()): ScannedEquipment[] {
  return items.map((i) => ({ ...i, id: newId(), scannedAt: now.toISOString() }));
}

/**
 * The equipment list with new items added. Scanning the same machine twice
 * replaces the old entry (matched by name) instead of adding a duplicate.
 */
export function mergeEquipment(current: ScannedEquipment[], added: ScannedEquipment[]): ScannedEquipment[] {
  const names = new Set(added.map((a) => a.name.trim().toLowerCase()));
  return [...current.filter((c) => !names.has(c.name.trim().toLowerCase())), ...added];
}

export const KIND_LABEL: Record<ScannedEquipment['kind'], string> = {
  machine: 'Machine',
  cable: 'Cable station',
  free_weight: 'Free weights',
  bench_rack: 'Bench or rack',
  cardio: 'Cardio',
  other: 'Equipment',
};
