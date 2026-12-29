import { useMemo } from 'react';

import { buildProgressIndex } from '@/lib/exercise-progress';
import type { ProgressData } from '@/lib/progress-data';

const NONE: never[] = [];

/** The history read once, with the moves the plan or a gym scan marks as timed holds. Everything on Progress comes from it. */
export function useProgressIndex(data: ProgressData | null) {
  const sessions = data?.sessions;
  const plan = data?.plan;
  const scanned = data?.profile?.answers?.scannedEquipment;
  const index = useMemo(() => {
    const timedNames = [
      ...(plan?.days ?? NONE).flatMap((d) => d.exercises.filter((e) => e.timed).map((e) => e.name)),
      ...(scanned ?? NONE).flatMap((m) => m.exercises.filter((e) => e.timed).map((e) => e.name)),
    ];
    return buildProgressIndex(sessions ?? NONE, { timedNames });
  }, [sessions, plan, scanned]);
  return { index, scanned };
}
