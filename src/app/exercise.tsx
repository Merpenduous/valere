import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { CardioFields } from '@/components/cardio-fields';
import { HowToLink } from '@/components/how-to-link';
import { PersonPills } from '@/components/person-pills';
import { RestBar } from '@/components/rest-bar';
import { Button, Card, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { ExerciseCard, newSessionId } from '@/components/workout-logger';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { type CardioForm, cardioLabel, entrySummary, formLikeLast, fromForm, isCardioMachine, lastPlainCardio, planCardioLabel, planGoal, startForm } from '@/lib/cardio';
import type { CoachProfile } from '@/lib/coach';
import { allDayLogs, cardioLogged, type DayLog, dayLogsFor, findMove, flowFor, keepCardio, keepMine, type Mine, mineFor, newLog, savedFor, saveDayLog, withYourMove } from '@/lib/day-log';
import { keepSwap } from '@/lib/keep-plan';
import { startWith } from '@/lib/last-time';
import { swapAnswersFrom } from '@/lib/plan';
import { isExtra } from '@/lib/plan-cardio';
import { addRest, type Rest, restSecondsFor, startRest } from '@/lib/rest-timer';
import { dateKey } from '@/lib/sleep';
import type { Store } from '@/lib/store';
import { exerciseOpened, forgetToday, keepToday, keptToday, loadPeople, loadToday, type Person, type TodayData } from '@/lib/today-data';
import type { CardioMachine, PlanDay, WorkoutSession } from '@/lib/types';
import { clearDraft } from '@/lib/workout-draft';
import {
  addSet,
  dropMove,
  goTo,
  isAdded,
  newRows,
  planNowUses,
  setEffort,
  setLabel,
  setLoad,
  setReps,
  setsDone,
  setsLeft,
  setWeight,
  swapMove,
  toggleSet,
  type WorkoutFlow,
} from '@/lib/workout-flow';

type Params = {
  day: string;
  /** The move: its name, and its place on the plan day. */
  name?: string;
  slot?: string;
  /** Cardio instead of a move: its place on the plan day, or past it for cardio that is only for today. */
  cardio?: string;
  /** For cardio that is only for today and isn't logged yet: which machine, or the name of their own. */
  machine?: string;
  /** A workout on another day: look, but nothing to tick. */
  look?: string;
};

/** One exercise from Today: its sets, weight and reps (or time), for you or for someone you log for. */
export default function ExerciseScreen() {
  const params = useLocalSearchParams<Params>();
  const store = useStore();
  const [data, setData] = useState<TodayData | null>(() => keptToday(store));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => exerciseOpened(), []);
  useEffect(() => {
    if (data) return;
    let live = true;
    loadToday(store).then(
      (d) => {
        if (!live) return;
        keepToday(store, d);
        setData(d);
      },
      (e) => live && setError(e instanceof Error ? e.message : 'Could not load. Try again.'),
    );
    return () => {
      live = false;
    };
  }, [data, store]);

  const day = data?.plan?.days.find((d) => d.id === params.day);
  if (error || (data && !day)) {
    return (
      <Screen footer={<Button label="Back" onPress={close} />}>
        <CoachCard title="Can’t open that exercise">{error ?? 'Your plan has changed since.'}</CoachCard>
      </Screen>
    );
  }
  if (!data || !day) return <Loading />;
  if (params.cardio !== undefined) return <CardioLog store={store} data={data} day={day} index={Number(params.cardio) || 0} look={params.look === '1'} start={params.name ? { machine: 'other', name: params.name } : isCardioMachine(params.machine) ? { machine: params.machine } : null} />;
  const move = { name: params.name ?? day.exercises[0]?.name ?? '', slot: Number(params.slot) || 0 };
  return params.look === '1' ? <Look data={data} day={day} move={move} /> : <Log store={store} data={data} day={day} start={move} />;
}

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/** What is known about someone being logged for. When they don't share their history it is what you logged for them on this phone, or empty. */
type Known = { history: WorkoutSession[]; coach: CoachProfile | null; shared: boolean };

/** The people to offer, looked up in the background so your own sets never wait for them. */
function usePeople(store: Store) {
  const [people, setPeople] = useState<Person[] | null>(null);
  useEffect(() => {
    let live = true;
    loadPeople(store).then(
      (list) => live && setPeople(list),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [store]);
  return people;
}

const doneOf = (flow: WorkoutFlow | null | undefined, move: { name: string; slot: number }): string | null => {
  const rows = flow?.items[findMove(flow, move)]?.rows ?? [];
  const done = rows.filter((r) => r.done).length;
  return done ? `${done} of ${rows.length}` : null;
};

const notAllowed = (p: Person) => `${p.name} hasn’t let you log for them yet. They can turn on “Let them log for me” for your group, on their own Partners tab.`;

type LogProps = { store: Store; data: TodayData; day: PlanDay; start: { name: string; slot: number } };

function Log({ store, data, day, start }: LogProps) {
  const me = store.userId;
  const people = usePeople(store);
  const [move, setMove] = useState(start);
  const [who, setWho] = useState(me);
  const [mine, setMine] = useState<Mine>(() => mineFor(day, me, data.sessions, new Date(), startWith(data.sessions, data.coach)));
  const [logs, setLogs] = useState<Record<string, DayLog>>(() =>
    Object.fromEntries(dayLogsFor(allDayLogs(me), day.id, dateKey(new Date())).filter((l) => l.flow).map((l) => [l.userId, l])),
  );
  const [known, setKnown] = useState<Record<string, Known>>({});
  const [rest, setRest] = useState<Rest | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const isMe = who === me;
  const person = people?.find((p) => p.userId === who);
  const history = isMe ? data.sessions : (known[who]?.history ?? []);
  const coach = isMe ? data.coach : (known[who]?.coach ?? null);
  const answers = swapAnswersFrom(isMe ? data.profile?.answers : null, coach);
  const loadFor = startWith(history, coach);
  const their = logs[who]?.flow;
  // A move you put in after their workout was started joins theirs when it is opened.
  const whole = isMe ? mine.flow : their && withYourMove(their, mine.flow, move.name, loadFor);
  const flow = whole ? goTo(whole, findMove(whole, move)) : null;
  const item = flow?.items[flow.index];

  async function pick(userId: string) {
    setNote(null);
    const p = people?.find((x) => x.userId === userId);
    if (p && !p.allowed) {
      setNote(notAllowed(p));
      return;
    }
    setRest(null);
    setWho(userId);
    if (userId === me || known[userId]) return;
    // They may share neither with you. You can still log for them, just without their past weights.
    const [shared, profile] = await Promise.all([store.listSessions(userId).catch(() => [] as WorkoutSession[]), store.getCoachProfile(userId).catch(() => null)]);
    const theirs = shared.length ? shared : savedFor(allDayLogs(me), userId, me);
    setKnown((k) => ({ ...k, [userId]: { history: theirs, coach: profile, shared: shared.length > 0 } }));
    setLogs((all) => {
      if (all[userId]) return all;
      // Cardio logged for them first is in a log of its own already, and their sets join it.
      const now = new Date();
      const log = dayLogsFor(allDayLogs(me), day.id, dateKey(now)).find((l) => l.userId === userId) ?? newLog(day, userId, p?.name ?? 'Partner', now, newSessionId);
      return { ...all, [userId]: { ...log, flow: flowFor(mine.flow, startWith(theirs, profile)) } };
    });
  }

  function change(next: WorkoutFlow) {
    const now = new Date();
    if (isMe) {
      setMine(keepMine(day, me, mine, next, now, newSessionId));
      return;
    }
    const log = logs[who];
    if (!log) return;
    const first = !log.unsaved && !log.flow?.items.some((i) => i.rows.some((r) => r.done));
    const kept: DayLog = {
      ...log,
      flow: next,
      startedAt: first ? now.toISOString() : log.startedAt,
      unsaved: next.items.some((i) => i.rows.some((r) => r.done)) || Object.keys(log.cardio).length > 0,
      savedAt: now.toISOString(),
    };
    saveDayLog(me, kept);
    setLogs({ ...logs, [who]: kept });
  }

  const at = mine.flow.items.findIndex((i) => i.exercise.name.toLowerCase() === move.name.toLowerCase());
  const next = mine.flow.items[(at < 0 ? findMove(mine.flow, move) : at) + 1] ?? null;

  function goNext() {
    if (!next) return;
    setNote(null);
    setMove({ name: next.exercise.name, slot: next.slot });
  }

  return (
    <Screen
      footer={
        <>
          {rest ? (
            <RestBar key={rest.startedAt} rest={rest} onMore={() => setRest((r) => (r ? addRest(r, Date.now(), 30) : r))} onDone={() => setRest(null)} />
          ) : null}
          <View style={styles.foot}>
            <Button label="Done" variant={next ? 'outline' : 'primary'} accessibilityHint="Back to Today. What you ticked is kept." onPress={close} style={{ flex: 1 }} />
            {next ? <Button label="Next exercise" accessibilityHint={next.exercise.name} onPress={goNext} style={{ flex: 2 }} /> : null}
          </View>
        </>
      }>
      <Text style={type.small}>{day.title}</Text>
      {store.social ? (
        <PersonPills
          me={me}
          people={people ?? []}
          who={who}
          note={(id) => doneOf(id === me ? mine.flow : logs[id]?.flow, move)}
          onPick={pick}
          onAdd={people && !people.length ? () => router.dismissTo('/partners') : undefined}
        />
      ) : null}
      {note ? (
        <Text style={type.body} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}
      {!isMe && person ? (
        <View style={styles.banner} accessibilityLiveRegion="polite">
          <Text style={styles.bannerText}>
            Logging for {person.name}.
            {!known[who] || known[who].shared ? '' : known[who].history.length ? ' Filled in from the last time you logged for them here.' : ' Valentior can’t see their past workouts, so check the weight suits them.'}
          </Text>
        </View>
      ) : null}
      {flow && item && whole ? (
        <ExerciseCard
          key={`${who}-${item.slot}-${item.exercise.name}`}
          item={item}
          flow={flow}
          setsFirst
          first={isMe && item.slot === 0}
          history={history}
          coach={coach}
          answers={answers}
          forName={isMe ? undefined : person?.name}
          onToggle={(i) => {
            const row = item.rows[i];
            change(toggleSet(flow, i));
            setRest(row.done || setsLeft(flow) <= 1 ? null : startRest(Date.now(), restSecondsFor({ ...item.exercise, weightLb: row.weightLb })));
          }}
          onWeight={(i, w) => change(setWeight(flow, i, w))}
          onReps={(i, n) => change(setReps(flow, i, n))}
          onLoad={(load) => change(setLoad(flow, load))}
          onAddSet={() => change(addSet(flow))}
          onEffort={(e) => change(setEffort(flow, e))}
          onSwap={(other) => {
            const kept = item.rows.filter((r) => r.done).length;
            change(swapMove(flow, other, loadFor));
            setMove({ name: other.name, slot: item.slot });
            setNote(kept ? `Swapped for today. What was done of ${item.exercise.name} is kept.` : 'Swapped for today.');
          }}
          onKeep={
            isMe && item.from
              ? async () => {
                  const from = item.from?.name ?? '';
                  const plan = await keepSwap(store, day.id, item.slot, from, item.exercise);
                  keepToday(store, { ...data, plan });
                  change(planNowUses(flow, item.slot, item.exercise.name));
                  setNote(`${item.exercise.name} is in your plan now, in place of ${from}.`);
                }
              : undefined
          }
        />
      ) : (
        <Loading />
      )}
      {isMe && item && isAdded(item) && !item.rows.some((r) => r.done) ? (
        <Button
          label="Take it off today"
          variant="ghost"
          onPress={() => {
            const next = dropMove(mine.flow, item.exercise.name);
            // Nothing ticked and nothing else added: the workout is as the plan has it again.
            if (setsDone(next) === 0 && !next.items.some(isAdded)) clearDraft(me, me, day.id);
            else keepMine(day, me, mine, next, new Date(), newSessionId);
            close();
          }}
        />
      ) : null}
    </Screen>
  );
}

/** A move on a workout that isn't today's: what to expect, and nothing to tick by mistake. */
function Look({ data, day, move }: { data: TodayData; day: PlanDay; move: { name: string; slot: number } }) {
  const ex = day.exercises.find((e) => e.name === move.name) ?? day.exercises[move.slot] ?? day.exercises[0];
  if (!ex) return null;
  const rows = newRows(Math.max(1, ex.sets), startWith(data.sessions, data.coach)(ex));
  return (
    <Screen footer={<Button label="Done" onPress={close} />}>
      <Text style={type.small}>{day.title}</Text>
      <Card>
        <Text style={[type.display, { fontSize: 24 }]} accessibilityRole="header">
          {ex.name}
        </Text>
        {ex.cue ? (
          <Text style={type.body}>
            <Text style={{ fontWeight: '700' }}>Cue: </Text>
            {ex.cue}
          </Text>
        ) : null}
        <HowToLink name={ex.name} cue={ex.cue} />
        {rows.map((row, i) => (
          <View key={i} style={styles.line}>
            <Text style={type.heading}>Set {i + 1}</Text>
            <Text style={[type.body, { flexShrink: 1 }]}>{setLabel(row, ex.timed)}</Text>
          </View>
        ))}
        <Text style={type.small}>Going by your workouts so far. It may change by then.</Text>
      </Card>
    </Screen>
  );
}

type CardioProps = { store: Store; data: TodayData; day: PlanDay; index: number; look: boolean; start: { machine: CardioMachine; name?: string } | null };

/**
 * Cardio in today's workout: its time and distance, and whatever the machine
 * showed, with last time's numbers filled in. An `index` past the plan's own is
 * cardio that is only for today.
 */
function CardioLog({ store, data, day, index, look, start }: CardioProps) {
  const me = store.userId;
  const planned = day.cardio?.[index] ?? null;
  const people = usePeople(store);
  const [who, setWho] = useState(me);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [logs, setLogs] = useState<Record<string, DayLog>>(() => Object.fromEntries(dayLogsFor(allDayLogs(me), day.id, dateKey(new Date())).map((l) => [l.userId, l])));
  const [forms, setForms] = useState<Record<string, CardioForm>>({});
  const [histories, setHistories] = useState<Record<string, WorkoutSession[]>>({});
  const [mine] = useState(() => mineFor(day, me, data.sessions, new Date(), startWith(data.sessions, data.coach)));

  if (!planned && !isExtra(index)) return null;
  const isMe = who === me;
  const history = isMe ? data.sessions : (histories[who] ?? []);
  const log = logs[who] ?? null;
  const base = isMe ? mine.base : null;
  const logged = cardioLogged(day, index, log, base);
  // Already in the history: that is where it is changed, so it is never added twice.
  const saved = logged !== null && !log?.cardio[index];
  // Cardio only for today that someone else has logged already is the same thing for the next person.
  const other = Object.values(logs).find((l) => l.cardio[index])?.cardio[index];
  const elsewhere = other ? { machine: other.machine, ...(other.name ? { name: other.name } : {}) } : null;
  const form = forms[who] ?? log?.cardio[index] ?? (planned ? startForm(planned, history) : formLikeLast(elsewhere ?? start ?? { machine: 'treadmill' }, history));
  const person = people?.find((p) => p.userId === who);

  async function pick(id: string) {
    const p = people?.find((x) => x.userId === id);
    setError(null);
    setNote(p && !p.allowed ? notAllowed(p) : null);
    if (p && !p.allowed) return;
    if (id !== me && !histories[id]) {
      // Their own last time, or what was logged for them here when they don't share it.
      const shared = await store.listSessions(id).catch(() => [] as WorkoutSession[]);
      setHistories((all) => ({ ...all, [id]: shared.length ? shared : savedFor(allDayLogs(me), id, me) }));
    }
    setWho(id);
  }

  function keep(cardio: Record<string, CardioForm>) {
    const now = new Date();
    const fresh = () => ({ ...newLog(day, who, isMe ? 'You' : (person?.name ?? 'Partner'), now, newSessionId), ...(isMe && mine.sessionId ? { sessionId: mine.sessionId } : {}) });
    const next = keepCardio(me, logs[who] ?? fresh(), cardio, now);
    setLogs({ ...logs, [who]: next });
  }

  function add() {
    const res = fromForm(form);
    if ('error' in res) return setError(res.error);
    keep({ ...(log?.cardio ?? {}), [index]: form });
    close();
  }

  const title = (
    <>
      <Text style={type.small}>{day.title}</Text>
      <Text style={[type.display, { fontSize: 24 }]} accessibilityRole="header">
        {planned?.name ?? cardioLabel(form)}
      </Text>
    </>
  );

  if (look) {
    if (!planned) return null;
    return (
      <Screen footer={<Button label="Done" onPress={close} />}>
        {title}
        <Card>
          <Text style={type.body}>{planCardioLabel(planned)}</Text>
          {planned.cue ? <Tip>{planned.cue}</Tip> : null}
          <HowToLink machine={planned.machine} name={planned.name} cue={planned.cue} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        <>
          {saved ? null : <Button label={log?.cardio[index] ? 'Save the change' : 'Check it off'} accessibilityHint="Ticks it off in today’s workout." onPress={add} />}
          {log?.cardio[index] && log.unsaved ? (
            <Button
              label="Take the check off"
              variant="ghost"
              onPress={() => {
                const { [index]: _gone, ...rest } = log.cardio;
                keep(rest);
                close();
              }}
            />
          ) : (
            <Button label={saved ? 'Done' : 'Cancel'} variant={saved ? 'primary' : 'ghost'} onPress={close} />
          )}
          <ErrorText>{error}</ErrorText>
        </>
      }>
      {title}
      {store.social ? (
        <PersonPills
          me={me}
          people={people ?? []}
          who={who}
          note={(id) => (cardioLogged(day, index, logs[id] ?? null, id === me ? mine.base : null) ? 'Done' : null)}
          onPick={pick}
        />
      ) : null}
      {note ? <Text style={type.body}>{note}</Text> : null}
      {!isMe && person ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>Logging for {person.name}.</Text>
        </View>
      ) : null}
      {saved && logged ? (
        <Card>
          <Text style={type.heading}>Saved with today’s workout</Text>
          <Text style={type.body}>{entrySummary(logged)}</Text>
          {base ? (
            <Button label="Fix it" variant="outline" onPress={() => {
                forgetToday();
                router.replace({ pathname: '/session/[id]', params: { id: base.id } });
              }} style={{ minHeight: 48 }} />
          ) : null}
        </Card>
      ) : (
        <CardioFields
          key={who}
          form={form}
          title={planned && form.machine === planned.machine ? planned.name : undefined}
          cue={planned && form.machine === planned.machine ? planned.cue : undefined}
          goal={planned && form.machine === planned.machine ? planGoal(planned) : undefined}
          last={lastPlainCardio(history, form)}
          onChange={(f) => {
            setError(null);
            // Another machine starts at its own last time, not at this one's numbers.
            setForms({ ...forms, [who]: f.machine === form.machine && f.name === form.name ? f : formLikeLast({ machine: f.machine }, history) });
          }}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  foot: { flexDirection: 'row', gap: space.sm },
  banner: { backgroundColor: colors.green, borderRadius: 14, paddingHorizontal: space.md, paddingVertical: 10 },
  bannerText: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: '#FFFFFF' },
  line: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space.md, borderTopWidth: 1, borderTopColor: colors.line },
});
