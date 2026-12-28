import { useCallback, useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { HowToLink } from '@/components/how-to-link';
import { RestBar, WorkoutClock } from '@/components/rest-bar';
import { SetList } from '@/components/set-list';
import { SuggestedLoad } from '@/components/suggested-load';
import { Button, Card, ErrorText, Screen, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { type CoachProfile, progressionFor, suggestLoad } from '@/lib/coach';
import { confirmDestructive } from '@/lib/confirm';
import { alternativesFor, type SwapAnswers } from '@/lib/plan';
import { startWith } from '@/lib/last-time';
import { lastSetsFor } from '@/lib/progress';
import { addRest, type Rest, restSecondsFor, startRest, workoutSeconds } from '@/lib/rest-timer';
import type { Effort, PlanDay, PlanExercise, WorkoutSession } from '@/lib/types';
import { clearDraft, loadDraft, saveDraft } from '@/lib/workout-draft';
import {
  addSet,
  canDoLater,
  canShorten,
  canSwap,
  doLater,
  effortAsk,
  type FlowItem,
  goTo,
  loggedSets,
  planNowUses,
  setEffort,
  setLoad,
  setReps,
  setsDone,
  setsLeft,
  setWeight,
  startFlow,
  swapMove,
  toFull,
  toggleSet,
  toShort,
  type WorkoutFlow,
} from '@/lib/workout-flow';

/** How a set, or a run, felt. The same three words everywhere effort is asked for. */
export const EFFORTS: { id: Effort; label: string; desc: string; timedDesc: string }[] = [
  { id: 'easy', label: 'Easy', desc: '4 or more reps left', timedDesc: 'could have held on longer' },
  { id: 'right', label: 'Just right', desc: '2 or 3 left', timedDesc: 'a little left' },
  { id: 'hard', label: 'Hard', desc: 'barely made it', timedDesc: 'barely made it' },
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
  /** Gear and sore spots, for swapping a move part-way through. Swapping is not offered without them. */
  answers?: SwapAnswers | null;
  /** Open as the short version: the main moves, one set each. */
  short?: boolean;
  /** First name when logging for someone else, so the age hint can name them. */
  forName?: string;
  userId: string;
  loggedBy: string;
  /** Shown above the workout, e.g. "Logging for Sam". */
  banner?: React.ReactNode;
  onSave(session: WorkoutSession): Promise<void>;
  onCancel(): void;
  /** Puts a swapped-in move in the plan for good, in place of `from`. Offered only when given. */
  onKeepSwap?(slot: number, from: string, next: PlanExercise): Promise<void>;
};

export function WorkoutLogger(props: Props) {
  const { day, history, coach = null, answers = null, forName, userId, loggedBy, banner, onSave, onCancel, onKeepSwap } = props;
  const loadFor = startWith(history, coach);

  // An unfinished workout for this day, saved when the person backed out earlier.
  const [boot] = useState(() => {
    const draft = loadDraft(userId, loggedBy, day);
    const flow = draft?.flow ?? startFlow(day, loadFor);
    return {
      resumed: draft !== null,
      startedAt: draft?.startedAt ?? new Date().toISOString(),
      sessionId: draft?.sessionId ?? newSessionId(),
      before: draft?.elapsedSeconds ?? 0,
      openedAt: Date.now(),
      flow: props.short ? toShort(flow, answers?.scannedEquipment) : flow,
    };
  });
  const { startedAt, sessionId } = boot;

  const [flow, setFlow] = useState<WorkoutFlow>(boot.flow);
  const [rest, setRest] = useState<Rest | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** One line on what the last swap or move did. Gone when the exercise changes. */
  const [note, setNote] = useState<string | null>(null);

  // Keep the workout on the device as it goes, so leaving the screen (the
  // back button, the progress tab) pauses it instead of losing it.
  const finished = useRef(false);
  const touched = useRef(boot.resumed);
  const latest = useRef(flow);
  const persist = useCallback(() => {
    if (finished.current || !touched.current) return;
    saveDraft(userId, loggedBy, {
      v: 2,
      planDayId: day.id,
      sessionId,
      startedAt,
      elapsedSeconds: workoutSeconds(boot.before, boot.openedAt, Date.now()),
      flow: latest.current,
      savedAt: new Date().toISOString(),
    });
  }, [userId, loggedBy, day.id, sessionId, startedAt, boot]);
  useEffect(() => {
    if (latest.current === flow) return;
    latest.current = flow;
    touched.current = true;
    persist();
  }, [flow, persist]);
  useEffect(() => {
    // Save the time spent now and then, and once more on the way out.
    const t = setInterval(persist, 15000);
    return () => {
      clearInterval(t);
      persist();
    };
  }, [persist]);

  const item = flow.items[flow.index];
  const doneCount = setsDone(flow);
  const scanned = answers?.scannedEquipment;

  function toggle(at: number) {
    const row = item.rows[at];
    setFlow((f) => toggleSet(f, at));
    // Taking a tick back also takes back the rest it started, and there is nothing to rest for after the very last set.
    setRest(row.done || setsLeft(flow) <= 1 ? null : startRest(Date.now(), restSecondsFor({ ...item.exercise, weightLb: row.weightLb })));
  }

  function move(to: number) {
    setNote(null);
    setFlow((f) => goTo(f, to));
  }

  function swapTo(next: PlanExercise) {
    const kept = item.rows.filter((r) => r.done).length;
    setNote(
      kept
        ? `Swapped for today. ${kept === 1 ? 'The set' : `The ${kept} sets`} you did of ${item.exercise.name} ${kept === 1 ? 'is' : 'are'} kept.`
        : 'Swapped for today.',
    );
    setFlow((f) => swapMove(f, next, loadFor));
  }

  function later() {
    setNote(`${item.exercise.name} is now last, so you’ll come back to it.`);
    setFlow(doLater);
  }

  async function finish() {
    const sets = loggedSets(flow);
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
        ...(flow.short ? { short: true } : {}),
      });
      clearDraft(userId, loggedBy, day.id);
    } catch (e) {
      finished.current = false;
      persist();
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
      setSaving(false);
    }
  }

  async function discard() {
    if (doneCount > 0) {
      const sets = doneCount === 1 ? 'The set you ticked' : `The ${doneCount} sets you ticked`;
      if (!(await confirmDestructive('Discard this workout?', `${sets} will not be saved.`, 'Discard'))) return;
    }
    finished.current = true;
    clearDraft(userId, loggedBy, day.id);
    onCancel();
  }

  return (
    <Screen
      footer={
        <>
          {rest ? (
            <RestBar key={rest.startedAt} rest={rest} onMore={() => setRest((r) => (r ? addRest(r, Date.now(), 30) : r))} onDone={() => setRest(null)} />
          ) : null}
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="Back" variant="outline" disabled={flow.index === 0} onPress={() => move(flow.index - 1)} style={{ flex: 1 }} />
            {flow.index < flow.items.length - 1 ? (
              <Button label="Next exercise" onPress={() => move(flow.index + 1)} style={{ flex: 2 }} />
            ) : (
              <Button label="Finish workout" variant="success" loading={saving} onPress={finish} style={{ flex: 2 }} />
            )}
          </View>
          <ErrorText>{error}</ErrorText>
        </>
      }>
      {banner}
      <View style={styles.top}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={type.small}>
            {day.title} · <WorkoutClock before={boot.before} openedAt={boot.openedAt} /> · {doneCount} {doneCount === 1 ? 'set' : 'sets'} done
          </Text>
          <Text style={type.title} accessibilityRole="header">
            Exercise {flow.index + 1} of {flow.items.length}
          </Text>
        </View>
        <Button label="Pause" variant="ghost" onPress={onCancel} style={{ minHeight: 44 }} />
      </View>
      {boot.resumed ? <Tip>Picked up where you left off.</Tip> : null}
      {flow.short ? <Tip>Short version: one set of each main move, about 15 minutes. A short workout counts.</Tip> : null}

      <View style={{ flexDirection: 'row', gap: 6 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {flow.items.map((it, i) => (
          <View key={`${it.slot}-${it.exercise.name}`} style={[styles.pip, { backgroundColor: i <= flow.index ? colors.blue : colors.line }]} />
        ))}
      </View>

      {note ? (
        <Text style={type.body} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}
      <ExerciseCard
        key={`${item.slot}-${item.exercise.name}`}
        item={item}
        flow={flow}
        first={flow.index === 0}
        history={history}
        coach={coach}
        answers={answers}
        forName={forName}
        onToggle={toggle}
        onWeight={(at, w) => setFlow((f) => setWeight(f, at, w))}
        onReps={(at, n) => setFlow((f) => setReps(f, at, n))}
        onLoad={(load) => setFlow((f) => setLoad(f, load))}
        onAddSet={() => setFlow(addSet)}
        onEffort={(e) => setFlow((f) => setEffort(f, e))}
        onSwap={swapTo}
        onLater={later}
        onKeep={
          onKeepSwap && item.from
            ? async () => {
                const from = item.from?.name ?? '';
                await onKeepSwap(item.slot, from, item.exercise);
                setFlow((f) => planNowUses(f, item.slot, item.exercise.name));
                setNote(`${item.exercise.name} is in your plan now, in place of ${from}.`);
              }
            : undefined
        }
      />

      {canShorten(flow, scanned) ? (
        <Button
          label="Only have 15 minutes?"
          variant="ghost"
          accessibilityHint="Switches to the short version: one set of each main move. It counts as today’s workout."
          onPress={() => {
            setNote(null);
            setFlow((f) => toShort(f, scanned));
          }}
        />
      ) : null}
      {flow.short ? (
        <Button
          label="Do the full workout instead"
          variant="ghost"
          onPress={() => {
            setNote(null);
            setFlow((f) => toFull(f, startFlow(day, loadFor).items));
          }}
        />
      ) : null}
      {doneCount > 0 || boot.resumed ? <Button label="Discard this workout" variant="ghost" onPress={discard} /> : null}
    </Screen>
  );
}

type CardProps = {
  item: FlowItem;
  flow: WorkoutFlow;
  /** The first move of the workout, where the hint about age goes. */
  first: boolean;
  history: WorkoutSession[];
  coach: CoachProfile | null;
  answers: SwapAnswers | null;
  forName?: string;
  /** The sets come right under the name, with the advice below them. For when one exercise was opened to be logged. */
  setsFirst?: boolean;
  onToggle(at: number): void;
  onWeight(at: number, weightLb: number): void;
  onReps(at: number, reps: number): void;
  /** Put Val's idea on the sets still to do. */
  onLoad(load: { weightLb: number | null; reps: number }): void;
  onAddSet(): void;
  onEffort(effort: Effort): void;
  onSwap(next: PlanExercise): void;
  /** Left out where there is no "next" to put it after. */
  onLater?(): void;
  onKeep?(): Promise<void>;
};

/** The move being done: how to do it, its sets, and what to do when its machine is taken. */
export function ExerciseCard({ item, flow, first, history, coach, answers, forName, setsFirst, onToggle, onWeight, onReps, onLoad, onAddSet, onEffort, onSwap, onLater, onKeep }: CardProps) {
  const [swapping, setSwapping] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const [keepError, setKeepError] = useState<string | null>(null);
  const ex = item.exercise;
  const suggestion = suggestLoad(history, ex.name, ex, coach);
  const base = suggestion.weightLb ?? ex.startWeightLb;
  const step = base === null ? 5 : Math.min(5, progressionFor(coach, ex.name, base).step);

  // The move this one replaced comes first, so a swap is easy to take back.
  const similar = answers && canSwap(flow) ? alternativesFor(ex, { id: '', dayOfWeek: 0, title: '', exercises: flow.items.map((i) => i.exercise) }, answers) : [];
  const choices = item.from && canSwap(flow) ? [item.from, ...similar.filter((c) => c.name !== item.from?.name).slice(0, 2)] : similar;
  const showLater = onLater !== undefined && canDoLater(flow);

  const about = (
    <>
      <Text style={type.body}>
        <Text style={{ fontWeight: '700' }}>Cue: </Text>
        {ex.cue}
      </Text>
      <HowToLink name={ex.name} cue={ex.cue} />

      {onKeep ? (
        <>
          <Button
            label="Use this from now on"
            variant="ghost"
            loading={keeping}
            accessibilityHint={`Puts ${ex.name} in your plan in place of ${item.from?.name}.`}
            onPress={async () => {
              setKeeping(true);
              setKeepError(null);
              try {
                await onKeep();
              } catch {
                setKeepError('Could not change your plan just now. Today’s swap still stands.');
              } finally {
                setKeeping(false);
              }
            }}
            style={styles.quiet}
          />
          <ErrorText>{keepError}</ErrorText>
        </>
      ) : null}

      {swapping ? (
        <View style={styles.panel}>
          <Text style={type.heading}>Swap it for today</Text>
          <Text style={type.small}>These work the same muscles. {forName ? `${forName}’s` : 'Your'} plan stays as it is.</Text>
          {choices.map((c) => (
            <View key={c.name} style={styles.choice}>
              <Button
                label={c.name}
                variant="outline"
                accessibilityHint={`Do this instead of ${ex.name} today.`}
                onPress={() => onSwap(c)}
                style={styles.choiceButton}
              />
              <HowToLink name={c.name} cue={c.cue} />
            </View>
          ))}
          <Button label="Keep this one" variant="ghost" onPress={() => setSwapping(false)} style={{ minHeight: 44 }} />
        </View>
      ) : choices.length || showLater ? (
        <View style={styles.actions}>
          {choices.length ? (
            <ActionPill
              label={ex.startWeightLb === null ? 'Swap this move' : 'Machine taken? Swap it'}
              hint="Shows similar moves you can do instead today."
              onPress={() => setSwapping(true)}
            />
          ) : null}
          {showLater && onLater ? <ActionPill label="Do it later" hint="Moves this exercise to the end of the workout." onPress={onLater} /> : null}
        </View>
      ) : null}

      <Tip>
        {suggestion.reason} {suggestion.plan}
      </Tip>
      {!coach?.birthYear && first ? (
        forName ? (
          <Text style={type.small}>Ask {forName} to add their age in Valere so Val can pace their weights.</Text>
        ) : (
          <Button label="Add your age so Val can pace your weights" variant="ghost" onPress={() => router.push('/about-you')} />
        )
      ) : null}
    </>
  );
  const sets = (
    <>
      <SuggestedLoad suggestion={suggestion} rows={item.rows} last={lastSetsFor(history, ex.name)} timed={ex.timed} who={forName} onUse={() => onLoad(suggestion)} />
      <SetList
        rows={item.rows}
        last={lastSetsFor(history, ex.name)}
        timed={ex.timed}
        step={() => step}
        onWeight={onWeight}
        onReps={onReps}
        onToggle={onToggle}
      />
      <EffortAsk item={item} forName={forName} onEffort={onEffort} />
      <Button label="+ Add set" variant="ghost" onPress={onAddSet} />
    </>
  );

  return (
    <Card>
      <Text style={[type.display, { fontSize: 24 }]} accessibilityRole="header">
        {ex.name}
      </Text>
      {setsFirst ? sets : about}
      {setsFirst ? about : sets}
    </Card>
  );
}

/** Smaller words than a Button, so both actions fit on one line above the sets on most phones. */
function ActionPill({ label, hint, onPress }: { label: string; hint: string; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}>
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

/**
 * Asked right under the sets. It stands out once the last one is ticked and
 * goes quiet when it is answered. Nobody is stopped for not answering.
 */
function EffortAsk({ item, forName, onEffort }: { item: FlowItem; forName?: string; onEffort(effort: Effort): void }) {
  const ask = effortAsk(item);
  if (ask === 'none') return null;
  return (
    <View style={[styles.ask, ask === 'now' && styles.askNow]} accessibilityLiveRegion={ask === 'now' ? 'polite' : 'none'}>
      <Text style={type.heading}>
        {ask === 'early' ? 'Stopping here? ' : ''}How hard was {forName ? `${forName}’s` : 'your'} last set?
      </Text>
      {EFFORTS.map((e) => {
        const on = item.effort === e.id;
        return (
          <Pressable
            key={e.id}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => onEffort(e.id)}
            style={[styles.effort, on && styles.effortOn]}>
            <Text style={type.heading}>{e.label}</Text>
            <Text style={[type.small, { flexShrink: 1 }]}>{item.exercise.timed ? e.timedDesc : e.desc}</Text>
          </Pressable>
        );
      })}
      <Text style={type.small}>Val uses this to suggest next time’s weight.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pip: { flex: 1, height: 5, borderRadius: 3 },
  // Side by side when they fit, wrapped when they don't.
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  action: {
    minHeight: 44,
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.blue,
  },
  actionText: { fontSize: 13, fontWeight: '700', color: colors.blue, textAlign: 'center' },
  quiet: { minHeight: 44, alignSelf: 'flex-start', paddingHorizontal: 0 },
  panel: { gap: space.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: space.md },
  choice: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  choiceButton: { flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: space.md },
  ask: { gap: space.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: space.md },
  askNow: { borderWidth: 2, borderColor: colors.orange, backgroundColor: '#FFF1E8' },
  effort: {
    minHeight: 48,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    // A wrapping row packs its lines at the top unless told otherwise, which left the words high in the box.
    alignContent: 'center',
    columnGap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  effortOn: { borderColor: colors.blue, backgroundColor: colors.blueSoft },
});
