import { Redirect, router, useLocalSearchParams } from 'expo-router';

import { Loading } from '@/components/ui';
import { WorkoutLogger } from '@/components/workout-logger';
import { useStore } from '@/lib/auth';
import { replaceExercise, swapAnswersFrom, todaysDay } from '@/lib/plan';
import { dayParts, hasRun, runRoute } from '@/lib/run-plan';
import { useFocusData } from '@/lib/use-async';

export default function WorkoutScreen() {
  // short=1 opens the short version of the day: the main moves, one set each.
  const { day: dayId, short } = useLocalSearchParams<{ day?: string; short?: string }>();
  const store = useStore();
  const { data } = useFocusData(async () => {
    const [plan, history, coach, profile] = await Promise.all([
      store.getPlan(),
      store.listSessions(),
      store.getCoachProfile().catch(() => null),
      store.getProfile().catch(() => null),
    ]);
    return { plan, history, coach, answers: swapAnswersFrom(profile?.answers, coach) };
  });

  if (!data) return <Loading />;
  const plan = data.plan;
  const day = plan?.days.find((d) => d.id === dayId) ?? (plan ? todaysDay(plan)?.day : undefined);
  if (!day) return <Redirect href="/" />;
  // A cardio-only day has no sets to tick off: it goes straight to the cardio log.
  if (day.exercises.length === 0) return <Redirect href={hasRun(day) ? runRoute(day.id) : { pathname: '/cardio', params: { day: day.id } }} />;
  // A run already logged for this day this week is not offered again after the lifts.
  const runDone = plan ? dayParts(day, data.history, new Date(), plan).run === true : false;

  return (
    <WorkoutLogger
      day={day}
      history={data.history}
      coach={data.coach}
      answers={data.answers}
      short={short === '1'}
      userId={store.userId}
      loggedBy={store.userId}
      onCancel={() => router.back()}
      onKeepSwap={async (slot, from, next) => {
        // Read the plan again: it may have changed since this workout was opened.
        const now = await store.getPlan();
        const old = now?.days.find((d) => d.id === day.id)?.exercises[slot];
        if (!now || old?.name !== from) throw new Error('The plan has changed.');
        await store.savePlan(replaceExercise(now, day.id, slot, { ...next, sets: old.sets }));
      }}
      onSave={async (session) => {
        await store.saveSession(session);
        // The short version is the lifts and nothing more: a run or cardio stays on the day for whoever wants it.
        const cardioNext = !session.short && Boolean(day.cardio?.length);
        // Val planned cardio after the lifts: log it into the same workout.
        if (cardioNext && hasRun(day) && !runDone) {
          // The day's run comes after the lifts, through the same door as "Start run".
          router.replace(runRoute(day.id, session.id));
        } else if (cardioNext && !hasRun(day)) {
          router.replace({ pathname: '/cardio', params: { day: day.id, session: session.id } });
        } else router.replace({ pathname: '/finish', params: { session: session.id } });
      }}
    />
  );
}
