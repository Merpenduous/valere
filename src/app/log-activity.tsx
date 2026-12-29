import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { CardioFields, Field } from '@/components/cardio-fields';
import { DayChoice } from '@/components/day-choice';
import { OwnList } from '@/components/own-list';
import { TypeCheck } from '@/components/type-check';
import { Button, Card, Chip, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { newSessionId } from '@/components/workout-logger';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { type CardioForm, fromForm, lastPlainCardio, machineSpec } from '@/lib/cardio';
import { retype, suggestType, typeLabel, type TypeSuggestion } from '@/lib/cardio-type';
import { daysBetween } from '@/lib/days';
import { keepOwnCardio, MAX_OWN_NAME, type OwnExercise, ownExercisesFor, type OwnKind, type Picked } from '@/lib/own-exercises';
import { saveProgressPick } from '@/lib/progress-pick';
import {
  activityForm,
  entryFor,
  extraSummary,
  GYM_MACHINES,
  hasPersonal,
  MAX_SETS,
  namesList,
  pickActivity,
  pickedName,
  type QuickEntry,
  quickPicks,
  quickProgressId,
  quickSession,
  quickTitle,
  savedOn,
  type SetForm,
  setsFrom,
  startSets,
  whenDone,
} from '@/lib/quick-log';
import type { Store } from '@/lib/store';
import { forgetToday, loadPeople, type Person } from '@/lib/today-data';
import type { WorkoutSession } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

/**
 * Log something done on the spot: a family walk, a bike ride, a few push-ups.
 * It needs no plan and never changes one. Pick what it was, say how much, on
 * which day and, for cardio, who came along. A quick button on Today says what
 * it was with `cardio`, so only the rest is asked.
 */
export default function LogActivityScreen() {
  const { cardio } = useLocalSearchParams<{ cardio?: string }>();
  const store = useStore();
  const { data, error, reload } = useFocusData(async () => {
    const [sessions, own] = await Promise.all([
      store.listSessions(),
      // Only a shortcut to names used before: without it the screen still works.
      ownExercisesFor(store).list().catch(() => [] as OwnExercise[]),
    ]);
    return { sessions, own };
  });
  if (error && !data) {
    return (
      <Screen footer={<Button label="Back" variant="ghost" onPress={close} />}>
        <CoachCard title="Can’t open this">{error}</CoachCard>
        <Button label="Try again" variant="outline" onPress={reload} />
      </Screen>
    );
  }
  if (!data) return <Loading />;
  return <LogActivity store={store} sessions={data.sessions} own={data.own} from={cardio} reload={reload} />;
}

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

type Props = { store: Store; sessions: WorkoutSession[]; own: OwnExercise[]; from?: string; reload(): void };
type Saved = { title: string; sum: string; where: string; mineId: string | null };

function LogActivity({ store, sessions, own, from, reload }: Props) {
  const [start] = useState(() => (from ? pickActivity(from, 'cardio', own, sessions, new Date()) : null));
  const [picked, setPicked] = useState<Picked | null>(start && !('error' in start) ? start : null);
  // Picked by the button that opened this, so going back goes back to Today.
  const [byButton, setByButton] = useState(picked !== null);
  const [saved, setSaved] = useState<Saved | null>(null);

  if (saved) {
    return (
      <Screen
        footer={
          <View style={{ gap: space.sm }}>
            <Button label="Done" onPress={close} />
            <Button
              label="Log something else"
              variant="ghost"
              onPress={() => {
                setSaved(null);
                setPicked(null);
                setByButton(false);
                reload();
              }}
            />
          </View>
        }>
        <Text style={type.display} accessibilityRole="header">
          Logged
        </Text>
        <Card>
          <Text style={type.title}>{saved.title}</Text>
          <Text style={[type.body, { fontWeight: '700' }]}>{saved.sum}</Text>
          <Text style={type.body} accessibilityLiveRegion="polite">
            {saved.where}
          </Text>
          {saved.mineId ? (
            <Button
              label="Change or delete it"
              variant="outline"
              onPress={() => router.replace({ pathname: '/session/[id]', params: { id: saved.mineId! } })}
              style={{ minHeight: 48, marginTop: space.xs }}
            />
          ) : null}
        </Card>
      </Screen>
    );
  }
  if (!picked) return <Pick sessions={sessions} own={own} problem={start && 'error' in start ? start.error : null} reload={reload} onPick={setPicked} />;
  const again = () => {
    setPicked(null);
    setByButton(false);
  };
  return <Fill store={store} sessions={sessions} picked={picked} onBack={byButton ? close : again} onSwitch={again} onSaved={setSaved} />;
}

// ---------- What was it? ----------

type PickProps = { sessions: WorkoutSession[]; own: OwnExercise[]; problem: string | null; reload(): void; onPick(p: Picked): void };

function Pick({ sessions, own, problem, reload, onPick }: PickProps) {
  const [kind, setKind] = useState<OwnKind>('cardio');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(problem);
  const [managing, setManaging] = useState(false);
  const mine = own.filter((e) => e.kind === kind);

  function pick(typed: string) {
    const res = pickActivity(typed, kind, own, sessions, new Date());
    if ('error' in res) setError(res.error);
    else onPick(res);
  }

  return (
    <Screen footer={<Button label="Cancel" variant="ghost" onPress={close} />}>
      <View>
        <Text style={type.display} accessibilityRole="header">
          Log an activity
        </Text>
        <Text style={type.small}>For anything outside your workouts. Your plan stays as it is.</Text>
      </View>
      <View style={styles.row}>
        {(['cardio', 'weights'] as const).map((k) => (
          <Chip
            key={k}
            label={k === 'weights' ? 'Weights' : 'Cardio'}
            selected={kind === k}
            onPress={() => {
              setKind(k);
              setError(null);
              setManaging(false);
            }}
          />
        ))}
      </View>

      <Card>
        <Text style={type.heading}>What did you do?</Text>
        <View style={styles.row}>
          {quickPicks(kind, own, sessions).map((n) => (
            <Chip key={n} label={n} selected={false} onPress={() => pick(n)} />
          ))}
        </View>
        <TextInput
          accessibilityLabel="Name of the activity"
          value={name}
          onChangeText={(t) => {
            setName(t);
            setError(null);
          }}
          maxLength={MAX_OWN_NAME}
          placeholder={kind === 'cardio' ? 'Or type it, e.g. Pickleball' : 'Or type it, e.g. Farmer carry'}
          placeholderTextColor={colors.placeholder}
          returnKeyType="next"
          onSubmitEditing={() => (name.trim() ? pick(name) : undefined)}
          style={styles.input}
        />
        <ErrorText>{error}</ErrorText>
        <Button label="Next" disabled={!name.trim()} onPress={() => pick(name)} />
      </Card>

      {kind === 'cardio' ? (
        <Card>
          <Text style={type.heading}>On a gym machine</Text>
          <View style={styles.row}>
            {GYM_MACHINES.map((id) => (
              <Chip key={id} label={machineSpec(id).label} selected={false} onPress={() => pick(machineSpec(id).label)} />
            ))}
          </View>
        </Card>
      ) : null}

      {managing ? (
        <OwnList key={kind} list={mine} all={own} sessions={sessions} busy={false} onPick={pick} onChanged={reload} />
      ) : mine.length ? (
        <Button label="Rename or remove a name you added" variant="ghost" onPress={() => setManaging(true)} style={{ minHeight: 44 }} />
      ) : null}
    </Screen>
  );
}

// ---------- How much, when and who ----------

type FillProps = { store: Store; sessions: WorkoutSession[]; picked: Picked; onBack(): void; onSwitch(): void; onSaved(s: Saved): void };

function Fill({ store, sessions, picked, onBack, onSwitch, onSaved }: FillProps) {
  const me = store.userId;
  const timed = picked.kind === 'weights' && picked.exercise.timed === true;
  // The day it was opened on, so "Yesterday" still means the same day if midnight passes before it is saved.
  const [opened] = useState(() => new Date());
  const [back, setBack] = useState(0);
  const [form, setForm] = useState<CardioForm | null>(() => (picked.kind === 'cardio' ? activityForm(picked, sessions) : null));
  const [rows, setRows] = useState<SetForm[]>(() => (picked.kind === 'weights' ? startSets(sessions, picked.exercise.name) : []));
  const [people, setPeople] = useState<Person[]>([]);
  const [who, setWho] = useState<string[]>([me]);
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The pace says it was something else, so that is asked once before it is saved. */
  const [ask, setAsk] = useState<TypeSuggestion | null>(null);
  const answered = useRef(false);
  // One id per person for as long as this is open, so trying again after a lost signal never logs it twice.
  const ids = useRef<Record<string, string>>({});
  const done = useRef<string[]>([]);
  const busy = useRef(false);

  useEffect(() => {
    let here = true;
    loadPeople(store).then(
      (list) => {
        if (here) setPeople(list);
      },
      () => undefined,
    );
    return () => {
      here = false;
    };
  }, [store]);

  const nameOf = (id: string) => people.find((p) => p.userId === id)?.name ?? 'them';
  const last = form && picked.kind === 'cardio' && !form.run ? lastPlainCardio(sessions, form) : null;
  const read = form ? fromForm(form) : null;
  const entry: QuickEntry | null = read && 'entry' in read ? { cardio: read.entry } : null;

  function toggle(p: Pick<Person, 'userId' | 'name' | 'allowed'>) {
    if (saving || done.current.length) return;
    setNote(p.allowed ? null : `${p.name} hasn’t let you log for them yet. They can turn on “Let them log for me” for your group, on their own Partners tab.`);
    if (p.allowed) setWho((all) => (all.includes(p.userId) ? all.filter((id) => id !== p.userId) : [...all, p.userId]));
  }

  /** `as` is what they said it was, when the numbers looked like something else. */
  async function save(as?: TypeSuggestion | null) {
    if (busy.current) return;
    setAsk(null);
    if (as !== undefined) answered.current = true;
    const now = new Date();
    const filled = form && as ? retype(form, as.to) : form;
    if (as) setForm(filled);
    let what: QuickEntry;
    if (picked.kind === 'weights') {
      const res = setsFrom(rows, picked.exercise.name, timed);
      if ('error' in res) return setError(res.error);
      what = { name: picked.exercise.name, sets: res.sets };
    } else {
      const res = fromForm(filled!);
      if ('error' in res) return setError(res.error);
      what = { cardio: res.entry };
    }
    if (!who.length) return setError('Pick who did it.');
    const doubt = filled && !answered.current ? suggestType(filled) : null;
    if (doubt) return setAsk(doubt);
    busy.current = true;
    setSaving(true);
    setError(null);
    const ago = back + Math.max(0, daysBetween(opened, now));
    const when = whenDone(now, ago, 'cardio' in what ? what.cardio.durationSec : 0, sessions);
    const left = who.filter((id) => !done.current.includes(id));
    const list = left.map((userId) => quickSession(entryFor(what, userId, who, me), { id: (ids.current[userId] ??= newSessionId()), userId, loggedBy: me }, when));
    const results = await Promise.allSettled(list.map((s) => store.saveSession(s)));
    done.current = [...done.current, ...left.filter((_, i) => results[i].status === 'fulfilled')];
    forgetToday();
    if (done.current.includes(me)) saveProgressPick(me, quickProgressId(what));
    const failed = who.filter((id) => !done.current.includes(id));
    if (failed.length) {
      const others = failed.filter((id) => id !== me);
      setError(
        `Couldn’t save ${failed.includes(me) && !others.length ? 'it' : `for ${namesList(failed.map((id) => (id === me ? 'you' : nameOf(id))))}`}. ${done.current.length ? 'The rest is saved. ' : ''}Check your signal and tap Save again.${others.length ? ' If it keeps failing, they may have turned off “Let them log for me”.' : ''}`,
      );
      busy.current = false;
      setSaving(false);
      return;
    }
    // Only so it is offered again. It is in the history already, so this failing loses nothing.
    if (picked.kind === 'cardio' && filled && typeLabel(filled) !== pickedName(picked)) {
      if (filled.name) await keepOwnCardio(store, filled.name, now).catch(() => undefined);
    } else if (picked.own) await ownExercisesFor(store).put(picked.own).catch(() => undefined);
    const others = who.filter((id) => id !== me).map(nameOf);
    const mine = who.includes(me);
    onSaved({
      title: quickTitle(what),
      sum: extraSummary(quickSession(what, { id: '', userId: me, loggedBy: me }, when)),
      where: `Saved to ${namesList([...(mine ? ['your'] : []), ...others.map((n) => `${n}’s`)])} history, ${savedOn(now, ago)}. ${mine ? 'It’s on Progress too, and your plan is unchanged.' : 'Their plan is unchanged.'}`,
      mineId: mine ? ids.current[me] : null,
    });
  }

  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          <ErrorText>{error}</ErrorText>
          <Button label="Save" variant="success" onPress={() => save()} loading={saving} />
          <Button label="Back" variant="ghost" onPress={onBack} disabled={saving} />
        </View>
      }>
      <Text style={type.display} accessibilityRole="header">
        {form ? typeLabel(form) : pickedName(picked)}
      </Text>

      <Card>
        <Text style={type.heading}>When</Text>
        <DayChoice now={opened} back={back} onChange={setBack} />
      </Card>

      {picked.kind === 'cardio' && people.length ? (
        <Card>
          <Text style={type.heading}>Who did it?</Text>
          <View style={styles.row}>
            {[{ userId: me, name: 'You', allowed: true }, ...people].map((p) => (
              <Pressable
                key={p.userId}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: who.includes(p.userId) }}
                accessibilityLabel={`${p.name}${p.allowed ? '' : ', can’t log for them yet'}`}
                onPress={() => toggle(p)}
                style={({ pressed }) => [styles.pill, who.includes(p.userId) && styles.on, !p.allowed && styles.off, pressed && { opacity: 0.7 }]}>
                <Text style={[styles.pillText, who.includes(p.userId) && { color: '#FFFFFF' }]}>{p.name}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={type.small}>Tap everyone who came. Each gets it in their own history, marked “logged by you”.</Text>
          {note ? <Tip>{note}</Tip> : null}
          {who.length > 1 && entry && hasPersonal(entry) ? <Text style={type.small}>Heart rate and calories are saved {who.includes(me) ? 'for you only' : 'only when one person is picked'}.</Text> : null}
        </Card>
      ) : null}

      {form ? (
        <CardioFields form={form} onChange={(f) => { setForm(f); setError(null); }} title="How long, how far" last={last} onSwitch={onSwitch} />
      ) : (
        <Sets rows={rows} timed={timed} onChange={(r) => { setRows(r); setError(null); }} />
      )}
      {ask ? <TypeCheck ask={ask} onYes={() => save(ask)} onNo={() => save(null)} onClose={() => setAsk(null)} /> : null}
    </Screen>
  );
}

/** The sets that were done, one row each. A new row starts as a copy of the one above it. */
function Sets({ rows, timed, onChange }: { rows: SetForm[]; timed: boolean; onChange(rows: SetForm[]): void }) {
  const change = (at: number, patch: Partial<SetForm>) => onChange(rows.map((r, i) => (i === at ? { ...r, ...patch } : r)));
  return (
    <Card>
      <Text style={type.heading}>Your sets</Text>
      <Text style={type.small}>Leave the weight empty if you used none.</Text>
      {rows.map((r, i) => (
        <View key={i} style={styles.set}>
          <View style={styles.setHead}>
            <Text style={[type.body, { fontWeight: '700' }]}>Set {i + 1}</Text>
            {rows.length > 1 ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove set ${i + 1}`} hitSlop={8} onPress={() => onChange(rows.filter((_, j) => j !== i))}>
                <Text style={[type.small, { color: colors.blue, fontWeight: '700' }]}>Remove</Text>
              </Pressable>
            ) : null}
          </View>
          <View style={styles.fields}>
            <Field label="Weight" unit="lb" value={r.weight} placeholder="–" keyboard="decimal-pad" onChange={(t) => change(i, { weight: t.replace(/[^0-9.]/g, '') })} accessibilityLabel={`Set ${i + 1} weight in pounds`} />
            <Field label={timed ? 'Held for' : 'Reps'} unit={timed ? 'sec' : ''} value={r.reps} placeholder={timed ? '30' : '10'} keyboard="number-pad" onChange={(t) => change(i, { reps: t.replace(/[^0-9]/g, '') })} accessibilityLabel={`Set ${i + 1} ${timed ? 'seconds' : 'reps'}`} />
          </View>
        </View>
      ))}
      {rows.length < MAX_SETS ? <Button label="+ Add a set" variant="ghost" onPress={() => onChange([...rows, { ...(rows[rows.length - 1] ?? { weight: '', reps: '' }) }])} style={{ minHeight: 44 }} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  input: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space.md,
    fontSize: 16,
    color: colors.ink,
  },
  pill: { minHeight: 44, maxWidth: '100%', justifyContent: 'center', paddingHorizontal: 16, borderRadius: 22, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.card },
  on: { backgroundColor: colors.blue, borderColor: colors.blue },
  off: { backgroundColor: 'transparent', borderStyle: 'dashed', opacity: 0.65 },
  pillText: { fontSize: 15, fontWeight: '700', color: colors.ink },
  set: { gap: space.xs, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: colors.line },
  setHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  fields: { flexDirection: 'row', gap: space.md },
});
