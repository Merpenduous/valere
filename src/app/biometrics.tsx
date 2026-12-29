import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { HealthSharing } from '@/components/health-sharing';
import { TrendChart } from '@/components/trend-chart';
import { Button, Card, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import {
  addCustomMetric,
  allMetrics,
  type BioData,
  type BioEntry,
  chartSeries,
  type CustomMetric,
  entriesFor,
  formatReading,
  GROUP_LABELS,
  localDateKey,
  type MetricDef,
  type MetricGroup,
  newEntryId,
  parseReading,
  readingTime,
  trendFor,
  trendIsGood,
  trendLabel,
} from '@/lib/biometrics';
import { type BioStore, bioStoreFor } from '@/lib/biometrics-store';
import { confirmDestructive } from '@/lib/confirm';
import { scaleLink } from '@/lib/scale-link';
import { useFocusData } from '@/lib/use-async';
import { sameWeighIn } from '@/lib/weigh-in';

const DECIMAL_KEYBOARD = Platform.OS === 'ios' ? 'decimal-pad' : 'numeric';
const GROUPS: MetricGroup[] = ['body', 'heart', 'tape', 'other'];

/** Body weight, body fat, resting heart rate, blood pressure, tape measurements and your own metrics, over time. */
export default function BiometricsScreen() {
  const store = useStore();
  const bio = useMemo(() => bioStoreFor(store), [store]);
  const { data, error, setData } = useFocusData(() => bio.load());
  // Metrics the person just added, before their first reading is saved.
  const [pending, setPending] = useState<CustomMetric[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  if (error && !data) {
    return (
      <Screen>
        <CoachCard title="Can’t open your body stats">{error}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;

  const merged: BioData = { ...data, custom: [...data.custom, ...pending.filter((p) => !data.custom.some((c) => c.key === p.key))] };
  const def = open ? allMetrics(merged).find((m) => m.key === open) : undefined;

  if (def) {
    return (
      <MetricDetail
        bio={bio}
        def={def}
        data={merged}
        onChange={(next) => setData(next)}
        onRemoved={() => {
          setPending((p) => p.filter((c) => c.key !== def.key));
          setOpen(null);
        }}
        onBack={() => setOpen(null)}
      />
    );
  }

  return (
    <Screen>
      <Text style={type.display} accessibilityRole="header">
        Body & health
      </Text>
      <Tip>Private to you unless you turn on health sharing for a group. Valentior never uses them for ads or sells them.</Tip>

      {scaleLink.available ? <Button label="Weigh in with my scale" onPress={() => router.push('/scale')} /> : null}

      {GROUPS.map((g) => {
        const metrics = allMetrics(merged).filter((m) => m.group === g);
        if (!metrics.length) return null;
        return (
          <Card key={g}>
            <Text style={type.heading}>{GROUP_LABELS[g]}</Text>
            {metrics.map((m) => (
              <MetricRow key={m.key} def={m} entries={entriesFor(merged, m.key)} onPress={() => setOpen(m.key)} />
            ))}
            {g === 'body' ? (
              <Button label="Bring in weigh-ins from a file" variant="ghost" onPress={() => router.push('/import-weigh-ins')} style={{ minHeight: 44 }} />
            ) : null}
          </Card>
        );
      })}

      <AddCustom
        data={merged}
        onAdded={(metric) => {
          setPending((p) => [...p, metric]);
          setOpen(metric.key);
        }}
      />

      <HealthSharing store={store} />

      <Button label="Done" variant="ghost" onPress={() => router.back()} />
    </Screen>
  );
}

function MetricRow({ def, entries, onPress }: { def: MetricDef; entries: BioEntry[]; onPress(): void }) {
  const latest = entries[0];
  const trend = trendFor(entries, def);
  const good = trend ? trendIsGood(def, trend) : null;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${def.label}: ${latest ? formatReading(def, latest) : 'not logged yet'}${trend ? `, ${trendLabel(def, trend)}` : ''}`}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
      <View style={{ flex: 1 }}>
        <Text style={[type.body, { fontWeight: '600' }]}>{def.label}</Text>
        {trend ? (
          <Text style={[type.small, good === true && { color: colors.green }, good === false && { color: colors.orange }]}>
            {trendLabel(def, trend)}
          </Text>
        ) : latest ? (
          <Text style={type.small}>{new Date(latest.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</Text>
        ) : null}
      </View>
      <Text style={[type.body, { fontWeight: '700', color: latest ? colors.ink : colors.blue, alignSelf: 'center' }]}>
        {latest ? formatReading(def, latest) : 'Log'}
      </Text>
    </Pressable>
  );
}

function AddCustom({ data, onAdded }: { data: BioData; onAdded(metric: CustomMetric): void }) {
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState('');
  const [unit, setUnit] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!adding) return <Button label="+ Track something else" variant="outline" onPress={() => setAdding(true)} />;

  return (
    <Card>
      <Text style={type.heading}>Track something else</Text>
      <Text style={type.small}>Grip strength, calf, steps, anything with a number.</Text>
      <View style={styles.fields}>
        <Field label="Name" value={label} onChange={setLabel} placeholder="Grip strength" wide />
        <Field label="Unit" value={unit} onChange={setUnit} placeholder="lb" />
      </View>
      <ErrorText>{error}</ErrorText>
      <Button
        label="Add"
        onPress={() => {
          const res = addCustomMetric(data, label, unit);
          if ('error' in res) return setError(res.error);
          setLabel('');
          setUnit('');
          setError(null);
          setAdding(false);
          onAdded(res.metric);
        }}
      />
      <Button label="Cancel" variant="ghost" onPress={() => setAdding(false)} />
    </Card>
  );
}

type DetailProps = {
  bio: BioStore;
  def: MetricDef;
  data: BioData;
  onChange(next: BioData): void;
  onRemoved(): void;
  onBack(): void;
};

function MetricDetail({ bio, def, data, onChange, onRemoved, onBack }: DetailProps) {
  const entries = entriesFor(data, def.key);
  const [value, setValue] = useState('');
  const [value2, setValue2] = useState('');
  const [date, setDate] = useState(localDateKey());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const trend = trendFor(entries, def);

  async function save() {
    const res = parseReading(def, value, value2);
    if ('error' in res) return setError(res.error);
    const at = readingTime(date);
    if (!at) return setError('Enter a date like 2026-11-29, today or earlier.');
    const entry: BioEntry = {
      id: newEntryId(),
      metric: def.key,
      value: res.value,
      ...(res.value2 !== undefined ? { value2: res.value2 } : {}),
      at,
      ...(note.trim() ? { note: note.trim().slice(0, 200) } : {}),
      ...(def.custom ? { label: def.label, unit: def.unit } : {}),
    };
    setSaving(true);
    setError(null);
    try {
      await bio.save(entry);
      onChange({ ...data, entries: [...data.entries, entry] });
      setValue('');
      setValue2('');
      setNote('');
      setDate(localDateKey());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  async function remove(e: BioEntry) {
    // The numbers from one step on a scale go together, so a weigh-in that wasn't yours is gone in one go.
    const ids = new Set(sameWeighIn(data.entries, e).map((x) => x.id));
    const ok = await confirmDestructive(
      ids.size > 1 ? 'Delete this weigh-in?' : 'Delete this reading?',
      `${formatReading(def, e)} on ${new Date(e.at).toLocaleDateString()}${ids.size > 1 ? ', and the other numbers from the same weigh-in' : ''}`,
    );
    if (!ok) return;
    try {
      await bio.removeMany([...ids]);
      onChange({ ...data, entries: data.entries.filter((x) => !ids.has(x.id)) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete. Try again.');
    }
  }

  async function stopTracking() {
    const ok = await confirmDestructive(
      `Stop tracking ${def.label}?`,
      entries.length ? `This deletes all ${entries.length} readings.` : 'You can add it again any time.',
    );
    if (!ok) return;
    try {
      await bio.removeMetric(def.key, data);
      onChange({ ...data, custom: data.custom.filter((c) => c.key !== def.key), entries: data.entries.filter((x) => x.metric !== def.key) });
      onRemoved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete. Try again.');
    }
  }

  const series = chartSeries(entries);
  const values = series.map((e) => e.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const shown = showAll ? entries : entries.slice(0, 8);

  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          <Button label={`Save ${def.label.toLowerCase()}`} variant="success" onPress={save} loading={saving} />
          <Button label="Back" variant="ghost" onPress={onBack} disabled={saving} />
          <ErrorText>{error}</ErrorText>
        </View>
      }>
      <Text style={type.display} accessibilityRole="header">
        {def.label}
      </Text>
      {def.hint ? <Text style={type.small}>{def.hint}</Text> : null}

      <Card>
        <View style={styles.fields}>
          <Field
            label={def.pair ? 'Systolic (top)' : def.label}
            unit={def.unit}
            value={value}
            onChange={setValue}
            placeholder={entries[0] ? String(entries[0].value) : ''}
            keyboard={def.custom ? 'numbers-and-punctuation' : DECIMAL_KEYBOARD}
          />
          {def.pair ? (
            <Field
              label={`${def.pair.label} (bottom)`}
              unit={def.unit}
              value={value2}
              onChange={setValue2}
              placeholder={entries[0]?.value2 !== undefined ? String(entries[0].value2) : ''}
              keyboard={DECIMAL_KEYBOARD}
            />
          ) : null}
          <Field label="Date" value={date} onChange={setDate} placeholder="YYYY-MM-DD" keyboard="numbers-and-punctuation" />
          <Field label="Note (optional)" value={note} onChange={setNote} placeholder="After coffee, new scale…" wide />
        </View>
      </Card>

      {!def.pair && entries.length >= 2 ? (
        <Card>
          <TrendChart def={def} entries={entries} />
        </Card>
      ) : series.length >= 2 ? (
        <Card>
          <Text style={type.heading}>Last {series.length} readings</Text>
          {trend ? <Text style={type.small}>{trendLabel(def, trend)}</Text> : null}
          <View
            style={styles.chart}
            accessible
            accessibilityLabel={`${def.label} readings: ${series.map((e) => formatReading(def, e)).join(', ')}`}>
            {series.map((e, i) => (
              <View key={e.id} style={styles.barCol}>
                <Text style={[type.small, { fontWeight: '700', color: colors.ink, fontSize: 11 }]} numberOfLines={1}>
                  {def.pair && e.value2 !== undefined ? `${e.value}/${e.value2}` : e.value}
                </Text>
                <View
                  style={[
                    styles.bar,
                    {
                      // Scaled between the lowest and highest reading, so small changes show.
                      height: 16 + (hi > lo ? ((e.value - lo) / (hi - lo)) * 94 : 47),
                      backgroundColor: i === series.length - 1 ? colors.blue : colors.blueOnDark,
                    },
                  ]}
                />
                <Text style={[type.small, { fontSize: 11 }]} numberOfLines={1}>
                  {new Date(e.at).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })}
                </Text>
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      {entries.length ? (
        <Card>
          <Text style={type.heading}>History</Text>
          {shown.map((e) => (
            <View key={e.id} style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={[type.body, { fontWeight: '600' }]}>{formatReading(def, e)}</Text>
                <Text style={type.small}>
                  {new Date(e.at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                  {e.note ? ` · ${e.note}` : ''}
                </Text>
              </View>
              <Pressable
                onPress={() => remove(e)}
                accessibilityRole="button"
                accessibilityLabel={`Delete ${formatReading(def, e)} from ${new Date(e.at).toLocaleDateString()}`}
                hitSlop={8}
                style={{ alignSelf: 'center' }}>
                <Text style={[type.small, { color: colors.muted, fontWeight: '700' }]}>Delete</Text>
              </Pressable>
            </View>
          ))}
          {entries.length > shown.length ? (
            <Pressable onPress={() => setShowAll(true)} accessibilityRole="button" style={styles.row}>
              <Text style={[type.small, { color: colors.blue, fontWeight: '700' }]}>Show all {entries.length}</Text>
            </Pressable>
          ) : null}
        </Card>
      ) : (
        <Text style={type.small}>No readings yet. Log one above and Val shows your trend here.</Text>
      )}

      {def.custom ? <Button label={`Stop tracking ${def.label}`} variant="ghost" onPress={stopTracking} /> : null}
    </Screen>
  );
}

function Field({
  label,
  unit,
  value,
  onChange,
  placeholder,
  keyboard = 'default',
  wide,
}: {
  label: string;
  unit?: string;
  value: string;
  onChange(t: string): void;
  placeholder: string;
  keyboard?: 'default' | 'numeric' | 'decimal-pad' | 'numbers-and-punctuation';
  wide?: boolean;
}) {
  return (
    <View style={[styles.field, wide && { flexBasis: '100%' }]}>
      <Text style={type.label}>{label.toUpperCase()}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <TextInput
          style={styles.input}
          value={value}
          onChangeText={onChange}
          keyboardType={keyboard}
          placeholder={placeholder}
          placeholderTextColor={colors.placeholder}
          accessibilityLabel={label}
        />
        {unit ? <Text style={[type.small, { minWidth: 28 }]}>{unit}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line, gap: space.md },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  field: { flexBasis: '45%', flexGrow: 1, minWidth: 0, gap: 4 },
  input: {
    flex: 1,
    minWidth: 0,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
  },
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, height: 160, paddingTop: space.sm },
  barCol: { flex: 1, maxWidth: 48, alignItems: 'center', gap: 4 },
  bar: { width: '100%', borderTopLeftRadius: 8, borderTopRightRadius: 8, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 },
});
