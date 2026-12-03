import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { HowToLink } from '@/components/how-to-link';
import { Icon } from '@/components/icon';
import { Button, Card, Chip, ErrorText, Screen, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { type CoachProfile, progressionFor, suggestLoad } from '@/lib/coach';
import { lastSetsFor } from '@/lib/progress';
import type { Effort, LoggedSet, PlanDay, WorkoutSession } from '@/lib/types';
import { clearDraft, loadDraft, saveDraft } from '@/lib/workout-draft';

type Row = { weightLb: number | null; reps: number; done: boolean };
type ExState = { rows: Row[]; effort: Effort | null };

const REST_SECONDS = 90;
// Extra touch area above and below only: sideways slop made the weight "+"
// and the reps "−" overlap on narrow phones.
const STEP_HIT_SLOP = { top: 6, bottom: 6, left: 0, right: 0 };
/** How a set, or a run, felt. The same three words everywhere effort is asked for. */
export const EFFORTS: { id: Effort; label: string; desc: string }[] = [
  { id: 'easy', label: 'Easy', desc: '4+ left in tank' },
  { id: 'right', label: 'Just right', desc: '2 or 3 left' },
  { id: 'hard', label: 'Hard', desc: 'Barely made it' },
];

export function newSessionId(): string {
  // RFC 4122 v4 from Math.random is fine for a client-side row id.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

type Props = {
  day: PlanDay;
  history: WorkoutSession[];
  /** Age, experience and sore spots of the person training, for weight suggestions. */
  coach?: CoachProfile | null;
  /** First name when logging for someone else, so the age hint can name them. */
  forName?: string;
  userId: string;
  loggedBy: string;
  /** Shown above the workout, e.g. "Logging for Sam". */
  banner?: React.ReactNode;
  onSave(session: WorkoutSession): Promise<void>;
  onCancel(): void;
};

export function WorkoutLogger({ day, history, coach = null, forName, userId, loggedBy, banner, onSave, onCancel }: Props) {
  // An unfinished workout for this day, saved when the person backed out earlier.
  const [boot] = useState(() => {
    const draft = loadDraft(userId, loggedBy, day.id, day.exercises.map((e) => e.name));
    return {
      draft,
      startedAt: draft?.startedAt ?? new Date().toISOString(),
      sessionId: draft?.sessionId ?? newSessionId(),
    };
  });
  const { draft, startedAt, sessionId } = boot;

  const initial = useMemo<ExState[]>(
    () =>
      day.exercises.map((e) => {
        const { weightLb, reps } = suggestLoad(history, e.name, e, coach);
        return {
          effort: null,
          rows: Array.from({ length: e.sets }, () => ({ weightLb, reps, done: false })),
        };
      }),
    [day, history, coach],
  );
  const [state, setState] = useState<ExState[]>(draft?.state ?? initial);
  const [index, setIndex] = useState(draft?.index ?? 0);
  const [restLeft, setRestLeft] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(draft?.elapsedSeconds ?? 0);

  // Keep the workout on the device as it goes, so leaving the screen (the
  // back button, the progress tab) pauses it instead of losing it.
  const finished = useRef(false);
  const touched = useRef(draft !== null);
  const latest = useRef({ state, index, elapsed });
  const persist = useCallback(() => {
    if (finished.current || !touched.current) return;
    const cur = latest.current;
    saveDraft(userId, loggedBy, {
      v: 1,
      planDayId: day.id,
      exercises: day.exercises.map((e) => e.name),
      sessionId,
      startedAt,
      elapsedSeconds: cur.elapsed,
      index: cur.index,
      state: cur.state,
      savedAt: new Date().toISOString(),
    });
  }, [userId, loggedBy, day, sessionId, startedAt]);
  useEffect(() => {
    latest.current.elapsed = elapsed;
  }, [elapsed]);
  useEffect(() => {
    const changed = latest.current.state !== state || latest.current.index !== index;
    latest.current = { ...latest.current, state, index };
    if (!changed) return;
    touched.current = true;
    persist();
  }, [state, index, persist]);
  useEffect(() => {
    // Save the timer now and then, and once more on the way out.
    const t = setInterval(persist, 15000);
    return () => {
      clearInterval(t);
      persist();
    };
  }, [persist]);

  useEffect(() => {
    const t = setInterval(() => {
      setElapsed((s) => s + 1);
      setRestLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const ex = day.exercises[index];
  const cur = state[index];
  const suggestion = suggestLoad(history, ex.name, ex, coach);
  const last = lastSetsFor(history, ex.name);
  const doneCount = state.reduce((n, s) => n + s.rows.filter((r) => r.done).length, 0);

  function update(rowIdx: number, patch: Partial<Row>) {
    setState((all) =>
      all.map((s, i) => (i !== index ? s : { ...s, rows: s.rows.map((r, j) => (j === rowIdx ? { ...r, ...patch } : r)) })),
    );
  }
  function toggleDone(rowIdx: number) {
    const willBeDone = !cur.rows[rowIdx].done;
    update(rowIdx, { done: willBeDone });
    if (willBeDone) setRestLeft(REST_SECONDS);
  }
  function addSet() {
    setState((all) =>
      all.map((s, i) => {
        if (i !== index) return s;
        const tail = s.rows[s.rows.length - 1];
        return { ...s, rows: [...s.rows, { ...tail, done: false }] };
      }),
    );
  }
  function setEffort(effort: Effort) {
    setState((all) => all.map((s, i) => (i === index ? { ...s, effort } : s)));
  }

  async function finish() {
    const sets: LoggedSet[] = [];
    day.exercises.forEach((e, i) => {
      state[i].rows.forEach((r, j) => {
        if (r.done) sets.push({ exercise: e.name, setIndex: j, weightLb: r.weightLb, reps: r.reps, effort: state[i].effort });
      });
    });
    if (!sets.length) {
      setError('Tick off at least one set before finishing.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      finished.current = true;
      await onSave({
        id: sessionId,
        userId,
        loggedBy,
        planDayId: day.id,
        title: day.title,
        startedAt,
        finishedAt: new Date().toISOString(),
        sets,
      });
      clearDraft(userId, loggedBy);
    } catch (e) {
      finished.current = false;
      persist();
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
      setSaving(false);
    }
  }

  function discard() {
    finished.current = true;
    clearDraft(userId, loggedBy);
    onCancel();
  }

  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');
  const base = suggestion.weightLb ?? ex.startWeightLb;
  const step = base === null ? 5 : Math.min(5, progressionFor(coach, ex.name, base).step);
  const needsAge = !coach?.birthYear;

  return (
    <Screen
      footer={
        <>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="Back" variant="outline" disabled={index === 0} onPress={() => setIndex(index - 1)} style={{ flex: 1 }} />
            {index < day.exercises.length - 1 ? (
              <Button label="Next exercise" onPress={() => setIndex(index + 1)} style={{ flex: 2 }} />
            ) : (
              <Button label="Finish workout" variant="success" loading={saving} onPress={finish} style={{ flex: 2 }} />
            )}
          </View>
          <ErrorText>{error}</ErrorText>
        </>
      }>
      {banner}
      <View style={styles.top}>
        <View>
          <Text style={type.small}>
            {day.title} · {mm}:{ss} · {doneCount} sets done
          </Text>
          <Text style={type.title} accessibilityRole="header">
            Exercise {index + 1} of {day.exercises.length}
          </Text>
        </View>
        <Button label="Pause" variant="ghost" onPress={onCancel} style={{ minHeight: 44 }} />
      </View>
      {draft ? <Tip>Picked up where you left off.</Tip> : null}

      <View style={{ flexDirection: 'row', gap: 6 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {day.exercises.map((e, i) => (
          <View key={e.name} style={[styles.pip, { backgroundColor: i <= index ? colors.blue : colors.line }]} />
        ))}
      </View>

      <Card>
        <Text style={[type.display, { fontSize: 24 }]}>{ex.name}</Text>
        <Text style={type.body}>
          <Text style={{ fontWeight: '700' }}>Cue: </Text>
          {ex.cue}
        </Text>
        <HowToLink name={ex.name} cue={ex.cue} />
        <Tip>
          {suggestion.reason} {suggestion.plan}
        </Tip>
        {needsAge && index === 0 ? (
          forName ? (
            <Text style={type.small}>Ask {forName} to add their age in Valere so Val can pace their weights.</Text>
          ) : (
            <Button label="Add your age so Val can pace your weights" variant="ghost" onPress={() => router.push('/about-you')} />
          )
        ) : null}

        <View style={styles.headerRow}>
          <Text style={[styles.colSet, type.label]}>SET</Text>
          <Text style={[styles.colLb, type.label]}>{ex.startWeightLb === null && suggestion.weightLb === null ? '' : 'LB'}</Text>
          <Text style={[styles.colReps, type.label]}>{ex.timed ? 'SEC' : 'REPS'}</Text>
          <Text style={[styles.colDone, type.label]}>DONE</Text>
        </View>

        {cur.rows.map((r, j) => {
          const prev = last[j];
          return (
            <View key={j} style={[styles.setBox, r.done && { backgroundColor: colors.greenSoft }]}>
              <View style={styles.row}>
                <Text style={[styles.colSet, styles.big]}>{j + 1}</Text>
                <View style={styles.colLb}>
                  {r.weightLb === null ? (
                    <Text style={type.small}>BW</Text>
                  ) : (
                    <Stepper
                      value={r.weightLb}
                      label={`Set ${j + 1} weight`}
                      onMinus={() => update(j, { weightLb: Math.max(0, (r.weightLb ?? 0) - step) })}
                      onPlus={() => update(j, { weightLb: (r.weightLb ?? 0) + step })}
                    />
                  )}
                </View>
                <View style={styles.colReps}>
                  <Stepper
                    value={r.reps}
                    label={`Set ${j + 1} ${ex.timed ? 'seconds' : 'reps'}`}
                    onMinus={() => update(j, { reps: Math.max(0, r.reps - (ex.timed ? 5 : 1)) })}
                    onPlus={() => update(j, { reps: r.reps + (ex.timed ? 5 : 1) })}
                  />
                </View>
                <View style={styles.colDone}>
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: r.done }}
                    accessibilityLabel={`Set ${j + 1} done`}
                    onPress={() => toggleDone(j)}
                    style={[styles.check, r.done ? styles.checkOn : styles.checkOff]}>
                    <Icon name="check" color={r.done ? '#FFFFFF' : colors.placeholder} size={20} />
                  </Pressable>
                </View>
              </View>
              {prev ? (
                <Text style={[type.small, styles.last]}>
                  Last time: {prev.weightLb === null ? 'BW' : `${prev.weightLb} lb`} × {prev.reps}
                </Text>
              ) : null}
            </View>
          );
        })}
        <Button label="+ Add set" variant="ghost" onPress={addSet} />
      </Card>

      {restLeft > 0 ? (
        <View style={styles.rest} accessibilityLiveRegion="polite">
          <View>
            <Text style={[type.label, { color: colors.ink }]}>REST</Text>
            <Text style={{ fontSize: 26, fontWeight: '700', color: colors.ink }}>
              {Math.floor(restLeft / 60)}:{String(restLeft % 60).padStart(2, '0')}
            </Text>
          </View>
          <Button label="Skip" variant="ghost" onPress={() => setRestLeft(0)} style={{ minHeight: 44 }} />
        </View>
      ) : null}

      <Card>
        <Text style={type.heading}>How hard was your last set?</Text>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          {EFFORTS.map((e) => (
            <Chip
              key={e.id}
              label={e.label}
              description={e.desc}
              selected={cur.effort === e.id}
              onPress={() => setEffort(e.id)}
              style={{ flex: 1, alignItems: 'center' }}
            />
          ))}
        </View>
        <Text style={type.small}>Val uses this to choose next time’s weight.</Text>
      </Card>

      {doneCount > 0 || draft ? <Button label="Discard this workout" variant="ghost" onPress={discard} /> : null}
    </Screen>
  );
}

export function Stepper({
  value,
  label,
  display,
  onMinus,
  onPlus,
}: {
  value: number;
  label: string;
  /** Shown instead of the number, e.g. "BW" for 0 lb. */
  display?: string;
  onMinus(): void;
  onPlus(): void;
}) {
  return (
    <View style={styles.stepper} accessibilityLabel={`${label}: ${display ?? value}`}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Decrease ${label}`} onPress={onMinus} style={styles.stepBtn} hitSlop={STEP_HIT_SLOP}>
        <Text style={styles.stepText}>−</Text>
      </Pressable>
      <Text style={styles.big}>{display ?? value}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`Increase ${label}`} onPress={onPlus} style={styles.stepBtn} hitSlop={STEP_HIT_SLOP}>
        <Text style={styles.stepText}>+</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pip: { flex: 1, height: 5, borderRadius: 3 },
  // Each stepper is 30 + 26 + 30 + gaps = 90 wide. With "last time" moved
  // under the row, a 360dp phone leaves ~96 per stepper column, so the weight
  // and reps steppers no longer overlap.
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm },
  setBox: { paddingVertical: 6, borderRadius: 12, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  colSet: { width: 28, textAlign: 'center' },
  colLb: { flex: 1, alignItems: 'center' },
  colReps: { flex: 1, alignItems: 'center' },
  colDone: { width: 44, alignItems: 'center' },
  last: { marginLeft: 28 + space.sm },
  big: { fontSize: 16, fontWeight: '700', color: colors.ink, minWidth: 26, textAlign: 'center' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  stepBtn: {
    width: 30,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { fontSize: 18, fontWeight: '700', color: colors.ink },
  check: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.green },
  checkOff: { backgroundColor: colors.card, borderWidth: 2, borderColor: colors.line },
  rest: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.orange,
    borderRadius: radius.lg,
    padding: space.lg,
  },
});
