// Checks who can see and change what in a family space (firestore.rules) and
// its pictures and videos (storage.rules).
// Run from functions/: npm run test:rules (starts the emulators).
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { addDoc, collection, deleteDoc, deleteField, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { deleteObject, getBytes, listAll, ref, uploadBytes } from 'firebase/storage';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';

let env;
const as = (uid) => env.authenticatedContext(uid).firestore();
const files = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).storage();
const rules = (name) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');

// Family R: nan runs it, with pip and ona. Family S: zed, alone. gus was in R and has left.
// What a phone locked. Only its shape can be checked here.
const locked = (n = 200) => 'aB3_-'.repeat(Math.ceil(n / 5)).slice(0, n);
const post = (by, extra = {}) => ({ authorId: by, epoch: 3, body: locked(), reactions: {}, createdAt: serverTimestamp(), ...extra });
const heart = (epoch = 3) => `${epoch}.${locked(64)}`;
/** Post ids are the 20 letters and numbers the database makes up. */
const long = (id) => id.padEnd(20, 'x');

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-valere',
    firestore: { rules: rules('firestore.rules') },
    storage: { rules: rules('storage.rules') },
  });
});
after(() => env.cleanup());

beforeEach(async () => {
  await Promise.all([env.clearFirestore(), env.clearStorage()]);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const people = Object.fromEntries(['nan', 'pip', 'ona'].map((n) => [n, { name: n, joinedAt: '2026-12-01' }]));
    await setDoc(doc(db, 'families/R'), { name: 'The Robins', memberIds: ['nan', 'pip', 'ona'], organizerIds: ['nan'], people: { ...people, gus: { name: 'gus', left: true } }, mediaBytes: 0, keyEpoch: 3, rekey: false });
    await setDoc(doc(db, 'families/R/organizer/invite'), { shown: locked() });
    await setDoc(doc(db, 'families/R/phones/ph1'), { uid: 'pip', pub: 'x' });
    await setDoc(doc(db, 'families/R/keys/3'), { previous: locked() });
    await setDoc(doc(db, 'familyInvites/ABCD2345'), { familyId: 'R' });
    await setDoc(doc(db, 'familyReports/x'), { familyId: 'R' });
    await setDoc(doc(db, 'families/R/posts/p1'), { ...post('pip'), createdAt: new Date() });
    await setDoc(doc(db, 'families/R/posts/p1/comments/c1'), { authorId: 'ona', epoch: 3, body: locked(), createdAt: new Date() });
    await setDoc(doc(db, 'families/S'), { name: 'S', memberIds: ['zed'], organizerIds: ['zed'], people: {}, mediaBytes: 0, keyEpoch: 1, rekey: false });
    await setDoc(doc(db, 'users/pip'), { displayName: 'Pip', plannedPerWeek: 3 });
    await setDoc(doc(db, 'users/pip/sessions/s1'), { loggedBy: 'pip', title: 'Full body A', startedAt: 'x', sets: [] });
    await setDoc(doc(db, 'users/pip/activity/s1'), { loggedBy: 'pip', startedAt: 'x', finishedAt: 'x' });
    await setDoc(doc(db, 'users/pip/biometrics/b1'), { metric: 'weight', value: 1, at: 'x' });
    await setDoc(doc(db, 'users/pip/private/family'), { blocked: ['nan'] });
  });
});

describe('who can see a family', () => {
  it('its members see the family, posts and comments', async () => {
    await assertSucceeds(getDocs(query(collection(as('ona'), 'families'), where('memberIds', 'array-contains', 'ona'))));
    await assertSucceeds(getDoc(doc(as('ona'), 'families/R')));
    await assertSucceeds(getDocs(query(collection(as('ona'), 'families/R/posts'), orderBy('createdAt', 'desc'), limit(20))));
    await assertSucceeds(getDocs(collection(as('nan'), 'families/R/posts/p1/comments')));
  });
  it('strangers, people who left and signed-out people see nothing', async () => {
    for (const db of [as('zed'), as('gus'), env.unauthenticatedContext().firestore()]) {
      await assertFails(getDoc(doc(db, 'families/R')));
      await assertFails(getDocs(collection(db, 'families/R/posts')));
      await assertFails(getDoc(doc(db, 'families/R/posts/p1')));
      await assertFails(getDocs(collection(db, 'families/R/posts/p1/comments')));
      await assertFails(setDoc(doc(db, `families/R/posts/${long('new')}`), post('zed')));
      await assertFails(addDoc(collection(db, 'families/R/posts/p1/comments'), { authorId: 'zed', epoch: 3, body: locked(), createdAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(db, 'families/R/posts/p1'), { 'reactions.zed': heart() }));
      await assertFails(getDocs(collection(db, 'families/R/phones')));
      await assertFails(getDocs(collection(db, 'families/R/keys')));
    }
    await assertFails(getDocs(collection(as('zed'), 'families')));
  });
  it('someone removed is shut out at once', async () => {
    await assertSucceeds(getDoc(doc(as('ona'), 'families/R/posts/p1')));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'families/R'), { memberIds: ['nan', 'pip'] }));
    await assertFails(getDoc(doc(as('ona'), 'families/R/posts/p1')));
    await assertFails(deleteDoc(doc(as('ona'), 'families/R/posts/p1/comments/c1')));
  });
  it('being family shows nobody your profile, workouts, progress, weight or who you blocked', async () => {
    for (const path of ['users/pip', 'users/pip/sessions/s1', 'users/pip/activity/s1', 'users/pip/biometrics/b1', 'users/pip/private/family']) {
      await assertFails(getDoc(doc(as('nan'), path)));
      await assertSucceeds(getDoc(doc(as('pip'), path)));
    }
  });
});

describe('running a family', () => {
  it('nobody can add themselves, promote themselves or change nicknames from a phone', async () => {
    await assertFails(updateDoc(doc(as('zed'), 'families/R'), { memberIds: ['nan', 'pip', 'ona', 'zed'] }));
    await assertFails(updateDoc(doc(as('pip'), 'families/R'), { organizerIds: ['nan', 'pip'] }));
    await assertFails(updateDoc(doc(as('nan'), 'families/R'), { memberIds: ['nan'] }));
    await assertFails(updateDoc(doc(as('nan'), 'families/R'), { 'people.pip.name': 'Pipsqueak' }));
    await assertFails(updateDoc(doc(as('nan'), 'families/R'), { mediaBytes: 7, name: 'x' }));
    await assertFails(setDoc(doc(as('zed'), 'families/T'), { name: 'T', memberIds: ['zed', 'pip'], organizerIds: ['zed'], people: {} }));
    await assertFails(deleteDoc(doc(as('nan'), 'families/R')));
  });
  it('only an organizer renames it or reads the invite code', async () => {
    await assertSucceeds(updateDoc(doc(as('nan'), 'families/R'), { name: 'Robins & co' }));
    await assertFails(updateDoc(doc(as('nan'), 'families/R'), { name: 'x'.repeat(41) }));
    await assertFails(updateDoc(doc(as('pip'), 'families/R'), { name: 'Pip land' }));
    await assertSucceeds(getDoc(doc(as('nan'), 'families/R/organizer/invite')));
    await assertFails(getDoc(doc(as('pip'), 'families/R/organizer/invite')));
    await assertFails(setDoc(doc(as('nan'), 'families/R/organizer/invite'), { shown: locked() }));
  });
  it('members read how the key gets around, and no phone can change it', async () => {
    await assertSucceeds(getDocs(collection(as('ona'), 'families/R/phones')));
    await assertSucceeds(getDocs(collection(as('ona'), 'families/R/keys')));
    for (const uid of ['pip', 'nan']) {
      await assertFails(updateDoc(doc(as(uid), 'families/R/phones/ph1'), { pub: 'mine' }));
      await assertFails(setDoc(doc(as(uid), 'families/R/phones/ph2'), { uid, pub: 'mine' }));
      await assertFails(deleteDoc(doc(as(uid), 'families/R/phones/ph1')));
      await assertFails(setDoc(doc(as(uid), 'families/R/keys/4'), { previous: locked() }));
      await assertFails(updateDoc(doc(as(uid), 'families/R'), { keyEpoch: 4 }));
      await assertFails(updateDoc(doc(as(uid), 'families/R'), { rekey: true }));
    }
  });
  it('codes and reports are for the server only', async () => {
    for (const uid of ['nan', 'zed']) {
      await assertFails(getDoc(doc(as(uid), 'familyInvites/ABCD2345')));
      await assertFails(getDoc(doc(as(uid), 'familyReports/x')));
      await assertFails(setDoc(doc(as(uid), 'familyReports/y'), { familyId: 'R' }));
      await assertFails(setDoc(doc(as(uid), `familyJoins/${uid}`), { count: 0 }));
    }
  });
});

describe('posting', () => {
  const send = (uid, id, extra, by = uid) => setDoc(doc(as(uid), `families/R/posts/${long(id)}`), post(by, extra));
  it('something a phone locked with the newest key', async () => {
    await assertSucceeds(send('pip', 'a'));
    await assertSucceeds(send('pip', 'b', { body: locked(16000) }));
  });
  it('not in plain words, too long, too short, or with anything beside it', async () => {
    await assertFails(send('pip', 'a', { body: 'First snow today! It is so very pretty here, wish you were all with us.' }));
    await assertFails(send('pip', 'a', { body: locked(16001) }));
    await assertFails(send('pip', 'a', { body: locked(59) }));
    await assertFails(send('pip', 'a', { body: 7 }));
    await assertFails(send('pip', 'a', { text: 'x' }));
    await assertFails(send('pip', 'a', { weightLb: 180 }));
  });
  it('not back-dated, with reactions already on it, or as someone else', async () => {
    await assertFails(send('pip', 'a', { createdAt: new Date(2020, 1, 1) }));
    await assertFails(send('pip', 'a', { reactions: { nan: heart() } }));
    await assertFails(setDoc(doc(as('pip'), 'families/R/posts/a b!'), post('pip')));
    await assertFails(send('pip', 'a', {}, 'nan'));
  });
  it('not with an older key, nor while the key waits to be changed because someone went', async () => {
    const say = (uid) => addDoc(collection(as(uid), 'families/R/posts/p1/comments'), { authorId: uid, epoch: 3, body: locked(), createdAt: serverTimestamp() });
    for (const epoch of [2, 4, '3', null]) await assertFails(send('pip', 'a', { epoch }));
    await assertFails(updateDoc(doc(as('nan'), 'families/R/posts/p1'), { 'reactions.nan': heart(2) }));
    await assertSucceeds(say('pip'));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'families/R'), { rekey: true }));
    await assertFails(send('pip', 'a'));
    await assertFails(say('pip'));
    await assertFails(updateDoc(doc(as('nan'), 'families/R/posts/p1'), { 'reactions.nan': heart() }));
    await assertSucceeds(getDoc(doc(as('pip'), 'families/R/posts/p1')));
  });
  it('nobody can reword a post, not even its author', async () => {
    for (const uid of ['pip', 'nan', 'ona']) await assertFails(updateDoc(doc(as(uid), 'families/R/posts/p1'), { body: locked(100) }));
  });
  it('the author or an organizer can delete it, and nobody else', async () => {
    await assertFails(deleteDoc(doc(as('ona'), 'families/R/posts/p1')));
    await assertSucceeds(deleteDoc(doc(as('pip'), 'families/R/posts/p1')));
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'families/R/posts/p1'), post('pip')));
    await assertSucceeds(deleteDoc(doc(as('nan'), 'families/R/posts/p1')));
  });
});

describe('reactions and comments', () => {
  const p1 = (uid) => doc(as(uid), 'families/R/posts/p1');
  it('one reaction each, yours to change or take back', async () => {
    await assertSucceeds(updateDoc(p1('nan'), { 'reactions.nan': heart() }));
    await assertSucceeds(updateDoc(p1('ona'), { 'reactions.ona': heart() }));
    await assertSucceeds(updateDoc(p1('nan'), { 'reactions.nan': `3.${locked(70)}` }));
    await assertFails(updateDoc(p1('nan'), { 'reactions.ona': `3.${locked(70)}` }));
    await assertFails(updateDoc(p1('nan'), { reactions: {} }));
    for (const plain of ['love', '3.', '3.not locked', `3.${locked(200)}`, 3]) await assertFails(updateDoc(p1('nan'), { 'reactions.nan': plain }));
    await assertFails(updateDoc(p1('nan'), { 'reactions.nan': heart(), body: locked(99) }));
    await assertSucceeds(updateDoc(p1('nan'), { 'reactions.nan': deleteField() }));
  });
  it('comments are signed, dated and not too long', async () => {
    const add = (uid, extra) => addDoc(collection(as(uid), 'families/R/posts/p1/comments'), { authorId: uid, epoch: 3, body: locked(), createdAt: serverTimestamp(), ...extra });
    await assertSucceeds(add('nan'));
    await assertFails(add('nan', { authorId: 'pip' }));
    await assertFails(add('nan', { body: '' }));
    await assertFails(add('nan', { body: locked(8001) }));
    await assertFails(add('nan', { createdAt: new Date(2020, 1, 1) }));
    await assertFails(setDoc(doc(as('nan'), 'families/R/posts/p1/comments/a b!'), { authorId: 'nan', epoch: 3, body: locked(), createdAt: serverTimestamp() }));
    await assertFails(addDoc(collection(as('nan'), 'families/R/posts/ghost/comments'), { authorId: 'nan', epoch: 3, body: locked(), createdAt: serverTimestamp() }));
  });
  it('only its author or an organizer deletes a comment, and nobody edits one', async () => {
    const c = (uid) => doc(as(uid), 'families/R/posts/p1/comments/c1');
    await assertFails(deleteDoc(c('pip')));
    await assertFails(updateDoc(c('ona'), { body: locked(99) }));
    await assertSucceeds(deleteDoc(c('nan')));
  });
});

// Each test uses its own post id: clearStorage only empties the top folder.
describe('pictures and videos', () => {
  const locked = { contentType: 'application/octet-stream' };
  const bytes = (n = 40) => new Uint8Array(n).fill(7);
  const put = (uid, path, meta = locked, n) => uploadBytes(ref(files(uid), path), bytes(n), meta);

  it('you add files to your own folder, and only your family can open them', async () => {
    await assertSucceeds(put('pip', 'families/R/pip/a/0.bin'));
    for (const uid of ['pip', 'nan', 'ona']) await assertSucceeds(getBytes(ref(files(uid), 'families/R/pip/a/0.bin')));
    for (const uid of ['zed', 'gus', null]) await assertFails(getBytes(ref(files(uid), 'families/R/pip/a/0.bin')));
  });
  it('someone removed can no longer open them', async () => {
    await put('pip', 'families/R/pip/removed/0.bin');
    await assertSucceeds(getBytes(ref(files('ona'), 'families/R/pip/removed/0.bin')));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'families/R'), { memberIds: ['nan', 'pip'] }));
    await assertFails(getBytes(ref(files('ona'), 'families/R/pip/removed/0.bin')));
  });
  it('not into a family you are not in, someone else’s folder, or anywhere else', async () => {
    await assertFails(put('zed', 'families/R/zed/a/0.bin'));
    await assertFails(put('gus', 'families/R/gus/a/0.bin'));
    await assertFails(put('nan', 'families/R/pip/a/0.bin'));
    await assertFails(put(null, 'families/R/pip/a/0.bin'));
    await assertFails(put('pip', 'pip.jpg'));
    await assertFails(put('pip', 'families/R/pip/0.bin'));
  });
  it('only something a phone locked, and only the first may be large', async () => {
    await assertFails(put('pip', 'families/R/pip/a/4.bin'));
    await assertFails(put('pip', 'families/R/pip/a/0.jpg'));
    for (const contentType of ['image/jpeg', 'video/mp4', 'text/html']) await assertFails(put('pip', 'families/R/pip/a/0.bin', { contentType }));
    await assertFails(put('pip', 'families/R/pip/a/0.bin', locked, 28));
    await assertSucceeds(put('pip', 'families/R/pip/b/3.bin', locked, 5 * 1024 * 1024));
    await assertFails(put('pip', 'families/R/pip/c/3.bin', locked, 5 * 1024 * 1024 + 1));
    await assertSucceeds(put('pip', 'families/R/pip/d/0.bin', locked, 5 * 1024 * 1024 + 1));
  });
  it('a video over the limit is refused', async () => {
    // The emulator chokes on files this big, so the same rule is tried with 1 MB in place of 151.
    const small = rules('storage.rules').replace('size <= 151 * 1024', 'size <= 1 * 1024');
    assert.notEqual(small, rules('storage.rules'));
    const env1 = await initializeTestEnvironment({ projectId: 'demo-valere', storage: { rules: small } });
    const put1 = (id, n) => uploadBytes(ref(env1.authenticatedContext('pip').storage(), `families/R/pip/${id}/0.bin`), bytes(n), locked);
    await assertSucceeds(put1('fits', 1024 * 1024));
    await assertFails(put1('over', 1024 * 1024 + 1));
    await initializeTestEnvironment({ projectId: 'demo-valere', storage: { rules: rules('storage.rules') } });
  });
  it('never written over, swapped, listed or deleted from a phone, even by the sender', async () => {
    await put('pip', 'families/R/pip/once/0.bin');
    await assertFails(put('pip', 'families/R/pip/once/0.bin'));
    await assertFails(listAll(ref(files('nan'), 'families/R/pip/once')));
    await assertFails(deleteObject(ref(files('nan'), 'families/R/pip/once/0.bin')));
    await assertFails(deleteObject(ref(files('pip'), 'families/R/pip/once/0.bin')));
  });
  it('a full family can look but not add', async () => {
    await put('pip', 'families/R/pip/full/0.bin');
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'families/R'), { mediaBytes: 10 * 1024 ** 3 }));
    await assertFails(put('pip', 'families/R/pip/b/0.bin'));
    await assertSucceeds(getBytes(ref(files('ona'), 'families/R/pip/full/0.bin')));
  });
});
