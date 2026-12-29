import { useCallback, useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CardioFields } from '@/components/cardio-fields';
import { HowToLink } from '@/components/how-to-link';
import { RestBar, WorkoutClock } from '@/components/rest-bar';
import { SetList } from '@/components/set-list';
import { StartingWeight } from '@/components/starting-weight';
import { SuggestedLoad } from '@/components/suggested-load';
import { Button, Card, ErrorText, Screen, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { type CardioForm, formLikeLast, fromForm, lastPlainCardio, planGoal, startForm } from '@/lib/cardio';
import { type CoachProfile, progressionFor, suggestLoad } from '@/lib/coach';
import { confirmDestructive } from '@/lib/confirm';
import { alternativesFor, type SwapAnswers } from '@/lib/plan';
import { cardioEntriesOf } from '@/lib/day-log';
import { startWith } from '@/lib/last-time';
import { cardioInOrder } from '@/lib/plan-cardio';
import { lastSetsFor } from '@/lib/progress';
import { addRest, type Rest, restSecondsFor, startRest, workoutSeconds } from '@/lib/rest-timer';
import type { Effort, PlanCardio, PlanDay, PlanExercise, WorkoutSession } from '@/lib/types';
import { clearDraft, loadDraft, saveDraft } from '@/lib/workout-draft';
import {
  addedNames,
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
  startsAt,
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
  /** The workout's cardio, done in with the exercises: what is checked off so far, by its place on the plan day. Left out where it is logged afterwards. */
  cardio?: { done: Record<string, CardioForm>; onChange(done: Record<string, CardioForm>): void };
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
  // Its runs are not steps: they have a screen of their own, after the workout.
  const plannedCardio = props.cardio ? cardioInOrder(day) : { before: [], after: [] };
  const stepsBefore = plannedCardio.before.map((x) => x.i);
  const stepsAfter = plannedCardio.after.filter((x) => !x.c.run).map((x) => x.i);
  const [cardioDone, setCardioDone] = useState<Record<string, CardioForm>>(props.cardio?.done ?? {});
  /** Numbers typed for cardio that isn't checked off. */
  const [typed, setTyped] = useState<Record<string, CardioForm>>({});
  /** The cardio on the screen, by its place on the plan day. Null while an exercise is. */
  const [atCardio, setAtCardio] = useState<number | null>(() => {
    const open = (list: number[]) => list.find((i) => !props.cardio?.done[i]) ?? null;
    if (props.short || boot.flow.short) return null;
    if (setsLeft(boot.flow) === 0) return open([...stepsBefore, ...stepsAfter]);
    return boot.resumed ? null : open(stepsBefore);
  });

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
  // Everything in the workout, in the order it is done. The short version is the lifts, and any cardio that is done already.
  const shown = (list: number[]) => (flow.short ? list.filter((i) => cardioDone[i]) : list).map((i) => ({ cardio: i }));
  const steps: ({ cardio: number } | { move: number })[] = [...shown(stepsBefore), ...flow.items.map((_, i) => ({ move: i })), ...shown(stepsAfter)];
  const at = Math.max(0, steps.findIndex((s) => ('cardio' in s ? s.cardio === atCardio : atCardio === null && s.move === flow.index)));
  const onCardio = atCardio === null ? null : (day.cardio?.[atCardio] ?? null);
  const doneCount = setsDone(flow);
  const anyCardio = Object.keys(cardioDone).length > 0;
  const scanned = answers?.scannedEquipment;

  function toggle(at: number) {
    const row = item.rows[at];
    setFlow((f) => toggleSet(f, at));
    // Taking a tick back also takes back the rest it started, and there is nothing to rest for after the very last set.
    setRest(row.done || setsLeft(flow) <= 1 ? null : startRest(Date.now(), restSecondsFor({ ...item.exercise, weightLb: row.weightLb })));
  }

  function keepDone(next: Record<string, CardioForm>) {
    setCardioDone(next);
    props.cardio?.onChange(next);
  }

  /** Checks off the cardio on the screen. False when its numbers can't be saved yet, and says why. */
  function checkCardio(form: CardioForm): boolean {
    const res = fromForm(form);
    if ('error' in res) {
      setError(res.error);
      return false;
    }
    setError(null);
    keepDone({ ...cardioDone, [atCardio!]: form });
    return true;
  }

  function move(to: number) {
    // Numbers typed and not checked off are what was done, so going on checks it off.
    if (atCardio !== null && typed[atCardio] && !cardioDone[atCardio] && !checkCardio(typed[atCardio])) return;
    const step = steps[to];
    if (!step) return;
    setNote(null);
    setError(null);
    if ('cardio' in step) {
      setRest(null);
      return setAtCardio(step.cardio);
    }
    setAtCardio(null);
    setFlow((f) => goTo(f, step.move));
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
    let forms = cardioDone;
    if (atCardio !== null && typed[atCardio] && !cardioDone[atCardio]) {
      if (!checkCardio(typed[atCardio])) return;
      forms = { ...cardioDone, [atCardio]: typed[atCardio] };
    }
    const cardio = cardioEntriesOf({ cardio: forms });
    if (!sets.length && !cardio.length) {
      setError(steps.length > flow.items.length ? 'Tick off at least one set, or your cardio, before finishing.' : 'Tick off at least one set before finishing.');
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
        ...(cardio.length ? { cardio } : {}),
        ...(flow.short ? { short: true } : {}),
        ...(addedNames(flow).length ? { added: addedNames(flow) } : {}),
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
    const sets = doneCount === 0 ? '' : doneCount === 1 ? 'The set you ticked' : `The ${doneCount} sets you ticked`;
    const what = anyCardio ? (sets ? `${sets} and your cardio` : 'Your cardio') : sets;
    if (what && !(await confirmDestructive('Discard this workout?', `${what} will not be saved.`, 'Discard'))) return;
    if (anyCardio) props.cardio?.onChange({});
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
            <Button label="Back" variant="outline" disabled={at === 0} onPress={() => move(at - 1)} style={{ flex: 1 }} />
            {at < steps.length - 1 ? (
              <Button label={'cardio' in steps[at + 1] ? 'Next: cardio' : 'Next exercise'} onPress={() => move(at + 1)} style={{ flex: 2 }} />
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
            Exercise {at + 1} of {steps.length}
          </Text>
        </View>
        <Button label="Pause" variant="ghost" onPress={onCancel} style={{ minHeight: 44 }} />
      </View>
      {boot.resumed ? <Tip>Picked up where you left off.</Tip> : null}
      {flow.short ? <Tip>Short version: one set of each main move, about 15 minutes. A short workout counts.</Tip> : null}

      <View style={{ flexDirection: 'row', gap: 6 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {steps.map((_, i) => (
          <View key={i} style={[styles.pip, { backgroundColor: i <= at ? colors.blue : colors.line }]} />
        ))}
      </View>

      {note ? (
        <Text style={type.body} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}
      {onCardio && atCardio !== null ? (
        <CardioStep
          key={`cardio-${atCardio}`}
          planned={onCardio}
          history={history}
          done={cardioDone[atCardio] ?? null}
          typed={typed[atCardio] ?? null}
          onType={(form) => {
            setError(null);
            setTyped({ ...typed, [atCardio]: form });
            // Fixing a number after it is checked off changes what is kept, as soon as it makes sense.
            if (cardioDone[atCardio] && 'entry' in fromForm(form)) keepDone({ ...cardioDone, [atCardio]: form });
          }}
          onCheck={checkCardio}
          onUncheck={() => {
            const { [atCardio]: _gone, ...rest } = cardioDone;
            const { [atCardio]: _typed, ...others } = typed;
            setTyped(others);
            keepDone(rest);
          }}
        />
      ) : (
        <ExerciseCard
          key={`${item.slot}-${item.exercise.name}`}
          item={item}
          flow={flow}
          first={at === 0}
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
      )}

      {atCardio === null && canShorten(flow, scanned) ? (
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
      {atCardio === null && flow.short ? (
        <Button
          label="Do the full workout instead"
          variant="ghost"
          onPress={() => {
            setNote(null);
            setFlow((f) => toFull(f, startFlow(day, loadFor).items));
          }}
        />
      ) : null}
      {doneCount > 0 || anyCardio || boot.resumed ? <Button label="Discard this workout" variant="ghost" onPress={discard} /> : null}
    </Screen>
  );
}

type StepProps = {
  planned: PlanCardio;
  history: WorkoutSession[];
  done: CardioForm | null;
  typed: CardioForm | null;
  onType(form: CardioForm): void;
  onCheck(form: CardioForm): void;
  onUncheck(): void;
};

/** Cardio as one of the exercises: its numbers from last time, and a check when it is done. */
function CardioStep({ planned, history, done, typed, onType, onCheck, onUncheck }: StepProps) {
  const form = typed ?? done ?? startForm(planned, history);
  const same = form.machine === planned.machine;
  return (
    <>
      <CardioFields
        form={form}
        title={same ? planned.name : undefined}
        cue={same ? planned.cue : undefined}
        goal={same ? planGoal(planned) : undefined}
        last={lastPlainCardio(history, form)}
        onChange={(next) => onType(next.machine === form.machine && next.name === form.name ? next : formLikeLast({ machine: next.machine }, history))}
      />
      {done ? (
        <View style={styles.checked} accessibilityLiveRegion="polite">
          <Text style={[type.body, { flex: 1, color: colors.green, fontWeight: '700' }]}>Checked off</Text>
          <Button label="Take the check off" variant="ghost" onPress={onUncheck} style={{ minHeight: 44 }} />
        </View>
      ) : (
        <Button label="Check it off" variant="outline" accessibilityHint="Ticks your cardio off with these numbers." onPress={() => onCheck(form)} />
      )}
    </>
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
      {ex.cue ? (
        <Text style={type.body}>
          <Text style={{ fontWeight: '700' }}>Cue: </Text>
          {ex.cue}
        </Text>
      ) : null}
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
        {startsAt(suggestion, item.rows) ? suggestion.reason : 'First time: focus on form.'} {suggestion.plan}
      </Tip>
      {!coach?.birthYear && first ? (
        forName ? (
          <Text style={type.small}>Ask {forName} to add their age in Valentior so Val can pace their weights.</Text>
        ) : (
          <Button label="Add your age so Val can pace your weights" variant="ghost" onPress={() => router.push('/about-you')} />
        )
      ) : null}
    </>
  );
  const sets = (
    <>
      <StartingWeight exercise={ex} rows={item.rows} history={history} coach={coach} forName={forName} onUse={onLoad} />
      <SuggestedLoad suggestion={suggestion} rows={item.rows} last={lastSetsFor(history, ex.name)} timed={ex.timed} who={forName} onUse={() => onLoad(suggestion)} />
      <SetList
        rows={item.rows}
        last={lastSetsFor(history, ex.name)}
        timed={ex.timed}
        askWeight={ex.own && ex.startWeightLb === 0 && !lastSetsFor(history, ex.name).length}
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
  checked: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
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
