import { Redirect, router, useLocalSearchParams } from 'expo-router';

import { Loading } from '@/components/ui';
import { WorkoutLogger } from '@/components/workout-logger';
import { useStore } from '@/lib/auth';
import { todaysDay } from '@/lib/plan';
import { useFocusData } from '@/lib/use-async';

export default function WorkoutScreen() {
  const { day: dayId } = useLocalSearchParams<{ day?: string }>();
  const store = useStore();
  const { data } = useFocusData(async () => {
    const [plan, history, coach] = await Promise.all([
      store.getPlan(),
      store.listSessions(),
      store.getCoachProfile().catch(() => null),
    ]);
    return { plan, history, coach };
  });

  if (!data) return <Loading />;
  const plan = data.plan;
  const day = plan?.days.find((d) => d.id === dayId) ?? (plan ? todaysDay(plan)?.day : undefined);
  if (!day) return <Redirect href="/" />;
  // A cardio-only day has no sets to tick off: it goes straight to the cardio log.
  if (day.exercises.length === 0) return <Redirect href={{ pathname: '/cardio', params: { day: day.id } }} />;

  return (
    <WorkoutLogger
      day={day}
      history={data.history}
      coach={data.coach}
      userId={store.userId}
      loggedBy={store.userId}
      onCancel={() => router.back()}
      onSave={async (session) => {
        await store.saveSession(session);
        // Val planned cardio after the lifts: log it into the same workout.
        if (day.cardio?.length) router.replace({ pathname: '/cardio', params: { day: day.id, session: session.id } });
        else router.replace('/progress');
      }}
    />
  );
}
