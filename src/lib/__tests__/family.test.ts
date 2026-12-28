import { describe, expect, it } from '@jest/globals';

import {
  blankPlace,
  canDelete,
  checkVideo,
  cleanCode,
  clock,
  type Family,
  type FamilyPost,
  type FileBytes,
  inviteMessage,
  LIMITS,
  mediaPath,
  questionOfTheWeek,
  readBody,
  QUESTIONS,
  reactionCount,
  REACTIONS,
  roomLeft,
  showCode,
  tapReaction,
  toFamily,
  visiblePosts,
  whenPosted,
  whoReacted,
} from '../family';

const alders: Family = toFamily('A', {
  name: 'The Alders',
  memberIds: ['ray', 'nana', 'mom', 'josie'],
  organizerIds: ['mom'],
  people: {
    mom: { name: 'Mom', joinedAt: '2026-12-01' },
    ray: { name: 'Uncle Ray', joinedAt: '2026-12-03' },
    nana: { name: 'Nana', joinedAt: '2026-12-02' },
    josie: { name: 'Josie', joinedAt: '2026-12-04' },
    gus: { name: 'Gus' },
  },
});
const post = (over: Partial<FamilyPost> = {}): FamilyPost => ({
  id: 'p',
  authorId: 'nana',
  text: 'Snow!',
  question: null,
  media: [],
  reactions: {},
  at: '2026-12-28T15:00:00.000Z',
  comments: [],
  commentCount: 0,
  epoch: 1,
  ...over,
});

describe('a family', () => {
  it('lists organizers first, then in the order they joined, and keeps the names of people who left', () => {
    expect(alders.people.map((p) => p.name)).toEqual(['Mom', 'Nana', 'Uncle Ray', 'Josie']);
    expect(alders.names.gus).toBe('Gus');
    expect(alders.people.some((p) => p.userId === 'gus')).toBe(false);
  });
  it('survives a half-written record', () => {
    expect(toFamily('x', {})).toMatchObject({ name: 'Our family', people: [], mediaBytes: 0 });
    expect(toFamily('x', { memberIds: ['a'] }).people[0].name).toBe('Someone');
  });
  it('lets authors and organizers delete, and nobody else', () => {
    expect(canDelete('nana', alders, 'nana')).toBe(true);
    expect(canDelete('nana', alders, 'mom')).toBe(true);
    expect(canDelete('nana', alders, 'ray')).toBe(false);
  });
});

describe('posts', () => {
  it('drops what the app does not understand and keeps the rest', () => {
    const at = { familyId: 'A', authorId: 'nana', postId: 'p' };
    const p = readBody({ text: 'Hi', media: [{ type: 'hologram', key: 'k' }, { type: 'jpg' }, { type: 'mov', key: 'k', width: 9e9, height: 'tall', seconds: 900, path: 'https://example.com/x.jpg' }] }, at);
    // Where a file is comes from which post it is in, never from what the post says.
    expect(p.media).toEqual([{ kind: 'video', type: 'mov', key: 'k', path: 'families/A/nana/p/2.bin', at: 'A/p/2', width: 1000, height: 1000, seconds: 60 }]);
    expect(readBody({ text: 'x'.repeat(9999), question: 7 }, at)).toMatchObject({ text: 'x'.repeat(LIMITS.text), question: null, media: [] });
    for (const odd of [null, 'words', [], { media: 'x' }]) expect(readBody(odd, at)).toEqual({ text: '', question: null, media: [] });
  });
  it('one tap reacts, another emoji changes it, the same again takes it back', () => {
    const a = tapReaction(post(), 'mom', 'love');
    expect([a.reaction, a.post.reactions]).toEqual(['love', { mom: 'love' }]);
    const b = tapReaction(a.post, 'mom', 'hug');
    expect([b.reaction, reactionCount(b.post, 'love'), reactionCount(b.post, 'hug')]).toEqual(['hug', 0, 1]);
    expect(tapReaction(b.post, 'mom', 'hug')).toMatchObject({ reaction: null, post: { reactions: {} } });
  });
  it('says who reacted, you first', () => {
    const who = (r: string[]) => whoReacted(post({ reactions: Object.fromEntries(r.map((u) => [u, 'love'])) as FamilyPost['reactions'] }), alders, 'mom');
    expect(who([])).toBeNull();
    expect(who(['nana'])).toBe('Nana');
    expect(who(['nana', 'mom'])).toBe('You and Nana');
    expect(who(['nana', 'ray', 'mom'])).toBe('You, Nana and Uncle Ray');
    expect(who(['nana', 'ray', 'josie', 'mom'])).toBe('You, Nana and 2 others');
  });
  it('hides blocked people everywhere, and posts you reported', () => {
    const comments = [
      { id: '1', authorId: 'ray', text: 'x', at: '', epoch: 1 },
      { id: '2', authorId: 'mom', text: 'y', at: '', epoch: 1 },
    ];
    const list = [post({ id: 'a', authorId: 'ray' }), post({ id: 'b', comments, commentCount: 6, reactions: { ray: 'love', mom: 'hug' } }), post({ id: 'c' })];
    const seen = visiblePosts(list, { blocked: ['ray'], posts: ['c'] });
    expect(seen.map((p) => p.id)).toEqual(['b']);
    expect(seen[0]).toMatchObject({ commentCount: 5, reactions: { mom: 'hug' } });
    expect(seen[0].comments.map((c) => c.id)).toEqual(['2']);
  });
  it('says when, in words', () => {
    const now = new Date(2026, 11, 28, 9, 30);
    const at = (d: Date) => whenPosted(d.toISOString(), now);
    expect(at(new Date(2026, 11, 28, 9, 29, 50))).toBe('Just now');
    expect(at(new Date(2026, 11, 28, 9, 31))).toBe('Just now');
    expect(at(new Date(2026, 11, 28, 9, 29))).toBe('1 minute ago');
    expect(at(new Date(2026, 11, 28, 8, 0))).toBe('1 hour ago');
    expect(at(new Date(2026, 11, 28, 1, 0))).toBe('8 hours ago');
    expect(at(new Date(2026, 11, 27, 23, 0))).toBe('Yesterday');
    expect(at(new Date(2026, 11, 24, 9, 0))).toBe('Thursday');
    expect(at(new Date(2026, 11, 3, 9, 0))).toMatch(/Dec 3$|3 Dec$/);
    expect(at(new Date(2025, 11, 3, 9, 0))).toMatch(/2025/);
  });
});

describe('invites', () => {
  it('codes read and type easily', () => {
    expect(showCode('ABCD2345EFGH6789')).toBe('ABCD-2345-EFGH-6789');
    expect([showCode('ABC'), showCode('ABCDE'), showCode('')]).toEqual(['ABC', 'ABCD-E', '']);
    expect(cleanCode(' abcd - 2345 efgh-6789 and more')).toBe('ABCD2345EFGH6789');
    // As it looks after each key press.
    expect(cleanCode('ABCD-2')).toBe('ABCD2');
  });
  it('the message says who, how, the code and until when', () => {
    const m = inviteMessage(alders, 'mom', 'ABCD2345EFGH6789', new Date(2027, 0, 4, 12).toISOString());
    for (const s of ['Mom', 'The Alders', 'ABCD-2345-EFGH-6789', 'Join my family', 'January 4']) expect(m).toContain(s);
    // Pasting the whole message works, whatever the family is called.
    expect(cleanCode(m)).toBe('ABCD2345EFGH6789');
    expect(cleanCode(inviteMessage({ ...alders, name: 'THE BIG 2027 CLAN' }, 'mom', 'WXYZ2345EFGH6789', new Date().toISOString()))).toBe('WXYZ2345EFGH6789');
  });
});

describe('the question of the week', () => {
  it('stays the same from Monday to Sunday and changes on Monday', () => {
    const day = (d: number) => questionOfTheWeek(new Date(2026, 11, d, 23, 59));
    expect(day(28)).toBe(questionOfTheWeek(new Date(2026, 11, 28, 0, 0)));
    expect(questionOfTheWeek(new Date(2027, 0, 3, 23, 59))).toBe(day(28));
    expect(questionOfTheWeek(new Date(2027, 0, 4, 0, 0))).not.toBe(day(28));
  });
  it('gets through them all before repeating, and each fits in a post', () => {
    const seen = new Set(QUESTIONS.map((_, i) => questionOfTheWeek(new Date(2027, 0, 4 + i * 7, 12))));
    expect(seen.size).toBe(QUESTIONS.length);
    for (const q of QUESTIONS) expect(q.length).toBeLessThanOrEqual(160);
  });
});

describe('pictures and videos', () => {
  it('a file sits in its author’s folder for its post', () => {
    expect(mediaPath('A', 'nana', 'p', 2)).toBe('families/A/nana/p/2.bin');
  });
  it('videos are up to a minute and 150 MB', () => {
    expect(checkVideo({ durationMs: 24300, bytes: 1000 })).toEqual({ seconds: 24 });
    expect(checkVideo({ durationMs: 60900, bytes: 1000 })).toEqual({ seconds: 60 });
    expect(checkVideo({ durationMs: null, bytes: 1000 })).toEqual({ seconds: 0 });
    expect(checkVideo({ durationMs: 100000, bytes: 1000 })).toEqual({ error: expect.stringContaining('1:40') });
    expect(checkVideo({ durationMs: 1000, bytes: LIMITS.videoBytes + 1 })).toEqual({ error: expect.stringContaining('150 MB') });
    expect(clock(5)).toBe('0:05');
  });
  it('mentions the room only when it is running out', () => {
    expect(roomLeft(alders)).toBeNull();
    expect(roomLeft({ ...alders, mediaBytes: LIMITS.familyBytes * 0.85 })).toContain('85%');
    expect(roomLeft({ ...alders, mediaBytes: LIMITS.familyBytes })).toContain('full');
  });
});

describe('blanking where a video was filmed', () => {
  const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const text = (b: Uint8Array) => String.fromCharCode(...b);
  /** One box of a video file: its size, its name, what is in it. */
  const box = (name: string, inside: string, wide = false) => {
    const size = inside.length + (wide ? 16 : 8);
    const n = (v: number) => String.fromCharCode((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
    return wide ? n(1) + name + n(0) + n(size) + inside : n(size) + name + inside;
  };
  const memory = (data: Uint8Array): FileBytes => ({ size: data.length, read: (o, l) => data.slice(o, o + l), write: (o, b) => data.set(b, o) });
  const run = (s: string) => {
    const data = bytes(s);
    return { count: blankPlace(memory(data)), after: text(data), before: s };
  };

  it('blanks an iPhone’s and an Android’s place, and nothing else', () => {
    const r = run(box('ftyp', 'mp42') + box('moov', box('mvhd', '....') + box('udta', '\xa9xyz+37.1234-086.5432/') + 'com.apple.quicktime.location.ISO6709 +37.1234-086.5432+100.250/ 2026-12-28T10:00:00-0600') + box('mdat', 'picture +11.1-22.2/ data'));
    expect(r.count).toBe(2);
    expect(r.after).toContain('\xa9xyz+00.0000-000.0000/');
    expect(r.after).toContain('+00.0000-000.0000+000.000/');
    expect(r.after).toContain('2026-12-28T10:00:00-0600');
    // The film itself is never touched.
    expect(r.after).toContain('picture +11.1-22.2/ data');
    expect(r.after).toHaveLength(r.before.length);
  });
  it('finds the index at the end of the file, past a large film with a long size', () => {
    const r = run(box('ftyp', 'qt  ') + box('mdat', 'x'.repeat(5000), true) + box('moov', '-33.8568+151.2153/'));
    expect([r.count, r.after.slice(-18)]).toEqual([1, '-00.0000+000.0000/']);
  });
  it('blanks the other ways a place is written', () => {
    const loci = '\0\0\0\0' + '\x15\xc7' + 'Home\0' + '\0' + '\xff\xa9\x66\x66' + '\0\x25\x19\x99' + '\0\0\0\x64' + 'earth\0\0';
    const r = run(box('moov', box('udta', box('loci', loci) + box('name', 'Clip'))) + box('uuid', 'xmp exif:GPSLatitude="37,7.404N" exif:GPSLongitude="86,32.59W" and then, a good way further on, made="2026"'));
    expect(r.count).toBe(3);
    expect(r.after).not.toMatch(/Home|37,7|86,32|\xa9\x66/);
    expect(r.after).toContain('Clip');
    expect(r.after).toContain('made="2026"');
    expect(r.after).toHaveLength(r.before.length);
  });
  it('leaves a video with no place as it was', () => {
    const r = run(box('ftyp', 'mp42') + box('moov', 'nothing + here - or 1.2.3/ there') + box('mdat', 'x'));
    expect([r.count, r.after]).toEqual([0, r.before]);
  });
  it('refuses something that is not a video', () => {
    expect(() => run('this is not a video at all, only words')).toThrow();
  });
});

it('every reaction has its own emoji and a name to read out', () => {
  expect(new Set(REACTIONS.map((r) => r.emoji)).size).toBe(REACTIONS.length);
  for (const r of REACTIONS) expect(r.label).toBeTruthy();
});
