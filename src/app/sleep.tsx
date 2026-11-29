import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { HealthSharing } from '@/components/health-sharing';
import { Button, Card, Chip, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import {
  defaultWindow,
  formatDuration,
  minutesBetween,
  recentNights,
  sleepSummary,
  suggestSleep,
  windowEnd,
  windowStart,
  type SleepEntry,
  type SleepSuggestion,
} from '@/lib/sleep';
import { deleteSleep, listSleep, saveSleep } from '@/lib/sleep-store';
import { useFocusData } from '@/lib/use-async';

import {
  getScreenEvents,
  hasScreenEventAccess,
  openScreenEventSettings,
  screenEventsSupported,
} from '../../modules/screen-events';

const NIGHTS_BACK = 7;
const STEP_MS = 15 * 60_000;

function clock(t: number) {
  return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function nightLabel(night: string, now = Date.now()) {
  const [last] = recentNights(now, 1);
  if (night === last) return 'Last night';
  const [y, m, d] = night.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }) + ' night';
}

type Draft = { night: string; bedtime: number; wakeTime: number; rested: number | null; from: SleepSuggestion | null };

/**
 * Sleep: on Android, Valere looks at when you put your phone down at night and
 * first picked it up in the morning, and suggests a sleep window inside it.
 * You confirm or adjust each night. On iPhone you add nights yourself.
 */
export default function SleepScreen() {
  const store = useStore();
  const supported = screenEventsSupported();
  const [access, setAccess] = useState(() => hasScreenEventAccess());
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data, error: loadError, reload } = useFocusData(async () => {
    const entries = await listSleep(store);
    const nights = recentNights(Date.now(), NIGHTS_BACK);
    const logged = new Set(entries.map((e) => e.night));
    let suggestions: SleepSuggestion[] = [];
    if (supported && hasScreenEventAccess()) {
      // Read the whole week at once; the raw events stay on this phone.
      const from = windowStart(nights[nights.length - 1]) - 2 * 3600_000;
      const events = await getScreenEvents(from, Date.now());
      suggestions = nights
        .filter((n) => !logged.has(n))
        .map((n) => suggestSleep(n, events.filter((e) => e.time <= windowEnd(n))))
        .filter((s): s is SleepSuggestion => s !== null);
    }
    return { entries, suggestions, nights };
  });

  // Coming back from the Usage Access settings page doesn't refocus the screen, so check again.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      const now = hasScreenEventAccess();
      setAccess((was) => {
        if (now !== was) reload();
        return now;
      });
    });
    return () => sub.remove();
  }, [reload]);

  if (loadError) {
    return (
      <Screen>
        <CoachCard title="Can’t open sleep">{loadError}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;

  const { entries, suggestions, nights } = data;
  const summary = sleepSummary(entries);
  const unlogged = nights.filter((n) => !entries.some((e) => e.night === n));

  function startManual(night: string) {
    const w = defaultWindow(night, entries);
    setDraft({ night, ...w, rested: null, from: null });
  }

  async function save(d: Draft) {
    if (d.wakeTime <= d.bedtime) return setError('Wake time has to be after bedtime.');
    if (d.wakeTime - d.bedtime > 18 * 3600_000) return setError('That’s more than 18 hours. Check the times.');
    setSaving(true);
    setError(null);
    try {
      await saveSleep(store, {
        night: d.night,
        bedtime: d.bedtime,
        wakeTime: d.wakeTime,
        minutes: minutesBetween(d.bedtime, d.wakeTime),
        source: d.from ? 'phone' : 'manual',
        phoneDown: d.from?.phoneDown ?? null,
        phoneUp: d.from?.phoneUp ?? null,
        wakeUps: d.from?.wakeUps ?? null,
        rested: d.rested,
      });
      setDraft(null);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  async function remove(e: SleepEntry) {
    if (!(await confirmDestructive('Delete this night?', `${nightLabel(e.night)}, ${formatDuration(e.minutes)}.`))) return;
    try {
      await deleteSleep(store, e.night);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete. Try again.');
    }
  }

  if (draft) {
    return (
      <Screen
        footer={
          <View style={{ gap: space.sm }}>
            <Button label="Save night" variant="success" onPress={() => save(draft)} loading={saving} />
            <Button label="Cancel" variant="ghost" onPress={() => setDraft(null)} disabled={saving} />
            <ErrorText>{error}</ErrorText>
          </View>
        }>
        <Text style={type.display} accessibilityRole="header">
          {nightLabel(draft.night)}
        </Text>
        {draft.from ? (
          <Text style={type.small}>
            Phone down {clock(draft.from.phoneDown)}, picked up {clock(draft.from.phoneUp)}. Move the times if Val guessed wrong.
          </Text>
        ) : null}
        <TimeStepper label="Fell asleep" value={draft.bedtime} onChange={(bedtime) => setDraft({ ...draft, bedtime })} />
        <TimeStepper label="Woke up" value={draft.wakeTime} onChange={(wakeTime) => setDraft({ ...draft, wakeTime })} />
        <Text style={[type.title, { textAlign: 'center' }]}>{formatDuration(minutesBetween(draft.bedtime, draft.wakeTime))}</Text>
        <Text style={type.label}>HOW RESTED DO YOU FEEL? (OPTIONAL)</Text>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Chip
              key={n}
              label={String(n)}
              selected={draft.rested === n}
              onPress={() => setDraft({ ...draft, rested: draft.rested === n ? null : n })}
              style={{ flex: 1, alignItems: 'center' }}
            />
          ))}
        </View>
        <Text style={type.small}>1 is exhausted, 5 is fully rested.</Text>
        {!draft.from && unlogged.length > 1 ? (
          <>
            <Text style={type.label}>WHICH NIGHT</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              {unlogged.map((n) => (
                <Chip key={n} label={nightLabel(n)} selected={draft.night === n} onPress={() => startManual(n)} />
              ))}
            </View>
          </>
        ) : null}
      </Screen>
    );
  }

  return (
    <Screen>
      <Text style={type.display} accessibilityRole="header">
        Sleep
      </Text>

      {summary ? (
        <Card>
          <Text style={type.label}>LAST {summary.nights} NIGHTS</Text>
          <Text style={type.title}>{formatDuration(summary.avgMinutes)} a night on average</Text>
          <Text style={type.small}>
            {nightLabel(summary.last.night)}: {formatDuration(summary.last.minutes)}, {clock(summary.last.bedtime)} to{' '}
            {clock(summary.last.wakeTime)}
          </Text>
        </Card>
      ) : null}

      {supported && !access ? (
        <Card>
          <Text style={type.heading}>Let Valere notice when you sleep</Text>
          <Text style={type.body}>
            Valere can look at when your screen turns off at night and when you unlock your phone in the morning, and
            suggest your sleep from that. It doesn’t see which apps you use, and those times stay on your phone. Only the
            nights you save are kept.
          </Text>
          <Text style={type.small}>Android calls this “Usage access”. Turn it on for Valere on the next screen, then come back.</Text>
          <Button label="Turn on in Settings" onPress={openScreenEventSettings} />
        </Card>
      ) : null}

      {!supported ? (
        <Tip>
          {Platform.OS === 'ios'
            ? 'iPhone doesn’t let apps see when the screen is on, so add each night yourself. It takes a few seconds.'
            : 'This phone can’t report when the screen is on, so add each night yourself.'}
        </Tip>
      ) : null}

      {suggestions.map((s) => (
        <Card key={s.night} highlight>
          <Text style={type.label}>{nightLabel(s.night).toUpperCase()}</Text>
          <Text style={type.title}>
            {clock(s.bedtime)} to {clock(s.wakeTime)} · {formatDuration(s.minutes)}
          </Text>
          <Text style={type.small}>
            Phone down at {clock(s.phoneDown)}, first unlock at {clock(s.phoneUp)}
            {s.wakeUps > 0 ? `, ${s.wakeUps} quick check${s.wakeUps === 1 ? '' : 's'} in between` : ''}.
          </Text>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button
              label="Looks right"
              variant="success"
              style={{ flex: 1 }}
              onPress={() => save({ night: s.night, bedtime: s.bedtime, wakeTime: s.wakeTime, rested: null, from: s })}
              loading={saving}
            />
            <Button
              label="Adjust"
              variant="outline"
              style={{ flex: 1 }}
              onPress={() => setDraft({ night: s.night, bedtime: s.bedtime, wakeTime: s.wakeTime, rested: null, from: s })}
            />
          </View>
        </Card>
      ))}
      <ErrorText>{error}</ErrorText>

      {unlogged.length > 0 ? (
        <Button
          label={`+ Add ${nightLabel(unlogged[0]).toLowerCase()} by hand`}
          variant="ghost"
          onPress={() => startManual(unlogged[0])}
        />
      ) : null}

      {entries.length > 0 ? (
        <Card>
          <Text style={type.heading}>Your nights</Text>
          {entries.slice(0, 30).map((e) => (
            <View key={e.night} style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={type.body}>{nightLabel(e.night)}</Text>
                <Text style={type.small}>
                  {clock(e.bedtime)} to {clock(e.wakeTime)}
                  {e.rested ? ` · rested ${e.rested}/5` : ''}
                  {e.source === 'phone' ? ' · from phone' : ''}
                </Text>
              </View>
              <Text style={type.heading}>{formatDuration(e.minutes)}</Text>
              <Pressable
                onPress={() =>
                  setDraft({ night: e.night, bedtime: e.bedtime, wakeTime: e.wakeTime, rested: e.rested ?? null, from: null })
                }
                accessibilityRole="button"
                accessibilityLabel={`Edit ${nightLabel(e.night)}`}
                hitSlop={8}>
                <Text style={[type.small, { color: colors.blue, fontWeight: '700' }]}>Edit</Text>
              </Pressable>
              <Pressable onPress={() => remove(e)} accessibilityRole="button" accessibilityLabel={`Delete ${nightLabel(e.night)}`} hitSlop={8}>
                <Text style={[type.small, { color: '#B42318', fontWeight: '700' }]}>Delete</Text>
              </Pressable>
            </View>
          ))}
        </Card>
      ) : !suggestions.length ? (
        <CoachCard title="Sleep is part of training">
          Muscles recover while you sleep. Log a week of nights and Val will show how much you’re getting.
        </CoachCard>
      ) : null}

      <HealthSharing store={store} />
    </Screen>
  );
}

function TimeStepper({ label, value, onChange }: { label: string; value: number; onChange: (t: number) => void }) {
  return (
    <View style={styles.stepper}>
      <Pressable
        style={styles.stepBtn}
        onPress={() => onChange(value - STEP_MS)}
        accessibilityRole="button"
        accessibilityLabel={`${label} 15 minutes earlier`}>
        <Text style={styles.stepText}>−</Text>
      </Pressable>
      <View style={{ flex: 1, alignItems: 'center' }}>
        <Text style={type.label}>{label.toUpperCase()}</Text>
        <Text style={type.title}>{clock(value)}</Text>
      </View>
      <Pressable
        style={styles.stepBtn}
        onPress={() => onChange(value + STEP_MS)}
        accessibilityRole="button"
        accessibilityLabel={`${label} 15 minutes later`}>
        <Text style={styles.stepText}>+</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, borderTopWidth: 1, borderTopColor: colors.line },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: space.md,
  },
  stepBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.blueSoft, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 24, fontWeight: '700', color: colors.blue },
});
