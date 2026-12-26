import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card, Chip, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { shareTextFile } from '@/lib/data-files';
import {
  buildCalendarFile,
  LEAD_CHOICES,
  leadLabel,
  loadReminderSettings,
  type ReminderSettings,
  reminderSummary,
  remindersFor,
  saveReminderSettings,
  stepTime,
  TIME_CHOICES,
  timeLabel,
} from '@/lib/reminders';
import { useFocusData } from '@/lib/use-async';

/**
 * Reminders: pick a time, and Valere makes a repeating calendar event with an
 * alert for each training day. The phone's own calendar does the reminding.
 */
export default function Reminders() {
  const store = useStore();
  const { data } = useFocusData(async () => ({ plan: await store.getPlan().catch(() => null) }));
  const [settings, setSettings] = useState<ReminderSettings>(() => loadReminderSettings(store.userId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(false);

  if (!data) return <Loading />;
  const list = remindersFor(data.plan, settings);

  function change(next: ReminderSettings) {
    setSettings(next);
    saveReminderSettings(store.userId, next);
    setAdded(false);
  }

  async function add() {
    setBusy(true);
    setError(null);
    try {
      await shareTextFile('valere-workouts.ics', buildCalendarFile(data?.plan ?? null, settings), 'text/calendar');
      setAdded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not make the calendar file. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={
        <>
          <Button label="Add to my calendar" loading={busy} disabled={list.length === 0} onPress={add} />
          <Button label="Done" variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace('/you'))} />
          <ErrorText>{error}</ErrorText>
        </>
      }>
      <Text style={type.display} accessibilityRole="header">
        Reminders
      </Text>
      <Text style={type.small}>Pick a time. Valere adds a repeating event with an alert to your phone’s calendar for each workout day.</Text>

      <Card>
        <Text style={type.heading}>When do you work out?</Text>
        <View style={styles.clock}>
          <Step label="Earlier" sign="−" onPress={() => change({ ...settings, startMinute: stepTime(settings.startMinute, -1) })} />
          <Text style={styles.time} accessibilityLabel={`Workout time: ${timeLabel(settings.startMinute)}`} accessibilityLiveRegion="polite">
            {timeLabel(settings.startMinute)}
          </Text>
          <Step label="Later" sign="+" onPress={() => change({ ...settings, startMinute: stepTime(settings.startMinute, 1) })} />
        </View>
        <View style={styles.wrap}>
          {TIME_CHOICES.map((m) => (
            <Chip key={m} label={timeLabel(m)} selected={settings.startMinute === m} onPress={() => change({ ...settings, startMinute: m })} center style={styles.choice} />
          ))}
        </View>
      </Card>

      <Card>
        <Text style={type.heading}>When should the alert sound?</Text>
        <View style={styles.wrap}>
          {LEAD_CHOICES.map((l) => (
            <Chip key={l} label={leadLabel(l)} selected={settings.leadMinutes === l} onPress={() => change({ ...settings, leadMinutes: l })} center style={styles.choice} />
          ))}
        </View>
      </Card>

      <Card>
        <Text style={type.heading}>What gets added</Text>
        {list.length === 0 ? <Text style={type.body}>Your plan has no workout days yet. Set up your plan first.</Text> : null}
        {list.map((r) => (
          <View key={r.dayOfWeek} style={styles.row}>
            <View style={styles.rowText}>
              <Text style={[type.body, { fontWeight: '600' }]}>
                {r.dayName} · {timeLabel(r.startMinute)}
              </Text>
              <Text style={type.small}>{r.title.replace(/^Valere: /, '')}, every week</Text>
            </View>
            <Text style={[type.small, styles.alert]}>Alert {r.alertAt}</Text>
          </View>
        ))}
        {list.length ? <Text style={type.small}>{reminderSummary(data.plan, settings)}</Text> : null}
      </Card>

      {added ? (
        <Tip>
          The calendar file is ready. Choose your calendar app to add the events. If nothing opened, look for valere-workouts.ics in your downloads and open it.
        </Tip>
      ) : null}
      <Tip>
        To stop or change a reminder, open your calendar and edit or delete the Valere event, the same as any other. If you move your training days, come back here and add them
        again.
      </Tip>
    </Screen>
  );
}

function Step({ label, sign, onPress }: { label: string; sign: string; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} by 15 minutes`}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.step, pressed && { opacity: 0.6 }]}>
      <Text style={styles.stepText}>{sign}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  clock: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.md },
  time: { fontSize: 30, fontWeight: '700', color: colors.ink, minWidth: 136, textAlign: 'center' },
  step: { width: 48, height: 48, borderRadius: radius.md, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 24, fontWeight: '700', color: colors.ink, lineHeight: 28 },
  // Two to a row, so four choices fit a 320 wide phone without squeezing their words.
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  choice: { flexGrow: 1, flexBasis: '45%', minWidth: 0, alignItems: 'center', paddingHorizontal: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  alert: { fontWeight: '700', flexShrink: 0 },
});
