// Runs the family functions in the emulators the way the app calls them: real
// sign-ins, real uploads with the person's own token, and the clean-up that
// follows. Run from functions/: npm run test:family
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, initializeAuth, inMemoryPersistence } from 'firebase/auth';
import { collection, connectFirestoreEmulator, deleteDoc, doc, getDocs, getFirestore, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { getApps, initializeApp as initializeAdmin } from 'firebase-admin/app';
import { getFirestore as adminFirestore, Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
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
  return { uid: user.uid, user, db, call, nickname, phone: `phone-${n}-${Date.now()}` };
}
// Phones lock things before they get here, and the server only passes them on,
// so for most of this any letters will do. What phones make of them is tested in
// src/lib/__tests__/family-keys.test.ts.
const box = (what) => Buffer.from(`${what}-`.padEnd(60, 'x')).toString('base64url');
const device = (p, id = p.phone) => ({ id, pub: box('pub'), card: box(`card ${id}`) });
const newId = (p) => doc(collection(p.db, 'families')).id;
const create = async (p, name = 'The Robins') => (await p.call('createFamily', { familyId: newId(p), name, nickname: p.nickname, agreed: true, phone: device(p) })).familyId;
const invite = async (p, fid, extra = {}) => {
  const id = randomBytes(18).toString('base64url');
  await p.call('newFamilyInvite', { familyId: fid, epoch: (await family(fid))?.keyEpoch ?? 1, invite: id, sealed: box('key'), shown: box('code'), ...extra });
  return id;
};
const join = (p, code, extra = {}) => p.call('joinFamily', { invite: code, epoch: 1, nickname: p.nickname, agreed: true, phone: device(p), ...extra });
const phones = async (fid) => Object.fromEntries((await admin.collection(`families/${fid}/phones`).get()).docs.map((d) => [d.id, d.data()]));
/** Changes the key from someone's phone, as it does after anyone goes. */
const rekey = async (p, fid, { epoch, drop = [], leaveOut = [] } = {}) => {
  const to = epoch ?? (await family(fid)).keyEpoch + 1;
  const all = Object.keys(await phones(fid)).filter((id) => !drop.includes(id) && !leaveOut.includes(id));
  return p.call('newFamilyKey', { familyId: fid, epoch: to, previous: box('previous'), drop, phones: Object.fromEntries(all.map((id) => [id, { card: box(`card ${to}`), sealed: box(`sealed ${to}`) }])) });
};
const fails = (promise, code) => assert.rejects(promise, (e) => (assert.equal(e.code, `functions/${code}`, e.message), true));
const family = async (fid) => (await admin.doc(`families/${fid}`).get()).data();
/** Sends a file the way the app does: one plain request with the person's own token. */
async function upload(p, path, bytes = 1000, type = 'application/octet-stream') {
  const res = await fetch(`http://127.0.0.1:9199/v0/b/${BUCKET}/o?uploadType=media&name=${encodeURIComponent(path)}`, {
    method: 'POST',
    headers: { Authorization: `Firebase ${await p.user.getIdToken()}`, 'Content-Type': type },
    body: typeof bytes === 'number' ? new Uint8Array(bytes) : bytes,
  });
  return res.status;
}
const fileUrl = (path) => `http://127.0.0.1:9199/v0/b/${BUCKET}/o/${encodeURIComponent(path)}`;
async function open(p, path) {
  const res = await fetch(`${fileUrl(path)}?alt=media`, { headers: { Authorization: `Firebase ${await p.user.getIdToken()}` } });
  await res.arrayBuffer();
  return res.status;
}

/** A post as a phone locks it: src/lib/family-crypto.ts and family-cipher.ts. `key` is what a report sends. */
const lockItem = (kind, where, uid, epoch, value) => {
  const key = randomBytes(32);
  const nonce = randomBytes(24);
  const plain = new TextEncoder().encode(JSON.stringify(value).padEnd(128));
  const sealed = xchacha20poly1305(new Uint8Array(key), new Uint8Array(nonce), new TextEncoder().encode(`${kind}|${where}|${uid}|${epoch}`)).encrypt(plain);
  return { key: key.toString('base64url'), body: Buffer.concat([nonce, sealed]).toString('base64url') };
};
const PIECE = 1024 * 1024;
const lockFile = (plain, key, at) => {
  const out = [];
  const pieces = Math.max(1, Math.ceil(plain.length / PIECE));
  for (let n = 0; n < pieces; n++) {
    const nonce = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, nonce);
    c.setAAD(Buffer.from(`file|${at}|${n}|${n === pieces - 1 ? 'last' : 'more'}`));
    out.push(nonce, c.update(plain.subarray(n * PIECE, (n + 1) * PIECE)), c.final(), c.getAuthTag());
  }
  return Buffer.concat(out);
};
async function postWithPhoto(p, fid, text = 'Look!', photo = randomBytes(972), type = 'jpg') {
  const ref = doc(collection(p.db, `families/${fid}/posts`));
  const path = `families/${fid}/${p.uid}/${ref.id}/0.bin`;
  const fileKey = randomBytes(32);
  assert.equal(await upload(p, path, lockFile(photo, fileKey, `${fid}/${ref.id}/0`)), 200);
  const epoch = (await family(fid)).keyEpoch;
  const { key, body } = lockItem('post', `${fid}/${ref.id}`, p.uid, epoch, { text, question: 'What made you laugh?', media: [{ type, key: fileKey.toString('base64url'), width: 1, height: 1 }] });
  await setDoc(ref, { authorId: p.uid, epoch, body, reactions: {}, createdAt: serverTimestamp() });
  return { ref, path, id: ref.id, key, photo };
}
async function comment(p, fid, postId, text = 'Lovely') {
  const ref = doc(collection(p.db, `families/${fid}/posts/${postId}/comments`));
  const epoch = (await family(fid)).keyEpoch;
  const { key, body } = lockItem('comment', `${fid}/${postId}/${ref.id}`, p.uid, epoch, { text });
  await setDoc(ref, { authorId: p.uid, epoch, body, createdAt: serverTimestamp() });
  return { ref, id: ref.id, key };
}
const react = async (p, fid, postId) => updateDoc(doc(p.db, `families/${fid}/posts/${postId}`), { [`reactions.${p.uid}`]: `${(await family(fid)).keyEpoch}.${box('reaction')}` });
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
  it('needs the family rules agreed to, a name to go by and a phone with a key', async () => {
    const nan = await person('Nan');
    const start = (extra) => nan.call('createFamily', { familyId: newId(nan), name: 'R', nickname: 'Nan', agreed: true, phone: device(nan), ...extra });
    await fails(start({ agreed: false }), 'failed-precondition');
    await fails(start({ nickname: '  ' }), 'invalid-argument');
    await fails(start({ phone: undefined }), 'invalid-argument');
    await fails(start({ phone: { ...device(nan), card: 'not locked!' } }), 'invalid-argument');
    await fails(start({ familyId: '../users' }), 'invalid-argument');
    const fid = await create(nan);
    // An id that is taken is never written over.
    await fails(start({ familyId: fid }), 'already-exists');
    const f = await family(fid);
    assert.deepEqual([f.memberIds, f.organizerIds, f.people[nan.uid].name, f.keyEpoch, f.rekey], [[nan.uid], [nan.uid], 'Nan', 1, false]);
    assert.deepEqual([(await phones(fid))[nan.phone].uid, (await phones(fid))[nan.phone].kind], [nan.uid, 'phone']);
    assert.ok((await admin.doc(`users/${nan.uid}/private/family`).get()).get('rulesAgreedAt'));
  });
  it('a relative gets the locked key with the code, joins, and only adds themselves', async () => {
    const [nan, pip] = [await person('Nan'), await person('Pip')];
    const fid = await create(nan);
    const code = await invite(nan, fid);
    assert.deepEqual(await pip.call('openFamilyInvite', { invite: code }), { familyId: fid, epoch: 1, sealed: box('key'), member: false });
    await fails(join(pip, code, { agreed: false }), 'failed-precondition');
    await join(pip, code);
    await join(pip, code, { nickname: 'Someone else' });
    assert.equal((await pip.call('openFamilyInvite', { invite: code })).member, true);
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
    const first = await invite(nan, fid);
    const open = (code) => pip.call('openFamilyInvite', { invite: code });
    for (const what of [join.bind(null, pip), open]) {
      await fails(what('zzzzzzzzzzzz'), 'not-found');
      await fails(what('../x'), 'invalid-argument');
    }
    await fails(invite(pip, fid), 'not-found');
    const second = await invite(nan, fid);
    await fails(open(first), 'not-found');
    await fails(join(pip, first), 'not-found');
    await admin.doc(`familyInvites/${second}`).update({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await fails(open(second), 'not-found');
    await fails(join(pip, second), 'not-found');
    await admin.doc(`familyJoins/${pip.uid}`).set({ day: new Date().toISOString().slice(0, 10), count: 20 });
    await fails(open(await invite(nan, fid)), 'resource-exhausted');
  });
  it('ids that are really paths are refused', async () => {
    const nan = await person('Nan');
    await fails(nan.call('leaveFamily', { familyId: '../users/x' }), 'invalid-argument');
    await fails(nan.call('leaveFamily', {}), 'invalid-argument');
  });
});

describe('the family’s key', () => {
  it('nobody can post, invite or join after someone goes until it has changed, and then only with the new one', async () => {
    const { nan, pip, ona, fid, code } = await robins();
    const zed = await person('Zed');
    await nan.call('removeFromFamily', { familyId: fid, userId: ona.uid });
    assert.equal((await family(fid)).rekey, true);
    assert.equal(Object.values(await phones(fid)).some((p) => p.uid === ona.uid), false);
    await fails(zed.call('openFamilyInvite', { invite: code }), 'not-found');
    await assert.rejects(postWithPhoto(pip, fid));
    await fails(invite(nan, fid), 'aborted');
    // A phone that has to change it can get on the list first.
    await pip.call('addFamilyPhone', { familyId: fid, epoch: 1, phone: device(pip) });
    // Any phone that is still in may change it, once.
    await rekey(pip, fid);
    assert.deepEqual([(await family(fid)).keyEpoch, (await family(fid)).rekey], [2, false]);
    await fails(rekey(nan, fid, { epoch: 2 }), 'aborted');
    await fails(rekey(nan, fid, { epoch: 4 }), 'aborted');
    for (const p of Object.values(await phones(fid))) assert.deepEqual([p.epoch, p.sealed], [2, box('sealed 2')]);
    assert.equal((await admin.doc(`families/${fid}/keys/2`).get()).get('previous'), box('previous'));
    await postWithPhoto(pip, fid);
    await fails(join(zed, await invite(nan, fid)), 'aborted');
    await join(zed, await invite(nan, fid), { epoch: 2 });
  });
  it('is changed by members only, for every phone, and only an organizer shuts out someone else’s', async () => {
    const { nan, pip, ona, fid } = await robins();
    const zed = await person('Zed');
    await fails(rekey(zed, fid), 'not-found');
    // A phone that was added meanwhile must not be forgotten.
    await fails(rekey(nan, fid, { leaveOut: [ona.phone] }), 'aborted');
    await fails(rekey(pip, fid), 'permission-denied');
    await fails(rekey(pip, fid, { drop: [ona.phone] }), 'permission-denied');
    await rekey(pip, fid, { drop: [pip.phone] });
    await rekey(nan, fid, { drop: [ona.phone] });
    assert.deepEqual(Object.keys(await phones(fid)), [nan.phone]);
  });
  it('a code for your own other phone lets in that phone and nobody else', async () => {
    const { pip, ona, fid } = await robins();
    const zed = await person('Zed');
    const own = await invite(pip, fid, { own: true, shown: undefined });
    for (const p of [zed, ona]) {
      await fails(p.call('openFamilyInvite', { invite: own }), 'not-found');
      await fails(join(p, own), 'not-found');
    }
    assert.equal((await pip.call('openFamilyInvite', { invite: own })).member, true);
    const add = (id, extra = {}) => pip.call('addFamilyPhone', { familyId: fid, epoch: 1, phone: device(pip, id), ...extra });
    await add('tablet');
    await fails(add('late', { epoch: 2 }), 'aborted');
    await fails(zed.call('addFamilyPhone', { familyId: fid, epoch: 1, phone: device(zed) }), 'not-found');
    // Nobody writes over another person's phone, or the spare key.
    await fails(add(ona.phone), 'already-exists');
    for (const id of ['c', 'd', 'e', 'f', 'g', 'h', 'i']) await add(id);
    const theirs = Object.entries(await phones(fid)).filter(([, p]) => p.uid === pip.uid).map(([id]) => id);
    // Eight at most: the oldest makes way.
    assert.deepEqual(theirs.sort(), ['c', 'd', 'e', 'f', 'g', 'h', 'i', 'tablet']);
  });
  it('an invite never lands on top of another family’s', async () => {
    const [nan, zed] = [await person('Nan'), await person('Zed')];
    const [mine, theirs] = [await create(nan), await create(zed)];
    const id = await invite(nan, mine);
    await assert.rejects(zed.call('newFamilyInvite', { familyId: theirs, epoch: 1, invite: id, sealed: box('x'), shown: box('x') }));
    assert.equal((await admin.doc(`familyInvites/${id}`).get()).get('familyId'), mine);
  });
  it('one spare key at a time, made by an organizer, kept through a change', async () => {
    const { nan, pip, fid } = await robins();
    const spare = (p, id) => p.call('addFamilyPhone', { familyId: fid, epoch: 1, spare: true, phone: { ...device(p, id), sealed: box('sealed') } });
    await fails(spare(pip, 's1'), 'permission-denied');
    await spare(nan, 's1');
    await spare(nan, 's2');
    await fails(nan.call('addFamilyPhone', { familyId: fid, epoch: 1, phone: device(nan, 's2') }), 'already-exists');
    await fails(spare(nan, pip.phone), 'already-exists');
    // It outlasts the person who made it.
    await nan.call('leaveFamily', { familyId: fid });
    await rekey(pip, fid);
    const spares = Object.entries(await phones(fid)).filter(([, p]) => p.kind === 'spare');
    assert.deepEqual(spares.map(([id, p]) => [id, p.epoch]), [['s2', 2]]);
  });
});

async function robins() {
  const [nan, pip, ona] = [await person('Nan'), await person('Pip'), await person('Ona')];
  const fid = await create(nan);
  const code = await invite(nan, fid);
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
    const thanks = await comment(pip, fid, mine.id, 'Thanks');
    await react(ona, fid, mine.id);
    await react(nan, fid, mine.id);
    await nan.call('removeFromFamily', { familyId: fid, userId: ona.uid, deletePosts: true });
    assert.equal((await admin.doc(`families/${fid}/posts/${own.id}`).get()).exists, false);
    assert.equal(await exists(own.path), false);
    const comments = await admin.collection(`families/${fid}/posts/${mine.id}/comments`).get();
    assert.deepEqual(comments.docs.map((d) => d.id), [thanks.id]);
    assert.deepEqual(Object.keys((await admin.doc(`families/${fid}/posts/${mine.id}`).get()).get('reactions')), [nan.uid]);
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
  it('nothing the server keeps says what was posted', async () => {
    const { pip, fid } = await robins();
    const photo = Buffer.from('a very particular picture '.repeat(40));
    const p = await postWithPhoto(pip, fid, 'A very particular secret', photo);
    const kept = JSON.stringify((await admin.doc(`families/${fid}/posts/${p.id}`).get()).data());
    const [file] = await bucket.file(p.path).download();
    for (const word of ['particular', 'secret', 'laugh', 'jpg']) assert.equal(kept.includes(word) || file.includes(word), false, word);
  });
  it('a report opens that one post, words and pictures, says who, and only from inside the family', async () => {
    const { nan, pip, ona, fid } = await robins();
    // Two and a bit pieces, so opening it a piece at a time is tried.
    const p = await postWithPhoto(pip, fid, 'Something unkind', randomBytes(2 * PIECE + 99), 'mp4');
    const c = await comment(nan, fid, p.id, 'Worse');
    const zed = await person('Zed');
    await fails(zed.call('reportInFamily', { familyId: fid, postId: p.id, itemKey: p.key, reason: 'unkind' }), 'not-found');
    await ona.call('reportInFamily', { familyId: fid, postId: p.id, itemKey: p.key, reason: 'unkind' });
    await ona.call('reportInFamily', { familyId: fid, postId: p.id, itemKey: p.key, reason: 'unsafe' });
    await ona.call('reportInFamily', { familyId: fid, postId: p.id, commentId: c.id, itemKey: c.key, reason: 'made up' });
    await ona.call('reportInFamily', { familyId: fid, userId: pip.uid, reason: 'stranger' });
    const reports = (await admin.collection('familyReports').where('familyId', '==', fid).get()).docs.map((d) => d.data());
    assert.equal(reports.length, 3);
    const post = reports.find((r) => r.postId && !r.commentId);
    assert.deepEqual([post.aboutUserId, post.reason, post.copy.text, post.copy.question, post.copy.files.length, post.unreadable, post.reportedBy], [pip.uid, 'unsafe', 'Something unkind', 'What made you laugh?', 1, false, ona.uid]);
    const reply = reports.find((r) => r.commentId);
    assert.deepEqual([reply.aboutUserId, reply.reason, reply.copy.text], [nan.uid, 'other', 'Worse']);
    assert.deepEqual([reports.find((r) => !r.postId).copy, reports.find((r) => !r.postId).unreadable], [null, false]);
    // The video is kept with the report, readable, and nobody in the family can open that copy or lose it.
    await deleteDoc(p.ref);
    await soon(async () => !(await exists(p.path)), 'the post’s file is deleted');
    const kept = bucket.file(post.copy.files[0]);
    assert.equal(Buffer.compare((await kept.download())[0], p.photo), 0);
    assert.match(kept.name, /\/0\.mp4$/);
    assert.notEqual(await open(ona, kept.name), 200);
  });
  it('a report still counts when the key is missing, wrong or for something else', async () => {
    const { pip, ona, fid } = await robins();
    const [p, q] = [await postWithPhoto(pip, fid, 'One'), await postWithPhoto(pip, fid, 'Two')];
    for (const itemKey of [undefined, q.key, box('nonsense')]) {
      await ona.call('reportInFamily', { familyId: fid, postId: p.id, itemKey, reason: 'unkind' });
      const r = (await admin.collection('familyReports').where('postId', '==', p.id).get()).docs[0].data();
      assert.deepEqual([r.copy, r.unreadable, r.aboutUserId], [null, true, pip.uid]);
    }
  });
});

describe('the daily tidy', () => {
  it('finishes half-done clean-ups and leaves everything else', async () => {
    const { nan, pip, fid } = await robins();
    const good = await postWithPhoto(pip, fid);
    const lost = `families/${fid}/${pip.uid}/neverposted0000000000/0.bin`;
    assert.equal(await upload(pip, lost), 200);
    // A family whose clean-up stopped half way.
    const ghost = admin.doc(`families/ghost${Date.now()}`);
    await ghost.set({ name: 'Ghost', memberIds: [], everMemberIds: [nan.uid], organizerIds: [], people: {}, mediaBytes: 0 });
    await ghost.collection('posts').doc('p').set({ authorId: nan.uid, body: 'x' });
    await bucket.file(`families/${ghost.id}/x/p/0.bin`).save('x');
    const year = 366 * 24 * 60 * 60 * 1000;
    const reports = { open: ['open', year], closed: ['closed', year], recent: ['closed', 1000] };
    for (const [k, [status, age]] of Object.entries(reports)) await admin.doc(`familyReports/tidy-${k}`).set({ status, createdAt: Timestamp.fromMillis(Date.now() - age) });
    await bucket.file('familyReports/tidy-closed/0.jpg').save('x');

    await admin.doc('familyInvites/tidy-old').set({ familyId: fid, expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    const live = await invite(nan, fid);

    await tidy();
    assert.equal((await admin.doc('familyInvites/tidy-old').get()).exists, false);
    assert.equal((await admin.doc(`familyInvites/${live}`).get()).exists, true);
    assert.equal(await exists(lost), true, 'a file sent just now may still get its post');
    assert.equal((await ghost.get()).exists, false);
    assert.equal((await ghost.collection('posts').get()).empty, true);
    assert.equal(await exists(`families/${ghost.id}/x/p/0.bin`), false);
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
    await react(ona, fid, p.id);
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
    await join(ona, await invite(nan, other));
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
