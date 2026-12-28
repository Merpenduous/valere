// Runs the family functions in the emulators the way the app calls them: real
// sign-ins, real uploads with the person's own token, and the clean-up that
// follows. Run from functions/: npm run test:family
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, initializeAuth, inMemoryPersistence } from 'firebase/auth';
import { addDoc, collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, getFirestore, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { getApps, initializeApp as initializeAdmin } from 'firebase-admin/app';
import { getFirestore as adminFirestore, Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

import { tidy } from '../lib/family.js';

process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_STORAGE_EMULATOR_HOST ??= '127.0.0.1:9199';
const PROJECT = 'demo-valere';
const BUCKET = JSON.parse(process.env.FIREBASE_CONFIG ?? '{}').storageBucket ?? `${PROJECT}.appspot.com`;
if (!getApps().length) initializeAdmin({ projectId: PROJECT, storageBucket: BUCKET });
const admin = adminFirestore();
const bucket = getStorage().bucket();

let n = 0;
/** A new person on their own phone. */
async function person(nickname) {
  const app = initializeApp({ apiKey: 'demo', projectId: PROJECT, appId: '1:1:web:1' }, `phone-${++n}`);
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const { user } = await createUserWithEmailAndPassword(auth, `${nickname}-${Date.now()}-${n}@example.com`, 'made-up-1');
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  const fns = getFunctions(app);
  connectFunctionsEmulator(fns, '127.0.0.1', 5001);
  const call = async (name, data = {}) => (await httpsCallable(fns, name)(data)).data;
  return { uid: user.uid, user, db, call, nickname };
}
const create = async (p, name = 'The Robins') => (await p.call('createFamily', { name, nickname: p.nickname, agreed: true })).familyId;
const codeOf = async (p, fid) => (await getDoc(doc(p.db, `families/${fid}/organizer/invite`))).data().code;
const join = (p, code, extra = {}) => p.call('joinFamily', { code, nickname: p.nickname, agreed: true, ...extra });
const fails = (promise, code) => assert.rejects(promise, (e) => (assert.equal(e.code, `functions/${code}`, e.message), true));
const family = async (fid) => (await admin.doc(`families/${fid}`).get()).data();
/** Sends a file the way the app does: one plain request with the person's own token. */
async function upload(p, path, bytes = 1000, type = 'image/jpeg') {
  const res = await fetch(`http://127.0.0.1:9199/v0/b/${BUCKET}/o?uploadType=media&name=${encodeURIComponent(path)}`, {
    method: 'POST',
    headers: { Authorization: `Firebase ${await p.user.getIdToken()}`, 'Content-Type': type },
    body: new Uint8Array(bytes),
  });
  return res.status;
}
const fileUrl = (path) => `http://127.0.0.1:9199/v0/b/${BUCKET}/o/${encodeURIComponent(path)}`;
async function open(p, path) {
  const res = await fetch(`${fileUrl(path)}?alt=media`, { headers: { Authorization: `Firebase ${await p.user.getIdToken()}` } });
  await res.arrayBuffer();
  return res.status;
}
async function postWithPhoto(p, fid, text = 'Look!') {
  const ref = doc(collection(p.db, `families/${fid}/posts`));
  const path = `families/${fid}/${p.uid}/${ref.id}/0.jpg`;
  assert.equal(await upload(p, path), 200);
  await setDoc(ref, { authorId: p.uid, text, media: [{ kind: 'photo', path, width: 100, height: 80 }], reactions: {}, createdAt: serverTimestamp() });
  return { ref, path, id: ref.id };
}
const comment = (p, fid, postId, text = 'Lovely') => addDoc(collection(p.db, `families/${fid}/posts/${postId}/comments`), { authorId: p.uid, text, createdAt: serverTimestamp() });
const exists = async (path) => (await bucket.file(path).exists())[0];
/** Triggers run a moment later. */
async function soon(check, what) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.fail(`Never happened: ${what}`);
}

after(() => setTimeout(() => process.exit(), 200).unref());

describe('starting and joining', () => {
  it('needs the family rules agreed to and a name to go by', async () => {
    const nan = await person('Nan');
    await fails(nan.call('createFamily', { name: 'R', nickname: 'Nan' }), 'failed-precondition');
    await fails(nan.call('createFamily', { name: 'R', nickname: '  ', agreed: true }), 'invalid-argument');
    const fid = await create(nan);
    const f = await family(fid);
    assert.deepEqual([f.memberIds, f.organizerIds, f.people[nan.uid].name], [[nan.uid], [nan.uid], 'Nan']);
    assert.ok((await admin.doc(`users/${nan.uid}/private/family`).get()).get('rulesAgreedAt'));
  });
  it('a relative joins with the code however they type it, and only adds themselves', async () => {
    const [nan, pip] = [await person('Nan'), await person('Pip')];
    const fid = await create(nan);
    const code = await codeOf(nan, fid);
    assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/);
    await fails(join(pip, code, { agreed: false }), 'failed-precondition');
    await join(pip, ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `);
    await join(pip, code, { nickname: 'Someone else' });
    const f = await family(fid);
    assert.deepEqual(f.memberIds.sort(), [nan.uid, pip.uid].sort());
    assert.deepEqual(f.organizerIds, [nan.uid]);
    assert.equal(f.people[pip.uid].name, 'Pip');
    // Nothing about training is switched on by joining.
    assert.equal((await admin.doc(`users/${pip.uid}`).get()).exists, false);
  });
  it('a wrong, old or replaced code does nothing, and guessing runs out', async () => {
    const [nan, pip] = [await person('Nan'), await person('Pip')];
    const fid = await create(nan);
    const first = await codeOf(nan, fid);
    await fails(join(pip, 'ZZZZZZZZ'), 'not-found');
    await fails(join(pip, 'abc'), 'invalid-argument');
    await fails(pip.call('newFamilyInvite', { familyId: fid }), 'not-found');
    await nan.call('newFamilyInvite', { familyId: fid });
    const second = await codeOf(nan, fid);
    assert.notEqual(first, second);
    await fails(join(pip, first), 'not-found');
    await admin.doc(`familyInvites/${second}`).update({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await fails(join(pip, second), 'not-found');
    await admin.doc(`familyJoins/${pip.uid}`).set({ day: new Date().toISOString().slice(0, 10), count: 20 });
    await nan.call('newFamilyInvite', { familyId: fid });
    await fails(join(pip, await codeOf(nan, fid)), 'resource-exhausted');
  });
  it('ids that are really paths are refused', async () => {
    const nan = await person('Nan');
    await fails(nan.call('leaveFamily', { familyId: '../users/x' }), 'invalid-argument');
    await fails(nan.call('leaveFamily', {}), 'invalid-argument');
  });
});

async function robins() {
  const [nan, pip, ona] = [await person('Nan'), await person('Pip'), await person('Ona')];
  const fid = await create(nan);
  const code = await codeOf(nan, fid);
  await join(pip, code);
  await join(ona, code);
  return { nan, pip, ona, fid, code };
}

describe('running a family', () => {
  it('only organizers remove people or make organizers, and there is always one', async () => {
    const { nan, pip, ona, fid } = await robins();
    await fails(pip.call('removeFromFamily', { familyId: fid, userId: ona.uid }), 'permission-denied');
    await fails(pip.call('setFamilyOrganizer', { familyId: fid, userId: pip.uid, on: true }), 'permission-denied');
    await fails(nan.call('setFamilyOrganizer', { familyId: fid, userId: nan.uid, on: false }), 'failed-precondition');
    await nan.call('setFamilyOrganizer', { familyId: fid, userId: pip.uid, on: true });
    await nan.call('setFamilyOrganizer', { familyId: fid, userId: nan.uid, on: false });
    assert.deepEqual((await family(fid)).organizerIds, [pip.uid]);
    await ona.call('renameInFamily', { familyId: fid, nickname: 'Aunt Ona' });
    assert.equal((await family(fid)).people[ona.uid].name, 'Aunt Ona');
  });
  it('someone removed loses the posts, the pictures and the old code', async () => {
    const { nan, pip, ona, fid, code } = await robins();
    const theirs = await postWithPhoto(pip, fid);
    const own = await postWithPhoto(ona, fid);
    assert.equal(await open(ona, theirs.path), 200);
    // (Links made by hand are closed too, but the emulator can't take a link's token away, so that is a check for the real bucket: SETUP.md.)
    await nan.call('removeFromFamily', { familyId: fid, userId: ona.uid });
    assert.notEqual(await open(ona, theirs.path), 200);
    await assert.rejects(getDocs(collection(ona.db, `families/${fid}/posts`)));
    await fails(join(ona, code), 'not-found');
    // What they posted stays, still with their name.
    assert.equal(await open(pip, own.path), 200);
    assert.deepEqual([(await family(fid)).people[ona.uid].name, (await family(fid)).people[ona.uid].left], ['Ona', true]);
  });
  it('removing someone with their posts takes everything they added', async () => {
    const { nan, pip, ona, fid } = await robins();
    const mine = await postWithPhoto(pip, fid);
    const own = await postWithPhoto(ona, fid);
    await comment(ona, fid, mine.id);
    await comment(pip, fid, mine.id, 'Thanks');
    await updateDoc(doc(ona.db, `families/${fid}/posts/${mine.id}`), { [`reactions.${ona.uid}`]: 'love' });
    await updateDoc(doc(nan.db, `families/${fid}/posts/${mine.id}`), { [`reactions.${nan.uid}`]: 'hug' });
    await nan.call('removeFromFamily', { familyId: fid, userId: ona.uid, deletePosts: true });
    assert.equal((await admin.doc(`families/${fid}/posts/${own.id}`).get()).exists, false);
    assert.equal(await exists(own.path), false);
    const comments = await admin.collection(`families/${fid}/posts/${mine.id}/comments`).get();
    assert.deepEqual(comments.docs.map((d) => d.get('text')), ['Thanks']);
    assert.deepEqual((await admin.doc(`families/${fid}/posts/${mine.id}`).get()).get('reactions'), { [nan.uid]: 'hug' });
    assert.equal((await family(fid)).people[ona.uid], undefined);
    assert.equal(await exists(mine.path), true);
  });
  it('when the last organizer leaves, the longest-standing member takes over; when everyone has, it is all gone', async () => {
    const { nan, pip, ona, fid, code } = await robins();
    const p = await postWithPhoto(nan, fid);
    await nan.call('leaveFamily', { familyId: fid });
    assert.deepEqual((await family(fid)).organizerIds, [pip.uid]);
    await ona.call('leaveFamily', { familyId: fid });
    await pip.call('leaveFamily', { familyId: fid });
    assert.equal(await family(fid), undefined);
    assert.equal((await admin.doc(`families/${fid}/posts/${p.id}`).get()).exists, false);
    assert.equal((await admin.doc(`familyInvites/${code}`).get()).exists, false);
    assert.equal(await exists(p.path), false);
  });
});

describe('posts and files', () => {
  it('deleting a post from the phone takes its files and comments, and the family’s room is counted', async () => {
    const { nan, pip, fid } = await robins();
    const p = await postWithPhoto(pip, fid);
    await comment(nan, fid, p.id);
    await soon(async () => (await family(fid)).mediaBytes === 1000, 'the file is counted');
    await deleteDoc(p.ref);
    await soon(async () => !(await exists(p.path)), 'the file is deleted');
    await soon(async () => (await admin.collection(`families/${fid}/posts/${p.id}/comments`).get()).empty, 'the comments are deleted');
    await soon(async () => (await family(fid)).mediaBytes === 0, 'the room is given back');
  });
  it('a report keeps the words, says who, and only from inside the family', async () => {
    const { nan, pip, ona, fid } = await robins();
    const p = await postWithPhoto(pip, fid, 'Something unkind');
    const c = await comment(nan, fid, p.id, 'Worse');
    const zed = await person('Zed');
    await fails(zed.call('reportInFamily', { familyId: fid, postId: p.id, reason: 'unkind' }), 'not-found');
    await ona.call('reportInFamily', { familyId: fid, postId: p.id, reason: 'unkind' });
    await ona.call('reportInFamily', { familyId: fid, postId: p.id, reason: 'unsafe' });
    await ona.call('reportInFamily', { familyId: fid, postId: p.id, commentId: c.id, reason: 'made up' });
    await ona.call('reportInFamily', { familyId: fid, userId: pip.uid, reason: 'stranger' });
    const reports = (await admin.collection('familyReports').where('familyId', '==', fid).get()).docs.map((d) => d.data());
    assert.equal(reports.length, 3);
    const post = reports.find((r) => r.postId && !r.commentId);
    assert.deepEqual([post.aboutUserId, post.reason, post.copy.text, post.copy.media, post.reportedBy], [pip.uid, 'unsafe', 'Something unkind', [p.path], ona.uid]);
    // The picture is kept with the report, and nobody in the family can open that copy or lose it.
    await deleteDoc(p.ref);
    await soon(async () => !(await exists(p.path)), 'the post’s file is deleted');
    const [kept] = await bucket.getFiles({ prefix: `familyReports/${fid}_${p.id}` });
    assert.equal(kept.length, 1);
    assert.notEqual(await open(ona, kept[0].name), 200);
    assert.deepEqual([reports.find((r) => r.commentId).aboutUserId, reports.find((r) => r.commentId).reason], [nan.uid, 'other']);
  });
});

describe('the daily tidy', () => {
  it('finishes half-done clean-ups and leaves everything else', async () => {
    const { nan, pip, fid } = await robins();
    const good = await postWithPhoto(pip, fid);
    const lost = `families/${fid}/${pip.uid}/neverposted0000000000/0.jpg`;
    assert.equal(await upload(pip, lost), 200);
    // A family whose clean-up stopped half way.
    const ghost = admin.doc(`families/ghost${Date.now()}`);
    await ghost.set({ name: 'Ghost', memberIds: [], everMemberIds: [nan.uid], organizerIds: [], people: {}, mediaBytes: 0 });
    await ghost.collection('posts').doc('p').set({ authorId: nan.uid, text: 'x' });
    await bucket.file(`families/${ghost.id}/x/p/0.jpg`).save('x');
    const year = 366 * 24 * 60 * 60 * 1000;
    const reports = { open: ['open', year], closed: ['closed', year], recent: ['closed', 1000] };
    for (const [k, [status, age]] of Object.entries(reports)) await admin.doc(`familyReports/tidy-${k}`).set({ status, createdAt: Timestamp.fromMillis(Date.now() - age) });
    await bucket.file('familyReports/tidy-closed/0.jpg').save('x');

    await tidy();
    assert.equal(await exists(lost), true, 'a file sent just now may still get its post');
    assert.equal((await ghost.get()).exists, false);
    assert.equal((await ghost.collection('posts').get()).empty, true);
    assert.equal(await exists(`families/${ghost.id}/x/p/0.jpg`), false);
    const left = await Promise.all(Object.keys(reports).map(async (k) => (await admin.doc(`familyReports/tidy-${k}`).get()).exists));
    assert.deepEqual(left, [true, false, true]);
    assert.equal(await exists('familyReports/tidy-closed/0.jpg'), false);

    await tidy(Date.now() + 2 * 24 * 60 * 60 * 1000);
    assert.equal(await exists(lost), false);
    assert.equal(await exists(good.path), true);
    assert.deepEqual((await family(fid)).memberIds.length, 3);
  });
});

describe('deleting an account', () => {
  it('finds a family the person left having only reacted', async () => {
    const { pip, ona, fid } = await robins();
    const p = await postWithPhoto(pip, fid);
    await updateDoc(doc(ona.db, `families/${fid}/posts/${p.id}`), { [`reactions.${ona.uid}`]: 'love' });
    await ona.call('leaveFamily', { familyId: fid });
    assert.equal((await family(fid)).people[ona.uid].name, 'Ona');
    await ona.call('deleteAccount');
    const f = await family(fid);
    assert.deepEqual([f.people[ona.uid], f.everMemberIds.includes(ona.uid)], [undefined, false]);
    assert.deepEqual((await admin.doc(`families/${fid}/posts/${p.id}`).get()).get('reactions'), {});
  });
  it('removes everything the person posted, in families they are in and ones they left', async () => {
    const { nan, pip, ona, fid } = await robins();
    const other = await create(nan, 'Second family');
    await join(ona, await codeOf(nan, other));
    const here = await postWithPhoto(ona, fid);
    const there = await postWithPhoto(ona, other);
    const mine = await postWithPhoto(pip, fid);
    await comment(ona, fid, mine.id);
    await ona.call('leaveFamily', { familyId: other });
    assert.equal(await exists(there.path), true);
    await ona.call('deleteAccount');
    for (const p of [here, there]) assert.equal(await exists(p.path), false);
    assert.equal((await admin.collectionGroup('posts').where('authorId', '==', ona.uid).get()).size, 0);
    assert.equal((await admin.collectionGroup('comments').where('authorId', '==', ona.uid).get()).size, 0);
    for (const id of [fid, other]) assert.equal((await family(id)).people[ona.uid], undefined);
    assert.deepEqual((await family(fid)).memberIds.sort(), [nan.uid, pip.uid].sort());
    assert.equal((await admin.doc(`users/${ona.uid}/private/family`).get()).exists, false);
    assert.equal(await exists(mine.path), true);
  });
});
