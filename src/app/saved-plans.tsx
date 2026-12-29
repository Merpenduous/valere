import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { DeletePlan } from '@/components/delete-plan';
import { PlanName } from '@/components/plan-name';
import { type PlanChoice, PlanQuestion } from '@/components/plan-question';
import { Button, Card, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import { plannedRunUnderWay, RUN_UNDER_WAY } from '@/lib/delete-plan';
import { bringBackPlan, fitLines, hasWorkouts, listDayNames, savePlanChange, workoutsOf } from '@/lib/keep-plan';
import { blackoutsOf, scheduleFor } from '@/lib/plan';
import { type EarlierPlan, newLimitations, newSavedPlan, savedAs, type SavedPlan, savedPlansFor, suggestName } from '@/lib/saved-plans';
import type { Limitation, OnboardingAnswers, WeeklyPlan } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

/** What is being asked over the page: a name for a plan, how to use one, or whether the one in use goes (`saved` when it has a saved copy). */
type Asking = { kind: 'save'; plan: WeeklyPlan } | { kind: 'rename'; saved: SavedPlan } | { kind: 'use'; plan: WeeklyPlan; name: string | null; limitations?: Limitation[] } | { kind: 'delete'; plan: WeeklyPlan; saved?: SavedPlan };

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const dayCount = (plan: WeeklyPlan) => {
  const n = workoutsOf(plan).length;
  return `${n} ${n === 1 ? 'day' : 'days'} a week`;
};

/** Each workout on a line: its day, its name and its first moves. */
function Workouts({ plan }: { plan: WeeklyPlan }) {
  return (
    <View style={{ gap: 6 }}>
      {workoutsOf(plan).map((d) => {
        const names = [...d.exercises.map((e) => e.name), ...(d.cardio ?? []).map((c) => c.name)];
        return (
          <Text key={d.id} style={type.small}>
            <Text style={styles.day}>
              {listDayNames([d.dayOfWeek]).slice(0, 3)} · {d.title}
            </Text>
            {`  ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`}
          </Text>
        );
      })}
    </View>
  );
}

/** Plans kept to use again, and the ones that were in use before. */
export default function SavedPlansScreen() {
  const store = useStore();
  const plans = savedPlansFor(store);
  const { data, error, reload } = useFocusData(async () => {
    const [profile, plan, saved, sessions] = await Promise.all([store.getProfile(), store.getPlan(), plans.list(), store.listSessions()]);
    // A plan of only runs has nothing on it to save, use or delete here.
    return { profile, plan: hasWorkouts(plan) ? plan : null, saved, sessions };
  });
  // Loaded on their own, so looking back through old plans never holds up the saved ones.
  const { data: earlier, reload: reloadEarlier } = useFocusData<EarlierPlan[]>(async () => {
    const [plan, saved] = await Promise.all([store.getPlan(), plans.list()]);
    return plans.earlier(plan, saved);
  });
  const [asking, setAsking] = useState<Asking | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  if (error && !data) {
    return (
      <Screen>
        <CoachCard title="Can’t load your plans">{error}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;
  const { profile, plan, saved, sessions } = data;
  const answers = profile?.answers ?? null;
  const inUse = savedAs(plan, saved);
  const refresh = () => Promise.all([reload(), reloadEarlier()]);

  /** The plan in use can go altogether, or just its saved copy, so that is asked first. */
  function askCurrent(current: WeeklyPlan, copy?: SavedPlan) {
    const running = plannedRunUnderWay(store.userId);
    setFail(running ? RUN_UNDER_WAY : null);
    if (!running) setAsking({ kind: 'delete', plan: current, saved: copy });
  }

  async function removing(work: () => Promise<void>) {
    setFail(null);
    try {
      await work();
      await refresh();
    } catch (e) {
      setFail(e instanceof Error ? e.message : 'Could not delete that. Try again.');
    }
  }

  async function remove(s: SavedPlan) {
    if (!(await confirmDestructive(`Delete “${s.name}”?`, 'This saved plan is deleted. The plan you use now and your history stay. This can’t be undone.'))) return;
    await removing(async () => {
      await plans.remove(s.id);
      // If they used it once, it would only turn up again further down the page.
      await plans.forget(s.plan).catch(() => undefined);
    });
  }

  async function removeEarlier(e: EarlierPlan) {
    if (!(await confirmDestructive('Delete this plan?', 'It goes off this list for good. The plan you use now and your history stay.'))) return;
    await removing(() => plans.forget(e.plan));
  }

  return (
    <Screen footer={<Button label="Back" variant="ghost" onPress={() => router.back()} />}>
      <Text style={type.display} accessibilityRole="header">
        Saved plans
      </Text>
      <Text style={type.small}>Keep a plan you like, swaps and all, and use it again any time. Only you can see these.</Text>
      <ErrorText>{fail}</ErrorText>
      {said ? (
        <View accessibilityLiveRegion="polite">
          <Tip>{said}</Tip>
        </View>
      ) : null}

      {plan && !inUse ? (
        <Card highlight>
          <Text style={[type.label, { color: colors.blue }]}>YOUR PLAN NOW</Text>
          <Text style={type.title}>{dayCount(plan)}</Text>
          <Workouts plan={plan} />
          <Button label="Save this plan" onPress={() => setAsking({ kind: 'save', plan })} style={{ marginTop: space.sm }} />
          <Button label="Delete this plan" variant="danger" accessibilityHint="Asks first. Your history stays." onPress={() => askCurrent(plan)} />
        </Card>
      ) : null}

      {saved.length === 0 ? <Text style={type.small}>Nothing saved yet.</Text> : null}
      {saved.map((s) => {
        const current = s.id === inUse?.id;
        return (
          <Card key={s.id} highlight={current}>
            <Text style={[type.label, current && { color: colors.blue }]}>
              {current ? 'YOUR PLAN NOW · ' : ''}
              {`SAVED ${shortDate(s.savedAt).toUpperCase()}`}
            </Text>
            <Text style={type.title}>{s.name}</Text>
            <Text style={type.small}>{dayCount(s.plan)}</Text>
            <Workouts plan={s.plan} />
            {current ? null : (
              <Button
                label="Use this plan"
                variant="outline"
                onPress={() => setAsking({ kind: 'use', plan: s.plan, name: s.name, limitations: newLimitations(s, answers?.limitations) })}
                style={{ marginTop: space.sm }}
              />
            )}
            <View style={styles.row}>
              <Button label="Rename" variant="ghost" accessibilityHint={`Give ${s.name} another name.`} onPress={() => setAsking({ kind: 'rename', saved: s })} style={styles.half} />
              <Button label="Delete" variant="danger" accessibilityHint={`Delete ${s.name}. Asks first.`} onPress={() => (current && plan ? askCurrent(plan, s) : remove(s))} style={styles.half} />
            </View>
          </Card>
        );
      })}

      {earlier?.length ? (
        <>
          <Text style={[type.heading, { marginTop: space.md }]} accessibilityRole="header">
            Plans you had before
          </Text>
          <Text style={type.small}>Not saved, but Valentior still has them.</Text>
          {earlier.map((e) => (
            <Card key={e.id}>
              <Text style={type.label}>{`USED UNTIL ${shortDate(e.until).toUpperCase()}`}</Text>
              <Text style={type.title}>{dayCount(e.plan)}</Text>
              <Workouts plan={e.plan} />
              <Button label="Use it again" variant="outline" onPress={() => setAsking({ kind: 'use', plan: e.plan, name: null })} style={{ marginTop: space.sm }} />
              <View style={styles.row}>
                <Button label="Save it" variant="ghost" onPress={() => setAsking({ kind: 'save', plan: e.plan })} style={styles.half} />
                <Button label="Delete" variant="danger" accessibilityHint="Takes this plan off the list. Asks first." onPress={() => removeEarlier(e)} style={styles.half} />
              </View>
            </Card>
          ))}
        </>
      ) : null}

      {asking?.kind === 'save' ? (
        <PlanName
          title="Save this plan"
          note={plan && answers?.runner ? 'Your workouts are saved. Your runs come from your running plan, so they carry on whichever plan you use.' : undefined}
          start={suggestName(asking.plan, saved, new Date())}
          saved={saved}
          onClose={() => setAsking(null)}
          onSave={async (name) => {
            // An earlier plan may have been made round other sore spots, so only the plan in use is marked with today's.
            await plans.add(newSavedPlan(asking.plan, name, asking.plan === plan ? answers?.limitations : undefined, new Date()));
            setAsking(null);
            await refresh();
          }}
        />
      ) : null}
      {asking?.kind === 'rename' ? (
        <PlanName
          title="Rename this plan"
          start={asking.saved.name}
          saved={saved}
          id={asking.saved.id}
          onClose={() => setAsking(null)}
          onSave={async (name) => {
            await plans.rename(asking.saved.id, name);
            setAsking(null);
            await refresh();
          }}
        />
      ) : null}
      {asking?.kind === 'delete' ? (
        <DeletePlan
          plan={asking.plan}
          saved={asking.saved}
          answers={answers}
          sessions={sessions}
          onDone={async (what) => {
            setAsking(null);
            await refresh();
            setSaid(what);
          }}
          onClose={() => {
            setAsking(null);
            void refresh();
          }}
        />
      ) : null}
      {asking?.kind === 'use' && answers ? (
        <UsePlan
          kept={asking.plan}
          name={asking.name}
          sore={asking.limitations ?? []}
          current={plan}
          answers={answers}
          displayName={profile?.displayName ?? ''}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </Screen>
  );
}

/** Asks which days a kept plan goes on, and puts it in use. */
function UsePlan({
  kept,
  name,
  sore,
  current,
  answers,
  displayName,
  onClose,
}: {
  kept: WeeklyPlan;
  name: string | null;
  sore: Limitation[];
  current: WeeklyPlan | null;
  answers: OnboardingAnswers;
  displayName: string;
  onClose: () => void;
}) {
  const store = useStore();
  const own = workoutsOf(kept).map((d) => d.dayOfWeek);
  const blocked = blackoutsOf(answers);
  // The days it was kept with. One that has been blacked out since is swapped for an open one.
  const ownDays = own.some((d) => blocked.includes(d)) ? scheduleFor({ daysPerWeek: own.length as OnboardingAnswers['daysPerWeek'], trainingDays: own, blackoutDays: blocked }) : own;
  const nowDays = (current ? workoutsOf(current).map((d) => d.dayOfWeek) : []).filter((d) => !blocked.includes(d));
  const differ = nowDays.length > 0 && nowDays.join() !== ownDays.join();

  const choice = (days: number[], label: string): PlanChoice => {
    const { fit } = bringBackPlan(kept, answers, days, new Date(), []);
    const moves = days.join() !== own.join();
    return {
      label,
      lines: [...(moves ? fitLines(fit) : ['Every workout comes back just as it was.']), ...(answers.runner ? ['Your runs are placed around them.'] : [])],
      working: 'Putting it on your week.',
      run: async () => {
        // Read again, so runs already done this week keep their day.
        const sessions = answers.runner ? await store.listSessions() : [];
        await savePlanChange(store, { displayName, answers }, bringBackPlan(kept, answers, days, new Date(), sessions));
        onClose();
        router.navigate('/plan');
      },
    };
  };
  const choices = [choice(ownDays, `Use it on ${listDayNames(ownDays)}`)];
  if (differ) choices.push(choice(nowDays, `Use it on the days you train now: ${listDayNames(nowDays)}`));

  return (
    <PlanQuestion
      title={name ? `Use “${name}”?` : 'Use this plan again?'}
      intro={`${current ? 'It takes the place of the plan you have now.' : 'It goes on your week.'}${sore.length ? ` You told Val about your ${sore.join(' and ')} after saving it, so check the moves still suit you.` : ''}`}
      current={current}
      limitations={answers.limitations}
      choices={choices}
      cancel={current ? 'Keep the plan I have' : 'Not now'}
      onClose={onClose}
    />
  );
}

const styles = StyleSheet.create({
  day: { fontWeight: '700', color: colors.ink },
  row: { flexDirection: 'row', gap: space.sm },
  half: { flex: 1 },
});
