import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';

import { GoalCard, goalGap } from '@/components/check-plan/goal-card';
import { VerdictView } from '@/components/check-plan/verdict';
import { WeekEditor } from '@/components/check-plan/week-editor';
import { PlanName } from '@/components/plan-name';
import { PlanQuestion } from '@/components/plan-question';
import { Button, Card, Chip, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import { GUIDE_TITLES } from '@/lib/exercise-guides';
import { hasWorkouts, listDayNames, sameWorkouts } from '@/lib/keep-plan';
import { GOALS } from '@/lib/onboarding-steps';
import { type OwnExercise, ownExercisesFor, sameName } from '@/lib/own-exercises';
import { blackoutsOf, scheduleFor } from '@/lib/plan';
import { checkKey, checkPlan, noteFor, planToUse, putInUse, readChecked } from '@/lib/plan-check';
import { blankDay, buildDays, clearCheck, type DraftDay, draftFromPlan, draftFromText, type KeptCheck, loadCheck, planOf, problemsIn, saveCheck } from '@/lib/plan-draft';
import { differences, goalsFor } from '@/lib/plan-facts';
import { MAX_PLAN_TEXT, readPlanText } from '@/lib/plan-text';
import { parseRaceDate } from '@/lib/runner-setup';
import { newSavedPlan, type SavedPlan, savedPlansFor, suggestName } from '@/lib/saved-plans';
import { forgetToday } from '@/lib/today-data';
import type { OnboardingAnswers, PlanDay, Profile, WeeklyPlan, WorkoutSession } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

const EXAMPLE = 'Monday: Upper body\nBench press 3 x 8 @ 95 lb\nSeated row 3 x 10\nPlank 3 x 30 sec\n\nWednesday: Legs\nSquat 3 x 8\n20 min bike';
/** Changes listed in the question before the plan is used. The rest are counted. */
const MOST_LINES = 8;

type Loaded = { profile: Profile; answers: OnboardingAnswers; plan: WeeklyPlan | null; sessions: WorkoutSession[]; own: OwnExercise[]; saved: SavedPlan[] };

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/plan');
}

/**
 * Put in a plan from anywhere and Val says whether it is going to meet your
 * goal. Three steps on one page: put it in, see that it was read right, and
 * the answer. Nothing about the plan in use changes until it is asked for.
 */
export default function CheckPlanScreen() {
  const store = useStore();
  const { data, error, reload } = useFocusData(async () => {
    const [profile, plan, sessions, own, saved] = await Promise.all([store.getProfile(), store.getPlan(), store.listSessions(), ownExercisesFor(store).list(), savedPlansFor(store).list()]);
    return { profile, plan, sessions, own, saved };
  });
  if (!data && !error) return <Loading />;
  if (!data) {
    return (
      <Screen footer={<Button label="Back" onPress={close} />}>
        <CoachCard title="Can’t load your plans">{error}</CoachCard>
      </Screen>
    );
  }
  const { profile } = data;
  if (!profile?.answers) {
    return (
      <Screen footer={<Button label="Back" variant="ghost" onPress={close} />}>
        <CoachCard title="Tell Val your goal first">Val checks a plan against what you want from it. It takes a minute, and you can put your own plan in after.</CoachCard>
        <Button label="Set up my goal" onPress={() => router.replace('/onboarding')} />
      </Screen>
    );
  }
  return <Check loaded={{ ...data, profile, answers: profile.answers }} reload={reload} />;
}

type Step = 'write' | 'week' | 'answer';
const EMPTY: KeptCheck = { v: 1, text: '', days: [], left: [], moreWeeks: false, by: '', answer: null };

function Check({ loaded, reload }: { loaded: Loaded; reload(): Promise<void> }) {
  const store = useStore();
  const { profile, answers, plan, sessions, own, saved } = loaded;
  const me = store.userId;
  const current = hasWorkouts(plan) ? plan : null;

  const [kept, setKept] = useState<KeptCheck>(() => loadCheck(me) ?? { ...EMPTY, by: answers.runner?.raceDate ?? '' });
  const checked = useMemo(() => readChecked(kept.answer), [kept.answer]);
  const [step, setStep] = useState<Step>(() => (checked ? 'answer' : kept.days.length ? 'week' : 'write'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [using, setUsing] = useState<{ days: PlanDay[]; changed: boolean } | null>(null);
  const [naming, setNaming] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const asking = useRef(false);

  const [now] = useState(() => new Date());
  const problems = useMemo(() => problemsIn(kept.days, answers), [kept.days, answers]);
  const ready = kept.days.length > 0 && problems.size === 0;
  const built = useMemo(() => (ready ? buildDays(kept.days, own, sessions, now) : null), [ready, kept.days, own, sessions, now]);
  const date = parseRaceDate(kept.by, now);
  const byError = date.error ? 'Enter a day still to come, like 5/30/2027, or leave it empty.' : null;
  const names = useMemo(() => {
    const all: string[] = [];
    for (const n of [...sessions.flatMap((s) => s.sets.map((x) => x.exercise)), ...own.filter((e) => e.kind === 'weights').map((e) => e.name), ...GUIDE_TITLES]) if (!all.some((x) => sameName(x, n))) all.push(n);
    return all;
  }, [sessions, own]);

  /** Kept on the phone at each change, so leaving to copy something loses nothing. */
  function keep(change: Partial<KeptCheck>) {
    const next = { ...kept, ...change };
    setKept(next);
    saveCheck(me, next);
  }
  function go(to: Step) {
    setError(null);
    setSaid(null);
    setStep(to);
  }

  function read() {
    const found = readPlanText(kept.text);
    const { days, left } = draftFromText(found, answers);
    if (!days.length) return setError('Valentior couldn’t find any exercises in that. Put each one on its own line with its sets and reps, like “Squat 3 x 10”.');
    keep({ days, left, moreWeeks: found.moreWeeks, answer: null });
    go('week');
  }
  function start(days: DraftDay[]) {
    keep({ days, left: [], moreWeeks: false, answer: null });
    go('week');
  }

  async function startOver() {
    if (kept.days.length && !(await confirmDestructive('Start over?', 'What you put in here is cleared. The plan you use now stays as it is.', 'Start over'))) return;
    const blank = { ...EMPTY, by: answers.runner?.raceDate ?? '' };
    setKept(blank);
    clearCheck(me);
    go('write');
  }

  async function ask(again = false) {
    if (!built || asking.current) return;
    // The same plan and goal have the same answer, so Val isn't asked twice.
    if (!again && checked?.answer.by === 'val' && checked.key === checkKey(built.days, answers, date.date, new Date(), sessions)) return go('answer');
    asking.current = true;
    setBusy(true);
    setError(null);
    try {
      const answer = await checkPlan(built.days, answers, date.date, store.social, sessions);
      // Kept even if they left the page meanwhile, so it is there when they come back.
      const next = { ...kept, answer };
      saveCheck(me, next);
      setKept(next);
      setStep('answer');
      AccessibilityInfo.announceForAccessibility('Your answer is ready.');
    } catch {
      setError('That didn’t work. Your plan is still here, so try again.');
    } finally {
      asking.current = false;
      setBusy(false);
    }
  }

  if (busy) {
    return (
      <Screen>
        <Text style={type.display} accessibilityRole="header">
          {store.social ? 'Val is reading your plan' : 'Checking your plan'}
        </Text>
        <ActivityIndicator color={colors.blue} style={{ alignSelf: 'flex-start' }} />
        <Text style={type.body}>Against your goal, your days and time, what you have to train with, and anything you told Val to work around.</Text>
        {store.social ? <Text style={type.small}>This can take a minute. Keep Valentior open.</Text> : null}
      </Screen>
    );
  }

  // ---------- 1. Put it in ----------
  if (step === 'write') {
    return (
      <Screen key="write" footer={<Button label="Back" variant="ghost" onPress={() => (kept.days.length ? go('week') : close())} />}>
        <Text style={type.display} accessibilityRole="header">
          Check a plan
        </Text>
        <Text style={type.body}>Got a plan from a coach, a friend or the internet? Put it in, and Val says whether it’s going to meet your goal.</Text>
        <Card highlight>
          <Text style={type.heading} nativeID="planText">
            Type it or paste it
          </Text>
          <TextInput
            accessibilityLabelledBy="planText"
            accessibilityLabel="Your plan"
            value={kept.text}
            onChangeText={(text) => {
              setError(null);
              keep({ text });
            }}
            placeholder={EXAMPLE}
            placeholderTextColor={colors.placeholder}
            multiline
            maxLength={MAX_PLAN_TEXT}
            textAlignVertical="top"
            autoCapitalize="sentences"
            style={styles.text}
          />
          <ErrorText>{error}</ErrorText>
          <Button label="Read my plan" disabled={!kept.text.trim()} onPress={read} />
          <Text style={type.small}>You see what was read before Val does, and can change anything. On paper? Your phone’s camera can copy the words from a photo to paste here.</Text>
        </Card>
        <Text style={type.heading}>Or start from</Text>
        <Button label="A blank week, a day at a time" variant="outline" onPress={() => start(scheduleFor(answers).map((d) => blankDay(d)))} />
        {current ? <Button label="The plan I have now" variant="outline" onPress={() => start(draftFromPlan(current))} /> : null}
        {saved.length ? (
          <>
            <Text style={type.small}>A saved plan</Text>
            <View style={styles.chips}>
              {saved.map((s) => (
                <Chip key={s.id} label={s.name} selected={false} accessibilityLabel={`Check ${s.name}`} onPress={() => start(draftFromPlan(s.plan))} />
              ))}
            </View>
          </>
        ) : null}
      </Screen>
    );
  }

  // ---------- 2. See that it is right ----------
  const gap = goalGap(answers);
  if (step === 'week' || !checked || !built) {
    const missing = problems.size;
    return (
      <Screen
        key="week"
        footer={
          <>
            <Button label={missing ? `Fill in ${missing} ${missing === 1 ? 'thing' : 'things'} first` : store.social ? 'Ask Val' : 'Check it'} disabled={!ready || !!gap || !!byError} onPress={() => ask()} />
            <ErrorText>{error ?? (ready ? (gap ?? byError) : null)}</ErrorText>
          </>
        }>
        <Text style={type.display} accessibilityRole="header">
          Is this right?
        </Text>
        <Text style={type.small}>One week, which repeats. Tap anything to change it.</Text>
        {kept.moreWeeks ? <Tip>Your plan goes on for more weeks. Valentior uses one week that repeats, so this is the first one.</Tip> : null}
        {kept.left.length ? (
          <Card>
            <Text style={type.heading}>Left out</Text>
            <Text style={type.small}>Valentior couldn’t make an exercise of {kept.left.length === 1 ? 'this line' : 'these lines'}. Add anything that should be in.</Text>
            {kept.left.slice(0, 12).map((l, i) => (
              <Text key={i} style={type.body}>
                “{l}”
              </Text>
            ))}
            {kept.left.length > 12 ? <Text style={type.small}>And {kept.left.length - 12} more.</Text> : null}
          </Card>
        ) : null}
        {answers.runner ? <Tip>Your running plan puts your runs on by itself, around these. Leave them out here, or you’d have them twice.</Tip> : null}
        <WeekEditor days={kept.days} problems={problems} names={names} blackouts={blackoutsOf(answers)} onChange={(days) => keep({ days })} />
        <GoalCard
          answers={answers}
          by={kept.by}
          byError={byError}
          onBy={(by) => keep({ by })}
          onSave={async (goals, note) => {
            const { goalNote: _old, ...rest } = answers;
            await store.saveProfile(profile.displayName, { ...rest, goals, ...(note ? { goalNote: note } : {}) });
            await reload();
          }}
        />
        <Text style={type.small}>
          {store.social
            ? 'Val gets this plan, your goal, the date if you give one, and the answers you gave at setup. Not your history or your health numbers.'
            : 'Without an account, a quick check runs on your phone and nothing is sent. Sign in to have Val read the whole plan.'}
        </Text>
        {checked ? <Button label="See the last answer" variant="ghost" onPress={() => go('answer')} disabled={!built} /> : null}
        <Button label="Start over" variant="ghost" onPress={startOver} />
        <Button label="Back" variant="ghost" onPress={close} />
      </Screen>
    );
  }

  // ---------- 3. The answer ----------
  const { answer } = checked;
  // Changed since it was checked: the answer is about something else now, so it isn't offered with it.
  const stale = checked.key !== checkKey(built.days, answers, date.date, now, sessions);
  const better = stale ? null : answer.days;
  const lines = better ? differences(built.days, better) : [];
  const inUse = !!current && sameWorkouts(current, { days: built.days });
  const judged = goalsFor(answers, now);
  const goal = GOALS.filter((g) => judged.includes(g.id)).map((g) => g.label).join(', ');
  const fits = answer.verdict === 'fits' && !stale;
  return (
    <Screen
      key="answer"
      footer={
        <>
          {better ? <Button label="Use it with the changes" onPress={() => setUsing({ days: better, changed: true })} /> : null}
          {inUse ? null : <Button label={better ? 'Use it as I wrote it' : 'Use this plan'} variant={better || !fits ? 'outline' : 'primary'} onPress={() => setUsing({ days: built.days, changed: false })} />}
        </>
      }>
      {stale ? (
        <Card highlight>
          <Text style={type.body}>You’ve changed the plan or your goal since this answer.</Text>
          <Button label="Check it again" onPress={() => ask()} disabled={!!gap || !!byError} />
        </Card>
      ) : null}
      {said ? (
        <View accessibilityLiveRegion="polite">
          <Tip>{said}</Tip>
        </View>
      ) : null}
      <VerdictView checked={checked} lines={lines} goal={goal} onAgain={() => ask(true)} onTell={() => go('week')} />
      {inUse ? <Text style={type.small}>This is the plan you have now.</Text> : <Button label="Save it for later" variant="outline" accessibilityHint="Keeps it in Saved plans as you wrote it. Your plan now doesn’t change." onPress={() => setNaming(true)} />}
      <Button label="Change it and check again" variant="outline" onPress={() => go('week')} />
      <Button label="Check another plan" variant="ghost" onPress={startOver} />
      <Button label="Back" variant="ghost" onPress={close} />

      {using ? (
        <PlanQuestion
          title={using.changed ? 'Use it with the changes?' : 'Use your plan?'}
          intro={current ? 'It takes the place of the plan you have now. Your history stays.' : 'It goes on your week.'}
          current={current}
          limitations={answers.limitations}
          choices={[
            {
              label: using.changed ? 'Use it with the changes' : 'Use it as I wrote it',
              lines: [
                ...(using.changed ? [...lines.slice(0, MOST_LINES), ...(lines.length > MOST_LINES ? [`And ${lines.length - MOST_LINES} more, listed under the answer.`] : [])] : ['Every workout goes in just as you put it.']),
                `You’d work out on ${listDayNames(using.days.map((d) => d.dayOfWeek).sort((a, b) => a - b))}.`,
                ...(answers.runner ? ['Your runs are placed around them.'] : []),
              ],
              working: 'Putting it on your week.',
              run: async () => {
                const at = new Date();
                await putInUse(store, ownExercisesFor(store), profile, using.days, built.own, noteFor(checked, using.changed, at), at);
                forgetToday();
                clearCheck(me);
                setUsing(null);
                router.navigate('/plan');
              },
            },
          ]}
          cancel={current ? 'Keep the plan I have' : 'Not now'}
          onClose={() => setUsing(null)}
        />
      ) : null}
      {naming ? (
        <PlanName
          title="Save it for later"
          note="It’s saved as you wrote it. Use it any time from Saved plans."
          start={suggestName(planOf(built.days, '', now), saved, now)}
          saved={saved}
          onClose={() => setNaming(false)}
          onSave={async (name) => {
            const at = new Date();
            const note = noteFor(checked, false, at);
            await savedPlansFor(store).add(newSavedPlan(planToUse(built.days, note, { ...answers, runner: null }, at, []).plan, name, answers.limitations, at));
            await Promise.all(built.own.map((e) => ownExercisesFor(store).put(e).catch(() => undefined)));
            setNaming(false);
            setSaid(`Saved as “${name}”. Your plan now hasn’t changed.`);
            await reload();
          }}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  text: { minHeight: 200, maxHeight: 420, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: space.md, fontSize: 16, lineHeight: 23, backgroundColor: colors.bg, color: colors.ink },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
