import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';

import { Avatar, Button, CoachCard, Loading, Screen } from '@/components/ui';
import { WorkoutLogger } from '@/components/workout-logger';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { swapAnswersFrom, todaysDay } from '@/lib/plan';
import { useFocusData } from '@/lib/use-async';

/** Log a workout for a group mate who shares their plan and lets you log for them, using their weights. */
export default function LogForMember() {
  const { userId, name } = useLocalSearchParams<{ userId: string; name?: string }>();
  const store = useStore();
  const first = (name ?? 'them').split(' ')[0];
  const { data, error } = useFocusData(async () => {
    const [plan, history, coach] = await Promise.all([
      store.getPlan(userId),
      store.listSessions(userId),
      store.getCoachProfile(userId).catch(() => null),
    ]);
    return { plan, history, coach };
  });

  if (error) {
    return (
      <Screen>
        <CoachCard title="Can’t open their plan">
          {error} {first} may have stopped sharing their workouts with you. You can still log for them with Log a group
          workout on Partners.
        </CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;
  const day = data.plan ? todaysDay(data.plan)?.day : undefined;
  if (!day) {
    return (
      <Screen>
        <CoachCard title={`${first} has no plan yet`}>
          Once {first} finishes setting up Valentior, you’ll be able to log workouts for them here.
        </CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (day.exercises.length === 0) {
    return <Redirect href={{ pathname: '/cardio', params: { day: day.id, userId, name: name ?? '' } }} />;
  }

  return (
    <WorkoutLogger
      day={day}
      history={data.history}
      coach={data.coach}
      answers={swapAnswersFrom(null, data.coach)}
      forName={first}
      userId={userId}
      loggedBy={store.userId}
      banner={
        <View
          style={{
            flexDirection: 'row',
            gap: space.md,
            alignItems: 'center',
            backgroundColor: colors.green,
            borderRadius: radius.lg,
            padding: space.md,
          }}>
          <Avatar name={first} index={2} />
          <View style={{ flex: 1 }}>
            <Text style={[type.label, { color: '#D5EDE2' }]}>LOGGING FOR {first.toUpperCase()}</Text>
            <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>
              Saved to {first}’s history, marked “logged by you”
            </Text>
          </View>
        </View>
      }
      onCancel={() => router.back()}
      onSave={async (session) => {
        await store.saveSession(session);
        // The short version is the lifts and nothing more.
        if (day.cardio?.length && !session.short) {
          router.replace({ pathname: '/cardio', params: { day: day.id, session: session.id, userId, name: name ?? '' } });
        } else router.back();
      }}
    />
  );
}
