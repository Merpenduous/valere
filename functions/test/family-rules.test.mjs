// Checks who can see and change what in a family space (firestore.rules) and
// its pictures and videos (storage.rules).
// Run from functions/: npm run test:rules (starts the emulators).
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { deleteObject, getBytes, listAll, ref, uploadBytes } from 'firebase/storage';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';

let env;
const as = (uid) => env.authenticatedContext(uid).firestore();
const files = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).storage();
const rules = (name) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');

// Family R: nan runs it, with pip and ona. Family S: zed, alone. gus was in R and has left.
const post = (by, extra = {}) => ({ authorId: by, text: 'First snow today!', media: [], reactions: {}, createdAt: serverTimestamp(), ...extra });
/** Post ids are the 20 letters and numbers the database makes up. */
const long = (id) => id.padEnd(20, 'x');
const photo = (by, id, i = 0, extra = {}) => ({ kind: 'photo', path: `families/R/${by}/${long(id)}/${i}.jpg`, width: 1600, height: 1200, ...extra });
const video = (by, id, extra = {}) => ({ kind: 'video', path: `families/R/${by}/${long(id)}/0.mp4`, width: 1280, height: 720, seconds: 24, ...extra });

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
    await setDoc(doc(db, 'families/R'), { name: 'The Robins', memberIds: ['nan', 'pip', 'ona'], organizerIds: ['nan'], people: { ...people, gus: { name: 'gus', left: true } }, mediaBytes: 0 });
    await setDoc(doc(db, 'families/R/organizer/invite'), { code: 'ABCD2345' });
    await setDoc(doc(db, 'familyInvites/ABCD2345'), { familyId: 'R' });
    await setDoc(doc(db, 'familyReports/x'), { familyId: 'R' });
    await setDoc(doc(db, 'families/R/posts/p1'), { ...post('pip'), createdAt: new Date() });
    await setDoc(doc(db, 'families/R/posts/p1/comments/c1'), { authorId: 'ona', text: 'Lovely', createdAt: new Date() });
    await setDoc(doc(db, 'families/S'), { name: 'S', memberIds: ['zed'], organizerIds: ['zed'], people: {}, mediaBytes: 0 });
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
      await assertFails(addDoc(collection(db, 'families/R/posts/p1/comments'), { authorId: 'zed', text: 'Hi', createdAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(db, 'families/R/posts/p1'), { 'reactions.zed': 'love' }));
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
    await assertFails(setDoc(doc(as('nan'), 'families/R/organizer/invite'), { code: 'AAAAAAAA' }));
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
  it('words, up to four pictures, or one video', async () => {
    await assertSucceeds(send('pip', 'a'));
    await assertSucceeds(send('pip', 'b', { question: 'What made you laugh this week?' }));
    await assertSucceeds(send('pip', 'c', { text: '', media: [0, 1, 2, 3].map((i) => photo('pip', 'c', i)) }));
    await assertSucceeds(send('pip', 'd', { text: '', media: [video('pip', 'd')] }));
    await assertSucceeds(send('pip', 'e', { media: [video('pip', 'e', { path: `families/R/pip/${long('e')}/0.mov` })] }));
  });
  it('not empty, too long, back-dated, with reactions already on it, or as someone else', async () => {
    await assertFails(send('pip', 'a', { text: '' }));
    await assertFails(send('pip', 'a', { text: 'x'.repeat(2001) }));
    await assertFails(send('pip', 'a', { createdAt: new Date(2020, 1, 1) }));
    await assertFails(send('pip', 'a', { reactions: { nan: 'love' } }));
    await assertFails(send('pip', 'a', { weightLb: 180 }));
    await assertFails(setDoc(doc(as('pip'), 'families/R/posts/a b!'), post('pip')));
    await assertFails(send('pip', 'a', {}, 'nan'));
  });
  it('not with too much, mixed or borrowed media', async () => {
    await assertFails(send('pip', 'a', { media: [0, 1, 2, 3, 4].map((i) => photo('pip', 'a', i)) }));
    await assertFails(send('pip', 'a', { media: [video('pip', 'a'), photo('pip', 'a', 1)] }));
    await assertFails(send('pip', 'a', { media: [photo('pip', 'a'), video('pip', 'a')] }));
    await assertFails(send('pip', 'a', { media: [photo('nan', 'a')] }));
    await assertFails(send('pip', 'a', { media: [photo('pip', 'other')] }));
    await assertFails(send('pip', 'a', { media: [photo('pip', 'a', 0, { path: 'https://example.com/x.jpg' })] }));
    await assertFails(send('pip', 'a', { media: [video('pip', 'a', { seconds: 61 })] }));
    await assertFails(send('pip', 'a', { media: [video('pip', 'a', { kind: 'audio' })] }));
    await assertFails(send('pip', 'a', { media: 'x' }));
  });
  it('nobody can reword a post, not even its author', async () => {
    for (const uid of ['pip', 'nan', 'ona']) await assertFails(updateDoc(doc(as(uid), 'families/R/posts/p1'), { text: 'changed' }));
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
    await assertSucceeds(updateDoc(p1('nan'), { 'reactions.nan': 'love' }));
    await assertSucceeds(updateDoc(p1('ona'), { 'reactions.ona': 'hug' }));
    await assertSucceeds(updateDoc(p1('nan'), { 'reactions.nan': 'laugh' }));
    await assertFails(updateDoc(p1('nan'), { 'reactions.ona': 'laugh' }));
    await assertFails(updateDoc(p1('nan'), { reactions: {} }));
    await assertFails(updateDoc(p1('nan'), { 'reactions.nan': 'rude' }));
    await assertFails(updateDoc(p1('nan'), { 'reactions.nan': 'love', text: 'x' }));
    await assertSucceeds(updateDoc(p1('nan'), { reactions: { ona: 'hug' } }));
  });
  it('comments are signed, dated and not too long', async () => {
    const add = (uid, extra) => addDoc(collection(as(uid), 'families/R/posts/p1/comments'), { authorId: uid, text: 'So pretty', createdAt: serverTimestamp(), ...extra });
    await assertSucceeds(add('nan'));
    await assertFails(add('nan', { authorId: 'pip' }));
    await assertFails(add('nan', { text: '' }));
    await assertFails(add('nan', { text: 'x'.repeat(1001) }));
    await assertFails(add('nan', { createdAt: new Date(2020, 1, 1) }));
    await assertFails(setDoc(doc(as('nan'), 'families/R/posts/p1/comments/a b!'), { authorId: 'nan', text: 'Hi', createdAt: serverTimestamp() }));
    await assertFails(addDoc(collection(as('nan'), 'families/R/posts/ghost/comments'), { authorId: 'nan', text: 'Hi', createdAt: serverTimestamp() }));
  });
  it('only its author or an organizer deletes a comment, and nobody edits one', async () => {
    const c = (uid) => doc(as(uid), 'families/R/posts/p1/comments/c1');
    await assertFails(deleteDoc(c('pip')));
    await assertFails(updateDoc(c('ona'), { text: 'x' }));
    await assertSucceeds(deleteDoc(c('nan')));
  });
});

// Each test uses its own post id: clearStorage only empties the top folder.
describe('pictures and videos', () => {
  const jpg = { contentType: 'image/jpeg' };
  const bytes = (n = 10) => new Uint8Array(n).fill(7);
  const put = (uid, path, meta = jpg, n) => uploadBytes(ref(files(uid), path), bytes(n), meta);

  it('you add files to your own folder, and only your family can open them', async () => {
    await assertSucceeds(put('pip', 'families/R/pip/a/0.jpg'));
    for (const uid of ['pip', 'nan', 'ona']) await assertSucceeds(getBytes(ref(files(uid), 'families/R/pip/a/0.jpg')));
    for (const uid of ['zed', 'gus', null]) await assertFails(getBytes(ref(files(uid), 'families/R/pip/a/0.jpg')));
  });
  it('someone removed can no longer open them', async () => {
    await put('pip', 'families/R/pip/removed/0.jpg');
    await assertSucceeds(getBytes(ref(files('ona'), 'families/R/pip/removed/0.jpg')));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'families/R'), { memberIds: ['nan', 'pip'] }));
    await assertFails(getBytes(ref(files('ona'), 'families/R/pip/removed/0.jpg')));
  });
  it('not into a family you are not in, someone else’s folder, or anywhere else', async () => {
    await assertFails(put('zed', 'families/R/zed/a/0.jpg'));
    await assertFails(put('gus', 'families/R/gus/a/0.jpg'));
    await assertFails(put('nan', 'families/R/pip/a/0.jpg'));
    await assertFails(put(null, 'families/R/pip/a/0.jpg'));
    await assertFails(put('pip', 'pip.jpg'));
    await assertFails(put('pip', 'families/R/pip/0.jpg'));
  });
  it('only pictures and videos of the right kind and size', async () => {
    await assertFails(put('pip', 'families/R/pip/a/4.jpg'));
    await assertFails(put('pip', 'families/R/pip/a/0.html', { contentType: 'text/html' }));
    await assertFails(put('pip', 'families/R/pip/a/0.jpg', { contentType: 'image/svg+xml' }));
    await assertFails(put('pip', 'families/R/pip/a/0.jpg', jpg, 4 * 1024 * 1024 + 1));
    await assertSucceeds(put('pip', 'families/R/pip/b/0.mp4', { contentType: 'video/mp4' }));
    await assertSucceeds(put('pip', 'families/R/pip/c/0.mov', { contentType: 'video/quicktime' }));
    await assertFails(put('pip', 'families/R/pip/d/1.mp4', { contentType: 'video/mp4' }));
  });
  it('a video over the limit is refused', async () => {
    // The emulator chokes on files this big, so the same rule is tried with 1 MB in place of 150.
    const small = rules('storage.rules').replace('size <= 150 * 1024', 'size <= 1 * 1024');
    assert.notEqual(small, rules('storage.rules'));
    const env1 = await initializeTestEnvironment({ projectId: 'demo-valere', storage: { rules: small } });
    const put1 = (id, n) => uploadBytes(ref(env1.authenticatedContext('pip').storage(), `families/R/pip/${id}/0.mp4`), bytes(n), { contentType: 'video/mp4' });
    await assertSucceeds(put1('fits', 1024 * 1024));
    await assertFails(put1('over', 1024 * 1024 + 1));
    await initializeTestEnvironment({ projectId: 'demo-valere', storage: { rules: rules('storage.rules') } });
  });
  it('never written over, swapped, listed or deleted from a phone, even by the sender', async () => {
    await put('pip', 'families/R/pip/once/0.jpg');
    await assertFails(put('pip', 'families/R/pip/once/0.jpg'));
    await assertFails(listAll(ref(files('nan'), 'families/R/pip/once')));
    await assertFails(deleteObject(ref(files('nan'), 'families/R/pip/once/0.jpg')));
    await assertFails(deleteObject(ref(files('pip'), 'families/R/pip/once/0.jpg')));
  });
  it('a full family can look but not add', async () => {
    await put('pip', 'families/R/pip/full/0.jpg');
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'families/R'), { mediaBytes: 10 * 1024 ** 3 }));
    await assertFails(put('pip', 'families/R/pip/b/0.jpg'));
    await assertSucceeds(getBytes(ref(files('ona'), 'families/R/pip/full/0.jpg')));
  });
});
