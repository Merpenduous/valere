import './local-storage';

import type { SupabaseClient } from '@supabase/supabase-js';

import type {
  Group,
  GroupKind,
  GroupMember,
  LoggedSet,
  OnboardingAnswers,
  Profile,
  WeeklyPlan,
  WorkoutSession,
} from './types';

/** Everything the screens need from storage, so screens don't care whether data is local or in Supabase. */
export interface Store {
  readonly userId: string;
  readonly social: boolean;
  getProfile(): Promise<Profile | null>;
  saveProfile(displayName: string, answers: OnboardingAnswers): Promise<void>;
  getPlan(userId?: string): Promise<WeeklyPlan | null>;
  savePlan(plan: WeeklyPlan): Promise<void>;
  listSessions(userId?: string): Promise<WorkoutSession[]>;
  /** Saves a finished workout. `session.userId` may be a family member when logging for them. */
  saveSession(session: WorkoutSession): Promise<void>;
  listGroups(): Promise<Group[]>;
  createGroup(kind: GroupKind, name: string): Promise<Group>;
  joinGroup(code: string, consentToShare: boolean): Promise<Group>;
  leaveGroup(groupId: string): Promise<void>;
  nudge(groupId: string, toUserId: string): Promise<void>;
}

export class SocialUnavailableError extends Error {
  constructor() {
    super('Sign in to train with a crew or family.');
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

export class LocalStore implements Store {
  readonly userId = 'local';
  readonly social = false;

  async getProfile() {
    return read<Profile | null>(LS.profile, null);
  }
  async saveProfile(displayName: string, answers: OnboardingAnswers) {
    localStorage.setItem(LS.profile, JSON.stringify({ id: this.userId, displayName, answers }));
  }
  async getPlan() {
    return read<WeeklyPlan | null>(LS.plan, null);
  }
  async savePlan(plan: WeeklyPlan) {
    localStorage.setItem(LS.plan, JSON.stringify(plan));
  }
  async listSessions() {
    return read<WorkoutSession[]>(LS.sessions, []);
  }
  async saveSession(session: WorkoutSession) {
    const all = await this.listSessions();
    localStorage.setItem(LS.sessions, JSON.stringify([...all.filter((s) => s.id !== session.id), session]));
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
  async nudge() {
    throw new SocialUnavailableError();
  }
}

// ---------- Supabase ----------

type SessionRow = {
  id: string;
  user_id: string;
  logged_by: string;
  plan_day_id: string | null;
  title: string;
  started_at: string;
  finished_at: string | null;
  workout_sets: {
    exercise: string;
    set_index: number;
    weight_lb: number | null;
    reps: number;
    effort: LoggedSet['effort'];
  }[];
};

type OverviewRow = {
  user_id: string;
  display_name: string;
  workouts_this_week: number;
  planned_this_week: number;
  last_workout_at: string | null;
  today_status: string;
};

function must<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export class SupabaseStore implements Store {
  readonly social = true;
  constructor(
    private db: SupabaseClient,
    readonly userId: string,
  ) {}

  async getProfile(): Promise<Profile | null> {
    const row = must(
      await this.db.from('profiles').select('id, display_name, answers').eq('id', this.userId).maybeSingle(),
    );
    return row ? { id: row.id, displayName: row.display_name ?? '', answers: row.answers } : null;
  }

  async saveProfile(displayName: string, answers: OnboardingAnswers) {
    must(await this.db.from('profiles').upsert({ id: this.userId, display_name: displayName, answers }));
  }

  async getPlan(userId = this.userId): Promise<WeeklyPlan | null> {
    const row = must(
      await this.db
        .from('plans')
        .select('plan')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    );
    return (row?.plan as WeeklyPlan | undefined) ?? null;
  }

  async savePlan(plan: WeeklyPlan) {
    must(await this.db.from('plans').insert({ user_id: this.userId, week_start: plan.weekStart, plan }));
  }

  async listSessions(userId = this.userId): Promise<WorkoutSession[]> {
    const rows = must(
      await this.db
        .from('workout_sessions')
        .select('id, user_id, logged_by, plan_day_id, title, started_at, finished_at, workout_sets(exercise, set_index, weight_lb, reps, effort)')
        .eq('user_id', userId)
        .order('started_at', { ascending: false })
        .limit(200),
    ) as SessionRow[];
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      loggedBy: r.logged_by,
      planDayId: r.plan_day_id,
      title: r.title,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      sets: (r.workout_sets ?? []).map((s) => ({
        exercise: s.exercise,
        setIndex: s.set_index,
        weightLb: s.weight_lb,
        reps: s.reps,
        effort: s.effort,
      })),
    }));
  }

  async saveSession(s: WorkoutSession) {
    // One RPC so the session and its sets are written together.
    must(
      await this.db.rpc('save_workout', {
        p_session: {
          id: s.id,
          user_id: s.userId,
          plan_day_id: s.planDayId,
          title: s.title,
          started_at: s.startedAt,
          finished_at: s.finishedAt,
        },
        p_sets: s.sets.map((x) => ({
          exercise: x.exercise,
          set_index: x.setIndex,
          weight_lb: x.weightLb,
          reps: x.reps,
          effort: x.effort ?? null,
        })),
      }),
    );
  }

  private async overview(groupId: string): Promise<GroupMember[]> {
    const rows = must(await this.db.rpc('group_overview', { p_group: groupId })) as OverviewRow[];
    return rows.map((r) => ({
      userId: r.user_id,
      displayName: r.display_name,
      workoutsThisWeek: r.workouts_this_week,
      plannedThisWeek: r.planned_this_week,
      lastWorkoutAt: r.last_workout_at,
      todayStatus: r.today_status,
    }));
  }

  async listGroups(): Promise<Group[]> {
    const rows = must(
      await this.db
        .from('group_members')
        .select('groups(id, kind, name, invite_code)')
        .eq('user_id', this.userId),
    ) as unknown as { groups: { id: string; kind: GroupKind; name: string; invite_code: string } }[];
    return Promise.all(
      rows.map(async ({ groups: g }) => ({
        id: g.id,
        kind: g.kind,
        name: g.name,
        inviteCode: g.invite_code,
        members: await this.overview(g.id),
      })),
    );
  }

  async createGroup(kind: GroupKind, name: string): Promise<Group> {
    const id = must(await this.db.rpc('create_group', { p_kind: kind, p_name: name })) as string;
    const groups = await this.listGroups();
    const g = groups.find((x) => x.id === id);
    if (!g) throw new Error('Group was created but could not be loaded.');
    return g;
  }

  async joinGroup(code: string, consentToShare: boolean): Promise<Group> {
    const id = must(
      await this.db.rpc('join_group', { p_code: code.trim().toUpperCase(), p_consent: consentToShare }),
    ) as string;
    const g = (await this.listGroups()).find((x) => x.id === id);
    if (!g) throw new Error('Joined, but the group could not be loaded.');
    return g;
  }

  async leaveGroup(groupId: string) {
    must(await this.db.from('group_members').delete().eq('group_id', groupId).eq('user_id', this.userId));
  }

  async nudge(groupId: string, toUserId: string) {
    must(await this.db.from('nudges').insert({ group_id: groupId, from_user: this.userId, to_user: toUserId }));
  }
}
