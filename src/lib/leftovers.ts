// Sets ticked on Today and never finished. They were done, so the next day
// they are saved as they stood instead of being lost.
import './local-storage';

import { allDayLogs, clearDayLog, howMuch, myLeftovers, theirLeftovers, theirsToSave, cardioEntriesOf } from './day-log';
import type { Store } from './store';
import type { WeeklyPlan, WorkoutSession } from './types';
import { clearDraft } from './workout-draft';
import { loggedSets } from './workout-flow';

/** Saves what was left behind, each workout under its own id so trying twice never makes two. Returns a line for each, or none. */
export async function saveLeftovers(store: Store, plan: Pick<WeeklyPlan, 'days'> | null, sessions: WorkoutSession[], today: string, now: number = Date.now()): Promise<string[]> {
  const me = store.userId;
  const logs = theirLeftovers(allDayLogs(me), today, now);
  const lines: string[] = [];
  const dayWord = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long' });

  for (const { dayId, draft } of myLeftovers(me, today, now)) {
    const mine = logs.find((l) => l.userId === me && l.dayId === dayId) ?? null;
    const base = sessions.find((s) => s.id === draft.sessionId) ?? null;
    const sets = loggedSets(draft.flow);
    const cardio = [...(base?.cardio ?? []), ...cardioEntriesOf(mine)];
    const session: WorkoutSession = {
      id: draft.sessionId,
      userId: me,
      loggedBy: base?.loggedBy || me,
      planDayId: dayId,
      title: base?.title ?? plan?.days.find((d) => d.id === dayId)?.title ?? 'Workout',
      startedAt: draft.startedAt,
      finishedAt: draft.savedAt,
      sets,
      cardio,
      ...(base?.feel ? { feel: base.feel } : {}),
      ...(draft.flow.short ? { short: true } : {}),
    };
    try {
      await (base ? store.updateSession(session) : store.saveSession(session));
      clearDraft(me, me, dayId);
      if (mine) clearDayLog(me, me, dayId);
      lines.push(`${dayWord(draft.savedAt)}: ${howMuch(sets.length, cardio.length)} for you`);
    } catch {
      // No signal, say. It is still on the phone for next time.
    }
  }

  for (const log of logs) {
    // Your cardio went with your sets above, when there were any.
    if (log.userId === me && lines.length && !allDayLogs(me).some((l) => l.userId === me && l.dayId === log.dayId)) continue;
    const save = theirsToSave(log, me, log.savedAt);
    if (!save) continue;
    try {
      await store.saveSession(log.userId === me ? { ...save.session, planDayId: log.dayId } : save.session);
      clearDayLog(me, log.userId, log.dayId);
      lines.push(`${dayWord(log.savedAt)}: ${howMuch(save.session.sets.length, save.session.cardio?.length ?? 0)} for ${log.userId === me ? 'you' : log.name}`);
    } catch {
      // The same: kept for next time.
    }
  }
  return lines;
}
