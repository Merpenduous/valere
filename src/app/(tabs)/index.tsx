import { router } from 'expo-router';
import { type ReactNode, useEffect, useState } from 'react';
import { AppState, Text } from 'react-native';

import { DayCard } from '@/components/day-card';
import { ComebackCard, FirstDayCard, MissedCard, NudgeCard } from '@/components/today-cards';
import { Button, Card, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { loadLookBack, lookBack } from '@/lib/look-back';
import { loadSkipped, skipDay } from '@/lib/missed';
import { dismissNudges, loadDismissed, nudgedToday, openNudges } from '@/lib/nudges';
import { DAY_NAMES } from '@/lib/plan';
import { runDraftDayId } from '@/lib/run-draft';
import { dayParts, type DayParts, ensureRunWeek, hasRun, runWeekNote } from '@/lib/run-plan';
import { dayDone, leadingDay, roomForLookBack, todayCards, type TodayCard } from '@/lib/today';
import { useFocusData } from '@/lib/use-async';
import { pausedDays } from '@/lib/workout-draft';

/** A day in the coming week: what was logged this week says nothing about it. */
const NOT_YET: DayParts = { lifts: false, run: false, runStatus: 'open', runs: [] };

/**
 * Today: just the day's workout, read only, ready to start. Changing the plan
 * (swaps, a fresh plan, gym scans) lives on the Plan tab, and so does logging
 * cardio on a training day. Which cards show, and in what order, is worked out
 * in lib/today.
 */
export default function TodayScreen() {
  const store = useStore();
  const { data, error, loading, reload } = useFocusData(async () => {
    const [plan, sessions, profile] = await Promise.all([store.getPlan(), store.listSessions(), store.getProfile().catch(() => null)]);
    // A runner's plan moves on to this week's runs the first time it is opened in a new week.
    const week = await ensureRunWeek(store, new Date(), { profile, plan, sessions }).catch(() => null);
    const latest = week ? week.plan : plan;
    return {
      plan: latest,
      sessions,
      profile: week ? week.profile : profile,
      // Read with the rest, so the date and any paused workouts are fresh every time the screen is.
      now: new Date(),
      paused: pausedDays(store.userId, store.userId, latest?.days ?? []),
      pausedRunDayId: runDraftDayId(store.userId, store.userId),
      lookedBack: loadLookBack(store.userId),
    };
  });
  // Loaded on their own, so slow or failed nudges never hold up the workout.
  const { data: nudges, setData: setNudges } = useFocusData(async () => ({ list: await store.listNudges(), sent: nudgedToday(store.userId, new Date()) }));
  const [dismissed, setDismissed] = useState(() => loadDismissed(store.userId));
  const [skipped, setSkipped] = useState(() => loadSkipped(store.userId));

  // Left open overnight, the screen would still show yesterday: load it again when the app comes back on a new day.
  const loadedOn = data?.now.toDateString();
  useEffect(() => {
    if (!loadedOn) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && new Date().toDateString() !== loadedOn) reload();
    });
    return () => sub.remove();
  }, [loadedOn, reload]);

  if (loading && !data) return <Loading />;
  const plan = data?.plan;
  const now = data?.now ?? new Date();
  const dateLabel = now.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

  if (!data || !plan) {
    return (
      <Screen tab={{ label: 'Today', icon: 'workout' }}>
        <Text style={type.small}>{dateLabel}</Text>
        <Text style={type.display}>Today</Text>
        <ErrorText>{error ?? 'No plan yet.'}</ErrorText>
        <Button label="Set up my plan" onPress={() => router.push('/onboarding')} />
      </Screen>
    );
  }

  const { sessions, paused, pausedRunDayId } = data;
  const answers = data.profile?.answers;
  const view = todayCards({ plan, sessions, now, answers, skipped });
  const toMe = openNudges(nudges?.list ?? [], sessions, dismissed, now);
  const pointer = !toMe.length && roomForLookBack(view) && lookBack({ plan, sessions, answers, now, state: data.lookedBack }) !== null;
  const runNote = runWeekNote(plan, answers, now, sessions);
  // Only the first workout on the screen is outlined.
  const lead = view.cards.find((c) => c.kind === 'comeback' || c.kind === 'missed' || c.kind === 'day');

  const draw = (card: TodayCard) => {
    switch (card.kind) {
      case 'comeback': {
        const early = !view.cards.some((c) => c.kind === 'day' && !c.early);
        const isRun = !card.day.exercises.length && hasRun(card.day);
        return <ComebackCard key="comeback" day={card.day} early={early} freshWeek={card.freshWeek} paused={isRun ? pausedRunDayId === card.day.id : paused.includes(card.day.id)} answers={answers} />;
      }
      case 'missed':
        return (
          <MissedCard
            key="missed"
            day={card.day}
            compact={card.compact}
            paused={paused.includes(card.day.id)}
            onSkip={() => setSkipped(skipDay(store.userId, card.day.id, new Date(), skipped))}
          />
        );
      case 'firstDay':
        return <FirstDayCard key="firstDay" />;
      case 'rest':
        return (
          <Card key="rest">
            <Text style={type.title}>{card.did ? 'Nice work today' : 'Rest day'}</Text>
            <Text style={type.body}>
              {card.did ? `You did ${DAY_NAMES[card.did.dayOfWeek]}’s workout. ` : 'Nothing on the plan today. Recover, stretch, or go for a walk. '}
              Next up is {DAY_NAMES[card.next.dayOfWeek]}.
            </Text>
          </Card>
        );
      case 'day':
        return (
          <DayBlock key={`day-${card.day.id}`} next={card.early ? DAY_NAMES[card.day.dayOfWeek] : null}>
            <DayCard
              day={card.day}
              done={!card.nextWeek && dayDone(card.day, sessions, now, plan)}
              parts={card.nextWeek ? NOT_YET : dayParts(card.day, sessions, now, plan)}
              paused={paused.includes(card.day.id)}
              runPaused={pausedRunDayId === card.day.id}
              early={card.early}
              startAbove={card.startAbove}
              quiet={lead !== card}
              equipment={answers?.equipment}
            />
          </DayBlock>
        );
      case 'empty':
        return (
          <Card key="empty">
            <Text style={type.title}>No workouts in your plan</Text>
            <Button label="Open my plan" variant="outline" onPress={() => router.navigate('/plan')} />
          </Card>
        );
    }
  };

  return (
    <Screen tab={{ label: 'Today', icon: 'workout' }}>
      <Text style={type.small}>{dateLabel}</Text>
      <Text style={type.display} accessibilityRole="header">
        Today
      </Text>

      {nudges && toMe.length ? (
        <NudgeCard
          nudges={toMe}
          day={leadingDay(view)}
          sent={nudges.sent}
          onSent={(sent) => setNudges({ ...nudges, sent })}
          onDismiss={() => setDismissed(dismissNudges(store.userId, toMe.map((n) => n.id), dismissed))}
        />
      ) : null}
      {view.cards.map(draw)}
      {runNote ? <Tip>{runNote}</Tip> : null}

      {pointer ? (
        <Button label="Val looked back at your week" variant="ghost" accessibilityHint="Opens it on the Plan tab." onPress={() => router.navigate('/plan')} />
      ) : null}
      {view.logCardio ? (
        <Button
          label="Log cardio"
          variant="outline"
          accessibilityHint="Add a treadmill, bike, rower or other cardio session."
          onPress={() => router.push('/cardio')}
        />
      ) : null}
      <Button
        label="Edit my plan"
        variant="ghost"
        accessibilityHint="Swap exercises, scan your gym, or ask Val for a fresh plan."
        onPress={() => router.navigate('/plan')}
        style={{ minHeight: 44 }}
      />
    </Screen>
  );
}

/** A later day's workout has a "next" label over it. */
function DayBlock({ next, children }: { next: string | null; children: ReactNode }) {
  return (
    <>
      {next ? <Text style={type.label}>NEXT · {next.toUpperCase()}</Text> : null}
      {children}
    </>
  );
}
