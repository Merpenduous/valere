import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import { DayList } from '@/components/day-list';
import { DayPager } from '@/components/day-pager';
import { AddGymBarcode, GymBarcodeLink } from '@/components/gym-barcode-link';
import { PickWorkout } from '@/components/pick-workout';
import { TodayBody } from '@/components/today-body';
import { ComebackCard, FirstDayCard, MissedCard, NothingTodayCard, NudgeCard } from '@/components/today-cards';
import { Button, Card, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { type ExtraDay, loadExtraDays, setExtraDay } from '@/lib/extra-day';
import { saveLeftovers } from '@/lib/leftovers';
import { loadSkipped, skipDay } from '@/lib/missed';
import { dismissNudges, loadDismissed, nudgedToday, openNudges } from '@/lib/nudges';
import { DAY_NAMES, mondayOf } from '@/lib/plan';
import { runDraftDayId } from '@/lib/run-draft';
import { type DayParts, dayParts, ensureRunWeek, runWeekNote } from '@/lib/run-plan';
import { dateKey } from '@/lib/sleep';
import { choicesFor, type DayPage, dayDone, pageName, todayView } from '@/lib/today';
import { exercisesOpened, keepToday, keptToday, loadToday, type TodayData } from '@/lib/today-data';
import type { PlanDay, WorkoutSession } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';
import { pausedDays } from '@/lib/workout-draft';

/** A day in the coming week: what was logged this week says nothing about it. */
const NOT_YET: DayParts = { lifts: false, run: false, runStatus: 'open', runs: [] };

type Loaded = TodayData & {
  now: Date;
  /** What was left unfinished on another day and has been saved. */
  left: string[];
  paused: string[];
  pausedRunDayId: string | null;
  extras: ExtraDay[];
};

/** "on Tuesday" when a day was done earlier this week, on another date. */
function doneEarlier(day: PlanDay, sessions: WorkoutSession[], now: Date): string | null {
  const week = mondayOf(now);
  const last = sessions
    .filter((s) => s.finishedAt && s.planDayId === day.id && mondayOf(new Date(s.startedAt)) === week)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  if (!last) return null;
  const at = new Date(last.startedAt);
  return at.toDateString() === now.toDateString() ? null : `on ${DAY_NAMES[(at.getDay() + 6) % 7]}`;
}

/**
 * Today: last night's sleep and the latest weigh-in, then today's exercises.
 * Tap one to log it. Swipe for the next workout. A day with nothing planned
 * shows no workout. What goes on each page is worked out in lib/today;
 * changing the plan lives on the Plans tab.
 */
export default function TodayScreen() {
  const store = useStore();
  const looked = useRef(exercisesOpened());
  const last = useRef<Loaded | null>(null);
  const { data, error, loading, reload } = useFocusData(async (): Promise<Loaded> => {
    const now = new Date();
    const back = exercisesOpened() !== looked.current;
    looked.current = exercisesOpened();
    const kept = keptToday(store);
    if (back && kept && last.current?.now.toDateString() === now.toDateString()) {
      return { ...last.current, ...kept, now, paused: pausedDays(store.userId, store.userId, kept.plan?.days ?? []), left: [] };
    }
    const loaded = await loadToday(store);
    // Sets ticked on another day and never finished go into the history they belong in.
    const left = await saveLeftovers(store, loaded.plan, loaded.sessions, dateKey(now)).catch(() => []);
    const sessions = left.length ? await store.listSessions().catch(() => loaded.sessions) : loaded.sessions;
    // A runner's plan moves on to this week's runs the first time it is opened in a new week.
    const week = await ensureRunWeek(store, now, { profile: loaded.profile, plan: loaded.plan, sessions }).catch(() => null);
    const latest = { ...loaded, sessions, plan: week ? week.plan : loaded.plan, profile: week ? week.profile : loaded.profile };
    keepToday(store, latest);
    last.current = {
      ...latest,
      left,
      // Read with the rest, so the date and any paused workouts are fresh every time the screen is.
      now,
      paused: pausedDays(store.userId, store.userId, latest.plan?.days ?? []),
      pausedRunDayId: runDraftDayId(store.userId, store.userId),
      extras: loadExtraDays(store.userId, dateKey(now)),
    };
    return last.current;
  });
  // Loaded on their own, so slow or failed nudges never hold up the workout.
  const { data: nudges, setData: setNudges } = useFocusData(async () => ({ list: await store.listNudges(), sent: nudgedToday(store.userId, new Date()) }));
  const [dismissed, setDismissed] = useState(() => loadDismissed(store.userId));
  const [skipped, setSkipped] = useState(() => loadSkipped(store.userId));
  // Workouts put on a day by hand since the screen was loaded.
  const [placed, setPlaced] = useState<ExtraDay[] | null>(null);
  // The page being looked at, by its date, so it stays put when the pages around it change.
  const [onDate, setOnDate] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // The sets are on the phone, so they are drawn again at once on the way back from an exercise.
  const [, redraw] = useState(0);
  const { data: focused } = useFocusData(async () => Date.now());
  const seen = useRef(focused);
  useEffect(() => {
    if (seen.current === focused) return;
    seen.current = focused;
    redraw((n) => n + 1);
  }, [focused]);

  // Left open overnight, the screen would still show yesterday: load it again when the app comes back on a new day.
  const loadedOn = data?.now.toDateString();
  useEffect(() => {
    if (!loadedOn) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && new Date().toDateString() !== loadedOn) {
        setOnDate(null);
        reload();
      }
    });
    return () => sub.remove();
  }, [loadedOn, reload]);

  const changed = useCallback(() => {
    redraw((n) => n + 1);
    reload();
  }, [reload]);

  if (loading && !data) return <Loading />;
  const plan = data?.plan;
  const now = data?.now ?? new Date();
  const head = (
    <View style={styles.head}>
      <View style={styles.headText}>
        <Text style={type.small}>{now.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</Text>
        <Text style={type.display} accessibilityRole="header">
          Today
        </Text>
      </View>
      <GymBarcodeLink compact />
    </View>
  );

  if (!data || !plan) {
    return (
      <Screen tab={{ label: 'Today', icon: 'workout' }}>
        {head}
        <TodayBody />
        <ErrorText>{error ?? 'No plan yet.'}</ErrorText>
        <Button label="Set up my plan" onPress={() => router.push('/onboarding')} />
      </Screen>
    );
  }

  const { sessions, paused, pausedRunDayId } = data;
  const answers = data.profile?.answers;
  const extras = placed ?? data.extras;
  const view = todayView({ plan, sessions, now, answers, skipped, extras });
  const at = Math.max(0, view.pages.findIndex((p) => p.date === onDate));
  const page = view.pages[at];
  const [today] = view.pages;
  const tomorrow = view.pages.find((p) => p.ahead === 1) ?? null;
  const nextDay = view.pages[1]?.day ?? null;
  const tomorrowDate = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const toMe = openNudges(nudges?.list ?? [], sessions, dismissed, now);
  const runNote = runWeekNote(plan, answers, now, sessions);

  function put(date: string, dayId: string | null) {
    setPlaced(setExtraDay(store.userId, date, dayId, extras));
    setAsking(false);
    setOnDate(dayId ? date : null);
  }
  const putToday = (day: PlanDay | null) => (day ? () => put(today.date, day.id) : undefined);

  const list = (p: DayPage, day: PlanDay) => (
    <DayList
      key={p.date}
      page={p}
      day={day}
      data={data}
      parts={p.nextWeek ? NOT_YET : dayParts(day, sessions, now, plan)}
      doneOn={p.ahead === 0 && dayDone(day, sessions, now, plan) ? doneEarlier(day, sessions, now) : null}
      runPaused={p.ahead === 0 && pausedRunDayId === day.id}
      // Only when today has nothing on it, so it never pushes today's own workout out.
      onToday={p.ahead > 0 && !today.day && !view.did ? putToday(day) : undefined}
      onRemove={p.extra ? () => put(p.date, null) : undefined}
      onChanged={changed}
    />
  );

  const todayPage = (
    <>
      {nudges && toMe.length ? (
        <NudgeCard
          nudges={toMe}
          day={today.day ?? view.missed}
          sent={nudges.sent}
          onSent={(sent) => setNudges({ ...nudges, sent })}
          onDismiss={() => setDismissed(dismissNudges(store.userId, toMe.map((n) => n.id), dismissed))}
        />
      ) : null}
      {data.left.length ? <Tip>These were ticked but never finished, so they’re saved now. {data.left.join('. ')}.</Tip> : null}
      {view.comeback ? (
        <ComebackCard
          day={today.day ?? nextDay}
          freshWeek={view.comeback.freshWeek}
          paused={paused.includes((today.day ?? nextDay)?.id ?? '')}
          answers={answers}
          onToday={today.day ? undefined : putToday(nextDay)}
        />
      ) : null}
      {view.firstDay ? <FirstDayCard /> : null}
      {today.day ? list(today, today.day) : null}
      {!today.day && !view.empty ? (
        <NothingTodayCard quiet={view.comeback !== null} did={view.did} tomorrow={tomorrow?.day ?? null} onTomorrow={() => (tomorrow ? setOnDate(tomorrow.date) : setAsking(true))} />
      ) : null}
      {view.empty ? (
        <Card>
          <Text style={type.title}>No workouts in your plan</Text>
          <Button label="Open my plans" variant="outline" onPress={() => router.navigate('/plan')} />
        </Card>
      ) : null}
      {view.missed ? (
        <MissedCard
          day={view.missed}
          compact={today.day !== null}
          paused={paused.includes(view.missed.id)}
          onToday={today.day ? undefined : putToday(view.missed)}
          onSkip={() => setSkipped(skipDay(store.userId, view.missed!.id, new Date(), skipped))}
        />
      ) : null}
      {runNote ? <Tip>{runNote}</Tip> : null}
      {today.day ? null : (
        <Button label="Log cardio" variant="outline" accessibilityHint="Add a treadmill, bike, rower or other cardio session." onPress={() => router.push('/cardio')} />
      )}
    </>
  );

  return (
    <Screen tab={{ label: 'Today', icon: 'workout' }}>
      <DayPager
        names={view.pages.map(pageName)}
        title={at > 0 ? undefined : today.day ? 'Today’s workout' : 'Swipe for what’s next'}
        index={at}
        onIndex={(i) => setOnDate(view.pages[i].date)}
        above={
          <>
            {head}
            <TodayBody />
          </>
        }
        below={
          <>
            <Button
              label="Change my plan"
              variant="ghost"
              accessibilityHint="Swap exercises, move days, or use another plan."
              onPress={() => router.navigate('/plan')}
              style={{ minHeight: 44 }}
            />
            <AddGymBarcode />
          </>
        }>
        {at === 0 ? todayPage : page.day ? list(page, page.day) : null}
      </DayPager>
      {asking ? (
        <PickWorkout
          title="Are you working out tomorrow?"
          choices={choicesFor(view, plan, sessions, now, tomorrowDate)}
          onPick={(id) => put(tomorrowDate, id)}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  // The barcode drops under the heading when there is no room beside it.
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  headText: { flexShrink: 1 },
});
