import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { fromText, lockItem, newKey, newPhoneKeys, sealKey, toText, unlockItem } from '../family-crypto';
import { FamilyKeys, type FamilyState, type KeyServer, type PhoneDoc } from '../family-keys';

jest.mock('expo-crypto', () => jest.requireActual('../test-support/phone-crypto'));
jest.mock('../local-storage', () => ({}));

// What functions/src/family.ts does with keys, in memory. The real one is
// tested in functions/test/family.test.mjs; this is for the phones' side.
type Data = Record<string, any>;
const no = (code: string) => Object.assign(new Error('A sentence for people.'), { code: `functions/${code}` });

class Server {
  families: Record<string, FamilyState & { phones: Record<string, PhoneDoc>; chain: Record<number, string>; invite?: Data }> = {};
  invites: Record<string, Data> = {};
  /** Everything that was ever sent here, to look for secrets in. */
  seen: string[] = [];
  offline = false;
  /** Runs once, just before the next call of this name. */
  before: Record<string, () => Promise<unknown>> = {};
  private n = 0;

  for(uid: string): KeyServer {
    const f = (id: string) => {
      if (this.offline) throw new Error('offline');
      if (!this.families[id]?.memberIds.includes(uid)) throw no('permission-denied');
      return this.families[id];
    };
    return {
      family: async (id) => ({ ...f(id), memberIds: [...f(id).memberIds] }),
      mine: async () => Object.values(this.families).filter((x) => x.memberIds.includes(uid)).map((x) => x.id),
      phone: async (id, p) => f(id).phones[p] ?? null,
      phones: async (id) => ({ ...f(id).phones }),
      chain: async (id) => ({ ...f(id).chain }),
      call: async (name: string, data: Data) => {
        const first = this.before[name];
        delete this.before[name];
        await first?.();
        if (this.offline) throw new Error('offline');
        this.seen.push(JSON.stringify(data));
        return (this as Data)[name](uid, data);
      },
    };
  }
  private add(f: Server['families'][string], uid: string, kind: 'phone' | 'spare', epoch: number, p: Data) {
    if (f.keyEpoch !== epoch) throw no('aborted');
    if (kind === 'spare') for (const [id, x] of Object.entries(f.phones)) if (x.kind === 'spare') delete f.phones[id];
    f.phones[p.id] = { uid: kind === 'spare' ? 'spare' : uid, kind, pub: p.pub, epoch, card: p.card, sealed: p.sealed ?? '', addedAt: String(this.n++) };
  }
  createFamily(uid: string, d: Data) {
    this.families[d.familyId] = { id: d.familyId, memberIds: [uid], keyEpoch: 1, rekey: false, phones: {}, chain: {} };
    this.add(this.families[d.familyId], uid, 'phone', 1, d.phone);
  }
  newFamilyInvite(uid: string, d: Data) {
    const f = this.families[d.familyId];
    if (f.rekey || f.keyEpoch !== d.epoch) throw no('aborted');
    this.invites[d.invite] = { ...d, forUid: d.own ? uid : null };
    if (!d.own) f.invite = d;
    return { expiresAt: 'later' };
  }
  openFamilyInvite(uid: string, d: Data) {
    const i = this.invites[d.invite];
    if (!i || (i.forUid && i.forUid !== uid)) throw no('not-found');
    return { familyId: i.familyId, epoch: i.epoch, sealed: i.sealed, member: this.families[i.familyId].memberIds.includes(uid) };
  }
  joinFamily(uid: string, d: Data) {
    const f = this.families[this.invites[d.invite]?.familyId];
    if (!f) throw no('not-found');
    if (f.rekey) throw no('aborted');
    this.add(f, uid, 'phone', d.epoch, d.phone);
    f.memberIds.push(uid);
  }
  addFamilyPhone(uid: string, d: Data) {
    this.add(this.families[d.familyId], uid, d.spare ? 'spare' : 'phone', d.epoch, d.phone);
  }
  newFamilyKey(_uid: string, d: Data) {
    const f = this.families[d.familyId];
    if (f.keyEpoch + 1 !== d.epoch) throw no('aborted');
    for (const [id, p] of Object.entries(f.phones)) {
      if (d.drop.includes(id) || (p.kind === 'phone' && !f.memberIds.includes(p.uid))) delete f.phones[id];
      else if (!d.phones[id]) throw no('aborted');
      else f.phones[id] = { ...p, ...d.phones[id], epoch: d.epoch };
    }
    f.chain[d.epoch] = d.previous;
    Object.assign(f, { keyEpoch: d.epoch, rekey: false });
    this.closeInvites(f.id);
  }
  closeInvites(id: string) {
    for (const [k, i] of Object.entries(this.invites)) if (i.familyId === id) delete this.invites[k];
  }
  takeOut(id: string, uid: string) {
    const f = this.families[id];
    f.memberIds = f.memberIds.filter((m) => m !== uid);
    for (const [k, p] of Object.entries(f.phones)) if (p.uid === uid) delete f.phones[k];
    f.rekey = true;
    this.closeInvites(id);
  }
}

let server: Server;
const F = 'fam';
function phone(uid: string, name = `${uid}'s phone`) {
  const kept: Record<string, string> = {};
  const storage = { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => void (kept[k] = v) };
  const keys = new FamilyKeys(server.for(uid), uid, name, storage);
  return { uid, keys, kept, id: () => JSON.parse(Object.values(kept)[0]).phone.id as string };
}
type Phone = ReturnType<typeof phone>;
const family = (p: Phone) => server.for(p.uid).family(F);
const start = (p: Phone) => p.keys.start(F, (ph) => server.for(p.uid).call('createFamily', { familyId: F, phone: ph }));
const invite = async (p: Phone, own = false) => (await p.keys.makeInvite(F, own)).code;
const join = (p: Phone, code: string) => p.keys.useCode(code, { nickname: p.uid, agreed: true });

type Post = { body: string; place: { familyId: string; postId: string; authorId: string; epoch: number } };
let posts = 0;
async function write(p: Phone, text: string): Promise<Post> {
  const { epoch, key } = await p.keys.ready(await family(p));
  const place = { familyId: F, postId: `p${posts++}`, authorId: p.uid, epoch };
  return { place, body: lockItem(key, { text }, place) };
}
/** What someone's phone makes of a post, with the keys it holds right now. */
function read(p: Phone, post: Post): string | null {
  const key = p.keys.key(F, post.place.epoch);
  try {
    return key && (unlockItem(key, post.body, post.place) as { text: string }).text;
  } catch {
    return null;
  }
}
const catchUp = async (p: Phone) => p.keys.catchUp(await family(p));

let mom: Phone, nana: Phone, ray: Phone;
beforeEach(async () => {
  server = new Server();
  [mom, nana, ray] = [phone('mom'), phone('nana'), phone('ray')];
  await start(mom);
  const code = await invite(mom);
  await join(nana, code);
  await join(ray, code);
});

/** Every key this phone ever held for the family. */
const secretsOf = (p: Phone) => {
  const ring = JSON.parse(Object.values(p.kept)[0]);
  return [ring.phone.secret, ...Object.values(ring.families[F]?.keys ?? {})] as string[];
};

describe('joining', () => {
  it('a code gives the family’s key, old posts included, and the server never sees either', async () => {
    const first = await write(mom, 'Hello all');
    const code = await invite(mom);
    const josie = phone('josie');
    await join(josie, code);
    expect(read(josie, first)).toBe('Hello all');
    expect(read(mom, await write(josie, 'Hi!'))).toBe('Hi!');
    const all = server.seen.join('\n') + JSON.stringify(server.families) + JSON.stringify(server.invites);
    for (const s of [code, ...[mom, nana, ray, josie].flatMap(secretsOf)]) expect(all).not.toContain(s);
    // Nor what phones people have.
    expect(all).not.toContain('phone\u2019s');
    expect(all).not.toContain("josie's phone");
  });
  it('any organizer’s phone can read the code to pass it on', async () => {
    const code = await invite(mom);
    const shown = server.families[F].invite!;
    expect(nana.keys.readInvite(F, shown.shown, shown.epoch)).toBe(code);
    expect(phone('zed').keys.readInvite(F, shown.shown, shown.epoch)).toBeNull();
  });
  it('a wrong code opens nothing', async () => {
    await expect(join(phone('zed'), 'AAAABBBBCCCCDDDD')).rejects.toMatchObject({ code: 'functions/not-found' });
  });
  it('works even if the key changes while someone is joining', async () => {
    const code = await invite(mom);
    const josie = phone('josie');
    // The invite is closed by then, so the answer is to ask for a new code.
    server.before.joinFamily = async () => {
      server.takeOut(F, 'ray');
      await mom.keys.change(F);
    };
    await expect(join(josie, code)).rejects.toMatchObject({ code: 'functions/not-found' });
    await join(josie, await invite(mom));
    expect(read(josie, await write(mom, 'In'))).toBe('In');
  });
  it('an answer lost on the way does not lock the new phone out', async () => {
    const josie = phone('josie');
    const code = await invite(mom);
    const real = server.joinFamily.bind(server);
    server.joinFamily = (uid, d) => {
      real(uid, d);
      throw new Error('timed out');
    };
    await expect(join(josie, code)).rejects.toThrow('timed out');
    expect(await catchUp(josie)).toBe(true);
    expect(read(josie, await write(mom, 'There you are'))).toBe('There you are');
  });
});

describe('when someone goes', () => {
  it('they can read nothing new, and everyone else reads old and new', async () => {
    const before = await write(nana, 'Before');
    server.takeOut(F, 'ray');
    await mom.keys.change(F);
    const after = await write(mom, 'After');
    expect(read(ray, before)).toBe('Before');
    expect(read(ray, after)).toBeNull();
    expect(await catchUp(nana)).toBe(true);
    expect([read(nana, before), read(nana, after)]).toEqual(['Before', 'After']);
    // Even with everything the server has.
    const f = server.families[F];
    for (const p of Object.values(f.phones)) expect(p.uid).not.toBe('ray');
    for (const k of secretsOf(ray).slice(1)) expect(() => unlockItem(fromText(k), after.body, after.place)).toThrow();
  });
  it('whoever writes next changes the key first, whoever that is', async () => {
    server.takeOut(F, 'mom');
    const post = await write(nana, 'She left');
    expect(post.place.epoch).toBe(2);
    expect(read(mom, post)).toBeNull();
    await catchUp(ray);
    expect(read(ray, post)).toBe('She left');
  });
  it('two phones changing it at once end up with the same key', async () => {
    server.takeOut(F, 'mom');
    await Promise.all([nana.keys.change(F), ray.keys.change(F), nana.keys.change(F)]);
    expect(server.families[F].keyEpoch).toBe(2);
    expect(read(ray, await write(nana, 'Same page'))).toBe('Same page');
  });
  it('a phone added meanwhile is not left out', async () => {
    const tablet = phone('nana', 'Tablet');
    const code = await invite(nana, true);
    server.before.newFamilyKey = () => tablet.keys.useCode(code, null);
    await mom.keys.change(F, [ray.id()]);
    await catchUp(tablet);
    expect(read(tablet, await write(mom, 'Hello tablet'))).toBe('Hello tablet');
  });
  it('a phone away for many changes catches up in one go, and someone new reads right back to the start', async () => {
    const first = await write(ray, 'One');
    const all = [first];
    for (let i = 0; i < 5; i++) {
      await mom.keys.change(F, ['nobody']);
      all.push(await write(mom, `Change ${i}`));
    }
    await catchUp(nana);
    const josie = phone('josie');
    await join(josie, await invite(mom));
    await catchUp(josie);
    for (const p of [nana, josie]) expect(all.map((x) => read(p, x))).toEqual(['One', 'Change 0', 'Change 1', 'Change 2', 'Change 3', 'Change 4']);
  });
  it('with no signal nothing changes, and it is done later', async () => {
    server.takeOut(F, 'ray');
    server.offline = true;
    await expect(mom.keys.change(F)).rejects.toThrow();
    server.offline = false;
    expect(server.families[F].rekey).toBe(true);
    await write(mom, 'Now');
    expect(server.families[F]).toMatchObject({ rekey: false, keyEpoch: 2 });
  });
});

describe('phones', () => {
  it('a second phone of your own, with a code that is no use to anyone else', async () => {
    const old = await write(mom, 'Old');
    const code = await invite(nana, true);
    await expect(join(phone('zed'), code)).rejects.toMatchObject({ code: 'functions/not-found' });
    const tablet = phone('nana', 'Tablet');
    expect(await catchUp(tablet)).toBe(false);
    await expect(tablet.keys.ready(await family(tablet))).rejects.toThrow('needs a code');
    await tablet.keys.useCode(code, null);
    expect(read(tablet, old)).toBe('Old');
    expect((await nana.keys.phones(F)).mine.map((p) => [p.name, p.here])).toEqual([["nana's phone", true], ['Tablet', false]]);
  });
  it('after putting Valentior back, an ordinary invite brings everything back', async () => {
    const old = await write(nana, 'From before');
    const again = phone('nana', 'New phone');
    await again.keys.useCode(await invite(mom), null);
    expect(read(again, old)).toBe('From before');
    expect(server.families[F].memberIds.filter((m) => m === 'nana')).toHaveLength(1);
  });
  it('a lost phone is shut out of anything new, and the person’s other phone is not', async () => {
    const tablet = phone('nana', 'Tablet');
    await tablet.keys.useCode(await invite(nana, true), null);
    await tablet.keys.change(F, [nana.id()]);
    const post = await write(mom, 'After the loss');
    expect(await catchUp(nana)).toBe(false);
    expect(read(nana, post)).toBeNull();
    await catchUp(tablet);
    expect(read(tablet, post)).toBe('After the loss');
  });
  it('the spare key opens everything when every phone is gone, also after the key has changed', async () => {
    const old = await write(mom, 'Keep this');
    const spare = await mom.keys.makeSpare(F);
    server.takeOut(F, 'ray');
    await nana.keys.change(F);
    const newer = await write(nana, 'And this');
    const fresh = phone('mom', 'New phone');
    await fresh.keys.useCode(spare, null);
    expect([read(fresh, old), read(fresh, newer)]).toEqual([null, 'And this']);
    await catchUp(fresh);
    expect(read(fresh, old)).toBe('Keep this');
    expect((await fresh.keys.phones(F)).spare).toBe(true);
    // Useless to someone outside.
    await expect(join(phone('zed'), spare)).rejects.toMatchObject({ code: 'functions/not-found' });
  });
  it('keys to a family you are out of leave the phone', () => {
    expect(ray.keys.beforeListing()([F])).toBe(false);
    expect(ray.keys.beforeListing()([])).toBe(true);
    expect(ray.keys.key(F, 1)).toBeNull();
  });
  it('but not the key to one just joined, when a list asked for earlier arrives late', async () => {
    const josie = phone('josie');
    const late = josie.keys.beforeListing();
    await join(josie, await invite(mom));
    expect(late([])).toBe(false);
    expect(josie.keys.key(F, 1)).not.toBeNull();
  });
  it('a phone whose joining never reached the server puts itself on the list before the key changes', async () => {
    const again = phone('nana', 'New phone');
    const code = await invite(mom);
    server.before.addFamilyPhone = async () => {
      throw new Error('no signal');
    };
    await expect(again.keys.useCode(code, null)).rejects.toThrow('no signal');
    expect(await catchUp(again)).toBe(true);
    await mom.keys.change(F, ['x']);
    expect(await catchUp(again)).toBe(true);
    expect(read(again, await write(mom, 'Still here'))).toBe('Still here');
  });
  it('a phone the key passed by needs a code, and then it is back', async () => {
    delete server.families[F].phones[nana.id()];
    await mom.keys.change(F, ['x']);
    // The key moved on without it, so this one does need a code.
    expect(await catchUp(nana)).toBe(false);
    await nana.keys.useCode(await invite(mom), null);
    expect(read(nana, await write(mom, 'Back'))).toBe('Back');
  });
  it('the key a phone just made reaches it even if the answer is lost', async () => {
    server.takeOut(F, 'ray');
    const real = server.newFamilyKey.bind(server);
    server.newFamilyKey = (uid, d) => {
      real(uid, d);
      throw new Error('timed out');
    };
    await expect(mom.keys.change(F)).rejects.toThrow('timed out');
    server.newFamilyKey = real;
    expect(await catchUp(mom)).toBe(true);
    await catchUp(nana);
    expect(read(nana, await write(mom, 'Same key'))).toBe('Same key');
  });
  it('the spare key works while the key waits to be changed, and after whoever made it has gone', async () => {
    const old = await write(mom, 'Ours');
    const spare = await mom.keys.makeSpare(F);
    server.takeOut(F, 'mom');
    server.takeOut(F, 'ray');
    const fresh = phone('nana', 'New phone');
    await fresh.keys.useCode(spare, null);
    const post = await write(fresh, 'On we go');
    expect([read(fresh, old), post.place.epoch]).toEqual(['Ours', 2]);
    // And again, now that the key has changed.
    const another = phone('nana', 'Third phone');
    await another.keys.useCode(spare, null);
    expect(read(another, post)).toBe('On we go');
  });
  it('a new spare key replaces the old one', async () => {
    const first = await mom.keys.makeSpare(F);
    const second = await mom.keys.makeSpare(F);
    await expect(phone('nana', 'x').keys.useCode(first, null)).rejects.toMatchObject({ code: 'functions/not-found' });
    await phone('nana', 'x').keys.useCode(second, null);
  });
  it('says so when it can’t tell whether a spare key was kept', async () => {
    server.before.addFamilyPhone = async () => {
      throw Object.assign(new Error('internal'), { code: 'functions/internal' });
    };
    await expect(mom.keys.makeSpare(F)).rejects.toThrow('couldn’t tell');
  });
  it('making a code goes through though the key changes meanwhile', async () => {
    server.before.newFamilyInvite = () => ray.keys.change(F, ['x']);
    const code = await invite(mom);
    const josie = phone('josie');
    await join(josie, code);
    expect(read(josie, await write(mom, 'Hi'))).toBe('Hi');
  });
  it('a new phone filled from the old one’s backup counts as another phone', async () => {
    const restored = phone('nana', 'Newer model');
    Object.assign(restored.kept, nana.kept);
    expect(await catchUp(restored)).toBe(true);
    expect((await restored.keys.phones(F)).mine.map((p) => [p.name, p.here])).toEqual([['Newer model', true], ["nana's phone", false]]);
    await restored.keys.change(F, [nana.id()]);
    const post = await write(mom, 'New only');
    await catchUp(restored);
    expect([await catchUp(nana), read(nana, post), read(restored, post)]).toEqual([false, null, 'New only']);
  });
});

describe('a server that cheats', () => {
  it('can’t slip in a phone of its own', async () => {
    const spy = await newPhoneKeys();
    const f = server.families[F];
    f.phones.spy = { ...Object.values(f.phones)[1], pub: spy.pub };
    await mom.keys.change(F, ['x']);
    expect(server.seen.at(-1)).not.toContain('"spy":{');
    expect(f.phones.spy).toBeUndefined();
    expect(await catchUp(nana)).toBe(true);
  });
  it('can’t swap a phone’s public key for its own', async () => {
    const spy = await newPhoneKeys();
    server.families[F].phones[nana.id()].pub = spy.pub;
    await mom.keys.change(F, ['x']);
    // Nana’s phone needs a new code, which is noticed. The key did not go to the server.
    expect(await catchUp(nana)).toBe(false);
  });
  it('can’t hand out a key it knows', async () => {
    const known = newKey();
    const f = server.families[F];
    const mine = f.phones[nana.id()];
    f.keyEpoch = 2;
    f.phones[nana.id()] = { ...mine, epoch: 2, sealed: await sealKey(mine.pub, known, F, nana.id(), 2) };
    expect(await catchUp(nana)).toBe(false);
    expect(nana.keys.key(F, 2)).toBeNull();
    await expect(nana.keys.ready(await family(nana))).rejects.toThrow('needs a code');
    expect(JSON.stringify(nana.kept)).not.toContain(toText(known));
  });
});
