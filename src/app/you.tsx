import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Card, Chip, CoachCard, ErrorText, Loading, ProgressBar, Screen, StatTile } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useAuth, useStore } from '@/lib/auth';
import { sessionSummary } from '@/lib/cardio';
import { notificationsAvailable } from '@/lib/notifications';
import { GOALS, hasReason, toggleGoal } from '@/lib/onboarding-steps';
import { computeStats, nextMilestone, type ProgressStats, type RecentWeeks, recentWeeksLabel } from '@/lib/progress';
import { loadReminderLog, loadReminders, remindersPaused, saveReminders } from '@/lib/reminders';
import { formatDuration, sleepSummary, type SleepEntry } from '@/lib/sleep';
import { listSleep } from '@/lib/sleep-store';
import type { OnboardingAnswers, WorkoutSession } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';
import { weekCount, weekCountLabel, withReason } from '@/lib/you';

/**
 * You: why you train, all your training added up, every workout, your health,
 * and the account's own controls. Opened from the top of every tab. How each
 * exercise is going lives on Progress; what changes the plan lives on Plan.
 */
export default function YouScreen() {
  const store = useStore();
  const { signOut } = useAuth();
  // Read again on every visit, so a workout fixed or deleted a moment ago is already right here.
  const { data, error, loading, reload } = useFocusData(async () => {
    const [sessions, plan, sleep, profile] = await Promise.all([
      store.listSessions(),
      // These are extras; a failure in one shouldn't hide your workouts.
      store.getPlan().catch(() => null),
      listSleep(store).catch(() => [] as SleepEntry[]),
      store.getProfile().catch(() => null),
    ]);
    return { sessions, plan, sleep, profile, reminders: loadReminders(store.userId), reminderLog: loadReminderLog(store.userId) };
  });

  if (loading && !data) return <Loading />;

  const now = new Date();
  const answers = data?.profile?.answers ?? null;
  const stats = data ? computeStats(data.sessions, now) : null;
  const week = data ? weekCountLabel(weekCount(data.plan, data.sessions, now)) : null;
  const name = data?.profile?.displayName.trim();
  const canRemind = notificationsAvailable();
  const paused = canRemind && data !== null && remindersPaused(data.reminders, data.reminderLog, data.sessions, now);

  return (
    <Screen footer={<Button label="Done" variant="ghost" onPress={() => router.back()} />}>
      <View>
        <Text style={type.display} accessibilityRole="header">
          You
        </Text>
        {name ? <Text style={type.small}>{name}</Text> : null}
      </View>

      {error && !data ? (
        <Card>
          <ErrorText>{error}</ErrorText>
          <Button label="Try again" variant="outline" onPress={reload} />
        </Card>
      ) : null}

      {/* Said once, here only, and never as something they did wrong. */}
      {paused ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reminders paused. Turn them back on?"
          onPress={() => {
            saveReminders(store.userId, { ...loadReminders(store.userId), on: true, since: new Date().toISOString() });
            reload();
          }}
          style={({ pressed }) => [styles.paused, pressed && { opacity: 0.6 }]}>
          <Text style={type.body}>
            Reminders paused. <Text style={styles.pausedLink}>Turn them back on?</Text>
          </Text>
        </Pressable>
      ) : null}

      {answers ? <ReasonCard answers={answers} onSaved={reload} /> : null}

      {stats && week ? (
        stats.workouts === 0 ? (
          <CoachCard title="Your training adds up here">
            After your first workout you’ll find your totals and every workout you’ve logged here. Short ones count just the same.
          </CoachCard>
        ) : (
          <TotalsSection stats={stats} week={week} />
        )
      ) : null}
      {data?.sessions.length ? <HistoryCard sessions={data.sessions} /> : null}

      {data ? <HealthCard sleep={data.sleep} /> : null}

      <Card>
        <Text style={type.heading}>Settings</Text>
        {answers ? (
          <LinkRow
            title="Your age and experience"
            sub="Val uses these to pick your weights and how fast to add more."
            onPress={() => router.push('/about-you')}
          />
        ) : null}
        {canRemind ? (
          <LinkRow title="Reminders" sub="Set a time on your training days, and a backup for when one falls through." onPress={() => router.push('/reminders')} />
        ) : null}
        <LinkRow
          title="Your data"
          sub={
            store.social
              ? 'Bring in workouts from Strong, Hevy or a spreadsheet, save a copy of yours, or delete your account.'
              : 'Bring in workouts from Strong, Hevy or a spreadsheet, save a copy of yours, or erase everything on this phone.'
          }
          onPress={() => router.push('/data')}
        />
        <LinkRow title="Feedback" sub="Report a bug, share an idea, or vote on other people’s." onPress={() => router.push('/feedback')} />
      </Card>

      {store.social ? (
        <Button label="Sign out" variant="ghost" onPress={signOut} />
      ) : (
        <>
          <Text style={type.small}>You’re using Valere without an account, so everything stays on this phone.</Text>
          <Button label="Sign in" variant="outline" onPress={signOut} />
        </>
      )}
    </Screen>
  );
}

/** Why they started, in their own words, with a small form to change it. Saving never touches the plan. */
function ReasonCard({ answers, onSaved }: { answers: OnboardingAnswers; onSaved: () => Promise<void> }) {
  const store = useStore();
  // What is being typed, or null when just looking.
  const [edit, setEdit] = useState<{ goals: OnboardingAnswers['goals']; note: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!edit) return;
    setSaving(true);
    setError(null);
    try {
      // Read again first, so nothing saved since this page opened is put back to what it was.
      const latest = await store.getProfile();
      if (!latest?.answers) throw new Error('Could not load your answers. Try again.');
      await store.saveProfile(latest.displayName, withReason(latest.answers, edit.goals, edit.note));
      await onSaved();
      setEdit(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  if (edit) {
    return (
      <Card highlight>
        <Text style={type.heading} accessibilityRole="header">
          Why you’re here
        </Text>
        <Text style={type.small}>Pick up to two, say it in your own words, or both.</Text>
        {GOALS.map((g) => (
          <Chip key={g.id} label={g.label} selected={edit.goals.includes(g.id)} onPress={() => setEdit({ ...edit, goals: toggleGoal(edit.goals, g.id) })} />
        ))}
        <TextInput
          accessibilityLabel="Your reason, in your own words"
          value={edit.note}
          onChangeText={(note) => setEdit({ ...edit, note })}
          placeholder="e.g. I want to carry groceries without my back hurting"
          placeholderTextColor={colors.placeholder}
          multiline
          style={styles.input}
        />
        <Text style={type.small}>Your plan stays as it is. Val uses this the next time you ask for a fresh plan.</Text>
        <Button label="Save" loading={saving} disabled={!hasReason(edit.goals, edit.note)} onPress={save} />
        <Button label="Cancel" variant="ghost" disabled={saving} onPress={() => setEdit(null)} />
        <ErrorText>{error}</ErrorText>
      </Card>
    );
  }

  const note = answers.goalNote?.trim();
  const goals = GOALS.filter((g) => answers.goals?.includes(g.id)).map((g) => g.label);
  return (
    <Card>
      <View style={styles.headRow}>
        <Text style={[type.heading, styles.shrink]} accessibilityRole="header">
          Why you’re here
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Edit why you’re here"
          onPress={() => {
            setError(null);
            setEdit({ goals: answers.goals ?? [], note: answers.goalNote ?? '' });
          }}
          style={({ pressed }) => [styles.edit, pressed && { opacity: 0.6 }]}>
          <Text style={styles.link}>Edit</Text>
        </Pressable>
      </View>
      {note ? <Text style={styles.note}>“{note}”</Text> : null}
      {goals.length ? <Text style={note ? type.small : type.body}>{goals.join(' · ')}</Text> : null}
      {!note && !goals.length ? <Text style={type.body}>Add your reason here, for the days you need reminding.</Text> : null}
    </Card>
  );
}

/** All the training added up: how many, this week, the last few weeks and the next milestone. */
function TotalsSection({ stats, week }: { stats: ProgressStats; week: { value: string; label: string } }) {
  const { next, previous } = nextMilestone(stats.workouts);
  return (
    <>
      <Text style={[type.label, { marginTop: space.sm }]} accessibilityRole="header">
        ALL YOUR TRAINING
      </Text>
      <View style={styles.tiles}>
        <StatTile value={String(stats.workouts)} label={stats.workouts === 1 ? 'workout' : 'workouts'} />
        <StatTile value={week.value} label={week.label} />
      </View>
      {stats.recent ? <WeeksCard recent={stats.recent} /> : null}
      <Card>
        <View style={styles.headRow}>
          <Text style={[type.heading, styles.shrink]}>Next milestone</Text>
          <Text style={[type.small, { fontWeight: '700' }]}>
            {stats.workouts} of {next}
          </Text>
        </View>
        <Text style={type.body}>{next} workouts logged</Text>
        <ProgressBar value={(stats.workouts - previous) / Math.max(1, next - previous)} color={colors.green} />
      </Card>
    </>
  );
}

/** "3 of your last 4 weeks", with a mark for each week. */
function WeeksCard({ recent }: { recent: RecentWeeks }) {
  const sub =
    recent.trained === 0
      ? 'Your next workout puts this week on the board. Everything you did before still counts.'
      : `One workout is all a week needs to count, and a missed week never wipes out the others.${recent.thisWeek ? '' : ' This week joins in when you train.'}`;
  return (
    <Card>
      <Text style={type.title}>{recentWeeksLabel(recent)}</Text>
      {recent.trained > 0 ? (
        <View style={styles.weeks} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {recent.weeks.map((w) => (
            <View key={w.weekStart} style={[styles.week, w.trained && styles.weekOn]} />
          ))}
        </View>
      ) : null}
      <Text style={type.small}>{sub}</Text>
    </Card>
  );
}

function HistoryCard({ sessions }: { sessions: WorkoutSession[] }) {
  const [showAll, setShowAll] = useState(false);
  const byDate = [...sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const shown = showAll ? byDate : byDate.slice(0, 5);
  return (
    <Card>
      <Text style={type.heading} accessibilityRole="header">
        Workout history
      </Text>
      <Text style={type.small}>Tap a workout to fix a typo or delete it.</Text>
      {shown.map((s) => (
        <Pressable
          key={s.id}
          onPress={() => router.push({ pathname: '/session/[id]', params: { id: s.id } })}
          accessibilityRole="button"
          accessibilityLabel={`Edit ${s.title} from ${new Date(s.startedAt).toLocaleDateString()}`}
          style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
          <View style={styles.rowText}>
            <Text style={[type.body, { fontWeight: '600' }]}>{s.title}</Text>
            <Text style={type.small}>
              {new Date(s.startedAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · {sessionSummary(s)}
            </Text>
          </View>
          <Text style={styles.link}>Edit</Text>
        </Pressable>
      ))}
      {byDate.length > shown.length ? (
        <Pressable onPress={() => setShowAll(true)} accessibilityRole="button" style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
          <Text style={styles.link}>Show all {byDate.length} workouts</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

/** Sleep and body measurements. Each row opens its own screen. */
function HealthCard({ sleep }: { sleep: SleepEntry[] }) {
  const summary = sleepSummary(sleep);
  return (
    <Card>
      <Text style={type.heading} accessibilityRole="header">
        Health
      </Text>
      <LinkRow
        title="Sleep"
        sub={
          summary
            ? `${formatDuration(summary.avgMinutes)} a night, last ${summary.nights} night${summary.nights === 1 ? '' : 's'}`
            : 'See how much you sleep. Android can suggest it from when you put your phone down.'
        }
        onPress={() => router.push('/sleep')}
      />
      <LinkRow title="Body" sub="Weight, resting heart rate, blood pressure and more." onPress={() => router.push('/biometrics')} />
    </Card>
  );
}

/** A line in a card that opens another screen. */
function LinkRow({ title, sub, onPress }: { title: string; sub: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${sub}`}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
      <View style={styles.rowText}>
        <Text style={[type.body, { fontWeight: '600' }]}>{title}</Text>
        <Text style={type.small}>{sub}</Text>
      </View>
      <Text style={styles.link}>Open</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  paused: { minHeight: 44, justifyContent: 'center' },
  pausedLink: { color: colors.blue, fontWeight: '700' },
  headRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.md },
  shrink: { flexShrink: 1 },
  tiles: { flexDirection: 'row', gap: space.sm },
  weeks: { flexDirection: 'row', gap: 6 },
  week: { flex: 1, height: 10, borderRadius: 5, backgroundColor: colors.line },
  weekOn: { backgroundColor: colors.green },
  row: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    gap: space.md,
  },
  rowText: { flex: 1, minWidth: 0 },
  link: { fontSize: 13, lineHeight: 18, color: colors.blue, fontWeight: '700' },
  edit: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  note: { fontSize: 17, lineHeight: 24, fontWeight: '600', color: colors.ink },
  input: {
    minHeight: 72,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    textAlignVertical: 'top',
    backgroundColor: colors.card,
    color: colors.ink,
  },
});
