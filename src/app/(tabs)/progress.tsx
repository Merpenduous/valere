import { useState } from 'react';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Card, Chip, CoachCard, Loading, ProgressBar, Screen } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { computeStats, weeklyTopWeight } from '@/lib/progress';
import { useFocusData } from '@/lib/use-async';

const MILESTONES = [1, 5, 12, 25, 50, 100];

export default function ProgressScreen() {
  const store = useStore();
  const { data, loading } = useFocusData(async () => {
    const [sessions, plan] = await Promise.all([store.listSessions(), store.getPlan()]);
    return { sessions, plan };
  });

  const sessions = data?.sessions ?? [];
  const stats = computeStats(sessions);
  // Chart choices: every weighted exercise the person has logged, plan order first.
  const logged = [...new Set(sessions.flatMap((s) => s.sets.filter((x) => x.weightLb !== null).map((x) => x.exercise)))];
  const planOrder = (data?.plan?.days ?? []).flatMap((d) => d.exercises.map((e) => e.name));
  const options = [...new Set([...planOrder.filter((n) => logged.includes(n)), ...logged])];
  const [picked, setPicked] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const byDate = [...sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const recent = showAll ? byDate : byDate.slice(0, 5);
  const exercise = picked && options.includes(picked) ? picked : options[0];

  if (loading && !data) return <Loading />;

  if (stats.workouts === 0) {
    return (
      <Screen>
        <Text style={type.display}>Progress</Text>
        <CoachCard title="Nothing here yet">
          Finish your first workout and Val will start tracking your records, streaks and strength gains here.
        </CoachCard>
      </Screen>
    );
  }

  const series = exercise ? weeklyTopWeight(sessions, exercise).slice(-8) : [];
  const max = Math.max(1, ...series.map((p) => p.value));
  const nextMilestone = MILESTONES.find((m) => m > stats.workouts) ?? stats.workouts + 50;
  const prevMilestone = [...MILESTONES].reverse().find((m) => m <= stats.workouts) ?? 0;
  const first = series[0]?.value;
  const lastV = series[series.length - 1]?.value;

  return (
    <Screen>
      <Text style={type.display} accessibilityRole="header">
        Progress
      </Text>

      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Stat value={String(stats.workouts)} label="workouts" />
        <Stat value={`${stats.streakWeeks} wk`} label="streak" />
        <Stat
          value={stats.volumeChangePct === null ? '–' : `${stats.volumeChangePct > 0 ? '+' : ''}${stats.volumeChangePct}%`}
          label="volume vs last wk"
        />
      </View>

      {exercise ? (
        <Card>
          <Text style={type.heading}>{exercise}</Text>
          <Text style={type.small}>Top working weight each week</Text>
          <View
            style={styles.chart}
            accessible
            accessibilityLabel={`${exercise} top weight by week: ${series.map((p) => `${p.value} pounds`).join(', ')}`}>
            {series.map((p, i) => (
              <View key={p.weekStart} style={styles.barCol}>
                <Text style={[type.small, { fontWeight: '700', color: colors.ink }]}>{p.value}</Text>
                <View
                  style={[
                    styles.bar,
                    { height: Math.max(6, (p.value / max) * 110), backgroundColor: i === series.length - 1 ? colors.blue : colors.blueOnDark },
                  ]}
                />
                <Text style={type.small}>{p.weekStart.slice(5)}</Text>
              </View>
            ))}
          </View>
          {options.length > 1 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              {options.slice(0, 6).map((o) => (
                <Chip key={o} label={o} selected={o === exercise} onPress={() => setPicked(o)} />
              ))}
            </View>
          ) : null}
        </Card>
      ) : null}

      <CoachCard title="Val’s take">
        {first !== undefined && lastV !== undefined && lastV > first
          ? `You’ve added ${lastV - first} lb to your ${exercise?.toLowerCase()} since you started. That’s exactly the steady pace we want early on. Keep logging how each set feels and Val will keep the weights moving.`
          : stats.streakWeeks >= 2
            ? `${stats.streakWeeks} weeks in a row. Consistency is what builds strength, and you’re doing it. Weights will start moving as your form settles in.`
            : 'Every workout you log teaches Val more about you. Aim to hit every day on this week’s plan.'}
      </CoachCard>

      <Card>
        <Text style={type.heading}>Personal records</Text>
        {stats.records.slice(0, 8).map((r) => (
          <View key={r.exercise} style={styles.prRow}>
            <Text style={[type.body, { fontWeight: '600', flex: 1 }]}>{r.exercise}</Text>
            <Text style={[type.body, { fontWeight: '700' }]}>
              {r.weightLb === null ? `${r.reps} reps` : `${r.weightLb} lb × ${r.reps}`}
            </Text>
          </View>
        ))}
      </Card>

      <Card>
        <Text style={type.heading}>Workout history</Text>
        <Text style={type.small}>Tap a workout to fix a typo or delete it.</Text>
        {recent.map((s) => (
          <Pressable
            key={s.id}
            onPress={() => router.push({ pathname: '/session/[id]', params: { id: s.id } })}
            accessibilityRole="button"
            accessibilityLabel={`Edit ${s.title} from ${new Date(s.startedAt).toLocaleDateString()}`}
            style={({ pressed }) => [styles.prRow, pressed && { opacity: 0.6 }]}>
            <View style={{ flex: 1 }}>
              <Text style={[type.body, { fontWeight: '600' }]}>{s.title}</Text>
              <Text style={type.small}>
                {new Date(s.startedAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} ·{' '}
                {s.sets.length} sets
              </Text>
            </View>
            <Text style={[type.small, { color: colors.blue, fontWeight: '700', alignSelf: 'center' }]}>Edit</Text>
          </Pressable>
        ))}
        {sessions.length > recent.length ? (
          <Pressable onPress={() => setShowAll(true)} accessibilityRole="button" style={styles.prRow}>
            <Text style={[type.small, { color: colors.blue, fontWeight: '700' }]}>Show all {sessions.length} workouts</Text>
          </Pressable>
        ) : null}
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={type.heading}>Next milestone</Text>
          <Text style={[type.small, { fontWeight: '700' }]}>
            {stats.workouts} / {nextMilestone}
          </Text>
        </View>
        <Text style={type.body}>{nextMilestone} workouts logged</Text>
        <ProgressBar
          value={(stats.workouts - prevMilestone) / Math.max(1, nextMilestone - prevMilestone)}
          color={colors.green}
        />
      </Card>
    </Screen>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <Card style={{ flex: 1, padding: space.md, gap: 2 }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: colors.ink }}>{value}</Text>
      <Text style={type.small}>{label}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: space.md, height: 160, paddingTop: space.sm },
  barCol: { flex: 1, maxWidth: 64, alignItems: 'center', gap: 4 },
  bar: { width: '100%', borderTopLeftRadius: 8, borderTopRightRadius: 8, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 },
  prRow: { flexDirection: 'row', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line, gap: space.md },
});
