// Which nudges reach a phone, with a made-up database and network: nothing is ever sent.
//   npm run build && node --test test/nudge-push.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dayAt, nudgeMessage, pushNudge, readAddress } from '../lib/nudge-push.js';

const TOKEN = 'ExponentPushToken[abc123]';
const now = new Date('2026-12-26T18:00:00Z');
const nudge = { from: 'sam', to: 'ann' };

function world({ members = ['sam', 'ann'], address = { token: TOKEN, offsetMin: -360 }, name = 'Sam Hill', reply = { data: { status: 'ok', id: 't1' } }, status = 200, ...over } = {}) {
  const w = { calls: [], forgotten: [], claims: new Set() };
  w.deps = {
    members: async () => members,
    address: async () => address,
    displayName: async () => name,
    claim: async (from, to, day) => {
      const key = `${from}_${to}_${day}`;
      if (w.claims.has(key)) return false;
      w.claims.add(key);
      return true;
    },
    forget: async (uid, token) => void w.forgotten.push([uid, token]),
    fetch: async (url, init) => {
      w.calls.push({ url, init, body: JSON.parse(init.body) });
      return new Response(typeof reply === 'string' ? reply : JSON.stringify(reply), { status });
    },
    ...over,
  };
  return w;
}

test('one nudge is one message to the other person’s phone', async () => {
  const w = world();
  assert.equal(await pushNudge('g', nudge, w.deps, now), 'sent');
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0].url, 'https://exp.host/--/api/v2/push/send');
  assert.equal(w.calls[0].init.method, 'POST');
  assert.deepEqual(w.calls[0].body, {
    to: TOKEN,
    title: 'Sam says it’s time to train',
    body: 'Your workout is ready in Valere. A short one counts too.',
    sound: 'default',
    channelId: 'nudges',
    ttl: 21600,
    data: { kind: 'nudge' },
  });
});

test('a ticket in a list is read the same way', async () => {
  assert.equal(await pushNudge('g', nudge, world({ reply: { data: [{ status: 'ok', id: 't' }] } }).deps, now), 'sent');
});

test('at most one a day from each person, by the clock where the phone is', async () => {
  const w = world();
  assert.equal(await pushNudge('g', nudge, w.deps, now), 'sent');
  assert.equal(await pushNudge('other-group', nudge, w.deps, new Date('2026-12-27T05:30:00Z')), 'already-today'); // 11:30 PM there
  assert.equal(await pushNudge('g', nudge, w.deps, new Date('2026-12-27T06:30:00Z')), 'sent'); // half past midnight there
  assert.equal(w.calls.length, 2);
});

test('two people can each send one', async () => {
  const w = world({ members: ['sam', 'ann', 'lee'] });
  assert.equal(await pushNudge('g', nudge, w.deps, now), 'sent');
  assert.equal(await pushNudge('g', { from: 'lee', to: 'ann' }, w.deps, now), 'sent');
});

test('nothing goes out when either one has left, or the group is gone', async () => {
  for (const members of [['ann'], ['sam'], [], null]) {
    const w = world({ members });
    assert.equal(await pushNudge('g', nudge, w.deps, now), 'not-members');
    assert.equal(w.calls.length, 0);
  }
});

test('nothing goes out to someone who has alerts off, and their day is not used up', async () => {
  const w = world({ address: null });
  assert.equal(await pushNudge('g', nudge, w.deps, now), 'no-address');
  assert.equal(w.calls.length, 0);
  assert.equal(w.claims.size, 0);
});

test('nudges that make no sense are left alone', async () => {
  for (const bad of [undefined, {}, { from: 'sam' }, { from: 'sam', to: 7 }, { from: 'sam', to: 'sam' }, { from: '', to: 'ann' }]) {
    const w = world();
    assert.equal(await pushNudge('g', bad, w.deps, now), 'bad-nudge');
    assert.equal(w.calls.length, 0);
  }
});

test('a phone that no longer has Valere is forgotten', async () => {
  const w = world({ reply: { data: { status: 'error', message: 'x', details: { error: 'DeviceNotRegistered' } } } });
  assert.equal(await pushNudge('g', nudge, w.deps, now), 'gone');
  assert.deepEqual(w.forgotten, [['ann', TOKEN]]);
});

test('other trouble never forgets the phone and never throws', async () => {
  const boom = async () => {
    throw new Error('down');
  };
  const cases = [
    { reply: { data: { status: 'error', message: 'x', details: { error: 'MessageRateExceeded' } } } },
    { reply: { errors: [{ code: 'UNAUTHORIZED' }] }, status: 401 },
    { reply: 'not json' },
    { reply: {} },
    { fetch: boom },
    { members: undefined, address: undefined, claim: boom },
  ];
  for (const c of cases) {
    const w = world(c);
    assert.equal(await pushNudge('g', nudge, w.deps, now), 'failed');
    assert.deepEqual(w.forgotten, []);
  }
  const w = world();
  w.deps.members = boom;
  assert.equal(await pushNudge('g', nudge, w.deps, now), 'failed');
});

test('a name that can’t be read still makes a sentence', async () => {
  const w = world({
    displayName: async () => {
      throw new Error('down');
    },
  });
  assert.equal(await pushNudge('g', nudge, w.deps, now), 'sent');
  assert.equal(w.calls[0].body.title, 'Your partner says it’s time to train');
  assert.equal(nudgeMessage(TOKEN, '   ').title, 'Your partner says it’s time to train');
  assert.equal(nudgeMessage(TOKEN, 'a'.repeat(60)).title, `${'a'.repeat(30)} says it’s time to train`);
});

test('only addresses Expo makes are used', () => {
  assert.deepEqual(readAddress({ token: TOKEN, offsetMin: 780 }), { token: TOKEN, offsetMin: 780 });
  assert.deepEqual(readAddress({ token: 'ExpoPushToken[x]' }), { token: 'ExpoPushToken[x]', offsetMin: 0 });
  assert.equal(readAddress({ token: TOKEN, offsetMin: 99999 }).offsetMin, 0);
  for (const bad of [undefined, {}, { token: 5 }, { token: 'https://example.com' }, { token: 'ExponentPushToken[]' }]) assert.equal(readAddress(bad), null);
});

test('the day is the phone’s own', () => {
  assert.equal(dayAt(new Date('2026-12-27T05:59:00Z'), -360), '2026-12-26');
  assert.equal(dayAt(new Date('2026-12-26T12:00:00Z'), 780), '2026-12-27');
});
