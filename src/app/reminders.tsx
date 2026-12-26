import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Linking, StyleSheet, Switch, Text, View } from 'react-native';

import { TimePicker } from '@/components/time-picker';
import { Button, Card, Chip, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { loadSkipped } from '@/lib/missed';
import { askPermission, getPermission, notificationsAvailable } from '@/lib/notifications';
import { DAY_NAMES } from '@/lib/plan';
import { removePushToken, savePushToken } from '@/lib/push-token';
import { sendTest } from '@/lib/reminder-sync';
import {
  backupChoices,
  loadReminderLog,
  loadReminders,
  planReminders,
  type ReminderSettings,
  remindersPaused,
  saveReminders,
  timeFor,
  timeLabel,
  whenLabel,
} from '@/lib/reminders';
import { useFocusData } from '@/lib/use-async';

type Part = 'reminders' | 'nudges';

/**
 * Reminders the person sets themselves, and alerts for partner nudges. Both
 * are off until turned on here, and the phone's own question is only asked
 * then. Opened from You, from Plan and at the end of setup.
 */
export default function RemindersScreen() {
  const store = useStore();
  const available = notificationsAvailable();
  const { data, error, reload } = useFocusData(async () => {
    const [plan, sessions, profile, permission] = await Promise.all([
      store.getPlan(),
      store.listSessions(),
      store.getProfile().catch(() => null),
      getPermission().catch(() => 'unasked' as const),
    ]);
    return { plan, sessions, profile, permission, log: loadReminderLog(store.userId), skipped: loadSkipped(store.userId), now: new Date() };
  });
  const [settings, setSettings] = useState(() => loadReminders(store.userId));
  const [busy, setBusy] = useState<Part | null>(null);
  // What they were turning on when the phone said no, so coming back from its settings finishes it.
  const [refused, setRefused] = useState<Part | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [day, setDay] = useState<number | null>(null);

  function update(change: Partial<ReminderSettings>) {
    // Read again, so a change made a moment ago is never lost.
    const next = { ...loadReminders(store.userId), ...change };
    setSettings(next);
    setProblem(saveReminders(store.userId, next) ? null : 'This phone could not save that. Try again.');
  }

  async function turnOn(part: Part) {
    if (busy) return;
    setBusy(part);
    setProblem(null);
    try {
      if (!(await askPermission())) {
        setRefused(part);
        return;
      }
      setRefused(null);
      if (part === 'reminders') update({ on: true, since: new Date().toISOString() });
      else {
        await savePushToken(store.userId);
        update({ nudges: true });
      }
      await reload();
    } catch {
      setProblem(part === 'nudges' ? 'Could not turn on nudge alerts. Check your connection and try again.' : 'Could not turn on reminders. Try again.');
    } finally {
      setBusy(null);
    }
  }

  async function turnOffNudges() {
    setBusy('nudges');
    setProblem(null);
    try {
      await removePushToken(store.userId);
      update({ nudges: false });
    } catch {
      setProblem('Could not turn that off. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  }

  // Back from the phone's settings: look again, and finish what they were turning on.
  useEffect(() => {
    const sub = AppState.addEventListener('change', async (state) => {
      if (state !== 'active') return;
      if (refused && (await getPermission().catch(() => 'denied')) === 'granted') turnOn(refused);
      else reload();
    });
    return () => sub.remove();
  });

  const footer = <Button label="Done" variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />;
  if (!available) {
    return (
      <Screen footer={footer}>
        <CoachCard title="Not on this version">Reminders need the newest Valere app from your phone’s app store.</CoachCard>
      </Screen>
    );
  }
  if (error && !data) {
    return (
      <Screen footer={footer}>
        <CoachCard title="Can’t load your plan">{error}</CoachCard>
        <Button label="Try again" onPress={reload} />
      </Screen>
    );
  }
  if (!data) return <Loading />;

  const { plan, sessions, permission, log, skipped, now } = data;
  const answers = data.profile?.answers;
  const paused = remindersPaused(settings, log, sessions, now);
  const next = plan ? planReminders({ plan, sessions, answers, skipped, settings, log, now })[0] : undefined;
  const days = [...new Set((plan?.days ?? []).map((d) => d.dayOfWeek))].sort((a, b) => a - b);
  const shown = day !== null && days.includes(day) ? day : (days[0] ?? 0);
  const backups = (plan?.days ?? [])
    .filter((d) => d.exercises.length > 0)
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek)
    .map((d) => ({ main: d.dayOfWeek, choices: plan ? backupChoices(plan, answers, d.dayOfWeek) : [] }))
    .filter((b) => b.choices.length > 0);
  // Turned on here, but this phone was never asked: a new phone set up from a copy of the old one, say.
  const unasked = refused === null && permission === 'unasked';
  const blocked = refused !== null || ((settings.on || settings.nudges) && permission !== 'granted');

  return (
    <Screen footer={footer}>
      <Text style={type.display} accessibilityRole="header">
        Reminders
      </Text>

      {blocked ? (
        <Card highlight>
          <Text style={type.heading}>Your phone is keeping Valere quiet</Text>
          {unasked ? (
            <>
              <Text style={type.body}>This phone hasn’t been asked yet if Valere can send notifications.</Text>
              <Button label="Allow notifications" loading={busy !== null} onPress={() => turnOn(settings.on ? 'reminders' : 'nudges')} />
            </>
          ) : (
            <>
              <Text style={type.body}>Notifications for Valere are off in your phone’s settings. Turn them on there and come back, and this will be ready.</Text>
              <Button label="Open phone settings" onPress={() => Linking.openSettings()} />
            </>
          )}
        </Card>
      ) : null}

      <Card>
        <SwitchRow
          title="Workout reminders"
          detail="One on each training day, at a time you pick. None on days you’ve trained, skipped or blacked out, and they stop by themselves if they aren’t helping."
          value={settings.on}
          disabled={busy !== null}
          onChange={(on) => (on ? turnOn('reminders') : update({ on: false }))}
        />
        {settings.on ? null : <Text style={type.small}>Your phone will ask if Valere can send notifications.</Text>}
        {paused ? (
          <>
            <Text style={type.body}>Reminders paused. Want them back?</Text>
            <Button label="Turn them back on" loading={busy === 'reminders'} onPress={() => turnOn('reminders')} />
          </>
        ) : settings.on && !blocked && next ? (
          <Text style={[type.body, { fontWeight: '600' }]}>Next one: {whenLabel(next.at, now)}</Text>
        ) : null}
      </Card>
      <ErrorText>{problem}</ErrorText>

      {settings.on && !days.length ? (
        <CoachCard title="No training days yet">Set up your plan and your reminders will follow its days.</CoachCard>
      ) : null}

      {settings.on && days.length ? (
        <Card>
          <Text style={type.heading} accessibilityRole="header">
            What time?
          </Text>
          <View style={styles.row}>
            <Chip label="Same every day" selected={settings.sameTime} onPress={() => update({ sameTime: true })} style={styles.half} />
            <Chip label="Pick for each day" selected={!settings.sameTime} onPress={() => update({ sameTime: false })} style={styles.half} />
          </View>
          {settings.sameTime ? (
            <TimePicker label="Every training day" value={timeFor(settings, shown).minutes} onChange={(time) => update({ time })} />
          ) : (
            <>
              <View style={styles.wrap}>
                {days.map((d) => (
                  <Chip
                    key={d}
                    label={`${DAY_NAMES[d].slice(0, 3)} ${timeLabel(timeFor(settings, d).minutes)}`}
                    accessibilityLabel={`${DAY_NAMES[d]}, ${timeLabel(timeFor(settings, d).minutes)}`}
                    accessibilityHint="Shows this day’s time to change."
                    selected={d === shown}
                    onPress={() => setDay(d)}
                    style={styles.pick}
                  />
                ))}
              </View>
              <TimePicker
                label={DAY_NAMES[shown]}
                value={timeFor(settings, shown).minutes}
                onChange={(minutes) => update({ own: { ...loadReminders(store.userId).own, [shown]: minutes } })}
              />
            </>
          )}
        </Card>
      ) : null}

      {settings.on && backups.length ? (
        <Card>
          <Text style={type.heading} accessibilityRole="header">
            Your plan B
          </Text>
          <Text style={type.small}>Deciding now makes it easier later. You hear about the backup day only if the first one didn’t happen.</Text>
          {backups.map(({ main, choices }) => {
            const picked = choices.find((c) => c === settings.backup[main]) ?? null;
            const choose = (to: number | null) => {
              const { [main]: _old, ...rest } = loadReminders(store.userId).backup;
              update({ backup: to === null ? rest : { ...rest, [main]: to } });
            };
            return (
              <View key={main} style={styles.backup}>
                <Text style={type.body}>
                  If {DAY_NAMES[main]} falls through, I’ll go{picked === null ? '…' : ` ${DAY_NAMES[picked]}.`}
                </Text>
                <View style={styles.wrap}>
                  {choices.map((c) => (
                    <Chip
                      key={c}
                      label={DAY_NAMES[c].slice(0, 3)}
                      accessibilityLabel={`If ${DAY_NAMES[main]} falls through, I’ll go ${DAY_NAMES[c]}`}
                      selected={picked === c}
                      onPress={() => choose(c)}
                      style={styles.pick}
                    />
                  ))}
                  <Chip
                    label="No backup"
                    accessibilityLabel={`No backup for ${DAY_NAMES[main]}`}
                    selected={picked === null}
                    onPress={() => choose(null)}
                    style={styles.pick}
                  />
                </View>
              </View>
            );
          })}
        </Card>
      ) : null}

      {store.social ? (
        <Card>
          <SwitchRow
            title="Partner nudges"
            detail="When someone in your group nudges you, your phone tells you right away. One a day from each person at most."
            value={settings.nudges}
            disabled={busy !== null}
            onChange={(on) => (on ? turnOn('nudges') : turnOffNudges())}
          />
          <Text style={type.small}>
            To reach this phone, Valere saves an address for it that only you and Valere’s server can read. It’s deleted when you turn this off, sign out or
            delete your account.
          </Text>
        </Card>
      ) : null}

      {(settings.on || settings.nudges) && !blocked ? (
        <Button
          label="Send me a test"
          variant="outline"
          accessibilityHint="Shows one notification now, so you know what to expect."
          onPress={() => sendTest().catch(() => setProblem('Could not send a test. Try again.'))}
        />
      ) : null}
    </Screen>
  );
}

function SwitchRow({
  title,
  detail,
  value,
  disabled,
  onChange,
}: {
  title: string;
  detail: string;
  value: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <View style={styles.switchRow}>
      <View style={styles.switchText}>
        <Text style={type.heading}>{title}</Text>
        <Text style={type.small}>{detail}</Text>
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ true: colors.blue, false: colors.line }}
        accessibilityLabel={title}
        accessibilityHint={detail}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  half: { flexGrow: 1, minHeight: 48, justifyContent: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  pick: { minHeight: 44, justifyContent: 'center' },
  backup: { gap: space.sm, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.line },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48 },
  switchText: { flex: 1, minWidth: 0, gap: 2 },
});
