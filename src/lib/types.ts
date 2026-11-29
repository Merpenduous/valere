export type Goal = 'strength' | 'muscle' | 'fat_loss' | 'health' | 'event';
export type Experience = 'new' | 'tried' | 'returning';
export type Equipment = 'gym' | 'dumbbells' | 'bodyweight';
export type Limitation = 'knees' | 'back' | 'shoulders';
export type Effort = 'easy' | 'right' | 'hard';

export type OnboardingAnswers = {
  goals: Goal[];
  goalNote?: string;
  experience: Experience;
  daysPerWeek: 2 | 3 | 4 | 5;
  /** Days the person chose to train, 0 = Monday ... 6 = Sunday. Older profiles may not have it. */
  trainingDays?: number[];
  minutes: 30 | 45 | 60;
  equipment: Equipment;
  limitations: Limitation[];
};

export type PlanExercise = {
  name: string;
  sets: number;
  /** Target reps per set. For timed holds this is seconds. */
  reps: number;
  timed?: boolean;
  /** Starting weight in pounds, or null for bodyweight moves. */
  startWeightLb: number | null;
  cue: string;
};

export type PlanDay = {
  id: string;
  /** 0 = Monday ... 6 = Sunday */
  dayOfWeek: number;
  title: string;
  exercises: PlanExercise[];
};

export type WeeklyPlan = {
  weekStart: string; // ISO date (Monday)
  rationale: string;
  days: PlanDay[];
  source: 'ai' | 'rules';
};

export type LoggedSet = {
  exercise: string;
  setIndex: number;
  weightLb: number | null;
  reps: number;
  effort?: Effort | null;
};

export type WorkoutSession = {
  id: string;
  userId: string;
  loggedBy: string;
  planDayId: string | null;
  title: string;
  startedAt: string;
  finishedAt: string | null;
  sets: LoggedSet[];
};

export type Profile = {
  id: string;
  displayName: string;
  answers: OnboardingAnswers | null;
};

export type GroupKind = 'crew' | 'family';

export type GroupMember = {
  userId: string;
  displayName: string;
  workoutsThisWeek: number;
  plannedThisWeek: number;
  lastWorkoutAt: string | null;
  todayStatus: string;
  /** You may log sets for them on a shared phone: family, or a crew mate who turned it on. */
  canLogFor: boolean;
};

export type Group = {
  id: string;
  kind: GroupKind;
  name: string;
  inviteCode: string;
  members: GroupMember[];
  /** Crew only: you let this crew's members log workouts for you. Always true in a family. */
  letsMembersLogForMe: boolean;
};

export type FeedbackKind = 'bug' | 'idea' | 'other';
export type Vote = -1 | 0 | 1;

export interface FeedbackItem {
  id: string;
  kind: FeedbackKind;
  title: string;
  body: string;
  authorName: string;
  createdAt: string | null;
  up: number;
  down: number;
  /** The signed-in person's vote on this item. */
  myVote: Vote;
  mine: boolean;
}
