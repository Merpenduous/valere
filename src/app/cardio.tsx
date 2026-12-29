import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { CardioFields } from '@/components/cardio-fields';
import { Button, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { newSessionId } from '@/components/workout-logger';
import { space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { type CardioForm, cardioTitle, emptyForm, formFromPlan, formLikeLast, fromForm, lastPlainCardio, planGoal, startForm } from '@/lib/cardio';
import { RUNNING_ID } from '@/lib/exercise-progress';
import { saveProgressPick } from '@/lib/progress-pick';
import type { Store } from '@/lib/store';
import type { CardioEntry, PlanDay, WorkoutSession } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

type Params = {
  /** Plan day this cardio belongs to. Fills in what Val planned. */
  day?: string;
  /** A workout saved a moment ago: the cardio is added to it instead of making a second workout. */
  session?: string;
  /** Group mate being logged for. */
  userId?: string;
  name?: string;
};

/**
 * Log cardio: a plan day that is only cardio, or the finisher after the lifts
 * when logging someone's own plan for them. Other cardio is logged in the
 * workout it belongs to.
 */
export default function CardioScreen() {
  const params = useLocalSearchParams<Params>();
  const store = useStore();
  const forUser = params.userId || store.userId;
  const { data, error } = useFocusData(async () => {
    const [plan, history] = await Promise.all([store.getPlan(forUser), store.listSessions(forUser)]);
    return { plan, history };
  });

  if (error) {
    return (
      <Screen>
        <CoachCard title="Can’t open cardio">{error}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;
  const day = data.plan?.days.find((d) => d.id === params.day) ?? null;
  const base = params.session ? (data.history.find((s) => s.id === params.session) ?? null) : null;
  return <Logger store={store} forUser={forUser} name={params.name} day={day} base={base} history={data.history} />;
}

type LoggerProps = {
  store: Store;
  forUser: string;
  name?: string;
  day: PlanDay | null;
  /** The just-finished strength workout this cardio is added to, if any. */
  base: WorkoutSession | null;
  history: WorkoutSession[];
};

function Logger({ store, forUser, name, day, base, history }: LoggerProps) {
  const planned = day?.cardio ?? [];
  const [forms, setForms] = useState<CardioForm[]>(() => (planned.length ? planned.map((c) => (c.run ? formFromPlan(c) : startForm(c, history))) : [emptyForm()]));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = name ? name.split(' ')[0] : null;

  // Your own workout ends on the finish screen, whether the cardio was logged or skipped.
  const done = () => {
    if (first) router.back();
    else if (base) router.replace({ pathname: '/finish', params: { session: base.id } });
    else router.replace('/progress');
  };

  async function save() {
    const entries: CardioEntry[] = [];
    for (const f of forms) {
      const res = fromForm(f);
      if ('error' in res) return setError(res.error);
      entries.push(res.entry);
    }
    setSaving(true);
    setError(null);
    try {
      if (base) {
        await store.updateSession({ ...base, cardio: [...(base.cardio ?? []), ...entries] });
      } else {
        const total = entries.reduce((sum, e) => sum + e.durationSec, 0);
        const now = Date.now();
        await store.saveSession({
          id: newSessionId(),
          userId: forUser,
          loggedBy: store.userId,
          planDayId: day?.id ?? null,
          // A cardio-only plan day keeps the name Val gave it.
          title: day && day.exercises.length === 0 ? day.title : cardioTitle(entries),
          startedAt: new Date(now - total * 1000).toISOString(),
          finishedAt: new Date(now).toISOString(),
          sets: [],
          cardio: entries,
        });
      }
      // Progress opens on what was just logged, so it is there to see.
      if (!base && forUser === store.userId) saveProgressPick(store.userId, entries[0].run ? RUNNING_ID : `cardio:${entries[0].machine}`);
      done();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
      setSaving(false);
    }
  }

  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          <Button label="Save cardio" variant="success" onPress={save} loading={saving} />
          <Button label={base ? 'Skip cardio today' : 'Cancel'} variant="ghost" onPress={base ? done : () => router.back()} disabled={saving} />
          <ErrorText>{error}</ErrorText>
        </View>
      }>
      <Text style={type.display} accessibilityRole="header">
        {base ? 'Now your cardio' : 'Log cardio'}
      </Text>
      {first ? <Tip>Logging for {first}. It’s saved to their history, marked “logged by you”.</Tip> : null}
      {base ? <Text style={type.small}>Your sets are saved. Add this when you step off the machine.</Text> : null}

      {forms.map((form, i) => (
        <CardioFields
          key={i}
          form={form}
          title={planned[i] && planned[i].machine === form.machine ? planned[i].name : undefined}
          cue={planned[i] && planned[i].machine === form.machine ? planned[i].cue : undefined}
          goal={planned[i] && planned[i].machine === form.machine ? planGoal(planned[i]) : undefined}
          last={lastPlainCardio(history, form)}
          // Another machine starts at its own last time, not at this one's numbers.
          onChange={(next) => setForms((all) => all.map((f, j) => (j !== i ? f : (next.machine === f.machine && next.name === f.name) || next.run ? next : formLikeLast({ machine: next.machine }, history))))}
          onRemove={forms.length > 1 ? () => setForms((all) => all.filter((_, j) => j !== i)) : undefined}
        />
      ))}

      <Button label="+ Add another machine" variant="ghost" onPress={() => setForms((all) => [...all, emptyForm(all[all.length - 1]?.machine)])} />
    </Screen>
  );
}
