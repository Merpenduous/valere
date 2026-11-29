export type Goal = 'strength' | 'muscle' | 'fat_loss' | 'health' | 'event';
export type Experience = 'new' | 'tried' | 'returning';
export type Equipment = 'gym' | 'dumbbells' | 'bodyweight';
export type Limitation = 'knees' | 'back' | 'shoulders';
export type Effort = 'easy' | 'right' | 'hard';

export type OnboardingAnswers = {
  goals: Goal[];
  goalNote?: string;
  experience: Experience;
  /** Used to pace weight increases and starting loads. Older profiles may not have it. */
  birthYear?: number | null;
  daysPerWeek: 2 | 3 | 4 | 5;
  /** Days the person chose to train, 0 = Monday ... 6 = Sunday. Older profiles may not have it. */
  trainingDays?: number[];
  minutes: 30 | 45 | 60;
  equipment: Equipment;
  limitations: Limitation[];
  /** Machines and gear the person scanned with the camera. Val plans around them. */
  scannedEquipment?: ScannedEquipment[];
};

/** Movement pattern an exercise trains. Matches the slots the plan builder fills. */
export type MovementSlot = 'squat' | 'push' | 'pull' | 'hinge' | 'single_leg' | 'core' | 'press' | 'other';

export type EquipmentKind = 'machine' | 'cable' | 'free_weight' | 'bench_rack' | 'cardio' | 'other';

/** An exercise Val suggested for a scanned machine. */
export type ScannedExercise = {
  name: string;
  slot: MovementSlot;
  reps: number;
  timed?: boolean;
  startWeightLb: number | null;
  cue: string;
  /** Body areas this move commonly aggravates, so it is skipped for people who listed them. */
  hardOn: Limitation[];
};

export type ScannedEquipment = {
  id: string;
  name: string;
  kind: EquipmentKind;
  exercises: ScannedExercise[];
  scannedAt: string;
};

/** What Val saw in one photo. */
export type ScanResult = {
  /** One or two plain sentences for the person, e.g. what it is or why nothing was found. */
  message: string;
  items: Omit<ScannedEquipment, 'id' | 'scannedAt'>[];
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

export type CardioMachine = 'treadmill' | 'bike' | 'elliptical' | 'rower' | 'stairs' | 'outdoor' | 'other';

/** Cardio Val put on a plan day, e.g. a 12 minute incline walk after the lifts. */
export type PlanCardio = {
  machine: CardioMachine;
  /** What to do, e.g. "Incline walk". */
  name: string;
  minutes: number;
  /** Treadmill or elliptical incline to start at, in percent. */
  inclinePct?: number | null;
  /** One plain tip on pace or effort. */
  cue: string;
};

export type PlanDay = {
  id: string;
  /** 0 = Monday ... 6 = Sunday */
  dayOfWeek: number;
  title: string;
  /** Strength moves. Empty on a cardio-only day. */
  exercises: PlanExercise[];
  /** Cardio after the strength moves, or the whole day when there are none. Older plans don't have it. */
  cardio?: PlanCardio[];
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

/**
 * One stretch on a cardio machine. Only the numbers that fit the machine are
 * set: a treadmill has incline and distance, a rower has stroke rate, and so on.
 */
export type CardioEntry = {
  machine: CardioMachine;
  durationSec: number;
  /** Miles, or meters on a rower. */
  distance?: number | null;
  inclinePct?: number | null;
  speedMph?: number | null;
  /** Resistance or level on the machine's console. */
  level?: number | null;
  avgHeartRate?: number | null;
  maxHeartRate?: number | null;
  calories?: number | null;
  floors?: number | null;
  strokeRate?: number | null;
  cadenceRpm?: number | null;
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
  /** Cardio done in this workout. Older workouts don't have it. */
  cardio?: CardioEntry[];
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
  /** A screenshot or photo is stored at feedback/{id}/attachments/image. */
  hasImage: boolean;
}

/** A JPEG attached to a feedback item, as base64 (no data: prefix). */
export interface FeedbackImage {
  base64: string;
  width: number;
  height: number;
}
