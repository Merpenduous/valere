import './local-storage';

import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  type DocumentData,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { cleanEntry } from './cardio';
import { changed } from './changes';
import type { CoachProfile } from './coach';
import type { Backend } from './firebase';
import { newestPerSender, type Nudge, nudgesSince } from './nudges';
import { mondayOf } from './plan';

import type {
  CardioEntry,
  FeedbackImage,
  FeedbackItem,
  FeedbackKind,
  Group,
  GroupMember,
  Sharing,
  SharingKey,
  LoggedSet,
  OnboardingAnswers,
  Profile,
  ScanResult,
  Vote,
  WeeklyPlan,
  WorkoutSession,
} from './types';

/** Everything the screens need from storage, so screens don't care whether data is local or in Firebase. */
export interface Store {
  readonly userId: string;
  readonly social: boolean;
  getProfile(): Promise<Profile | null>;
  saveProfile(displayName: string, answers: OnboardingAnswers): Promise<void>;
  /** Age, experience, goals and sore spots, for weight suggestions. Groups you share workouts with can read it. */
  getCoachProfile(userId?: string): Promise<CoachProfile | null>;
  getPlan(userId?: string): Promise<WeeklyPlan | null>;
  savePlan(plan: WeeklyPlan): Promise<void>;
  /** Leaves no plan in use. The history is not touched, and saved plans stay. */
  deletePlan(): Promise<void>;
  listSessions(userId?: string): Promise<WorkoutSession[]>;
  /** Saves a finished workout. `session.userId` may be a group mate who lets you log for them. */
  saveSession(session: WorkoutSession): Promise<void>;
  /** Fixes a logged workout (typos in weight or reps). Keeps who logged it. */
  updateSession(session: WorkoutSession): Promise<void>;
  deleteSession(sessionId: string): Promise<void>;
  /** Every workout of yours, not just the latest 200, for export and spotting re-imports. */
  listAllSessions(): Promise<WorkoutSession[]>;
  /** Adds imported workouts to your history in bulk. */
  importSessions(sessions: WorkoutSession[]): Promise<void>;
  listGroups(): Promise<Group[]>;
  /** Start a group. `sharing` is what you share with it to begin with. */
  createGroup(name: string, sharing: Sharing): Promise<Group>;
  joinGroup(code: string, sharing: Sharing): Promise<Group>;
  leaveGroup(groupId: string): Promise<void>;
  /** Calls back with who is in the group, now and each time it changes, until the function it returns is called. `onLost` when it can't be followed. */
  watchGroup(groupId: string, onMembers: (userIds: string[]) => void, onLost: () => void): () => void;
  nudge(groupId: string, toUserId: string): Promise<void>;
  /** Nudges sent to you in the last few days, the newest from each person. */
  listNudges(now?: Date): Promise<Nudge[]>;
  /** Turn one kind of sharing with one group on or off. Your choice only. */
  setSharing(groupId: string, key: SharingKey, on: boolean): Promise<void>;
  listFeedback(): Promise<FeedbackItem[]>;
  submitFeedback(kind: FeedbackKind, title: string, body: string, image?: FeedbackImage | null): Promise<void>;
  /** The screenshot or photo attached to a feedback item, if any. */
  getFeedbackImage(id: string): Promise<FeedbackImage | null>;
  /** 1 up, -1 down, 0 takes the vote back. */
  voteFeedback(id: string, vote: Vote): Promise<void>;
  deleteFeedback(id: string): Promise<void>;
  /** Ask Val what gym equipment is in a photo (JPEG, base64). Needs an account. */
  identifyEquipment(imageBase64: string): Promise<ScanResult>;
}

/** The coaching facts from someone's onboarding answers. */
export function coachFrom(answers: OnboardingAnswers | null | undefined): CoachProfile | null {
  if (!answers) return null;
  return {
    birthYear: answers.birthYear ?? null,
    experience: answers.experience,
    goals: answers.goals ?? [],
    limitations: answers.limitations ?? [],
  };
}

export class SocialUnavailableError extends Error {
  constructor() {
    super('Sign in to train with a group.');
  }
}

// ---------- Local (demo mode, no account) ----------

const LS = {
  profile: 'valere.profile',
  plan: 'valere.plan',
  sessions: 'valere.sessions',
};

function read<T>(k: string, fallback: T): T {
  const raw = localStorage.getItem(k);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Cardio is checked the same way as in Firestore, so the demo store never keeps what an account would drop. */
function cleanCardio(s: WorkoutSession): WorkoutSession {
  return s.cardio ? { ...s, cardio: s.cardio.map(cleanEntry) } : s;
}

export class LocalStore implements Store {
  readonly userId = 'local';
  readonly social = false;

  async getProfile() {
    return read<Profile | null>(LS.profile, null);
  }
  async saveProfile(displayName: string, answers: OnboardingAnswers) {
    localStorage.setItem(LS.profile, JSON.stringify({ id: this.userId, displayName, answers }));
    changed('profile');
  }
  async getCoachProfile() {
    return coachFrom(read<Profile | null>(LS.profile, null)?.answers ?? null);
  }
  async getPlan() {
    return read<WeeklyPlan | null>(LS.plan, null);
  }
  async savePlan(plan: WeeklyPlan) {
    localStorage.setItem(LS.plan, JSON.stringify(plan));
  }
  async deletePlan() {
    localStorage.removeItem(LS.plan);
  }
  async listSessions() {
    return read<WorkoutSession[]>(LS.sessions, []);
  }
  async saveSession(session: WorkoutSession) {
    const all = await this.listSessions();
    localStorage.setItem(LS.sessions, JSON.stringify([...all.filter((s) => s.id !== session.id), cleanCardio(session)]));
    changed('workouts');
  }
  async updateSession(session: WorkoutSession) {
    await this.saveSession(session);
  }
  async deleteSession(sessionId: string) {
    const all = await this.listSessions();
    localStorage.setItem(LS.sessions, JSON.stringify(all.filter((s) => s.id !== sessionId)));
    changed('workouts');
  }
  async listAllSessions() {
    return this.listSessions();
  }
  async importSessions(sessions: WorkoutSession[]) {
    const incoming = new Map(sessions.map((s) => [s.id, { ...cleanCardio(s), userId: this.userId, loggedBy: this.userId }]));
    const all = (await this.listSessions()).filter((s) => !incoming.has(s.id));
    localStorage.setItem(LS.sessions, JSON.stringify([...all, ...incoming.values()]));
    changed('workouts');
  }
  async listGroups() {
    return [];
  }
  async createGroup(): Promise<Group> {
    throw new SocialUnavailableError();
  }
  async joinGroup(): Promise<Group> {
    throw new SocialUnavailableError();
  }
  async leaveGroup() {
    throw new SocialUnavailableError();
  }
  watchGroup() {
    return () => undefined;
  }
  async nudge() {
    throw new SocialUnavailableError();
  }
  async listNudges(): Promise<Nudge[]> {
    return [];
  }
  async setSharing() {
    throw new SocialUnavailableError();
  }
  async listFeedback(): Promise<FeedbackItem[]> {
    return [];
  }
  async submitFeedback() {
    throw new SocialUnavailableError();
  }
  async getFeedbackImage(): Promise<FeedbackImage | null> {
    return null;
  }
  async voteFeedback() {
    throw new SocialUnavailableError();
  }
  async deleteFeedback() {
    throw new SocialUnavailableError();
  }
  async identifyEquipment(): Promise<ScanResult> {
    throw new Error('Sign in to scan gym equipment. Val needs an account to look at photos.');
  }
}

// ---------- Firebase ----------
//
// users/{uid}                     name, planned days, group ids (group ids are written only by Cloud Functions),
//                                 and what the person shares with each group (their own choice):
//                                 progressGroupIds, workoutGroupIds, healthGroupIds, logGroupIds
// users/{uid}/private/profile     onboarding answers (owner only)
// users/{uid}/private/scale       height and formula for a smart scale (owner only); see scale-profile.ts
// users/{uid}/coach/basics        birth year, experience, goals, sore spots (owner writes; groups they
//                                 share workouts with read), so a shared phone can suggest weights
// users/{uid}/plans/{id}          weekly plans, the newest in use (owner, and groups they share workouts with).
//                                 A newest one with no plan in it means the plan was deleted
// users/{uid}/sessions/{id}       workouts with every set and cardio entry (same)
// users/{uid}/activity/{id}       when each workout happened, no sets (groups they share progress with)
// groups/{gid}                    a group of training partners; members and invite code
// groups/{gid}/nudges/{id}        "time to train" nudges
// feedback/{id}                   bugs and ideas from anyone signed in; votes/{uid} under each;
//                                 attachments/image holds an optional screenshot (base64 JPEG)
// scanUsage/{uid}                 daily equipment-scan count, written only by Cloud Functions
// firestore.rules enforces who sees what.

type GroupDoc = { name: string; inviteCode: string; memberIds: string[] };
type UserDoc = {
  displayName?: string;
  plannedPerWeek?: number;
  groupIds?: string[];
  progressGroupIds?: string[];
  workoutGroupIds?: string[];
  healthGroupIds?: string[];
  logGroupIds?: string[];
};

/** Where each kind of sharing lives on users/{uid}. Matches firestore.rules and functions. */
export const SHARING_FIELDS: Record<SharingKey, keyof UserDoc> = {
  progress: 'progressGroupIds',
  workouts: 'workoutGroupIds',
  health: 'healthGroupIds',
  log: 'logGroupIds',
};

function sharingOf(u: UserDoc, groupId: string): Sharing {
  const has = (k: SharingKey) => ((u[SHARING_FIELDS[k]] as string[] | undefined) ?? []).includes(groupId);
  return { progress: has('progress'), workouts: has('workouts'), health: has('health'), log: has('log') };
}

/** How many of the latest workouts `listSessions` reads. */
export const MAX_SESSIONS = 200;
/** Newest nudges looked through in each group. */
const MAX_NUDGES = 50;

/** A readable error that keeps the callable's code (without the "functions/" prefix). */
function friendly(e: unknown): Error & { code?: string } {
  const err = e as { code?: string; message?: string };
  const code = err.code?.replace(/^functions\//, '');
  const out = (message: string) => Object.assign(new Error(message), { code });
  if (code === 'not-found') return out('No group found for that code.');
  if (code === 'permission-denied') return out('You don’t have access to that.');
  if (code === 'failed-precondition' || code === 'invalid-argument') return out(err.message ?? 'Check that and try again.');
  return e instanceof Error ? e : out('Something went wrong. Try again.');
}

export class FirestoreStore implements Store {
  readonly social = true;
  constructor(
    private fb: Backend,
    readonly userId: string,
  ) {}

  private get db() {
    return this.fb.db;
  }

  private async call<In, Out>(name: string, data: In): Promise<Out> {
    try {
      const res = await httpsCallable<In, Out>(this.fb.functions, name)(data);
      return res.data;
    } catch (e) {
      throw friendly(e);
    }
  }

  async getProfile(): Promise<Profile | null> {
    const [user, priv] = await Promise.all([
      getDoc(doc(this.db, 'users', this.userId)),
      getDoc(doc(this.db, 'users', this.userId, 'private', 'profile')),
    ]);
    if (!priv.exists()) return null;
    return {
      id: this.userId,
      displayName: (user.data() as UserDoc | undefined)?.displayName ?? '',
      answers: priv.data().answers as OnboardingAnswers,
    };
  }

  async saveProfile(displayName: string, answers: OnboardingAnswers) {
    const batch = writeBatch(this.db);
    batch.set(
      doc(this.db, 'users', this.userId),
      // How many workouts are planned goes with the plan (savePlan, deletePlan), so changing an answer never tells partners about workouts that aren't there.
      { displayName },
      { merge: true },
    );
    batch.set(doc(this.db, 'users', this.userId, 'private', 'profile'), { answers, updatedAt: serverTimestamp() });
    await batch.commit();
    changed('profile');
    // Written on its own so an older rules deploy without coach/ can't block onboarding.
    const coach = coachFrom(answers);
    if (coach) {
      await setDoc(doc(this.db, 'users', this.userId, 'coach', 'basics'), { ...coach, updatedAt: serverTimestamp() }).catch(
        () => undefined,
      );
    }
  }

  async getCoachProfile(userId = this.userId): Promise<CoachProfile | null> {
    if (userId === this.userId) {
      const priv = await getDoc(doc(this.db, 'users', this.userId, 'private', 'profile')).catch(() => null);
      return coachFrom((priv?.data()?.answers as OnboardingAnswers | undefined) ?? null);
    }
    try {
      const snap = await getDoc(doc(this.db, 'users', userId, 'coach', 'basics'));
      if (!snap.exists()) return null;
      const x = snap.data();
      return {
        birthYear: typeof x.birthYear === 'number' ? x.birthYear : null,
        experience: x.experience,
        goals: Array.isArray(x.goals) ? x.goals : [],
        limitations: Array.isArray(x.limitations) ? x.limitations : [],
      };
    } catch {
      // They don’t share workouts with you: suggest from their history alone.
      return null;
    }
  }

  async getPlan(userId = this.userId): Promise<WeeklyPlan | null> {
    const snap = await getDocs(
      query(collection(this.db, 'users', userId, 'plans'), orderBy('createdAt', 'desc'), limit(1)),
    );
    return (snap.docs[0]?.data().plan as WeeklyPlan | undefined) ?? null;
  }

  async savePlan(plan: WeeklyPlan) {
    const batch = writeBatch(this.db);
    batch.set(doc(collection(this.db, 'users', this.userId, 'plans')), {
      plan,
      weekStart: plan.weekStart,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(this.db, 'users', this.userId), { plannedPerWeek: plan.days.length }, { merge: true });
    await batch.commit();
  }

  async deletePlan() {
    // The plan in use is the newest one, and the rules let nobody take one out. So the newest becomes "none",
    // which every version of the app reads as having no plan.
    const batch = writeBatch(this.db);
    batch.set(doc(collection(this.db, 'users', this.userId, 'plans')), {
      plan: null,
      weekStart: mondayOf(new Date()),
      createdAt: serverTimestamp(),
    });
    batch.set(doc(this.db, 'users', this.userId), { plannedPerWeek: 0 }, { merge: true });
    await batch.commit();
  }

  async listSessions(userId = this.userId): Promise<WorkoutSession[]> {
    const snap = await getDocs(
      query(collection(this.db, 'users', userId, 'sessions'), orderBy('startedAt', 'desc'), limit(MAX_SESSIONS)),
    );
    return snap.docs.map((d) => this.toSession(d.id, userId, d.data()));
  }

  private toSession(id: string, userId: string, x: DocumentData): WorkoutSession {
    return {
      id,
      userId,
      loggedBy: x.loggedBy,
      planDayId: x.planDayId ?? null,
      title: x.title,
      startedAt: x.startedAt,
      finishedAt: x.finishedAt ?? null,
      sets: (x.sets ?? []) as LoggedSet[],
      cardio: (x.cardio ?? []) as CardioEntry[],
      ...(x.feel === 'good' || x.feel === 'ok' || x.feel === 'bad' ? { feel: x.feel } : {}),
      ...(x.short === true ? { short: true } : {}),
      ...(Array.isArray(x.added) ? { added: x.added.filter((n: unknown) => typeof n === 'string') } : {}),
      ...(x.extra === true ? { extra: true } : {}),
    };
  }

  async saveSession(s: WorkoutSession) {
    await this.writeSession(s, this.userId);
  }

  async updateSession(s: WorkoutSession) {
    // Editing your own workout keeps the original logger, so a workout a
    // group mate logged for you still shows who logged it.
    await this.writeSession(s, s.loggedBy || this.userId);
  }

  async deleteSession(sessionId: string) {
    const batch = writeBatch(this.db);
    batch.delete(doc(this.db, 'users', this.userId, 'sessions', sessionId));
    batch.delete(doc(this.db, 'users', this.userId, 'activity', sessionId));
    await batch.commit();
    changed('workouts');
  }

  async listAllSessions(): Promise<WorkoutSession[]> {
    const snap = await getDocs(query(collection(this.db, 'users', this.userId, 'sessions'), orderBy('startedAt', 'desc')));
    return snap.docs.map((d) => this.toSession(d.id, this.userId, d.data()));
  }

  async importSessions(sessions: WorkoutSession[]) {
    // Two writes per workout; a batch holds 500.
    for (let i = 0; i < sessions.length; i += 200) {
      const batch = writeBatch(this.db);
      for (const s of sessions.slice(i, i + 200)) this.addSessionWrites(batch, { ...s, userId: this.userId }, this.userId);
      await batch.commit();
      changed('workouts');
    }
  }

  private async writeSession(s: WorkoutSession, loggedBy: string) {
    // The workout and its shareable summary are written together.
    const batch = writeBatch(this.db);
    this.addSessionWrites(batch, s, loggedBy);
    await batch.commit();
    changed('workouts');
  }

  private addSessionWrites(batch: ReturnType<typeof writeBatch>, s: WorkoutSession, loggedBy: string) {
    const sets = s.sets.map((x) => ({
      exercise: x.exercise,
      setIndex: x.setIndex,
      weightLb: x.weightLb,
      reps: x.reps,
      effort: x.effort ?? null,
    }));
    batch.set(doc(this.db, 'users', s.userId, 'sessions', s.id), {
      loggedBy,
      planDayId: s.planDayId,
      title: s.title,
      startedAt: s.startedAt,
      finishedAt: s.finishedAt,
      sets,
      cardio: (s.cardio ?? []).map(cleanEntry),
      ...(s.feel ? { feel: s.feel } : {}),
      ...(s.short ? { short: true } : {}),
      ...(s.added?.length ? { added: s.added } : {}),
      ...(s.extra ? { extra: true } : {}),
    });
    batch.set(doc(this.db, 'users', s.userId, 'activity', s.id), {
      loggedBy,
      startedAt: s.startedAt,
      finishedAt: s.finishedAt,
      // So partners' count of the plan's workouts leaves it out, the way your own does.
      ...(s.extra ? { extra: true } : {}),
    });
  }

  private async member(userId: string, groupId: string): Promise<GroupMember> {
    const weekStart = new Date(`${mondayOf(new Date())}T00:00:00`).toISOString();
    const me = userId === this.userId;
    const user = await getDoc(doc(this.db, 'users', userId));
    const u = (user.data() ?? {}) as UserDoc;
    const sharing = me ? { progress: true, workouts: true, health: true, log: true } : sharingOf(u, groupId);
    // Progress is readable if they share it with any group you're both in, so
    // only ask when they share it with this one.
    const recent =
      sharing.progress || sharing.workouts
        ? await getDocs(
            query(collection(this.db, 'users', userId, 'activity'), orderBy('startedAt', 'desc'), limit(20)),
          ).catch(() => null)
        : null;
    const done = (recent?.docs ?? []).map((d) => d.data()).filter((a) => a.finishedAt);
    const today = new Date().toDateString();
    const doneToday = done.filter((a) => new Date(a.startedAt).toDateString() === today);
    return {
      userId,
      displayName: u.displayName || 'Member',
      workoutsThisWeek: done.filter((a) => a.startedAt >= weekStart && a.extra !== true).length,
      plannedThisWeek: u.plannedPerWeek ?? 0,
      lastWorkoutAt: done[0]?.startedAt ?? null,
      todayStatus: !recent
        ? 'Keeps progress private'
        : doneToday.some((a) => a.extra !== true)
          ? 'Trained today'
          : doneToday.length
            ? 'Active today'
            : 'Not logged today',
      sharing,
      canLogFor: me || sharing.log,
    };
  }

  private async load(id: string, g: GroupDoc): Promise<Group> {
    const [members, mine] = await Promise.all([
      Promise.all(g.memberIds.map((m) => this.member(m, id))),
      getDoc(doc(this.db, 'users', this.userId)),
    ]);
    return {
      id,
      name: g.name,
      inviteCode: g.inviteCode,
      members,
      mySharing: sharingOf((mine.data() ?? {}) as UserDoc, id),
    };
  }

  private upgraded: Promise<void> | null = null;
  /** Moves any crews and families from before they merged into groups (see functions). Once per launch. */
  private upgradeGroupsOnce(): Promise<void> {
    this.upgraded ??= this.call<Record<string, never>, { moved: number }>('upgradeGroups', {}).then(
      () => undefined,
      () => {
        // Not deployed yet, or offline: try again next time.
        this.upgraded = null;
      },
    );
    return this.upgraded;
  }

  async listGroups(): Promise<Group[]> {
    await this.upgradeGroupsOnce();
    const snap = await getDocs(
      query(collection(this.db, 'groups'), where('memberIds', 'array-contains', this.userId)),
    );
    return Promise.all(snap.docs.map((d) => this.load(d.id, d.data() as GroupDoc)));
  }

  private async byId(id: string): Promise<Group> {
    const snap = await getDoc(doc(this.db, 'groups', id));
    if (!snap.exists()) throw new Error('That group could not be loaded.');
    return this.load(id, snap.data() as GroupDoc);
  }

  async createGroup(name: string, sharing: Sharing): Promise<Group> {
    const { groupId } = await this.call<{ name: string; share: Sharing }, { groupId: string }>('createGroup', {
      name,
      share: sharing,
    });
    return this.byId(groupId);
  }

  async joinGroup(code: string, sharing: Sharing): Promise<Group> {
    const { groupId } = await this.call<{ code: string; share: Sharing }, { groupId: string }>('joinGroup', {
      code: code.trim().toUpperCase(),
      share: sharing,
    });
    return this.byId(groupId);
  }

  async leaveGroup(groupId: string) {
    await this.call<{ groupId: string }, { ok: boolean }>('leaveGroup', { groupId });
  }

  watchGroup(groupId: string, onMembers: (userIds: string[]) => void, onLost: () => void) {
    return onSnapshot(doc(this.db, 'groups', groupId), (snap) => onMembers((snap.data() as GroupDoc | undefined)?.memberIds ?? []), onLost);
  }

  async nudge(groupId: string, toUserId: string) {
    await addDoc(collection(this.db, 'groups', groupId, 'nudges'), {
      from: this.userId,
      to: toUserId,
      createdAt: serverTimestamp(),
    });
  }

  async listNudges(now = new Date()): Promise<Nudge[]> {
    const groups = await getDocs(query(collection(this.db, 'groups'), where('memberIds', 'array-contains', this.userId)));
    // Asked by time alone and picked out here, because asking for "to me, newest first" would need an index of its own.
    // One group that can't be read doesn't hide the nudges from the others.
    const found = await Promise.all(
      groups.docs.map(async (g) => {
        const memberIds = (g.data() as GroupDoc).memberIds ?? [];
        const snap = await getDocs(
          query(
            collection(this.db, 'groups', g.id, 'nudges'),
            where('createdAt', '>=', Timestamp.fromDate(nudgesSince(now))),
            orderBy('createdAt', 'desc'),
            limit(MAX_NUDGES),
          ),
        ).catch(() => null);
        return (snap?.docs ?? []).flatMap((d) => {
          const x = d.data();
          // Someone who has left the group is no longer heard from.
          if (typeof x.from !== 'string' || typeof x.to !== 'string' || !(x.createdAt instanceof Timestamp) || !memberIds.includes(x.from)) return [];
          return [{ id: d.id, groupId: g.id, from: x.from, to: x.to, at: x.createdAt.toDate().toISOString() }];
        });
      }),
    );
    return Promise.all(
      newestPerSender(found.flat(), this.userId, now).map(async ({ id, groupId, from, at }) => {
        const user = await getDoc(doc(this.db, 'users', from)).catch(() => null);
        return { id, groupId, from, at, name: (user?.data() as UserDoc | undefined)?.displayName || 'Your partner' };
      }),
    );
  }

  async setSharing(groupId: string, key: SharingKey, on: boolean) {
    // The rules only accept groups the person is in, so this can't reach a stranger's group.
    await updateDoc(doc(this.db, 'users', this.userId), {
      [SHARING_FIELDS[key]]: on ? arrayUnion(groupId) : arrayRemove(groupId),
    });
  }

  async listFeedback(): Promise<FeedbackItem[]> {
    const [items, votes] = await Promise.all([
      getDocs(query(collection(this.db, 'feedback'), orderBy('createdAt', 'desc'), limit(200))),
      getDocs(query(collectionGroup(this.db, 'votes'), where('uid', '==', this.userId))),
    ]);
    const mine = new Map(votes.docs.map((v) => [v.ref.parent.parent?.id, v.data().value as Vote]));
    return items.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        kind: x.kind,
        title: x.title,
        body: x.body ?? '',
        authorName: x.authorName || 'Someone',
        createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate().toISOString() : null,
        up: x.up ?? 0,
        down: x.down ?? 0,
        myVote: mine.get(d.id) ?? 0,
        mine: x.authorId === this.userId,
        hasImage: x.hasImage === true,
      };
    });
  }

  async submitFeedback(kind: FeedbackKind, title: string, body: string, image?: FeedbackImage | null) {
    const me = await getDoc(doc(this.db, 'users', this.userId));
    const ref = doc(collection(this.db, 'feedback'));
    // One batch, so an item never says it has an image that failed to save.
    const batch = writeBatch(this.db);
    batch.set(ref, {
      kind,
      title: title.trim().slice(0, 120),
      body: body.trim().slice(0, 2000),
      authorId: this.userId,
      authorName: ((me.data() as UserDoc | undefined)?.displayName ?? '').slice(0, 60),
      platform: Platform.OS,
      appVersion: Constants.expoConfig?.version ?? 'unknown',
      status: 'open',
      up: 0,
      down: 0,
      hasImage: !!image,
      createdAt: serverTimestamp(),
    });
    if (image) {
      batch.set(doc(this.db, 'feedback', ref.id, 'attachments', 'image'), {
        authorId: this.userId,
        contentType: 'image/jpeg',
        data: image.base64,
        width: Math.round(image.width),
        height: Math.round(image.height),
      });
    }
    await batch.commit();
  }

  async getFeedbackImage(id: string): Promise<FeedbackImage | null> {
    const snap = await getDoc(doc(this.db, 'feedback', id, 'attachments', 'image'));
    const x = snap.data();
    if (!x || typeof x.data !== 'string') return null;
    return { base64: x.data, width: x.width ?? 1, height: x.height ?? 1 };
  }

  async voteFeedback(id: string, vote: Vote) {
    // A Cloud Function keeps the up and down totals in step with these.
    const ref = doc(this.db, 'feedback', id, 'votes', this.userId);
    if (vote === 0) await deleteDoc(ref);
    else await setDoc(ref, { uid: this.userId, value: vote });
  }

  async deleteFeedback(id: string) {
    // Firestore keeps subcollections when a document is deleted, so remove the image first.
    await deleteDoc(doc(this.db, 'feedback', id, 'attachments', 'image'));
    await deleteDoc(doc(this.db, 'feedback', id));
  }

  async identifyEquipment(imageBase64: string): Promise<ScanResult> {
    try {
      const call = httpsCallable<{ imageBase64: string; mediaType: string }, ScanResult>(
        this.fb.functions,
        'identifyEquipment',
        { timeout: 90_000 },
      );
      const { data } = await call({ imageBase64, mediaType: 'image/jpeg' });
      return { message: data?.message ?? '', items: Array.isArray(data?.items) ? data.items : [] };
    } catch (e) {
      throw friendly(e);
    }
  }
}
