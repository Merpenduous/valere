// Checks firestore.rules against the sharing promises in the app.
// Run from functions/: npm run test:rules (starts the Firestore emulator).
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { addDoc, collection, collectionGroup, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';

let env;
const ann = () => env.authenticatedContext('ann').firestore();
const ben = () => env.authenticatedContext('ben').firestore();
const cat = () => env.authenticatedContext('cat').firestore();
const dan = () => env.authenticatedContext('dan').firestore();

const workout = (by) => ({ loggedBy: by, planDayId: 'day-0', title: 'Full body A', startedAt: '2026-11-24T10:00:00.000Z', finishedAt: '2026-11-24T10:40:00.000Z', sets: [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 20, reps: 10, effort: null }] });

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-valere',
    firestore: { rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8') },
  });
});
after(() => env.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  // One kind of group; each person picks what they share with each group.
  // F: ann and ben share progress and workouts and let each other log (what a
  // family moved over as). C: ann and cat share progress only. dan: nobody.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const full = { progressGroupIds: ['F'], workoutGroupIds: ['F'], logGroupIds: ['F'] };
    await setDoc(doc(db, 'users/ann'), { displayName: 'Ann', plannedPerWeek: 3, groupIds: ['F', 'C'], ...full, progressGroupIds: ['F', 'C'] });
    await setDoc(doc(db, 'users/ben'), { displayName: 'Ben', plannedPerWeek: 3, groupIds: ['F'], ...full });
    await setDoc(doc(db, 'users/cat'), { displayName: 'Cat', plannedPerWeek: 2, groupIds: ['C'], progressGroupIds: ['C'] });
    await setDoc(doc(db, 'users/dan'), { displayName: 'Dan', plannedPerWeek: 2 });
    await setDoc(doc(db, 'groups/F'), { name: 'Family', inviteCode: 'FAM12345', memberIds: ['ann', 'ben'] });
    await setDoc(doc(db, 'groups/C'), { name: 'Crew', inviteCode: 'CREW1234', memberIds: ['ann', 'cat'] });
    await setDoc(doc(db, 'users/ann/private/profile'), { answers: { goals: ['strength'] } });
    await setDoc(doc(db, 'users/ann/plans/p1'), { plan: { days: [] }, createdAt: 1 });
    await setDoc(doc(db, 'users/ann/sessions/s1'), workout('ann'));
    await setDoc(doc(db, 'users/ann/activity/s1'), { loggedBy: 'ann', startedAt: '2026-11-24T10:00:00.000Z', finishedAt: '2026-11-24T10:40:00.000Z' });
  });
});

describe('your own data', () => {
  it('is yours to read and write', async () => {
    await assertSucceeds(getDoc(doc(ann(), 'users/ann/private/profile')));
    await assertSucceeds(setDoc(doc(ann(), 'users/ann/sessions/s2'), workout('ann')));
    await assertSucceeds(updateDoc(doc(ann(), 'users/ann'), { displayName: 'Annie' }));
  });
  it('cannot add yourself to a group', async () => {
    await assertFails(updateDoc(doc(dan(), 'users/dan'), { groupIds: ['F'] }));
    await assertFails(setDoc(doc(env.authenticatedContext('eve').firestore(), 'users/eve'), { displayName: 'Eve', groupIds: ['F'] }));
    await assertFails(setDoc(doc(env.authenticatedContext('eve').firestore(), 'users/eve'), { displayName: 'Eve', workoutGroupIds: ['F'] }));
    await assertFails(updateDoc(doc(dan(), 'groups/F'), { memberIds: ['ann', 'ben', 'dan'] }));
  });
  it('onboarding answers stay private, even from family', async () => {
    await assertFails(getDoc(doc(ben(), 'users/ann/private/profile')));
  });
  it('a push address is its owner’s alone, and the alert log is nobody’s', async () => {
    const mine = { token: 'ExponentPushToken[a]', offsetMin: -360, platform: 'ios' };
    await assertSucceeds(setDoc(doc(ann(), 'users/ann/private/push'), mine));
    await assertSucceeds(getDoc(doc(ann(), 'users/ann/private/push')));
    await assertFails(getDoc(doc(ben(), 'users/ann/private/push')));
    await assertFails(setDoc(doc(ben(), 'users/ann/private/push'), mine));
    await assertSucceeds(deleteDoc(doc(ann(), 'users/ann/private/push')));
    await assertFails(getDoc(doc(ann(), 'nudgeAlerts/ann_ben')));
    await assertFails(setDoc(doc(ann(), 'nudgeAlerts/ann_ben'), { from: 'ann', to: 'ben', day: '2026-12-26' }));
  });
});

describe('fixing logged workouts', () => {
  const fixed = (by) => ({ ...workout(by), sets: [{ exercise: 'Goblet squat', setIndex: 0, weightLb: 25, reps: 10, effort: null }] });
  it('you can fix a typo in your own workout and its summary', async () => {
    await assertSucceeds(setDoc(doc(ann(), 'users/ann/sessions/s1'), fixed('ann')));
    await assertSucceeds(updateDoc(doc(ann(), 'users/ann/activity/s1'), { finishedAt: '2026-11-24T10:45:00.000Z' }));
  });
  it('you can fix a workout family logged for you, keeping who logged it', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'users/ann/sessions/s9'), workout('ben')));
    await assertSucceeds(setDoc(doc(ann(), 'users/ann/sessions/s9'), fixed('ben')));
    await assertFails(setDoc(doc(ann(), 'users/ann/sessions/s9'), fixed('cat')));
  });
  it('you can delete your own workout and its summary', async () => {
    await assertSucceeds(deleteDoc(doc(ann(), 'users/ann/sessions/s1')));
    await assertSucceeds(deleteDoc(doc(ann(), 'users/ann/activity/s1')));
  });
  it('nobody else can delete or rewrite your workouts', async () => {
    await assertFails(deleteDoc(doc(ben(), 'users/ann/sessions/s1')));
    await assertFails(deleteDoc(doc(cat(), 'users/ann/activity/s1')));
    await assertFails(deleteDoc(doc(dan(), 'users/ann/sessions/s1')));
    await assertFails(setDoc(doc(cat(), 'users/ann/sessions/s1'), fixed('ann')));
  });
});

describe('sharing workouts and logging (group F)', () => {
  it('sees plans and every set', async () => {
    await assertSucceeds(getDocs(collection(ben(), 'users/ann/plans')));
    await assertSucceeds(getDocs(collection(ben(), 'users/ann/sessions')));
  });
  it('can log a workout for you, marked with who logged it', async () => {
    await assertSucceeds(setDoc(doc(ben(), 'users/ann/sessions/s3'), workout('ben')));
    await assertFails(setDoc(doc(ben(), 'users/ann/sessions/s4'), workout('ann')));
  });
  it("cannot overwrite a workout someone else logged", async () => {
    await assertFails(setDoc(doc(ben(), 'users/ann/sessions/s1'), workout('ben')));
  });
  it('stops sharing after leaving', async () => {
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users/ben'), { groupIds: [] }));
    await assertFails(getDocs(collection(ben(), 'users/ann/sessions')));
    await assertFails(getDoc(doc(ben(), 'users/ann')));
  });
});

describe('sharing progress only (group C)', () => {
  it('sees names and when you trained', async () => {
    await assertSucceeds(getDoc(doc(cat(), 'users/ann')));
    await assertSucceeds(getDocs(collection(cat(), 'users/ann/activity')));
  });
  it('does not see sets or plans, and cannot log for you', async () => {
    await assertFails(getDocs(collection(cat(), 'users/ann/sessions')));
    await assertFails(getDocs(collection(cat(), 'users/ann/plans')));
    await assertFails(setDoc(doc(cat(), 'users/ann/sessions/s5'), workout('cat')));
    await assertFails(setDoc(doc(cat(), 'users/ann/activity/s5'), { loggedBy: 'cat', startedAt: 'x', finishedAt: 'x' }));
  });
  it('members of different groups do not see each other', async () => {
    await assertFails(getDoc(doc(cat(), 'users/ben')));
  });
  it('can nudge a member, and only a member', async () => {
    await assertSucceeds(addDoc(collection(cat(), 'groups/C/nudges'), { from: 'cat', to: 'ann' }));
    await assertFails(addDoc(collection(cat(), 'groups/C/nudges'), { from: 'ann', to: 'cat' }));
    await assertFails(addDoc(collection(dan(), 'groups/C/nudges'), { from: 'dan', to: 'ann' }));
  });
});

describe('letting a group log for you (opt-in)', () => {
  const optIn = (uid, ids) => env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), `users/${uid}`), { logGroupIds: ids }));
  // How the app saves a group workout: the workout and its summary in one batch.
  const saveFor = (db, uid, id, by) => {
    const b = writeBatch(db);
    b.set(doc(db, `users/${uid}/sessions/${id}`), workout(by));
    b.set(doc(db, `users/${uid}/activity/${id}`), { loggedBy: by, startedAt: 'x', finishedAt: 'x' });
    return b.commit();
  };

  it('you can turn it on for your own group, and off again', async () => {
    await assertSucceeds(updateDoc(doc(cat(), 'users/cat'), { logGroupIds: ['C'] }));
    await assertSucceeds(updateDoc(doc(cat(), 'users/cat'), { logGroupIds: [] }));
  });
  it('you cannot open your log to a group you are not in, or for someone else', async () => {
    await assertFails(updateDoc(doc(cat(), 'users/cat'), { logGroupIds: ['F'] }));
    await assertFails(updateDoc(doc(ann(), 'users/cat'), { logGroupIds: ['C'] }));
    await assertFails(setDoc(doc(env.authenticatedContext('eve').firestore(), 'users/eve'), { displayName: 'Eve', logGroupIds: ['C'] }));
  });
  it('once on, a group mate can log a workout for you, marked with who logged it', async () => {
    await optIn('cat', ['C']);
    await assertSucceeds(saveFor(ann(), 'cat', 'g1', 'ann'));
    await assertFails(saveFor(ann(), 'cat', 'g2', 'cat'));
  });
  it('still cannot read your sets or overwrite workouts they did not log', async () => {
    await optIn('cat', ['C']);
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'users/cat/sessions/own'), workout('cat')));
    await assertFails(getDocs(collection(ann(), 'users/cat/sessions')));
    await assertFails(setDoc(doc(ann(), 'users/cat/sessions/own'), workout('ann')));
    await assertFails(deleteDoc(doc(ann(), 'users/cat/sessions/own')));
  });
  it('only reaches members of that group', async () => {
    await optIn('cat', ['C']);
    await assertFails(saveFor(ben(), 'cat', 'g3', 'ben'));
    await assertFails(saveFor(dan(), 'cat', 'g3', 'dan'));
  });
  it('stops when either person leaves the group', async () => {
    await optIn('cat', ['C']);
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users/ann'), { groupIds: ['F'] }));
    await assertFails(saveFor(ann(), 'cat', 'g4', 'ann'));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users/ann'), { groupIds: ['F', 'C'] }));
    // A stale opt-in left behind on the leaver's own doc does nothing either.
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users/cat'), { groupIds: [] }));
    await assertFails(saveFor(ann(), 'cat', 'g5', 'ann'));
  });
  it('is off by default', async () => {
    await assertFails(saveFor(ann(), 'cat', 'g6', 'ann'));
  });
});

describe('sharing switches', () => {
  it('each one is yours to turn on and off, only for groups you are in', async () => {
    for (const field of ['progressGroupIds', 'workoutGroupIds', 'healthGroupIds', 'logGroupIds']) {
      await assertSucceeds(updateDoc(doc(cat(), 'users/cat'), { [field]: ['C'] }));
      await assertSucceeds(updateDoc(doc(cat(), 'users/cat'), { [field]: [] }));
      await assertFails(updateDoc(doc(cat(), 'users/cat'), { [field]: ['F'] }));
      await assertFails(updateDoc(doc(cat(), 'users/cat'), { [field]: 'C' }));
      await assertFails(updateDoc(doc(ann(), 'users/cat'), { [field]: ['C'] }));
    }
  });
  it('turning workouts on lets that group, and only that group, see sets and plans', async () => {
    await assertFails(getDocs(collection(ann(), 'users/cat/sessions')));
    await updateDoc(doc(cat(), 'users/cat'), { workoutGroupIds: ['C'] });
    await assertSucceeds(getDocs(collection(ann(), 'users/cat/sessions')));
    await assertSucceeds(getDocs(collection(ann(), 'users/cat/plans')));
    await assertSucceeds(getDocs(collection(ann(), 'users/cat/coach')));
    await assertFails(getDocs(collection(ben(), 'users/cat/sessions')));
  });
  it('sharing with one group does not reach your other groups', async () => {
    // ann shares workouts with F only, so cat in C cannot see them.
    await assertFails(getDocs(collection(cat(), 'users/ann/sessions')));
    await assertFails(getDocs(collection(cat(), 'users/ann/coach')));
  });
  it('turning progress off hides when you trained, but not your name', async () => {
    await updateDoc(doc(cat(), 'users/cat'), { progressGroupIds: [] });
    await assertFails(getDocs(collection(ann(), 'users/cat/activity')));
    await assertSucceeds(getDoc(doc(ann(), 'users/cat')));
  });
});

describe('strangers', () => {
  it('see nothing', async () => {
    await assertFails(getDoc(doc(dan(), 'users/ann')));
    await assertFails(getDocs(collection(dan(), 'users/ann/activity')));
    await assertFails(getDoc(doc(dan(), 'groups/F')));
  });
  it('group list shows only your groups', async () => {
    await assertSucceeds(getDocs(query(collection(cat(), 'groups'), where('memberIds', 'array-contains', 'cat'))));
    await assertFails(getDocs(collection(cat(), 'groups')));
  });
});

const feedback = (by, extra = {}) => ({ kind: 'idea', title: 'Dark mode', body: 'Please', authorId: by, authorName: 'Ann', platform: 'ios', appVersion: '0.1.0', status: 'open', up: 0, down: 0, createdAt: serverTimestamp(), ...extra });

describe('feedback', () => {
  beforeEach(() => env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'feedback/f1'), { ...feedback('ann'), createdAt: new Date(), up: 3 })));

  it('anyone signed in can post and read it', async () => {
    await assertSucceeds(addDoc(collection(dan(), 'feedback'), feedback('dan')));
    await assertSucceeds(getDocs(collection(cat(), 'feedback')));
    await assertFails(getDocs(collection(env.unauthenticatedContext().firestore(), 'feedback')));
  });
  it('cannot post as someone else, pre-load votes, or edit', async () => {
    await assertFails(addDoc(collection(dan(), 'feedback'), feedback('ann')));
    await assertFails(addDoc(collection(dan(), 'feedback'), feedback('dan', { up: 50 })));
    await assertFails(addDoc(collection(dan(), 'feedback'), feedback('dan', { kind: 'spam' })));
    await assertFails(updateDoc(doc(ann(), 'feedback/f1'), { up: 99 }));
  });
  it('only the author can delete it', async () => {
    await assertFails(deleteDoc(doc(ben(), 'feedback/f1')));
    await assertSucceeds(deleteDoc(doc(ann(), 'feedback/f1')));
  });
  it('one vote each, up or down, only your own', async () => {
    await assertSucceeds(setDoc(doc(ben(), 'feedback/f1/votes/ben'), { uid: 'ben', value: 1 }));
    await assertSucceeds(setDoc(doc(ben(), 'feedback/f1/votes/ben'), { uid: 'ben', value: -1 }));
    await assertFails(setDoc(doc(ben(), 'feedback/f1/votes/ben'), { uid: 'ben', value: 5 }));
    await assertFails(setDoc(doc(ben(), 'feedback/f1/votes/cat'), { uid: 'cat', value: 1 }));
    await assertSucceeds(deleteDoc(doc(ben(), 'feedback/f1/votes/ben')));
  });
  it('a screenshot can be attached in the same batch, and anyone signed in can see it', async () => {
    const img = (by, extra = {}) => ({ authorId: by, contentType: 'image/jpeg', data: 'abc', width: 10, height: 20, ...extra });
    const send = (db, by, item, image) => {
      const ref = doc(collection(db, 'feedback'));
      const b = writeBatch(db);
      b.set(ref, item);
      b.set(doc(db, 'feedback', ref.id, 'attachments', 'image'), image);
      return b.commit();
    };
    await assertSucceeds(send(dan(), 'dan', feedback('dan', { hasImage: true }), img('dan')));
    await assertFails(send(dan(), 'dan', feedback('dan', { hasImage: false }), img('dan')));
    await assertFails(send(dan(), 'dan', feedback('dan', { hasImage: true }), img('dan', { data: 'x'.repeat(900001) })));
    await assertFails(send(dan(), 'dan', feedback('dan', { hasImage: true }), img('dan', { contentType: 'text/html' })));
    // Not onto someone else's item.
    await assertFails(setDoc(doc(dan(), 'feedback/f1/attachments/image'), img('dan')));
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'feedback/f1/attachments/image'), img('ann')));
    await assertSucceeds(getDoc(doc(ben(), 'feedback/f1/attachments/image')));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'feedback/f1/attachments/image')));
    await assertFails(deleteDoc(doc(ben(), 'feedback/f1/attachments/image')));
    await assertSucceeds(deleteDoc(doc(ann(), 'feedback/f1/attachments/image')));
  });
  it('you see your own votes, not other people\'s', async () => {
    await assertSucceeds(getDocs(query(collectionGroup(ben(), 'votes'), where('uid', '==', 'ben'))));
    await assertFails(getDocs(query(collectionGroup(ben(), 'votes'), where('uid', '==', 'cat'))));
  });
});

describe('health data (sleep)', () => {
  const night = (over = {}) => ({ night: '2026-11-20', bedtime: 1, wakeTime: 2, minutes: 470, source: 'phone', phoneDown: 1, phoneUp: 2, wakeUps: 0, rested: 4, updatedAt: serverTimestamp(), ...over });
  it('is yours to log, fix and delete', async () => {
    await assertSucceeds(setDoc(doc(ann(), 'users/ann/sleep/2026-11-20'), night()));
    await assertSucceeds(getDoc(doc(ann(), 'users/ann/sleep/2026-11-20')));
    await assertSucceeds(deleteDoc(doc(ann(), 'users/ann/sleep/2026-11-20')));
  });
  it('rejects bad nights', async () => {
    await assertFails(setDoc(doc(ann(), 'users/ann/sleep/2026-11-21'), night()));
    await assertFails(setDoc(doc(ann(), 'users/ann/sleep/2026-11-20'), night({ wakeTime: 0 })));
    await assertFails(setDoc(doc(ann(), 'users/ann/sleep/2026-11-20'), night({ rested: 9 })));
    await assertFails(setDoc(doc(ann(), 'users/ann/sleep/2026-11-20'), night({ apps: ['x'] })));
  });
  it('nobody else can write it', async () => {
    await assertFails(setDoc(doc(ben(), 'users/ann/sleep/2026-11-20'), night()));
  });
  it('a group sees it only after you turn on health sharing for that group', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'users/ann/sleep/2026-11-20'), night()));
    // Sharing workouts with F is not enough.
    await assertFails(getDoc(doc(ben(), 'users/ann/sleep/2026-11-20')));
    await assertSucceeds(updateDoc(doc(ann(), 'users/ann'), { healthGroupIds: ['F'] }));
    await assertSucceeds(getDoc(doc(ben(), 'users/ann/sleep/2026-11-20')));
    await assertFails(getDoc(doc(cat(), 'users/ann/sleep/2026-11-20')));
    await assertFails(getDoc(doc(dan(), 'users/ann/sleep/2026-11-20')));
    // The old family switch no longer opens anything.
    await assertSucceeds(updateDoc(doc(ann(), 'users/ann'), { healthGroupIds: [] }));
    await assertSucceeds(setDoc(doc(ann(), 'users/ann/health/settings'), { shareWithFamily: true, updatedAt: serverTimestamp() }));
    await assertFails(getDoc(doc(ben(), 'users/ann/sleep/2026-11-20')));
    await assertFails(setDoc(doc(ben(), 'users/ann/health/settings'), { shareWithFamily: false }));
  });
});

describe('biometrics', () => {
  const reading = { metric: 'weight', value: 182.4, at: '2026-11-29T12:00:00.000Z' };
  it('you can log, read and delete your own readings', async () => {
    await assertSucceeds(setDoc(doc(ann(), 'users/ann/biometrics/b1'), reading));
    await assertSucceeds(setDoc(doc(ann(), 'users/ann/biometrics/b2'), { metric: 'bloodPressure', value: 120, value2: 80, at: reading.at }));
    await assertSucceeds(getDocs(collection(ann(), 'users/ann/biometrics')));
    await assertSucceeds(deleteDoc(doc(ann(), 'users/ann/biometrics/b1')));
  });
  it('rejects junk fields', async () => {
    await assertFails(setDoc(doc(ann(), 'users/ann/biometrics/b1'), { ...reading, value: '182' }));
    await assertFails(setDoc(doc(ann(), 'users/ann/biometrics/b1'), { ...reading, email: 'a@b.c' }));
  });
  it('group mates (without health sharing) and strangers cannot read or write them', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'users/ann/biometrics/b1'), reading));
    for (const db of [ben(), cat(), dan()]) {
      await assertFails(getDoc(doc(db, 'users/ann/biometrics/b1')));
      await assertFails(setDoc(doc(db, 'users/ann/biometrics/b9'), reading));
      await assertFails(deleteDoc(doc(db, 'users/ann/biometrics/b1')));
    }
  });
  it('a group can read them only when the owner turns on health sharing for it', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users/ann/biometrics/b1'), reading);
      await updateDoc(doc(ctx.firestore(), 'users/ann'), { healthGroupIds: ['F'] });
    });
    await assertSucceeds(getDoc(doc(ben(), 'users/ann/biometrics/b1')));
    await assertFails(getDoc(doc(cat(), 'users/ann/biometrics/b1')));
    await assertFails(setDoc(doc(ben(), 'users/ann/biometrics/b9'), reading));
  });
});

describe('daily counts', () => {
  it('only the functions can read or change them, not even the person they are about', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'scanUsage/ann'), { day: '2026-12-26', count: 40 });
      await setDoc(doc(ctx.firestore(), 'valUsage/ann'), { day: '2026-12-26', questions: 20 });
    });
    for (const path of ['scanUsage/ann', 'valUsage/ann']) {
      await assertFails(getDoc(doc(ann(), path)));
      await assertFails(setDoc(doc(ann(), path), { day: '2026-12-26', questions: 0, count: 0 }));
      await assertFails(deleteDoc(doc(ann(), path)));
    }
  });
});
