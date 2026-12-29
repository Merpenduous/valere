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
  /** Days the person blacked out (long-press on the Plans tab). New plans leave them out. */
  blackoutDays?: number[];
  minutes: 30 | 45 | 60;
  equipment: Equipment;
  limitations: Limitation[];
  /** Machines and gear the person scanned with the camera. Val plans around them. */
  scannedEquipment?: ScannedEquipment[];
  /** Set when the person is following a running program. Older profiles don't have it. */
  runner?: RunnerProfile | null;
};

// ---------- Running ----------

/** What the runner is training for. `first_5k` is the run/walk program for people new to running. */
export type RunGoal = 'first_5k' | '5k' | '10k' | 'half';
/** The longest the person can run without stopping today. */
export type RunAbility = 'none' | 'run_5min' | 'run_15min' | 'run_30min' | 'run_60min';
export type RunKind = 'run_walk' | 'easy' | 'long' | 'tempo' | 'intervals' | 'race';
export type RunStepKind = 'warmup' | 'run' | 'walk' | 'tempo' | 'hard' | 'recover' | 'cooldown';

export type RunnerProfile = {
  goal: RunGoal;
  ability: RunAbility;
  runsPerWeek: 3 | 4;
  /** Days the person likes to run, 0 = Monday ... 6 = Sunday. */
  runDays?: number[];
  /** Day for the long run, 0 = Monday ... 6 = Sunday. */
  longRunDay?: number;
  /** Race day as YYYY-MM-DD, when there is one. */
  raceDate?: string | null;
  surface: 'outdoor' | 'treadmill';
  /** Monday of the week the program started, as YYYY-MM-DD. */
  startedOn: string;
  /** Where the runner is in the program, counted in weeks from 0. */
  step: number;
  /** Monday of the week `step` applies to, as YYYY-MM-DD. */
  stepWeek: string;
  /** This week repeats the step about 10% lighter, with no tempo or interval run, after a week that felt hard. */
  lighter?: boolean;
  /**
   * Two weeks on each step instead of one. Fixed when the program starts or
   * restarts: `step` counts weeks at this pace, so a birthday or a changed
   * limitation part-way through never moves the runner.
   */
  slow?: boolean;
  /** Which harder sessions the program may use: all, tempo only, or none. Fixed with `slow`. */
  quality?: 'all' | 'tempo' | 'none';
  /** Monday of the week a run/walk rung was last skipped. The next skip needs two all-easy weeks after it. */
  skippedOn?: string;
  /** Time away from running: the step and the running minutes of the last week run, and the idle weeks already allowed for. */
  off?: { from: number; weeks: number; minutes?: number };
  /** This week has no tempo or interval run: the first week back after time off. */
  easyWeek?: boolean;
  /** The run/walk rung (0 = first) the program starts from after a long break put the runner back on the ladder. */
  entryRung?: number;
  /** Race day is behind the runner. Running stays easy and steady, never past this step. */
  peakStep?: number;
  /** This is the week after a race that had no date: short and easy. */
  afterRace?: boolean;
  /** The weekday (0 = Monday) of last week's last hard run, so this week does not put a hard run the day after it. */
  prevHardDay?: number | null;
  /**
   * The last week the runner actually ran, written down when that week is
   * left behind: its Monday, its step, and the running minutes and long-run
   * minutes the plan had for it. Time off is always measured from here.
   */
  ran?: { week: string; step: number; minutes: number; long: number };
  /** This week's long run is no longer than this many minutes: about 10 more than the longest run done in the last three weeks. */
  longCapMin?: number;
  /** This week no easy run is longer than this many minutes. Set when the runs a week change, so no single run grows that week. */
  easyCapMin?: number;
  /**
   * The longest run really done in the three weeks before this one, in
   * minutes of running, from the log. Written each time the program moves on
   * (left off when nothing was logged). Race day is held to it.
   */
  recentLongMin?: number;
  /** Race day is behind the runner and the plan had not finished building, so it carries on building with no race at the end. */
  building?: boolean;
};

/** One stretch of a run, repeated `reps` times: "run 2 min, walk 2 min" x 6. */
export type RunBlock = { reps: number; steps: { kind: RunStepKind; seconds: number }[] };

/** One planned run. `week` of `of` is where it sits in the program. */
export type PlanRun = {
  kind: RunKind;
  blocks: RunBlock[];
  /** Miles, when the run is a set distance (race day). */
  distanceMi?: number | null;
  week: number;
  of: number;
};

/** What a logged run adds to a cardio entry. */
export type RunDetail = {
  kind: RunKind | 'free';
  source: 'manual' | 'timer' | 'gps';
  effort?: Effort | null;
  /** Up to 500 characters. */
  notes?: string;
  plannedMinutes?: number;
  /** Minutes of running in the planned run: no walk breaks, and not the walk at each end. Saved with the run so a week's running can be added up later. */
  plannedRunMinutes?: number;
  stepsDone?: number;
  stepsTotal?: number;
  /** Seconds spent moving, when the phone tracked it. */
  movingSec?: number;
  /** Time for each mile, up to 30. */
  splits?: { mi: number; sec: number }[];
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
  /** Starting weight in pounds, or null for bodyweight moves. 0 when it takes a weight and nobody has said which yet. */
  startWeightLb: number | null;
  cue: string;
  /** The person put it in the workout themselves. */
  own?: boolean;
};

export type CardioMachine = 'treadmill' | 'bike' | 'elliptical' | 'rower' | 'stairs' | 'outdoor' | 'other';

/** Cardio in a workout on the plan, e.g. a 12 minute incline walk after the lifts. */
export type PlanCardio = {
  machine: CardioMachine;
  /** What to do, e.g. "Incline walk". */
  name: string;
  /** How long to go for. 0 when the goal is only a distance. */
  minutes: number;
  /** How far to go, in the machine's own unit (miles, or meters on a rower), when there is a distance to reach. */
  distance?: number | null;
  /** Treadmill or elliptical incline to start at, in percent. */
  inclinePct?: number | null;
  /** One plain tip on pace or effort. */
  cue: string;
  /** The planned run, when this cardio is a run from the running program. */
  run?: PlanRun | null;
  /** Done before the lifts instead of after them. */
  first?: boolean;
  /** The person put it there or changed it themselves, so the running program leaves it on the plan. */
  own?: boolean;
};

export type PlanDay = {
  id: string;
  /** 0 = Monday ... 6 = Sunday */
  dayOfWeek: number;
  title: string;
  /** Strength moves. Empty on a cardio-only day. */
  exercises: PlanExercise[];
  /** The workout's cardio, or the whole day when there are no strength moves. Older plans don't have it. */
  cardio?: PlanCardio[];
};

export type WeeklyPlan = {
  weekStart: string; // ISO date (Monday)
  /** When this set of workouts was first put on the calendar (ISO time), so a day before it is never called missed. Older plans don't have it. */
  startedOn?: string;
  rationale: string;
  days: PlanDay[];
  source: 'ai' | 'rules';
  /** The person put the plan in themselves. Its workouts are theirs, with or without changes Val suggested. */
  own?: boolean;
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
  /** What it was, for cardio the person named themselves ("Jump rope"). Always with the machine `other`. */
  name?: string;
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
  /** Set when this entry is a run. */
  run?: RunDetail | null;
  /** What was known about the run, for one that was logged as a run and changed to something else. Nothing counts it; it is there in case it is changed back. */
  wasRun?: RunDetail;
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
  /** How the workout felt while doing it, asked now and then on the finish screen. Left out when it was not asked or answered. */
  feel?: WorkoutFeel | null;
  /** The short version of the day was done. It counts the same as the full one. */
  short?: boolean;
  /** Names of moves the person put in for that day, on top of the plan's. */
  added?: string[];
  /** Logged on the spot, outside any workout: a family walk, a few push-ups. It is in the history and on Progress, and is never one of the plan's workouts. */
  extra?: boolean;
};

export type WorkoutFeel = 'good' | 'ok' | 'bad';

export type Profile = {
  id: string;
  displayName: string;
  answers: OnboardingAnswers | null;
};

/**
 * What someone shares with one group. Each is their own choice, per group.
 * progress: when they trained (no sets). On when you join; can be turned off.
 * workouts: plans, every set, and coaching basics. Off unless they consent.
 * health: sleep and body measurements. Off unless they consent.
 * log: group mates may add workouts to their history on a shared phone.
 */
export type Sharing = { progress: boolean; workouts: boolean; health: boolean; log: boolean };
export type SharingKey = keyof Sharing;

export const NO_SHARING: Sharing = { progress: false, workouts: false, health: false, log: false };
/** What joining or starting a group shares unless you change it. */
export const DEFAULT_SHARING: Sharing = { ...NO_SHARING, progress: true };

export type GroupMember = {
  userId: string;
  displayName: string;
  workoutsThisWeek: number;
  plannedThisWeek: number;
  lastWorkoutAt: string | null;
  todayStatus: string;
  /** What this member shares with this group. Always all true for you. */
  sharing: Sharing;
  /** You may log sets for them on a shared phone: it's you, or they turned on logging for this group. */
  canLogFor: boolean;
};

export type Group = {
  id: string;
  name: string;
  inviteCode: string;
  members: GroupMember[];
  /** What you share with this group. */
  mySharing: Sharing;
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
