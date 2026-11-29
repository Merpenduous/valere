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
    const [plan, history] = await Promise.all([store.getPlan(), store.listSessions()]);
    return { plan, history };
  });

  if (!data) return <Loading />;
  const plan = data.plan;
  const day = plan?.days.find((d) => d.id === dayId) ?? (plan ? todaysDay(plan)?.day : undefined);
  if (!day) return <Redirect href="/" />;

  return (
    <WorkoutLogger
      day={day}
      history={data.history}
      userId={store.userId}
      loggedBy={store.userId}
      onCancel={() => router.back()}
      onSave={async (session) => {
        await store.saveSession(session);
        router.replace('/progress');
      }}
    />
  );
}
