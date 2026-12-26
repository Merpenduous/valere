import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar, Button, Card, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useAuth, useStore } from '@/lib/auth';
import { ageFrom } from '@/lib/coach';
import { DAY_NAMES, scheduleFor } from '@/lib/plan';
import type { OnboardingAnswers } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

const WHERE: Record<OnboardingAnswers['equipment'], string> = {
  gym: 'at a gym',
  dumbbells: 'at home with dumbbells',
  bodyweight: 'with bodyweight only',
};
const EXPERIENCE: Record<OnboardingAnswers['experience'], string> = {
  new: 'Brand new to lifting',
  tried: 'Tried it before',
  returning: 'Coming back to it',
};

/** "Mon, Wed and Fri" */
function dayList(days: number[]): string {
  const names = days.map((d) => DAY_NAMES[d].slice(0, 3));
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * You: everything about the person and their account in one place, so Today
 * and Plan stay about the training. What Val knows about you, your gym, your
 * data, and signing in or out.
 */
export default function YouScreen() {
  const store = useStore();
  const { user, signOut } = useAuth();
  const { data: profile, loading, error } = useFocusData(() => store.getProfile());

  if (loading && !profile) return <Loading />;
  const answers = profile?.answers ?? null;
  const name = profile?.displayName?.trim() || user?.displayName?.trim() || '';
  const age = ageFrom(answers?.birthYear);
  const scanned = answers?.scannedEquipment?.length ?? 0;
  const days = answers ? scheduleFor(answers) : [];

  return (
    <Screen tab={{ label: 'You', icon: 'you' }}>
      <View style={styles.head}>
        <Avatar name={name || 'You'} size={52} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={type.display} accessibilityRole="header" numberOfLines={1}>
            {name || 'You'}
          </Text>
          {answers ? (
            <Text style={type.small}>
              {days.length} days a week, about {answers.minutes} minutes, {WHERE[answers.equipment]}
            </Text>
          ) : null}
        </View>
      </View>
      <ErrorText>{error}</ErrorText>

      <Card>
        <Text style={type.heading}>What Val knows about you</Text>
        <Text style={type.small}>Val, your coach, plans around these. Change any of them when life changes.</Text>
        <Row
          label="Age and experience"
          sub={answers ? `${EXPERIENCE[answers.experience]}${age !== null ? `, ${age}` : ', age not added'}` : 'Not set up yet'}
          hint="Val uses these to pick your weights and how fast to add more."
          href="/about-you"
        />
        <Row
          label="Training days"
          sub={days.length ? dayList(days) : 'Not set up yet'}
          hint="Opens your plan, where you can move your days."
          href="/plan"
          tab
        />
        <Row
          label="Your gym"
          sub={scanned ? `${scanned} machine${scanned === 1 ? '' : 's'} scanned` : 'Scan machines so Val plans around what your gym has'}
          hint="Point your camera at equipment so Val can plan around it."
          href="/equipment"
        />
        <Row
          label={answers?.runner ? 'Running plan' : 'Train for a run'}
          sub={answers?.runner ? 'Change or stop your running program' : 'Add a first 5K, 5K, 10K or half marathon around your lifting'}
          hint={answers?.runner ? 'Change or stop your running program.' : 'Add a running program around your lifting days.'}
          href="/runner"
        />
        <Row
          label="Start over with new answers"
          sub="New goals, days, time or equipment, and a fresh plan"
          hint="Goes through the setup questions again. Your workout history stays."
          href="/onboarding"
        />
      </Card>

      <Card>
        <Text style={type.heading}>Help</Text>
        <Row label="Ask Val" sub="Short answers about soreness, weights, missed days and more" hint="Opens Ask Val." href="/ask" />
        <Row label="Reminders" sub="An alert from your calendar before each workout" hint="Pick a time and add your workout days to your calendar." href="/reminders" />
      </Card>

      <Card>
        <Text style={type.heading}>Your health</Text>
        <Row label="Sleep" sub="How much you sleep, night by night" hint="Opens your sleep log." href="/sleep" />
        <Row label="Body" sub="Weight, resting heart rate, blood pressure and more" hint="Opens your body measurements." href="/biometrics" />
      </Card>

      <Card>
        <Text style={type.heading}>Your data</Text>
        <Row
          label="Import or export workouts"
          sub="Bring in history from Strong, Hevy or a spreadsheet, or save a copy"
          hint="Also where you delete your account and everything in it."
          href="/data"
        />
        {store.social ? (
          <Row label="Feedback and ideas" sub="Tell us what is broken or missing, and vote on ideas" hint="Opens the feedback board." href="/feedback" />
        ) : null}
      </Card>

      {store.social ? (
        <>
          {user?.email ? <Text style={[type.small, styles.center]}>Signed in as {user.email}</Text> : null}
          <Button label="Sign out" variant="outline" onPress={signOut} />
        </>
      ) : (
        <>
          <Tip>You are trying Valere without an account, so everything stays on this phone. Sign in to keep it safe and to train with partners.</Tip>
          <Button label="Sign in" variant="outline" accessibilityHint="Goes to the sign-in screen. What you logged here stays on this phone." onPress={signOut} />
        </>
      )}
    </Screen>
  );
}

function Row({ label, sub, hint, href, tab }: { label: string; sub: string; hint: string; href: Href; tab?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${sub}`}
      accessibilityHint={hint}
      onPress={() => (tab ? router.navigate(href) : router.push(href))}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={[type.body, { fontWeight: '600' }]}>{label}</Text>
        <Text style={type.small}>{sub}</Text>
      </View>
      <Text style={styles.open}>Open</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 10, minHeight: 48, borderTopWidth: 1, borderTopColor: colors.line },
  open: { fontSize: 13, lineHeight: 18, color: colors.blue, fontWeight: '700' },
  center: { textAlign: 'center' },
});
