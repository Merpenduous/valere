import { router } from 'expo-router';
import { Text } from 'react-native';

import { big } from '@/components/family/text';
import { Button, Card, Screen } from '@/components/ui';
import { type } from '@/constants/theme';

const RULES: { title: string; body: string }[] = [
  { title: 'Be kind', body: 'No bullying, threats or hate. Say it the way you would at the dinner table.' },
  { title: 'Keep it fit for everyone', body: 'Nothing sexual, violent or illegal. Never share a sexual or undressed picture of a child, for any reason. We report those to the authorities.' },
  { title: 'Ask before you share someone', body: 'Check with a parent before you post a child, and take a picture down if someone in it asks.' },
  { title: 'Keep the family’s things in the family', body: 'Don’t pass on the invite code, or other people’s pictures, without asking.' },
  { title: 'Thirteen and older', body: 'Children under 13 don’t have their own place here. They can post and look with a grown-up, on the grown-up’s phone.' },
];

/** What everyone agrees to before they can post. */
export default function FamilyRules() {
  return (
    <Screen footer={<Button label="Back" variant="ghost" onPress={() => router.back()} />}>
      <Text style={type.display} accessibilityRole="header">
        Family rules
      </Text>
      {RULES.map((r) => (
        <Card key={r.title}>
          <Text style={big.name}>{r.title}</Text>
          <Text style={big.body}>{r.body}</Text>
        </Card>
      ))}
      <Card>
        <Text style={big.name}>If something’s wrong</Text>
        <Text style={big.body}>
          Tap the three dots on any post to report it or block the person. Reporting sends us a copy of that one post, because we can’t see it otherwise. We look at what’s reported, and remove posts and people that break these rules. An organizer can also delete a post or remove someone.
        </Text>
      </Card>
      <Card>
        <Text style={big.name}>Who can see what you post</Text>
        <Text style={big.body}>
          The people in this family, and nobody else. What you post is locked on your phone and opened on theirs, so the people who run Valentior can’t read it either. They can see the family’s name, who is in it, and when someone posts, replies or reacts. Your family can save a copy, so share what you’d be happy for them to keep.
        </Text>
      </Card>
    </Screen>
  );
}
