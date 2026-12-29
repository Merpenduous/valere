import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text } from 'react-native';

import { Button, Card, Chip, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { bioStoreFor } from '@/lib/biometrics-store';
import { pickTextFile } from '@/lib/data-files';
import { useFocusData } from '@/lib/use-async';
import { lastWeight, looksLikeYou, newReadings, readWeighIns, type WeighInFile } from '@/lib/weigh-in';

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function weighInCount(n: number) {
  return `${n} weigh-in${n === 1 ? '' : 's'}`;
}

/** Brings in weigh-ins from a spreadsheet. One person's only: the file may hold a whole family's. */
export default function ImportWeighInsScreen() {
  const store = useStore();
  const bio = useMemo(() => bioStoreFor(store), [store]);
  const { data, error, reload } = useFocusData(() => bio.load());
  const [file, setFile] = useState<({ fileName: string } & WeighInFile) | null>(null);
  const [who, setWho] = useState<number | null>(null);
  const [withUnsure, setWithUnsure] = useState(false);
  const [busy, setBusy] = useState<'pick' | 'save' | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const person = file && who !== null ? file.people[who] : null;
  const chosen = useMemo(
    () => (person ? [...person.weighIns, ...(withUnsure ? person.unsure : [])].sort((a, b) => b.at.localeCompare(a.at)) : []),
    [person, withUnsure],
  );
  const fresh = useMemo(() => (data ? newReadings(data, chosen) : []), [data, chosen]);

  if (error && !data) {
    return (
      <Screen>
        <CoachCard title="Can’t open your body stats">{error}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;

  async function pick() {
    setBusy('pick');
    setFail(null);
    setDone(null);
    try {
      const picked = await pickTextFile();
      if (!picked) return;
      const read = readWeighIns(picked.text);
      setFile({ fileName: picked.name, ...read });
      setWithUnsure(false);
      // With one person in the file there is nothing to choose.
      setWho(read.people.length === 1 ? 0 : null);
    } catch (e) {
      setFile(null);
      setFail(e instanceof Error ? e.message : 'Could not open that file.');
    } finally {
      setBusy(null);
    }
  }

  // Weigh-ins, not readings: each one is a weight and a few numbers with it.
  const freshCount = new Set(fresh.map((e) => e.at)).size;

  async function save() {
    setBusy('save');
    setFail(null);
    try {
      await bio.saveMany(fresh);
      setDone(`Added ${weighInCount(freshCount)}. They’re with your other readings on Body & health.`);
      setFile(null);
      setWho(null);
      await reload();
    } catch (e) {
      setFail(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setBusy(null);
    }
  }

  const latest = chosen[0];
  const last = lastWeight(data);
  const far = !!latest && looksLikeYou(last, latest.weightLb, latest.at) === false;
  const old = chosen.length - freshCount;

  return (
    <Screen>
      <Text style={type.display} accessibilityRole="header">
        Bring in weigh-ins
      </Text>
      <Text style={type.small}>From a scale’s spreadsheet, like the lepulse-scale.csv file the scale reader saves on your computer.</Text>

      {done ? <CoachCard title="Done">{done}</CoachCard> : null}

      {file ? (
        <Card highlight>
          <Text style={type.heading}>{file.people.length > 1 ? 'Which one is you?' : 'Weigh-ins found'}</Text>
          <Text style={type.small} numberOfLines={1}>
            {file.fileName}
          </Text>
          {file.people.length > 1 ? (
            <>
              <Text style={type.small}>Only your weigh-ins are added. The others stay in the file.</Text>
              {file.people.map((p, i) => (
                <Chip
                  key={p.name.toLowerCase()}
                  label={p.label}
                  description={weighInCount(p.weighIns.length + p.unsure.length)}
                  selected={who === i}
                  onPress={() => {
                    setWho(i);
                    setWithUnsure(false);
                  }}
                />
              ))}
            </>
          ) : null}
          {person ? (
            <>
              {latest ? (
                <Text style={type.body}>
                  {weighInCount(chosen.length)}
                  {chosen.length > 1 ? `, from ${shortDate(chosen[chosen.length - 1].at)} to ${shortDate(latest.at)}` : ` on ${shortDate(latest.at)}`}. The
                  latest is {latest.weightLb.toFixed(1)} lb.
                </Text>
              ) : null}
              {far ? (
                <ErrorText>That’s a long way from your last weight in Valentior, {last!.value} lb. Check that you picked yourself.</ErrorText>
              ) : null}
              {person.unsure.length ? (
                <Chip
                  label={`Include ${weighInCount(person.unsure.length)} that may be someone else’s`}
                  description="The scale reader wasn’t sure."
                  selected={withUnsure}
                  onPress={() => setWithUnsure(!withUnsure)}
                />
              ) : null}
              {old > 0 ? <Text style={type.small}>{old === chosen.length ? 'Everything here is' : `${weighInCount(old)} ${old === 1 ? 'is' : 'are'}`} already in Valentior.</Text> : null}
            </>
          ) : null}
          {file.skipped ? (
            <Text style={type.small}>
              {file.skipped} row{file.skipped === 1 ? '' : 's'} had no date or weight Valentior could use and {file.skipped === 1 ? 'was' : 'were'} skipped.
            </Text>
          ) : null}
          <Button label={freshCount ? `Add ${weighInCount(freshCount)}` : person ? 'Nothing to add' : 'Pick yourself first'} disabled={!freshCount} loading={busy === 'save'} onPress={save} />
          <Button label="Choose another file" variant="ghost" disabled={busy !== null} onPress={pick} />
        </Card>
      ) : (
        <Card>
          <Text style={type.body}>
            Get the file to this phone first, by email or in Google Drive or OneDrive. Then choose it here. Nothing is added until you’ve checked it.
          </Text>
          <Button label="Choose a file" loading={busy === 'pick'} onPress={pick} />
        </Card>
      )}
      <ErrorText>{fail}</ErrorText>

      <Button label={done ? 'Done' : 'Back'} variant="ghost" onPress={() => router.back()} />
    </Screen>
  );
}
