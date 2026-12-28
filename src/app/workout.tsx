import { Redirect, router, useLocalSearchParams } from 'expo-router';

import { Loading } from '@/components/ui';
import { newSessionId, WorkoutLogger } from '@/components/workout-logger';
import { useStore } from '@/lib/auth';
import { allDayLogs, clearDayLog, dayLogsFor, keepCardio, newLog } from '@/lib/day-log';
import { keepSwap } from '@/lib/keep-plan';
import { swapAnswersFrom, todaysDay } from '@/lib/plan';
import { dayParts, hasRun, runRoute } from '@/lib/run-plan';
import { dateKey } from '@/lib/sleep';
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

  const me = store.userId;
  // The workout's cardio is kept where Today keeps it, so it can be checked off on either screen.
  const log = () => dayLogsFor(allDayLogs(me), day.id, dateKey(new Date())).find((l) => l.userId === me) ?? null;

  return (
    <WorkoutLogger
      day={day}
      history={data.history}
      coach={data.coach}
      answers={data.answers}
      short={short === '1'}
      userId={store.userId}
      loggedBy={store.userId}
      cardio={{
        done: log()?.cardio ?? {},
        onChange: (next) => keepCardio(me, log() ?? newLog(day, me, 'You', new Date(), newSessionId), next, new Date()),
      }}
      onCancel={() => router.back()}
      onKeepSwap={async (slot, from, next) => {
        await keepSwap(store, day.id, slot, from, next);
      }}
      onSave={async (session) => {
        await store.saveSession(session);
        clearDayLog(me, me, day.id);
        // The day's run comes after the workout, through the same door as "Start run". The short version leaves it for whoever wants it.
        if (!session.short && hasRun(day) && !runDone) {
          router.replace(runRoute(day.id, session.id));
        } else router.replace({ pathname: '/finish', params: { session: session.id } });
      }}
    />
  );
}
