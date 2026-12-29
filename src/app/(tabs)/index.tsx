import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';

import { DayList } from '@/components/day-list';
import { DayPager } from '@/components/day-pager';
import { LogActivityButton, LoggedToday } from '@/components/logged-today';
import { TodayBody } from '@/components/today-body';
import { ComebackCard, FirstDayCard, MissedCard, NothingTodayCard, NudgeCard } from '@/components/today-cards';
import { Button, Card, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { type ExtraDay, loadExtraDays, setExtraDay } from '@/lib/extra-day';
import { saveLeftovers } from '@/lib/leftovers';
import { loadSkipped, skipDay } from '@/lib/missed';
import { dismissNudges, loadDismissed, nudgedToday, openNudges } from '@/lib/nudges';
import { DAY_NAMES, mondayOf } from '@/lib/plan';
import { runDraftDayId } from '@/lib/run-draft';
import { type DayParts, dayParts, ensureRunWeek, runWeekNote } from '@/lib/run-plan';
import { extrasOn } from '@/lib/quick-log';
import { dateKey } from '@/lib/sleep';
import { type DayPage, dayDone, nextFor, pageName, todayView } from '@/lib/today';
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
    <View>
      <Text style={type.small}>{now.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</Text>
      <Text style={type.display} accessibilityRole="header">
        Today
      </Text>
    </View>
  );

  // Any run, any length: it needs no plan.
  const trackRun = (
    <Button
      label={data?.pausedRunDayId === OPEN_RUN_ID ? 'Resume your run' : 'Track a run'}
      variant="outline"
      accessibilityHint="Shows where you are on a map, with your time, distance and pace."
      onPress={() => router.push({ pathname: '/run', params: { open: '1' } })}
      style={{ minHeight: 48 }}
    />
  );

  if (!data || !plan) {
    return (
      <Screen tab={{ label: 'Today', icon: 'workout' }}>
        {head}
        <TodayBody />
        {data?.left.length ? <Tip>These were ticked but never finished, so they’re saved now. {data.left.join('. ')}.</Tip> : null}
        {data?.profile?.answers ? (
          <>
            <Card>
              <Text style={type.title}>No plan right now</Text>
              <Text style={type.body}>Nothing to do today unless you want to. Your history is all still here.</Text>
              <Button label="Get a plan" accessibilityHint="Opens Plans: new workouts from Val, or one you saved." onPress={() => router.navigate('/plan')} />
            </Card>
            <LoggedToday sessions={data.sessions} now={now} />
            <LogActivityButton />
            {trackRun}
          </>
        ) : (
          <>
            <ErrorText>{error ?? 'No plan yet.'}</ErrorText>
            {data ? <Button label="Set up my plan" onPress={() => router.push('/onboarding')} /> : <Button label="Try again" variant="outline" onPress={reload} />}
            {data ? (
              <>
                <LoggedToday sessions={data.sessions} now={now} />
                <LogActivityButton />
              </>
            ) : null}
          </>
        )}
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
    setOnDate(null);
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
      {today.day ? <LoggedToday sessions={sessions} now={now} /> : null}
      {!today.day && !view.empty ? (
        <NothingTodayCard
          quiet={view.comeback !== null}
          did={view.did}
          active={extrasOn(sessions, now).length > 0}
          tomorrow={tomorrow}
          next={tomorrow ? null : nextFor(view, plan, sessions, now, tomorrowDate)}
          onAdd={(day) => put(tomorrowDate, day.id)}
          onSee={() => setOnDate(tomorrowDate)}
          onUndo={() => put(tomorrowDate, null)}
        />
      ) : null}
      {today.day ? null : <LoggedToday sessions={sessions} now={now} />}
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
            <LogActivityButton />
            <Button
              label="Change my plan"
              variant="ghost"
              accessibilityHint="Swap exercises, delete a workout, or use another plan. Your workout days are under You."
              onPress={() => router.navigate('/plan')}
              style={{ minHeight: 44 }}
            />
          </>
        }>
        {at === 0 ? todayPage : page.day ? list(page, page.day) : null}
      </DayPager>
    </Screen>
  );
}
