import { useKeepAwake } from 'expo-keep-awake';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';

import { ScaleSetup } from '@/components/scale-setup';
import { Button, Card, CoachCard, ErrorText, Loading, Screen, StatTile, Tip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import type { BioData, BioEntry } from '@/lib/biometrics';
import { type BioStore, bioStoreFor } from '@/lib/biometrics-store';
import { ADULT, bmi, type ScaleBody } from '@/lib/scale-body';
import { scaleLink } from '@/lib/scale-link';
import { hasUsedScale, loadScaleProfile, rememberScaleUsed, saveScaleProfile, scaleBody, skippedWeighIns, skipWeighIns } from '@/lib/scale-profile';
import { ScaleReader, type ReaderState } from '@/lib/scale-reader';
import { sinceLast, storedForYou, toWeighIn } from '@/lib/scale-result';
import { useFocusData } from '@/lib/use-async';
import { LB_PER_KG, lastWeight, looksLikeYou, newReadings, type WeighIn, weighInEntries } from '@/lib/weigh-in';

/** Step on the scale with this open and the weigh-in goes with the rest of your readings. */
export default function ScaleScreen() {
  const store = useStore();
  const bio = useMemo(() => bioStoreFor(store), [store]);
  const { data, error, setData } = useFocusData(async () => {
    const [body, profile, coach] = await Promise.all([bio.load(), loadScaleProfile(store), store.getCoachProfile()]);
    return { body, profile, birthYear: coach?.birthYear ?? null };
  });
  const [editing, setEditing] = useState(false);

  if (error && !data) {
    return (
      <Screen>
        <CoachCard title="Can’t open your body stats">{error}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;

  const who = scaleBody(data.profile, data.birthYear);
  return (
    <Screen>
      <Text style={type.display} accessibilityRole="header">
        Weigh in
      </Text>
      {!scaleLink.available ? (
        <CoachCard title="Not in this version yet">Reading a scale needs the newest Valentior from the app store. You can still type your weight in on Body & health.</CoachCard>
      ) : !who || editing ? (
        <ScaleSetup
          profile={data.profile}
          needsYear={data.birthYear === null}
          onCancel={who ? () => setEditing(false) : undefined}
          onSave={async (profile) => {
            await saveScaleProfile(store, profile);
            setData({ ...data, profile });
            setEditing(false);
          }}
        />
      ) : (
        <Weigh
          bio={bio}
          userId={store.userId}
          who={who}
          body={data.body}
          onBody={(body) => setData({ ...data, body })}
          onEdit={() => setEditing(true)}
        />
      )}
      <Button label="Done" variant="ghost" onPress={() => router.back()} />
    </Screen>
  );
}

type WeighProps = { bio: BioStore; userId: string; who: ScaleBody; body: BioData; onBody(next: BioData): void; onEdit(): void };

/** What became of the weigh-in on screen. */
type Outcome = { weighIn: WeighIn; before: BioEntry | null; save: 'asking' | 'saving' | 'slow' | 'saved' | 'failed' | 'removed' };

function Weigh({ bio, userId, who, body, onBody, onEdit }: WeighProps) {
  const [state, setState] = useState<ReaderState | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [older, setOlder] = useState<WeighIn[]>([]);
  const [olderBusy, setOlderBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const reader = useRef<ScaleReader | null>(null);
  // The reader outlives many renders, so it looks these up when it needs them.
  const latest = useRef({ body, onBody });
  useEffect(() => {
    latest.current = { body, onBody };
  });

  const keep = useCallback(
    async (weighIn: WeighIn, before: BioEntry | null) => {
      setOutcome({ weighIn, before, save: 'saving' });
      const slow = setTimeout(() => setOutcome((o) => (o?.weighIn === weighIn && o.save === 'saving' ? { ...o, save: 'slow' } : o)), 8000);
      try {
        const entries = weighInEntries(weighIn);
        await bio.saveMany(entries);
        const now = latest.current;
        const ids = new Set(entries.map((e) => e.id));
        now.onBody({ ...now.body, entries: [...now.body.entries.filter((e) => !ids.has(e.id)), ...entries] });
        setOutcome((o) => (o?.weighIn === weighIn ? { ...o, save: 'saved' } : o));
      } catch {
        setOutcome((o) => (o?.weighIn === weighIn ? { ...o, save: 'failed' } : o));
      } finally {
        clearTimeout(slow);
      }
    },
    [bio],
  );

  const start = useCallback(() => {
    reader.current?.stop();
    setOutcome(null);
    setOlder([]);
    setProblem(null);
    const r = new ScaleReader(scaleLink, who, (s) => {
      setState(s);
      if (s.step !== 'done') return;
      rememberScaleUsed(userId);
      const { body: now } = latest.current;
      setOlder(storedForYou(who, now, s.stored, skippedWeighIns(userId), s.at));
      if (!s.reading) return;
      const weighIn = toWeighIn(who, s.reading, s.at);
      const before = lastWeight(now);
      // Someone else in the house may have stepped on, so anything unlike the last weight is asked about first.
      if (looksLikeYou(before, weighIn.weightLb, weighIn.at)) keep(weighIn, before);
      else setOutcome({ weighIn, before, save: 'asking' });
    });
    reader.current = r;
    r.run();
  }, [who, userId, keep]);

  const { male, heightCm, age } = who;
  useFocusEffect(
    useCallback(() => {
      // After the first time there is nothing to press: open this and step on.
      if (hasUsedScale(userId)) start();
      return () => {
        reader.current?.stop();
        reader.current = null;
        setState(null);
      };
      // Starts again only when the person on the scale changes, not on every render.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId, male, heightCm, age]),
  );

  async function removeIt() {
    if (!outcome) return;
    const ids = weighInEntries(outcome.weighIn).map((e) => e.id);
    try {
      await bio.removeMany(ids);
      onBody({ ...body, entries: body.entries.filter((e) => !ids.includes(e.id)) });
      setOutcome({ ...outcome, save: 'removed' });
    } catch {
      setProblem('Could not delete it. Try again.');
    }
  }

  async function addOlder() {
    setOlderBusy(true);
    setProblem(null);
    try {
      const fresh = newReadings(body, older);
      await bio.saveMany(fresh);
      onBody({ ...body, entries: [...body.entries, ...fresh] });
      setOlder([]);
    } catch {
      setProblem('Could not save those. Try again.');
    } finally {
      setOlderBusy(false);
    }
  }

  const step = state?.step;
  const busy = step === 'starting' || step === 'looking' || step === 'connecting' || step === 'weighing';

  return (
    <>
      {busy ? <AwakeWhileWeighing /> : null}
      {!state ? (
        <Card>
          <Text style={type.body}>Valentior listens for your scale over Bluetooth, and your phone may ask if that’s OK. On an older Android phone it asks for location, because that’s how those find Bluetooth devices. Valentior doesn’t use where you are.</Text>
          <Text style={type.small}>Works with Lepulse and other scales that use the Fitdays app. Close Fitdays first: the scale talks to one app at a time.</Text>
          <Button label="Find my scale" onPress={start} />
        </Card>
      ) : null}

      {busy ? <Live state={state!} onEnough={() => reader.current?.finishNow()} /> : null}

      {outcome ? (
        <Result
          who={who}
          outcome={outcome}
          onSave={() => keep(outcome.weighIn, outcome.before)}
          onNotMe={() => (outcome.save === 'asking' ? setOutcome({ ...outcome, save: 'removed' }) : removeIt())}
        />
      ) : null}

      {older.length && outcome?.save !== 'asking' ? (
        <Card>
          <Text style={type.heading}>Also on the scale</Text>
          <Text style={type.small}>Close to your weight, and not in Valentior yet. Add them if they’re yours.</Text>
          {older.map((w) => (
            <Text key={w.at} style={type.body}>
              {w.weightLb.toFixed(1)} lb · {new Date(w.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            </Text>
          ))}
          <Button label={older.length === 1 ? 'Add it' : `Add all ${older.length}`} variant="outline" loading={olderBusy} onPress={addOlder} />
          <Button
            label="Not mine"
            variant="ghost"
            disabled={olderBusy}
            onPress={() => {
              skipWeighIns(userId, older.map((w) => w.at));
              setOlder([]);
            }}
          />
        </Card>
      ) : null}
      <ErrorText>{problem}</ErrorText>

      {step === 'denied' ? (
        <CoachCard title="Bluetooth isn’t allowed yet">Valentior needs it to hear your scale. Turn it on for Valentior in your phone’s settings, then try again.</CoachCard>
      ) : step === 'off' ? (
        <CoachCard title="Bluetooth is off">Turn it on, then try again.</CoachCard>
      ) : step === 'unsupported' ? (
        <CoachCard title="This phone can’t reach a scale">It has no Bluetooth that Valentior can use. You can type your weight in on Body & health.</CoachCard>
      ) : step === 'silent' ? (
        <CoachCard title="No scale heard yet">Close the Fitdays app, bring your phone closer, and step on the scale so its screen lights up.</CoachCard>
      ) : state?.step === 'failed' ? (
        state.why === 'dropped' ? (
          <CoachCard title="The scale went quiet">That happens when it goes back to sleep. Try again and stay on until the numbers show here.</CoachCard>
        ) : (
          <CoachCard title="Valentior can’t read this scale">It answers, but not in a way Valentior knows. You can type your weight in on Body & health.</CoachCard>
        )
      ) : null}
      {step === 'denied' ? <Button label="Open settings" variant="outline" onPress={() => Linking.openSettings()} /> : null}
      {state && !busy && step !== 'unsupported' && outcome?.save !== 'asking' ? (
        <Button label={step === 'done' ? 'Weigh again' : 'Try again'} variant={step === 'done' ? 'outline' : 'primary'} onPress={start} />
      ) : null}
      {!busy ? <Button label="Change height or formula" variant="ghost" onPress={onEdit} style={{ minHeight: 44 }} /> : null}
    </>
  );
}

/** Standing on a scale is no time for the screen to go dark. */
function AwakeWhileWeighing() {
  useKeepAwake('valere-scale');
  return null;
}

function Live({ state, onEnough }: { state: ReaderState; onEnough(): void }) {
  const kg = state.step === 'weighing' ? state.kg : null;
  const settled = state.step === 'weighing' && state.steady;
  return (
    <Card highlight style={styles.live}>
      {kg !== null ? (
        <Text style={[styles.big, !settled && { color: colors.muted }]} accessibilityLiveRegion="polite">
          {(kg * LB_PER_KG).toFixed(1)} <Text style={type.title}>lb</Text>
        </Text>
      ) : (
        <ActivityIndicator color={colors.blue} size="large" />
      )}
      <Text style={[type.title, styles.center]}>
        {settled ? 'Got your weight' : kg !== null ? 'Hold still…' : state.step === 'weighing' ? 'Connected' : state.step === 'connecting' ? 'Found your scale…' : 'Step on your scale'}
      </Text>
      <Text style={[type.body, styles.center]}>
        {settled
          ? 'Stay on while it reads the rest. If your scale has a handle, hold it.'
          : kg !== null || state.step === 'weighing'
            ? 'Stand still with bare feet.'
            : 'Bare feet, phone nearby. It wakes up when you step on.'}
      </Text>
      {settled && state.step === 'weighing' && state.waitingForBody ? <Button label="Just keep the weight" variant="ghost" onPress={onEnough} style={{ minHeight: 44 }} /> : null}
    </Card>
  );
}

function Result({ who, outcome, onSave, onNotMe }: { who: ScaleBody; outcome: Outcome; onSave(): void; onNotMe(): void }) {
  const { weighIn: w, before, save } = outcome;
  const change = sinceLast(before, w.weightLb);

  if (save === 'removed') {
    return <CoachCard title="Not saved">That weigh-in isn’t in your history.</CoachCard>;
  }
  if (save === 'asking') {
    return (
      <Card highlight>
        <Text style={type.title}>Is this you?</Text>
        <Text style={styles.big}>
          {w.weightLb.toFixed(1)} <Text style={type.title}>lb</Text>
        </Text>
        <Text style={type.body}>
          {before
            ? `Your last weight here was ${before.value} lb, so Valentior is checking before it saves this.`
            : 'It’s your first weigh-in here. After this one, Valentior knows about what to expect and saves by itself.'}
        </Text>
        <Button label="Yes, save it" onPress={onSave} />
        <Button label="No, someone else" variant="ghost" onPress={onNotMe} />
      </Card>
    );
  }

  const tiles = [
    w.bodyFatPct !== undefined && { value: `${w.bodyFatPct.toFixed(1)}%`, label: 'body fat' },
    w.waterPct !== undefined && { value: `${w.waterPct.toFixed(1)}%`, label: 'water' },
    w.muscleLb !== undefined && { value: `${w.muscleLb.toFixed(1)} lb`, label: 'muscle' },
    w.boneLb !== undefined && { value: `${w.boneLb.toFixed(1)} lb`, label: 'bone' },
  ].filter((t) => t !== false);
  return (
    <>
      <Card>
        <Text style={styles.big}>
          {w.weightLb.toFixed(1)} <Text style={type.title}>lb</Text>
        </Text>
        <Text style={type.body}>
          {[change, `BMI ${bmi(who.heightCm, w.weightLb)}`].filter(Boolean).join(' · ')}
        </Text>
        {tiles.length ? (
          <View style={styles.tiles}>
            {tiles.map((t) => (
              <View key={t.label} style={styles.tile}>
                <StatTile value={t.value} label={t.label} flat />
              </View>
            ))}
          </View>
        ) : (
          <Text style={type.small}>
            {who.age < ADULT
              ? 'Body fat is left out, because its formulas are made for adults.'
              : 'No body fat this time. Use bare feet, hold the handle if your scale has one, and stay on until it finishes.'}
          </Text>
        )}
        <Text style={[type.body, { fontWeight: '700', color: save === 'failed' ? '#B42318' : save === 'saved' ? colors.green : colors.muted }]} accessibilityRole="alert">
          {save === 'saved'
            ? '✓ Saved to Body & health'
            : save === 'failed'
              ? 'Couldn’t save it.'
              : save === 'slow'
                ? 'Still saving. Keep Valentior open, and it goes through once you have a signal.'
                : 'Saving…'}
        </Text>
        {save === 'failed' ? <Button label="Save again" onPress={onSave} /> : null}
        {save === 'saved' ? <Button label="Not me, delete it" variant="ghost" onPress={onNotMe} style={{ minHeight: 44 }} /> : null}
      </Card>
      {tiles.length ? <Tip>Body fat and the rest are estimates, and can be a little off your scale’s screen. Watch how they change, more than any one number.</Tip> : null}
    </>
  );
}

const styles = StyleSheet.create({
  live: { alignItems: 'center', paddingVertical: space.xxl, gap: space.md },
  big: { fontSize: 48, lineHeight: 56, fontWeight: '700', color: colors.ink },
  center: { textAlign: 'center' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { flexBasis: '45%', flexGrow: 1, flexDirection: 'row' },
});
