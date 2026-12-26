import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { Loading, Tip } from '@/components/ui';
import { WorkoutLogger } from '@/components/workout-logger';
import { useStore } from '@/lib/auth';
import { alternativeFor, replaceExercise, todaysDay } from '@/lib/plan';
import { dayParts, hasRun, runRoute } from '@/lib/run-plan';
import { shortVersion } from '@/lib/today';
import type { PlanExercise, WeeklyPlan } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';
import { draftExercises } from '@/lib/workout-draft';

export default function WorkoutScreen() {
  const { day: dayId, short: shortParam } = useLocalSearchParams<{ day?: string; short?: string }>();
  const store = useStore();
  const { data } = useFocusData(async () => {
    const [plan, history, coach, profile] = await Promise.all([
      store.getPlan(),
      store.listSessions(),
      store.getCoachProfile().catch(() => null),
      store.getProfile().catch(() => null),
    ]);
    return { plan, history, coach, answers: profile?.answers ?? null };
  });
  // The plan as it stands after a swap made during this workout. The logger keeps its own copy of the moves.
  const [swapped, setSwapped] = useState<WeeklyPlan | null>(null);

  if (!data) return <Loading />;
  const plan = swapped ?? data.plan;
  const fullDay = plan?.days.find((d) => d.id === dayId) ?? (plan ? todaysDay(plan)?.day : undefined);
  if (!fullDay) return <Redirect href="/" />;
  // A cardio-only day has no sets to tick off: it goes straight to the cardio log.
  if (fullDay.exercises.length === 0) {
    return <Redirect href={hasRun(fullDay) ? runRoute(fullDay.id) : { pathname: '/cardio', params: { day: fullDay.id } }} />;
  }
  // The short version: asked for from Today, or a short workout that was paused and is being picked up again.
  const cut = shortVersion(fullDay);
  const paused = draftExercises(store.userId, store.userId, fullDay.id);
  const pausedShort = paused !== null && paused.join('\n') === cut.exercises.map((e) => e.name).join('\n') && paused.length < fullDay.exercises.length;
  const short = pausedShort || (shortParam === '1' && paused === null);
  const day = short ? cut : fullDay;
  // A run already logged for this day this week is not offered again after the lifts.
  const runDone = plan ? dayParts(fullDay, data.history, new Date(), plan).run === true : false;
  const answers = data.answers;

  /** Bring in a similar move and keep it on the plan, the same as a swap on the Plan tab. */
  async function swap(index: number, current: PlanExercise): Promise<PlanExercise | null> {
    if (!plan || !answers || !fullDay) return null;
    // Compared against the whole day, so the short version never swaps in a move the full day already has.
    const next = alternativeFor(current, fullDay, answers);
    if (!next) return null;
    const nextPlan = replaceExercise(plan, fullDay.id, index, next);
    await store.savePlan(nextPlan);
    setSwapped(nextPlan);
    // The short version keeps its own, smaller number of sets.
    return { ...next, sets: current.sets };
  }

  return (
    <WorkoutLogger
      day={day}
      history={data.history}
      coach={data.coach}
      userId={store.userId}
      loggedBy={store.userId}
      banner={short ? <Tip>The short version: {day.exercises.length} moves, two sets each. It counts as today’s workout.</Tip> : undefined}
      onSwap={answers ? swap : undefined}
      onCancel={() => router.back()}
      onSave={async (session) => {
        await store.saveSession(session);
        const done = { pathname: '/done' as const, params: { session: session.id, ...(short ? { short: '1' } : {}) } };
        // The short version is the lifts only: the day's cardio or run stays on Today for later.
        if (short) router.replace(done);
        else if (hasRun(fullDay)) {
          // The day's run comes after the lifts, through the same door as "Start run".
          if (runDone) router.replace(done);
          else router.replace(runRoute(fullDay.id, session.id));
        } else if (fullDay.cardio?.length) {
          // Val planned cardio after the lifts: log it into the same workout.
          router.replace({ pathname: '/cardio', params: { day: fullDay.id, session: session.id } });
        } else router.replace(done);
      }}
    />
  );
}
