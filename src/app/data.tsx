import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { Button, Card, Chip, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { space, type } from '@/constants/theme';
import { deleteAccountAndData } from '@/lib/account';
import { useAuth, useStore } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import { pickTextFile, shareTextFile } from '@/lib/data-files';
import {
  buildBackup,
  exportFileName,
  FORMAT_LABEL,
  ImportError,
  newSessions,
  parseImport,
  sessionsToCsv,
  type WeightUnit,
} from '@/lib/data-transfer';
import { restoreRunner } from '@/lib/runner-setup';
import { deleteAllHealthData } from '@/lib/sleep-store';
import { useFocusData } from '@/lib/use-async';

type Picked = { name: string; text: string };

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function plural(n: number, word: string, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}

/** Export your history to a file, or bring in workouts from Strong, Hevy, a spreadsheet or a Valere backup. */
export default function DataScreen() {
  const store = useStore();
  const { signOut } = useAuth();
  const { data, error, reload } = useFocusData(async () => {
    const [sessions, plan] = await Promise.all([store.listAllSessions(), store.getPlan()]);
    return { sessions, plan };
  });
  const [busy, setBusy] = useState<'json' | 'csv' | 'pick' | 'import' | 'health' | 'account' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [unit, setUnit] = useState<WeightUnit>('lb');
  const [done, setDone] = useState<string | null>(null);

  const preview = useMemo(() => {
    if (!picked || !data) return null;
    try {
      const result = parseImport(picked.text, { userId: store.userId, unit });
      return { result, ...newSessions(result, data.sessions), error: null };
    } catch (e) {
      return { result: null, fresh: [], summary: null, error: e instanceof ImportError ? e.message : 'Val couldn’t read that file.' };
    }
  }, [picked, unit, data, store.userId]);

  if (error && !data) {
    return (
      <Screen>
        <CoachCard title="Can’t load your workouts">{error}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;

  async function deleteHealth() {
    const ok = await confirmDestructive(
      'Delete all your health data?',
      'Every night of sleep and every body measurement you’ve logged will be erased. Your workouts stay. This can’t be undone.',
    );
    if (!ok) return;
    setBusy('health');
    setFail(null);
    setMessage(null);
    try {
      await deleteAllHealthData(store);
      setMessage('Your sleep and body measurements are deleted.');
    } catch (e) {
      setFail(e instanceof Error ? e.message : 'Could not delete. Try again.');
    } finally {
      setBusy(null);
    }
  }

  async function deleteAccount() {
    const ok = await confirmDestructive(
      store.social ? 'Delete your account?' : 'Erase everything on this phone?',
      store.social
        ? 'Your account and everything in it are erased: workouts, plans, sleep, body measurements, feedback and everything you posted in a family space. You leave all your groups and families. This can’t be undone. Export a backup first if you want one.'
        : 'Your workouts, plan, sleep, body measurements and gym barcode on this phone are erased. This can’t be undone.',
      store.social ? 'Delete account' : 'Erase',
    );
    if (!ok) return;
    setBusy('account');
    setFail(null);
    try {
      await deleteAccountAndData(store);
      await signOut();
    } catch (e) {
      setFail(e instanceof Error ? e.message : 'Could not delete your account. Try again.');
      setBusy(null);
    }
  }

  async function exportAs(kind: 'json' | 'csv') {
    setBusy(kind);
    setFail(null);
    setMessage(null);
    try {
      if (kind === 'json') {
        const profile = await store.getProfile().catch(() => null);
        const backup = buildBackup({ profile, plan: data!.plan, sessions: data!.sessions });
        await shareTextFile(exportFileName('json'), JSON.stringify(backup, null, 2), 'application/json');
      } else {
        await shareTextFile(exportFileName('csv'), sessionsToCsv(data!.sessions), 'text/csv');
      }
      setMessage(kind === 'json' ? 'Backup ready. Keep it somewhere safe, like Files or Drive.' : 'Spreadsheet ready.');
    } catch (e) {
      setFail(e instanceof Error ? e.message : 'Could not export. Try again.');
    } finally {
      setBusy(null);
    }
  }

  async function pick() {
    setBusy('pick');
    setFail(null);
    setDone(null);
    try {
      const file = await pickTextFile();
      if (file) setPicked(file);
    } catch (e) {
      setFail(e instanceof Error ? e.message : 'Could not open that file.');
    } finally {
      setBusy(null);
    }
  }

  async function confirmImport() {
    if (!preview?.result) return;
    setBusy('import');
    setFail(null);
    try {
      await store.importSessions(preview.fresh);
      let planNote = '';
      if (preview.result.plan && !data!.plan) {
        await store.savePlan(preview.result.plan);
        planNote = ' Your plan from the backup is back too.';
      }
      if (preview.result.runner) {
        // Only when there is no running program here already: the one on this account always wins.
        // This week's runs go on the plan straight away, the same way saving the running plan puts them there.
        await restoreRunner(store, preview.result.runner, new Date());
      }
      setDone(`Added ${plural(preview.fresh.length, 'workout')} to your history.${planNote}`);
      setPicked(null);
      await reload();
    } catch (e) {
      setFail(e instanceof Error ? e.message : 'Could not import. Try again.');
    } finally {
      setBusy(null);
    }
  }

  const count = data.sessions.length;
  const s = preview?.summary;

  return (
    <Screen>
      <Text style={type.display} accessibilityRole="header">
        Import and export
      </Text>
      <Text style={type.small}>Bring in your history from another app, or save a copy of everything you’ve logged in Valentior.</Text>

      {done ? (
        <CoachCard title="Imported">
          {done} Val will use it for your records, charts and weight suggestions.
        </CoachCard>
      ) : null}

      {picked && preview ? (
        <Card highlight>
          <Text style={type.heading}>{preview.result ? FORMAT_LABEL[preview.result.format] : 'Can’t read this file'}</Text>
          <Text style={type.small} numberOfLines={1}>
            {picked.name}
          </Text>
          {preview.error ? <ErrorText>{preview.error}</ErrorText> : null}
          {preview.result && s ? (
            <>
              {s.workouts ? (
                <Text style={type.body}>
                  {plural(s.workouts, 'workout')} with {plural(s.sets, 'set')}
                  {s.cardio ? ` and ${plural(s.cardio, 'cardio entry', 'cardio entries')}` : ''}, from{' '}
                  {shortDate(s.first!)} to {shortDate(s.last!)}.
                </Text>
              ) : (
                <Text style={type.body}>Everything in this file is already in your history.</Text>
              )}
              {s.duplicates ? (
                <Text style={type.small}>{plural(s.duplicates, 'workout')} already in your history will be skipped.</Text>
              ) : null}
              {preview.result.skippedWarmups ? (
                <Text style={type.small}>
                  {plural(preview.result.skippedWarmups, 'warm-up set')} left out, so{' '}
                  {preview.result.skippedWarmups === 1 ? 'it doesn’t' : 'they don’t'} lower your records.
                </Text>
              ) : null}
              {preview.result.skippedRows ? (
                <Text style={type.small}>{plural(preview.result.skippedRows, 'row')} had no date or reps and were skipped.</Text>
              ) : null}
              {preview.result.plan && !data.plan ? <Text style={type.small}>Your plan from the backup will be restored.</Text> : null}
              {preview.result.planSkipped && !data.plan ? (
                <Text style={type.small}>The plan in this backup can’t be read, so it will be left out. Your workouts will still be restored.</Text>
              ) : null}
              {!preview.result.unitKnown ? (
                <View style={{ gap: space.sm }}>
                  <Text style={[type.body, { fontWeight: '600' }]}>The weights in this file are in</Text>
                  <View style={{ flexDirection: 'row', gap: space.sm }}>
                    <Chip label="Pounds (lb)" selected={unit === 'lb'} onPress={() => setUnit('lb')} />
                    <Chip label="Kilograms (kg)" selected={unit === 'kg'} onPress={() => setUnit('kg')} />
                  </View>
                  {unit === 'kg' ? <Text style={type.small}>Val will change them to pounds.</Text> : null}
                </View>
              ) : null}
            </>
          ) : null}
          {preview.result && s?.workouts ? (
            <Button label={`Import ${plural(s.workouts, 'workout')}`} loading={busy === 'import'} onPress={confirmImport} />
          ) : null}
          <Button label={preview.result && s?.workouts ? 'Cancel' : 'Choose another file'} variant="ghost" disabled={busy === 'import'} onPress={() => (preview.result && s?.workouts ? setPicked(null) : pick())} />
        </Card>
      ) : (
        <Card>
          <Text style={type.heading}>Import workouts</Text>
          <Text style={type.body}>Val reads these files:</Text>
          <Text style={type.small}>
            • Strong or Hevy: use Export data in the app’s settings and save the CSV file{'\n'}• Any spreadsheet
            saved as CSV with Date, Exercise, Weight and Reps columns (Workout and Sets are optional; cardio rows can have
            Minutes and Distance){'\n'}• A Valentior backup or spreadsheet
          </Text>
          <Button label="Choose a file" loading={busy === 'pick'} onPress={pick} />
          <Text style={type.small}>Nothing is added until you check what Val found and tap Import.</Text>
        </Card>
      )}

      <Card>
        <Text style={type.heading}>Export your data</Text>
        <Text style={type.small}>{count ? `${plural(count, 'workout')} logged.` : 'Nothing logged yet.'}</Text>
        <Button
          label="Backup of everything (JSON)"
          variant="outline"
          disabled={!count && !data.plan}
          loading={busy === 'json'}
          accessibilityHint="Your workouts, cardio, plan and answers in one file you can import again later."
          onPress={() => exportAs('json')}
        />
        <Button
          label="Spreadsheet of every set (CSV)"
          variant="outline"
          disabled={!count}
          loading={busy === 'csv'}
          accessibilityHint="Opens in Excel, Google Sheets or Numbers. One row per set or cardio entry."
          onPress={() => exportAs('csv')}
        />
        {message ? <Text style={type.small}>{message}</Text> : null}
      </Card>

      <ErrorText>{fail}</ErrorText>

      <Tip>
        The backup brings everything back on a new phone or account, except your gym barcode: it stays on this phone, so scan
        your keytag again on a new one. The spreadsheet is for looking at your numbers, and it imports back too.
      </Tip>

      <Card>
        <Text style={type.heading}>Delete your data</Text>
        <Text style={type.small}>
          Your health data (sleep and body measurements) is only visible to you, unless you share it with a group. It’s
          never sold or used for ads.
        </Text>
        <Button
          label="Delete all my health data"
          variant="outline"
          loading={busy === 'health'}
          disabled={busy === 'account'}
          onPress={deleteHealth}
        />
        <Button
          label={store.social ? 'Delete my account and all data' : 'Erase everything on this phone'}
          variant="outline"
          loading={busy === 'account'}
          disabled={busy === 'health'}
          onPress={deleteAccount}
        />
      </Card>

      <Button label="Done" variant="ghost" onPress={() => router.back()} />
    </Screen>
  );
}
