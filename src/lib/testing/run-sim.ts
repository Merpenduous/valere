// An end-to-end simulator and checker for the running program. It is test
// support, not app code: nothing in the app imports it.
//
// It lives a whole program a week at a time through the app's real paths
// (saveRunner, ensureRunWeek, saveRun, the Plan-tab edits, stopRunner), with
// runs missed, cut short, typed in by hand and done on other days, the app
// opened late in the week, and the plan edited part-way through. After every
// placing it checks what a runner would be handed against the rules the
// program promises, and reports each break through `V(class, detail)`.
//
// What "done" means is decided HERE, from what the simulator itself logged
// (a run counts when it lasted at least 60% of the planned run between the
// walks at each end), never by asking the app. That keeps the checker the
// same whatever version of the app it is pointed at: the functions under
// test are passed in as `L`, and `adapt` is the only version-specific code.
//
// Classes whose name starts with "INFO" are counted for the record and are
// not failures. Classes starting with "REF" are two checks exactly as the
// second review's simulator had them, kept so old and new numbers can be
// compared; each is replaced here by a sharper check (see A3 and A6). The weekly-minutes rule (A3) is: the training minutes on the
// plan (race day left out) are no more than 110% (+1 minute for rounding) of
// the most running the simulator REALLY DID in any one of the last four
// weeks, or of the program's first week when that is more. The program's
// first week has nothing to compare with, the run/walk ladder has its own
// steps (INFO), and a week whose runs are all at the 10-minute minimum
// cannot be made smaller (INFO).

export type SimOptions = {
  goal: string;
  ability: string;
  rpw: 3 | 4;
  /** Weeks from the start to race week, or null for no race date. */
  raceWeeks: number | null;
  /** Race day as a weekday, 0 = Monday. */
  raceDow: number;
  mod: 'normal' | 'age14' | 'age60' | 'knees' | 'age60knees' | 'bday55' | 'age54b';
  /**
   * perfect, alleasy, struggling, random: the four histories of the review's sweep.
   * lateopen: first opens the app on `openDow` (default Friday) every week and does every run offered.
   * midedit: opens on Monday, does every run, and edits the week on `eventDow` (default Tuesday) most weeks.
   * missone: does every run but one easy run each week.
   */
  pattern: 'perfect' | 'alleasy' | 'struggling' | 'random' | 'lateopen' | 'midedit' | 'missone';
  seed: number;
  weeks?: number;
  /** The Monday the program starts, YYYY-MM-DD. */
  start?: string;
  trace?: ((line: string) => void) | null;
  /** Called at the end of every week with what is saved then (profile, answers, runner, plan, sessions) and that Sunday evening. */
  eachWeek?: (saved: any, now: Date) => void | Promise<void>;
  [more: string]: any;
};

/** Called for every broken rule (and every INFO count): the class, one line of detail, and the program it was in. */
export type Report = (key: string, detail: string, opts: SimOptions) => void;

export function rng(seed: any) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const iso = (d: any) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function parse(isoDay: any) { const [y, m, d] = isoDay.split('-').map(Number); return new Date(y, m - 1, d); }
export function dayAt(mondayIso: any, dow: any, hh: any = 12, mm: any = 0) { const d = parse(mondayIso); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + dow, hh, mm, 0); }
export function addWeeks(mondayIso: any, n: any) { return iso(dayAt(mondayIso, 7 * n, 12)); }
const clone = (x: any) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

export function memStore(L: any) {
  const s: any = { profile: null, plan: null, sessions: [], fail: null, writes: { profile: 0, plan: 0 } };
  const st: any = {
    userId: 'local', social: false, _s: s,
    async getProfile() { return clone(s.profile); },
    async saveProfile(displayName: any, answers: any) {
      if (s.fail === 'saveProfile') { s.fail = null; throw new Error('injected saveProfile failure'); }
      s.writes.profile++; s.profile = clone({ id: 'local', displayName, answers });
    },
    async getPlan() { return clone(s.plan); },
    async savePlan(plan: any) {
      if (s.fail === 'savePlan') { s.fail = null; throw new Error('injected savePlan failure'); }
      s.writes.plan++; s.plan = clone(plan);
    },
    async listSessions() { return clone(s.sessions); },
    async saveSession(session: any) {
      const c = session.cardio ? { ...session, cardio: session.cardio.map(L.cleanEntry) } : session;
      s.sessions = [...s.sessions.filter((x: any) => x.id !== session.id), clone(c)];
    },
    async updateSession(session: any) { await st.saveSession(session); },
  };
  return st;
}

/**
 * The thinnest possible adapter between the checker and a branch.
 *  - gen 0 (runner/8): replaceRuns/runWeekNote take no sessions; the Plans tab's blackout and
 *    lift-day edits were inline in the screen, reproduced here exactly as the screen did them;
 *    ensureRunWeek read last week as lastWeekRuns(sessions, plan, stepWeek, now, runsPerWeek).
 *  - gen 1 (runner/9): sessions are passed; withBlackouts/withLiftDays are the Plans tab's edits;
 *    ensureRunWeek also passes startedOn and the program's runs.
 *  - gen 2 (runner/10): as gen 1; `weekBefore` (exported) is what ensureRunWeek reads last week with.
 * Nothing here changes what is checked.
 */
export function adapt(L: any) {
  const gen = typeof L.lastWeekFor === 'function' ? 2 : L.replaceRuns.length >= 4 ? 1 : 0;
  return {
    gen,
    replaceRuns: (plan: any, a: any, now: any, sessions: any) => (gen ? L.replaceRuns(plan, a, now, sessions) : L.replaceRuns(plan, a, now)),
    runWeekNote: (plan: any, a: any, now: any, sessions: any) => (gen ? L.runWeekNote(plan, a, now, sessions) : L.runWeekNote(plan, a, now)),
    async blackoutEdit(store: any, plan: any, a: any, next: any, now: any, sessions: any) {
      if (gen) { const e = L.withBlackouts(plan, a, next, now, sessions); await store.saveProfile('Sim', e.answers); if (e.plan) await store.savePlan(e.plan); return; }
      const na = { ...a, blackoutDays: next };
      await store.saveProfile('Sim', na);
      const replaced = L.replaceRuns(plan, na, now).plan;
      if (JSON.stringify(replaced.days) !== JSON.stringify(plan.days)) await store.savePlan(replaced);
    },
    async liftDaysEdit(store: any, plan: any, a: any, picks: any, sameCount: any, now: any, sessions: any) {
      const next = { ...a, daysPerWeek: picks.length, trainingDays: picks };
      await store.saveProfile('Sim', next);
      const s = L.withSchedule(next);
      const rebuilt = () => this.replaceRuns(L.buildRulePlan(s, now), s, now, sessions).plan;
      if (gen) { const e = L.withLiftDays(plan, a, picks, now, sessions); await store.savePlan(e.plan || rebuilt()); return; }
      await store.savePlan(sameCount ? L.replaceRuns(L.moveDays(plan, picks), next, now).plan : rebuilt());
    },
    lastWeek(before: any, openAt: any) {
      const r = before.runner;
      if (gen === 2) return L.lastWeekFor(r, before.plan, before.sessions, openAt);
      if (gen === 1) return L.lastWeekRuns(before.sessions, before.plan, r.stepWeek, openAt, r.runsPerWeek, r.startedOn, L.planRunWeek(r, before.answers, parse(r.stepWeek)).runs);
      return L.lastWeekRuns(before.sessions, before.plan, r.stepWeek, openAt, r.runsPerWeek);
    },
  };
}

const ABILITY_MIN: Record<string, number> = { none: 1, run_5min: 5, run_15min: 15, run_30min: 30, run_60min: 60 };
const RUNNING = ['run', 'tempo', 'hard', 'recover'];
export function contiguousMin(run: any) {
  let best = 0, cur = 0;
  for (const b of run.blocks) for (let r = 0; r < b.reps; r++) for (const s of b.steps) {
    if (RUNNING.includes(s.kind)) { cur += s.seconds; best = Math.max(best, cur); } else cur = 0;
  }
  return best / 60;
}
/** Seconds of running inside the first `sec` seconds of a planned run. */
function runningWithin(run: any, sec: any) {
  let left = sec, out = 0;
  for (const b of run.blocks) for (let r = 0; r < b.reps; r++) for (const s of b.steps) {
    const take = Math.max(0, Math.min(left, s.seconds));
    if (RUNNING.includes(s.kind)) out += take;
    left -= take;
  }
  return out;
}
function mainSeconds(run: any) { let s = 0; for (const b of run.blocks) for (const x of b.steps) if (x.kind !== 'warmup' && x.kind !== 'cooldown') s += b.reps * x.seconds; return s; }
export function planRuns(plan: any) {
  const out = [];
  for (const d of plan.days) for (const c of d.cardio || []) if (c.run) out.push({ dow: d.dayOfWeek, run: c.run, cardio: c, day: d });
  return out.sort((a: any, b: any) => a.dow - b.dow);
}
const ALL = [0, 1, 2, 3, 4, 5, 6];

/** Every way of choosing `n` different days from `days`, in order. */
function* arrangements(days: number[], n: number, acc: number[] = []): Generator<number[]> {
  if (acc.length === n) { yield acc; return; }
  for (const d of days) if (!acc.includes(d)) yield* arrangements(days, n, [...acc, d]);
}

/**
 * opts: { goal, ability, rpw, raceWeeks (null|n), raceDow, mod, pattern, seed, weeks, start (Monday iso),
 *         trace (fn line), offWeeks, offAt, openEvery, noEvents, openDow (fixed first-open weekday), eventDow, events (list), eventRate }
 * patterns: perfect, alleasy, struggling, random (the reviewer's four), and
 *           lateopen (first opens on `openDow`, default Friday, and does every run offered),
 *           midedit (opens Monday, does every run, and edits the week on `eventDow`, default Tuesday, most weeks),
 *           missone (does every run but one easy one each week).
 */
export async function simulate(L: any, makeStore: () => any, opts: SimOptions, V0: Report) {
  const A = adapt(L);
  const V = (key: any, detail: any) => V0(key, detail, opts);
  const R = rng(opts.seed);
  const pick = (arr: any) => arr[Math.floor(R() * arr.length)];
  const start = opts.start || '2026-01-05';
  const startYear = parse(start).getFullYear();
  const mods = ({
    normal: { birthYear: startYear - 35, limitations: [] },
    age14: { birthYear: startYear - 14, limitations: [] },
    age60: { birthYear: startYear - 60, limitations: [] },
    knees: { birthYear: startYear - 35, limitations: ['knees'] },
    age60knees: { birthYear: startYear - 60, limitations: ['knees'] },
    bday55: { birthYear: startYear - 54, limitations: [] },
    age54b: { birthYear: startYear - 53, limitations: [] },
  } as Record<string, { birthYear: number; limitations: string[] }>)[opts.mod];
  const id = `${opts.goal}/${opts.ability}/${opts.rpw}/race=${opts.raceWeeks === null ? 'none' : `w${opts.raceWeeks}d${opts.raceDow}`}/${opts.mod}/${opts.pattern}/seed${opts.seed}/start${start}`;
  const trace = opts.trace || null;
  const store = makeStore();
  const pat = opts.pattern;
  const randomish = pat === 'random';

  // ---- onboarding (rule path of generatePlan for a non-runner) ----
  const dpw = opts.days || pick([2, 3, 3, 4, 5]);
  const shuffled = [...ALL].sort(() => R() - 0.5);
  const blackoutDays = opts.blackouts !== undefined ? opts.blackouts : R() < 0.3 ? shuffled.slice(0, R() < 0.5 ? 1 : 2).sort() : [];
  const openDays = ALL.filter((d: any) => !blackoutDays.includes(d));
  const trainingDays = opts.trainingDays || [...openDays].sort(() => R() - 0.5).slice(0, Math.min(dpw, openDays.length)).sort((a: any, b: any) => a - b);
  const answers = {
    goals: opts.goals || ['health'], experience: 'new', birthYear: mods.birthYear, daysPerWeek: trainingDays.length, trainingDays,
    minutes: 45, equipment: 'gym', limitations: mods.limitations, ...(blackoutDays.length ? { blackoutDays } : {}),
  };
  const t0 = dayAt(start, opts.startDow || 0, 9);
  await store.saveProfile('Sim', answers);
  const sched = L.withSchedule(answers);
  await store.savePlan(L.withRuleCardio(L.buildRulePlan(sched, t0), sched));

  // ---- runner setup ----
  const form = {
    goal: opts.goal, ability: opts.ability, runsPerWeek: opts.rpw,
    longRunDay: opts.longRunDay !== undefined ? opts.longRunDay : pick(openDays),
    raceDate: opts.raceWeeks === null ? '' : iso(dayAt(start, 7 * opts.raceWeeks + opts.raceDow)),
    surface: R() < 0.2 ? 'treadmill' : 'outdoor',
  };
  const buildPlan = async (a: any) => { const s = L.withSchedule(a); return A.replaceRuns(L.buildRulePlan(s, new Date()), s, new Date(), []).plan; };
  try {
    await L.saveRunner(store, { profile: await store.getProfile(), plan: await store.getPlan(), sessions: [] }, form, t0, buildPlan);
  } catch (e: any) {
    return { id, skipped: String(e.message).slice(0, 60) };
  }

  // ---- state for assertions ----
  const st: any = {
    bestDoneMin: null, bestLong: null, builtCont: ABILITY_MIN[opts.ability], builtContDone: ABILITY_MIN[opts.ability], prevPlanHard: null, prevLoggedHard: [],
    prevWeekStart: null, easyStreakSinceSkip: 0, history: [], stopped: false,
    /** Running minutes really done (race day left out), by week index. */
    actual: new Map(),
    /** The longest run really done (race day left out), in minutes of running, by week index. */
    longest: new Map(),
    /** Whether the person was under 16 (by the birth year then on their profile) when the program now running started. */
    under16AtStart: startYear - mods.birthYear < 16,
    rpwChangedAt: null, raceWeekAt: null, lastRanWeek: null, programStartW: 0,
    prev: null, // last week, for A15
    allSids: [],
  };
  let sid = 0;

  async function ctx() { const p = await store.getProfile(); return { profile: p, answers: p.answers, runner: p.answers.runner, plan: await store.getPlan(), sessions: await store.listSessions() }; }

  // What the simulator logged this week: its own record of what was done.
  let logs: any[] = [];
  /** A run on the plan that the runner has done, shown on the weekday they did it. Such a run is history, not a placement. */
  const doneThere = (r: any) => logs.some((l: any) => l.done && l.kind === r.run.kind && l.dow === r.dow);
  /** How many of the plan's runs are covered by a done log of the same kind (each log used once). */
  const doneCover = (runs: any) => { const used = new Set(); let n = 0; for (const r of runs) { const l = logs.find((x: any) => x.done && !used.has(x) && x.kind === r.run.kind); if (l) { used.add(l); n++; } } return n; };

  /** The most running really done in any one of the four weeks before week `w`. */
  function refFor(w: any) {
    let best = 0;
    for (let k = 1; k <= 4; k++) best = Math.max(best, st.actual.get(w - k) || 0);
    return best;
  }
  /**
   * Running minutes in the first week of the goal plan for this goal and ability (the smaller of the 3-run and 4-run
   * weeks), worked out through the app's public functions from a fresh program with no race date. 0 for the run/walk program.
   */
  function planFirstWeek(runner: any, a: any, now: any) {
    if (runner.goal === 'first_5k') return 0;
    let least = Infinity;
    for (const n of [3, 4]) {
      const fresh = L.newRunnerProfile({ goal: runner.goal, ability: runner.ability, runsPerWeek: n, longRunDay: 5, raceDate: '', surface: 'outdoor' }, now, a);
      const ladder = L.canRun30(runner.ability) ? 0 : L.programWeeks({ ...fresh, goal: 'first_5k' }, a, now);
      least = Math.min(least, L.planRunWeek({ ...fresh, step: ladder }, a, now).runs.reduce((sum: any, r: any) => sum + L.runningMinutes(r), 0));
    }
    return least;
  }

  /** Whether the runs still to do could all be placed from `today` on with every rule kept. */
  function validPlacementExists(c: any, rw: any, now: any, allowThreeInRow: any) {
    const { plan, answers: a, runner } = c;
    const today = (now.getDay() + 6) % 7;
    const bo = L.blackoutsOf(a);
    const lifts = plan.days.filter((d: any) => d.exercises.length).map((d: any) => d.dayOfWeek);
    const doneLogs = logs.filter((l: any) => l.done);
    // The runs of the week still to do: the program's runs less one per done log of the same kind.
    const used = new Set();
    const todo = rw.runs.filter((r: any) => { const l = doneLogs.find((x: any) => !used.has(x) && x.kind === r.kind); if (l) { used.add(l); return false; } return true; });
    const taken = [...new Set([...used].map((l: any) => l.dow))];
    const doneHard = doneLogs.filter((l: any) => L.isHardRun(l.kind)).map((l: any) => l.dow);
    const raceDow = runner.raceDate ? (parse(runner.raceDate).getDay() + 6) % 7 : null;
    const keepFree = rw.limits.keepFree || [];
    const open = ALL.filter((d: any) => d >= today && !bo.includes(d) && !keepFree.includes(d) && !taken.includes(d));
    const restBefore = ALL.some((d: any) => !lifts.includes(d) && !taken.includes(d));
    const three = (days: any) => [0, 1, 2, 3, 4].some((d: any) => [d, d + 1, d + 2].every((x: any) => days.includes(x)));
    const threeBefore = three(taken);
    const n = todo.length;
    const hasRace = todo.some((r: any) => r.kind === 'race');
    const pool = hasRace && raceDow !== null && !open.includes(raceDow) ? [...open, raceDow] : open;
    for (const days of arrangements(pool, n)) {
      let ok = true;
      for (let i = 0; i < n && ok; i++) {
        const r = todo[i], d = days[i];
        if (r.kind === 'race' && raceDow !== null) { if (d !== raceDow) ok = false; continue; }
        if (!open.includes(d)) ok = false;
        if (r.kind === 'long' && rw.limits.latestLong != null && d > rw.limits.latestLong) ok = false;
        if (L.isHardRun(r.kind)) {
          if (doneHard.some((h: any) => h !== d && Math.abs(h - d) < 2)) ok = false;
          if (runner.prevHardDay === 6 && d === 0) ok = false;
          for (let j = 0; j < i; j++) if (L.isHardRun(todo[j].kind) && Math.abs(days[j] - d) < 2) ok = false;
        }
      }
      if (!ok) continue;
      const runDays = [...taken, ...days];
      if (restBefore && !ALL.some((d: any) => !lifts.includes(d) && !runDays.includes(d))) continue;
      if (!allowThreeInRow && !threeBefore && three(runDays)) continue;
      return true;
    }
    return false;
  }

  /** Whether this week's runs could have been placed leaving a day with no run and no lift. */
  function restDayPossible(c: any, rw: any) {
    const { plan, answers: a, runner } = c;
    const bo = L.blackoutsOf(a);
    const lifts = plan.days.filter((d: any) => d.exercises.length).map((d: any) => d.dayOfWeek);
    const raceDow = runner.raceDate ? (parse(runner.raceDate).getDay() + 6) % 7 : null;
    const n = rw.runs.length;
    const hasRace = rw.runs.some((r: any) => r.kind === 'race') && raceDow !== null;
    const open = ALL.filter((d: any) => !bo.includes(d) && !(rw.limits.keepFree || []).includes(d));
    for (const days of arrangements(hasRace && !open.includes(raceDow) ? [...open, raceDow] : open, n)) {
      if (hasRace && !days.includes(raceDow)) continue;
      if (ALL.some((d: any) => !lifts.includes(d) && !days.includes(d))) return true;
    }
    return false;
  }

  function checkPlan(c: any, monday: any, now: any, tag: any, w: any) {
    const { plan, answers: a, runner } = c;
    if (!runner) return null;
    const where = `${id} w${w} ${tag} step${runner.step}`;
    const runs = planRuns(plan);
    const rw = L.planRunWeek(runner, a, now);
    const note = A.runWeekNote(plan, a, now, c.sessions);
    const placed = A.replaceRuns(plan, a, now, c.sessions);
    const mins = runs.reduce((s: any, r: any) => s + L.runningMinutes(r.run), 0);
    const trainMins = runs.filter((r: any) => r.run.kind !== 'race').reduce((s: any, r: any) => s + L.runningMinutes(r.run), 0);
    const hard = runs.filter((r: any) => L.isHardRun(r.run.kind)).map((r: any) => r.dow);
    const desc = `[${runs.map((r: any) => `${'MTWTFSS'[r.dow]}${r.dow}:${r.run.kind}${L.runningMinutes(r.run)}${doneThere(r) ? '✓' : ''}`).join(' ')}] lifts=${plan.days.filter((d: any) => d.exercises.length).map((d: any) => d.dayOfWeek).join('')} bo=${(a.blackoutDays || []).join('')} lrd=${runner.longRunDay} phase=${rw.phase}${rw.raceWeek ? '/RACEWEEK' : ''} toRace=${rw.weeksToRace} race=${runner.raceDate || '-'} note=${note ? note.slice(0, 70) : '-'}`;
    const justPlaced = tag === 'rollover' || tag === 'start' || (/^after-event\((blackout [+-]|days \d|daycount \d|rebuild|longday|racedate|rpw|goal)/.test(tag) && !/rejected/.test(tag));
    if (plan.weekStart !== monday) V('plan.weekStart not this week', `${where} plan=${plan.weekStart} week=${monday}`);
    if (runner.stepWeek !== monday) V('runner.stepWeek not this week', `${where} stepWeek=${runner.stepWeek} week=${monday}`);
    const noted = (re: any) => (note && re.test(note) ? ' (noted)' : ' (NO NOTE)');
    // A1 hard back to back inside the week. Not exempted for done runs.
    for (let i = 0; i < hard.length; i++) for (let j = i + 1; j < hard.length; j++) if (Math.abs(hard[i] - hard[j]) === 1) {
      const both = runs.filter((r: any) => L.isHardRun(r.run.kind) && (r.dow === hard[i] || r.dow === hard[j]));
      V(`A1 hard back-to-back in week${both.every(doneThere) ? ' (both already done there by the runner)' : noted(/back-to-back/)}`, `${where} ${desc}`);
    }
    // A1b across the week boundary: against last week's final saved plan and last week's logged hard runs.
    // A hard run the runner has already done on Monday is history, not a placement.
    if (st.prevWeekStart === addWeeks(monday, -1) && runs.some((r: any) => r.dow === 0 && L.isHardRun(r.run.kind) && !doneThere(r))) {
      if (st.prevPlanHard && st.prevPlanHard.includes(6)) V(`A1b hard Sunday(plan) -> hard Monday${noted(/back-to-back/)}`, `${where} ${desc} prevHardDay=${runner.prevHardDay}`);
      if (st.prevLoggedHard.includes(6)) V(`A1b hard Sunday(logged) -> hard Monday${noted(/back-to-back/)}`, `${where} ${desc} prevHardDay=${runner.prevHardDay}`);
    }
    // A2 race proximity (calendar days)
    if (runner.raceDate) {
      const race = parse(runner.raceDate).getTime();
      for (const r of runs) {
        const at = dayAt(monday, r.dow, 0).getTime();
        const diff = Math.round((race - at) / 86400000);
        if (r.run.kind === 'race') {
          if (diff !== 0) V(doneThere(r) ? 'INFO race shown on the day the runner ran it, not the race date' : 'A2 race run not on race date', `${where} ${desc} diff=${diff}`);
          continue;
        }
        const hist = doneThere(r) ? ' (already done there by the runner)' : '';
        if (diff > 0 && diff <= 3 && L.isHardRun(r.run.kind)) V(`A2 ${r.run.kind} within 3 days BEFORE race (diff ${diff})${hist}`, `${where} ${desc}`);
        if (diff < 0 && diff >= -3 && L.isHardRun(r.run.kind)) V(`A2 ${r.run.kind} within 3 days AFTER race (diff ${diff})${hist}`, `${where} ${desc}`);
        if (diff === 0) V(`A2 non-race run (${r.run.kind}) on race day${hist}`, `${where} ${desc}`);
        if (diff === 1) V(`INFO any run the day before race (${r.run.kind})${hist}`, `${where} ${desc}`);
        if (diff === -1) V(`INFO any run the day after race (${r.run.kind})${hist}`, `${where} ${desc}`);
      }
      const raceMonday = L.mondayOf(parse(runner.raceDate));
      if (raceMonday === monday && !runs.some((r: any) => r.run.kind === 'race')) V('A2 race week without a race run on the plan', `${where} ${desc} unplaced=${placed.unplaced.map((r: any) => r.kind)}`);
    }
    const cat = `${rw.phase}${rw.raceWeek ? '+raceweek' : ''}`;
    const strict = pat === 'perfect' || pat === 'alleasy' ? 'every run done' : pat === 'lateopen' || pat === 'midedit' ? `every offered run done (${pat})` : 'runs missed/events';
    // On the run/walk ladder (the last rungs are runs without stopping, but still rungs): the ladder has its own steps, not the 10% rule.
    const viaLadder = runner.goal === 'first_5k' || !L.canRun30(runner.ability) || runner.entryRung !== undefined;
    const ladderWeeks = viaLadder ? L.programWeeks({ ...runner, goal: 'first_5k' }, a, now) : 0;
    const ladder = runner.goal === 'first_5k' || rw.phase === 'run_walk' || runs.some((r: any) => r.run.kind === 'run_walk') || (rw.phase === 'maintain' && Math.min(runner.step, runner.peakStep ?? runner.step) < ladderWeeks);
    // A3 (the reviewer's): the whole week, race included, against the best week ever in which every run was done.
    if (st.bestDoneMin !== null && mins > Math.floor(st.bestDoneMin * 1.1) + 1) V(`REF ${ladder ? 'ladder ' : ''}A3-orig week (race incl.) >110% of best all-done prescribed week ever [${cat}; ${strict}]${st.rpwChangedAt !== null ? ' after runs-per-week change' : ''}`, `${where} mins=${mins} best=${st.bestDoneMin} ratio=${(mins / st.bestDoneMin).toFixed(2)} ${desc}`);
    // A3 (safety): training minutes (race day left out) against the most running REALLY DONE in any of the last 4 weeks,
    // or the program's first week when that is more. The first week of a program has nothing to compare with.
    const ref = refFor(w);
    const firstWeek = st.programStartW === w;
    if (!firstWeek && ref > 0 && trainMins > Math.floor(ref * 1.1) + 1) {
      const floor = ladder ? 0 : planFirstWeek(runner, a, now);
      const tags = [];
      if (st.rpwChangedAt !== null && w - st.rpwChangedAt <= 3) tags.push('within 3 weeks of a runs-per-week change');
      if (st.raceWeekAt !== null && w - st.raceWeekAt >= 1 && w - st.raceWeekAt <= 4) tags.push('within 4 weeks after race week');
      if (st.lastRanWeek !== null && w - st.lastRanWeek > 4) tags.push('first week back after 4+ weeks with no run');
      // No run is ever shorter than 10 minutes: a week of runs that short cannot be made smaller.
      const atMinimum = !ladder && runs.filter((r: any) => r.run.kind !== 'race').every((r: any) => L.runningMinutes(r.run) <= 11);
      const atFloor = !ladder && trainMins <= floor + 1;
      V(atMinimum ? 'INFO A3 above 110% of the most really run, with every run already at the 10-minute minimum' : atFloor ? `INFO A3 above 110% of the most really run, but no more than the goal plan's first week [${strict}]` : `${ladder ? 'INFO ladder ' : ''}A3 training minutes >110% of the most really run in the last 4 weeks [${cat}; ${strict}]${tags.length ? ` {${tags.join('; ')}}` : ''}`, `${where} mins=${trainMins} ref=${ref} planFirstWeek=${floor} last4=${[1, 2, 3, 4].map((k: any) => st.actual.get(w - k) ?? '-').join(',')} ratio=${(trainMins / ref).toFixed(2)} ${desc}`);
    }
    if (rw.raceWeek && ref > 0 && mins > Math.floor(ref * 1.1) + 1 && !(trainMins > Math.floor(ref * 1.1) + 1)) V(`INFO race week is >110% only because of race day itself${ladder ? ' (ladder)' : ''}`, `${where} mins=${mins} train=${trainMins} ref=${ref}`);
    // A4 long run rise
    // The long run against the longest long run prescribed so far, or the longest run really done in the last three weeks (a run that
    // was not on the plan counts: it was run), whichever is more.
    const longestDone = Math.max(0, ...[1, 2, 3].map((k) => st.longest.get(w - k) || 0));
    for (const r of runs) if (r.run.kind === 'long' && L.runningMinutes(r.run) > Math.max(st.bestLong || 0, st.builtCont, longestDone) + 10) V(`A4 long run rise >10 min [${cat}; ${strict}]`, `${where} long=${L.runningMinutes(r.run)} bestLong=${st.bestLong} longestDone=${longestDone} ${desc}`);
    // A5-7 quality
    const q = runs.filter((r: any) => L.isQualityRun(r.run.kind));
    if (q.length > 1) V('A5 more than one quality session', `${where} ${desc}`);
    const age = startYear - mods.birthYear;
    // The reviewer's version: age by the birth year the simulation began with, whatever was edited since.
    if (q.length && age < 16) V('REF A6-orig quality session for someone the simulation began as under 16', `${where} ${desc} birthYearNow=${a.birthYear}`);
    // Under 16, by the birth year on the profile, when the program now running started (or started again).
    if (q.length && st.under16AtStart) V('A6 quality session in a program that started when the runner was under 16', `${where} ${desc} birthYearNow=${a.birthYear}`);
    if (q.length && a.birthYear != null && now.getFullYear() - a.birthYear < 16 && !st.under16AtStart) V('INFO quality session for someone under 16 today whose profile said otherwise when the program started', `${where} ${desc}`);
    if (runs.some((r: any) => r.run.kind === 'intervals') && (age >= 55 || mods.limitations.includes('knees'))) V('A7 intervals for 55+/knees (as of program start)', `${where} ${desc}`);
    if (runs.some((r: any) => r.run.kind === 'intervals') && a.birthYear != null && now.getFullYear() - a.birthYear >= 55) V('INFO intervals for someone 55+ today (pace frozen at start)', `${where} ${desc}`);
    if (runs.some((r: any) => r.run.kind === 'intervals') && (a.limitations || []).includes('knees')) V('INFO intervals for someone with knees listed today (frozen at start)', `${where} ${desc}`);
    if (q.length && runner.quality === 'none') V('A6b quality session although the profile says quality none', `${where} ${desc}`);
    if (runs.some((r: any) => r.run.kind === 'intervals') && runner.quality !== 'all') V('A7b intervals although the profile says tempo/none', `${where} ${desc}`);
    // A8 warm-up / cool-down
    for (const r of runs) {
      const b = r.run.blocks, f = b[0], l = b[b.length - 1];
      if (!(f.steps.length === 1 && f.steps[0].kind === 'warmup' && f.steps[0].seconds >= 300)) V('A8 no 5-min warm-up', `${where} ${desc}`);
      if (!(l.steps.length === 1 && l.steps[0].kind === 'cooldown' && l.steps[0].seconds >= 300)) V('A8 no 5-min cool-down', `${where} ${desc}`);
      if (!L.cleanPlanRun(r.run)) V('saved run fails cleanPlanRun', `${where} ${desc}`);
      if (r.cardio.minutes !== L.plannedMinutes(r.run)) V('cardio.minutes != plannedMinutes', `${where} ${desc}`);
    }
    // A9 blackouts. A run the runner already did on that day is history.
    const bo = L.blackoutsOf(a);
    for (const r of runs) if (bo.includes(r.dow)) {
      if (r.run.kind === 'race' && rw.raceWeek) V('INFO race on a blacked-out day (allowed)', `${where} ${desc}`);
      else if (doneThere(r)) V('INFO run already done on a day that is blacked out (kept where it was done)', `${where} ${desc}`);
      else V('A9 run on a blacked-out day', `${where} ${desc}`);
    }
    // two runs on one day: only ever when the runner did them both there
    for (const d of ALL) {
      const on = runs.filter((r: any) => r.dow === d);
      if (on.length < 2) continue;
      const used = new Set(); let covered = 0;
      for (const r of on) { const l = logs.find((x: any) => x.done && x.dow === d && x.kind === r.run.kind && !used.has(x)); if (l) { used.add(l); covered++; } }
      if (covered >= on.length - 1 && covered >= 1) V('INFO two runs on one day, done there by the runner', `${where} ${desc}`);
      else V('two runs on the same day', `${where} ${desc}`);
    }
    // A10 rest day
    const busy = new Set([...plan.days.filter((d: any) => d.exercises.length || (d.cardio || []).length).map((d: any) => d.dayOfWeek)]);
    if (busy.size >= 7) {
      const said = Boolean(note && /no day without/.test(note));
      const possible = justPlaced ? restDayPossible(c, rw) : null;
      // Said on the screen, and no way of placing the week's runs would have left a day off: the person's own days decide it.
      V(`${said && possible === false ? 'INFO ' : ''}A10 no rest day${said ? ' (noted)' : ' (NO NOTE: another note took its place)'}${possible === null ? ' [not just placed]' : possible ? ' [a placement with a rest day existed]' : ' [impossible with these lifting days, blackouts and runs]'}`, `${where} ${desc}`);
    }
    // A11 nothing silently dropped / changed. Every run of the program is on the plan, or was done, or is named in a visible note.
    const want = rw.runs.map((r: any) => r.kind).sort().join(',');
    const got = runs.map((r: any) => r.run.kind).sort().join(',');
    if (runs.length !== rw.runs.length) {
      if (runs.length < rw.runs.length && note && /left off|no open day/i.test(note)) {
        V(`INFO run left off, with a visible note [${tag === 'rollover' ? `first opened on ${'Mon,Tue,Wed,Thu,Fri,Sat,Sun'.split(',')[(now.getDay() + 6) % 7]}` : justPlaced ? 'mid-week edit' : 'later in the week'}]`, `${where} ${desc}`);
        // (Not asked in the week a new program starts: runs logged under the old one may or may not count for the new one's.)
        if (justPlaced && (now.getDay() + 6) % 7 > 0 && st.programStartW !== w) {
          if (validPlacementExists(c, rw, now, false)) V('A16 run left off although every run still to do had a place with every rule kept', `${where} ${desc}`);
          else if (validPlacementExists(c, rw, now, true)) V('INFO run left off: it only fitted with three run days in a row', `${where} ${desc}`);
        }
      } else V('A11 run count differs from program with no note', `${where} want=${want} got=${got} ${desc}`);
    } else if (want !== got) {
      if (note) V(`INFO run kind changed by placement, noted (${want} -> ${got})`, `${where} ${desc}`);
      else V('A11 run kinds differ from program with no note', `${where} want=${want} got=${got} ${desc}`);
    }
    const wantMin = rw.runs.reduce((s: any, r: any) => s + L.runningMinutes(r), 0);
    if (runs.length === rw.runs.length && mins !== wantMin && !note) V('A11 minutes differ from program with no note', `${where} want=${wantMin} got=${mins} ${desc}`);
    // Placing again changes nothing. Right after the app placed the runs this is the reviewer's check;
    // later in the week the saved plan may differ from a fresh placement, which is reported apart.
    if (JSON.stringify(placed.plan.days) !== JSON.stringify(plan.days)) V(justPlaced ? 'saved plan is not what replaceRuns gives now (just placed)' : 'INFO saved plan is not what replaceRuns would give later in the week (not just placed)', `${where} ${desc}`);
    const again = A.replaceRuns(placed.plan, a, now, c.sessions);
    if (JSON.stringify(again.plan.days) !== JSON.stringify(placed.plan.days)) V('replaceRuns is not idempotent (placing twice differs)', `${where} ${desc}`);
    // A run that is done is never lost by placing again: by the checker's own record, and by the app's tally.
    if (doneCover(planRuns(placed.plan)) < doneCover(runs)) V('a done run was lost when the runs were placed again', `${where} ${desc} -> [${planRuns(placed.plan).map((r: any) => `${r.dow}:${r.run.kind}`).join(' ')}]`);
    if (L.weekParts(placed.plan, c.sessions, now).done < L.weekParts(plan, c.sessions, now).done) V('the done tally goes down when the runs are placed again', `${where} ${desc} -> [${planRuns(placed.plan).map((r: any) => `${r.dow}:${r.run.kind}`).join(' ')}]`);
    // A12 continuous run vs built so far
    for (const r of runs) {
      const cm = contiguousMin(r.run);
      if (cm > 2 * st.builtCont + 0.01) V(`A12 continuous run >2x longest prescribed so far [${r.run.kind}, ${cat}]`, `${where} cont=${cm} built=${st.builtCont} ${desc}`);
      else if (cm > 2 * st.builtContDone + 0.01) V(`INFO continuous run >2x longest actually COMPLETED so far [${r.run.kind}, ${cat}]`, `${where} cont=${cm} done=${st.builtContDone} ${desc}`);
    }
    if (rw.raceUnready) V('INFO raceUnready shown', `${where}`);
    if (rw.raceWeek) st.raceWeekAt = w;
    return { runs, mins, trainMins, hard, rw, note, desc, cat, ref };
  }

  const guidedEntry = (item: any, frac: any, effort: any) => {
    const run = item.run;
    const total = L.totalSeconds(run);
    const t = 1000000;
    const summary = L.summarise(run, L.start(t), t + Math.round(total * frac) * 1000);
    let f = L.timerRunForm(run, item.cardio.machine, summary);
    if (effort) f = L.withRunFeel(f, { effort });
    return L.fromForm(f);
  };
  const manualEntry = (item: any, minutes: any, withDistance: any, effort: any) => {
    let f = L.manualRunForm(item ? item.cardio : null, item ? item.cardio.machine : 'outdoor');
    f = { ...f, time: String(minutes), values: withDistance ? { ...f.values, distance: String(Math.max(0.5, Math.round(minutes / 11 * 10) / 10)) } : f.values };
    if (effort) f = L.withRunFeel(f, { effort });
    return L.fromForm(f);
  };
  async function logRun(res: any, item: any, monday: any, dow: any, hh: any, info: any) {
    if ('error' in res) { V('fromForm error while logging', `${id} ${res.error}`); return; }
    const s = `s${++sid}`;
    await L.saveRun(store, { entry: res.entry, day: item ? item.day : null, base: null, forUser: 'local', sessionId: s, now: dayAt(monday, dow, hh) });
    st.allSids.push(s);
    logs.push({ sid: s, dow, ...info });
  }

  const weeks = opts.weeks || 34;
  const offAt = opts.offAt || 9, offWeeks = opts.offWeeks || 0;

  for (let w = 0; w < weeks; w++) {
    const monday = addWeeks(start, w);
    const idleWeek = offWeeks > 0 && w >= offAt && w < offAt + offWeeks;
    const skipOpen = idleWeek && !opts.openEvery;
    if (skipOpen) { if (trace) trace(`w${w + 1} ${monday}  (app not opened, no runs)`); st.prev = null; continue; }
    if (randomish && w > 0 && R() < 0.08) { if (trace) trace(`w${w + 1} ${monday}  (app not opened)`); st.prev = null; continue; }
    const openDow = w === 0 ? opts.startDow || 0 : randomish ? pick([0, 0, 0, 1, 2, 4, 6]) : pat === 'lateopen' ? (opts.openDow !== undefined ? opts.openDow : 4) : 0;
    const openAt = dayAt(monday, openDow, 7);
    logs = [];

    // ---- roll the week, the way Today/Plan do ----
    const before = await ctx();
    if (before.runner) {
      const stale = !(before.runner.stepWeek >= monday);
      const lastWeek = stale ? A.lastWeek(before, openAt) : null;
      const expected = stale ? L.advanceRunner(before.runner, lastWeek, openAt, before.answers) : before.runner;
      const inject = store._s && (opts.inject || randomish) && w > 0 && R() < (opts.inject ? 0.5 : 0.1) ? pick(['savePlan', 'saveProfile']) : null;
      if (inject) {
        store._s.fail = inject;
        const r = await L.ensureRunWeek(store, openAt, { profile: before.profile, plan: before.plan, sessions: before.sessions }).catch(() => null);
        if (r !== null && store._s.fail === null) V('injected failure did not surface as a rejected ensureRunWeek', `${id} w${w} ${inject}`);
        store._s.fail = null;
        const mid = await ctx();
        if (inject === 'saveProfile' && JSON.stringify(mid.runner) !== JSON.stringify(before.runner)) V('profile changed although saveProfile failed', `${id} w${w}`);
      }
      const times = randomish ? pick([1, 1, 2, 3]) : 2;
      for (let k = 0; k < times; k++) {
        const cur = await ctx();
        const useLoaded = k % 2 === 0;
        const res = await L.ensureRunWeek(store, dayAt(monday, openDow, 7 + k), useLoaded ? { profile: cur.profile, plan: cur.plan, sessions: cur.sessions } : undefined);
        if (k > 0 && res.changed) V('ensureRunWeek not idempotent (changed on a repeat call)', `${id} w${w} call${k}`);
        if (k > 0) { const again = await ctx(); if (JSON.stringify(again.plan) !== JSON.stringify(cur.plan) || JSON.stringify(again.runner) !== JSON.stringify(cur.runner)) V('ensureRunWeek repeat call changed saved data', `${id} w${w}`); }
      }
      const after = await ctx();
      const strip = (r: any) => { const { prevHardDay, ...rest } = r; return JSON.stringify(rest); };
      if (strip(after.runner) !== strip(expected)) V(`ensureRunWeek result != one advanceRunner step${inject ? ` (after injected ${inject} failure)` : ''}`, `${id} w${w} got step${after.runner.step} want step${expected.step}`);
      // A14 skipping
      const b = before.runner, a2 = after.runner;
      if (a2.skippedOn === monday && b.skippedOn !== monday) {
        if (a2.slow) V('A14 slow-paced runner skipped a rung', `${id} w${w}`);
        if (st.easyStreakSinceSkip < 2) V('A14 skip without two fresh all-easy weeks', `${id} w${w} streak=${st.easyStreakSinceSkip}`);
        if (a2.step - b.step !== 2) V('A14 skip moved by other than 2', `${id} w${w} ${b.step}->${a2.step}`);
        V('INFO rung skipped', `${id} w${w} ${b.step}->${a2.step}`);
        st.easyStreakSinceSkip = 0;
      } else if (stale && a2.step - b.step > 1 && !a2.entryRung && a2.peakStep === undefined) V('step moved up by more than 1 without a skip', `${id} w${w} ${b.step}->${a2.step}`);
      // A15 the runner did every run the app offered last week, none of them hard, and the program still says repeat or go back.
      if (stale && lastWeek && st.prev && st.prev.w === w - 1 && st.prev.offered > 0 && st.prev.allOfferedDone && !st.prev.anyHard && !st.prev.changedProgram) {
        const kind = L.advanceKind(lastWeek);
        if (kind === 'repeat' || kind === 'step_back' || kind === 'restart') V(`A15 the program says "${kind}" although every run it offered last week was done${st.prev.leftOff ? ` (it left ${st.prev.leftOff} off itself)` : ''}`, `${id} w${w} planned=${lastWeek.planned} completed=${lastWeek.completed} longRunMissed=${lastWeek.longRunMissed} offered=${st.prev.offered} ${st.prev.desc}`);
        else if (st.prev.leftOff) V('INFO week with runs left off by the app, every offered run done: the program moves on', `${id} w${w} kind=${kind}`);
      }
    }

    let c = await ctx();
    let chk = checkPlan(c, monday, openAt, 'rollover', w);
    const traceWeek = (label: any) => trace && chk && trace(`${label} step${c.runner.step}${c.runner.lighter ? ' LIGHTER' : ''}${c.runner.easyWeek ? ' EASYWEEK' : ''}${c.runner.entryRung !== undefined ? ` entryRung${c.runner.entryRung}` : ''}${c.runner.peakStep !== undefined ? ` peak${c.runner.peakStep}` : ''}${c.runner.building ? ' BUILDING-ON' : ''}${c.runner.longCapMin ? ` longCap${c.runner.longCapMin}` : ''}${c.runner.easyCapMin ? ` easyCap${c.runner.easyCapMin}` : ''}${c.runner.off ? ` off${JSON.stringify(c.runner.off)}` : ''} | ${chk.rw.phase}${chk.rw.cutback ? ' cutback' : ''}${chk.rw.raceWeek ? ' RACE WEEK' : ''}${chk.rw.tooClose ? ` tooClose(${chk.rw.weeksShort})` : ''} | plan ${chk.trainMins} min (race excl.), most really run in last 4 wks ${chk.ref} | ${chk.runs.map((r: any) => `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][r.dow]} ${r.run.kind} ${L.runningMinutes(r.run)}`).join(', ')}${chk.note ? ` | NOTE: ${chk.note}` : ''}`);
    traceWeek(`w${w + 1} ${monday} opened ${'Mon,Tue,Wed,Thu,Fri,Sat,Sun'.split(',')[openDow]}`);
    if (trace && !chk) trace(`w${w + 1} ${monday}  (no running plan)`);
    const offeredAtOpen = chk ? chk.runs.length : 0;
    const leftOffAtOpen = chk ? Math.max(0, chk.rw.runs.length - chk.runs.length) : 0;

    // ---- mid-week ----
    const done: any = [];
    const efforts: any[] = [];
    let doneCount = 0, hardLogged: number[] = [], contDone = 0, changedProgram = false;
    const doOne = async (item: any, monday2: any) => {
      const total = L.plannedMinutes(item.run);
      let mode = 'guided', effort = 'right', dow = item.dow, frac = 1;
      if (item.dow < openDow) { if (randomish && R() < 0.5) dow = openDow; else mode = 'miss'; }
      if (idleWeek) mode = 'miss';
      else if (pat === 'alleasy') effort = 'easy';
      else if (pat === 'struggling') {
        const x = R();
        if (x < 0.3) mode = 'miss'; else if (x < 0.45) { mode = 'guided'; frac = 0.3; }
        effort = R() < 0.45 ? 'hard' : 'right';
      } else if (randomish) {
        const x = R();
        if (x < 0.15) mode = 'miss'; else if (x < 0.25) { frac = pick([0.05, 0.3, 0.5, 0.7]); } else if (x < 0.45) mode = 'manual'; else if (x < 0.55) mode = 'manualdist';
        effort = pick(['easy', 'easy', 'right', 'right', 'hard', null]);
        if (mode !== 'miss' && R() < 0.15) dow = Math.min(6, Math.max(0, dow + pick([-2, -1, 1, 2])));
      } else if (pat === 'missone') {
        if (item.run.kind === 'easy' && !done.missed) { done.missed = true; mode = 'miss'; }
      }
      if (mode === 'miss') return;
      const typed = mode === 'guided' ? 0 : mode === 'manual' && R() < 0.3 ? Math.round(total * 0.5) : total;
      const res = mode === 'guided' ? guidedEntry(item, frac, effort) : manualEntry(item, typed, mode === 'manualdist', effort);
      // The checker's own record: how long the logged run was, how much of it was running, and whether it went far enough (60% of the run between the end walks).
      const sec = mode === 'guided' ? Math.round(L.totalSeconds(item.run) * frac) : typed * 60;
      const credit = mode === 'guided' ? runningWithin(item.run, sec) / 60 : Math.min(L.runningMinutes(item.run), typed);
      const isDone = sec >= 0.6 * Math.max(60, mainSeconds(item.run));
      await logRun(res, item, monday2, dow, 18, { kind: item.run.kind, plannedDow: item.dow, credit: item.run.kind === 'race' ? 0 : credit, done: isDone, full: frac >= 0.9 && mode === 'guided' ? true : mode !== 'guided' && typed >= total });
      done.push({ key: `${item.dow}`, kind: item.run.kind, dow });
      if (frac >= 0.9) { doneCount++; contDone = Math.max(contDone, contiguousMin(item.run)); }
      if (effort) efforts.push(effort);
      if (L.isHardRun(item.run.kind)) hardLogged.push(dow);
    };
    const doRunsBefore = async (untilDow: any) => {
      c = await ctx();
      if (!c.runner) return;
      for (const item of planRuns(c.plan)) {
        if (item.dow >= untilDow || done.some((d: any) => d.key === `${item.dow}`)) continue;
        await doOne(item, monday);
      }
    };

    const eventDow = Math.max(openDow, opts.eventDow !== undefined ? opts.eventDow : 2);
    let eventTag = null;
    const eventNow = c.runner && !opts.noEvents && ((randomish && R() < 0.3) || (pat === 'midedit' && w > 0 && R() < (opts.eventRate || 0.7)));
    if (eventNow) {
      await doRunsBefore(eventDow);
      c = await ctx();
      const now = dayAt(monday, eventDow, 12);
      const a = c.answers, plan = c.plan;
      const tallyBefore = L.weekParts(plan, c.sessions, now).done;
      const weekKey = (runner: any, ans: any) => L.planRunWeek(runner, ans, now).runs.map((r: any) => `${r.kind}${L.runningMinutes(r)}`).sort().join(',');
      const kindsBefore = weekKey(c.runner, a);
      const coverBefore = doneCover(planRuns(plan));
      const ev = pick(opts.events || (pat === 'midedit' ? ['blackout', 'blackout', 'days', 'longday', 'rpw', 'rebuild'] : ['blackout', 'blackout', 'days', 'days', 'daycount', 'longday', 'racedate', 'rpw', 'goal', 'birthday', 'limits', 'rebuild', 'stop']));
      eventTag = ev;
      let restarted = false;
      try {
        if (ev === 'blackout') {
          const bo = L.blackoutsOf(a); const dow = pick(ALL); const adding = !bo.includes(dow);
          if (!(adding && 7 - bo.length - 1 < L.MIN_OPEN_DAYS)) {
            const next = adding ? [...bo, dow].sort((x: any, y: any) => x - y) : bo.filter((d: any) => d !== dow);
            await A.blackoutEdit(store, plan, a, next, now, c.sessions);
            eventTag = `blackout ${adding ? '+' : '-'}${dow}`;
          }
        } else if (ev === 'days' || ev === 'daycount') {
          const bo = L.blackoutsOf(a); const lift = L.scheduleDays(plan); const open = ALL.filter((d: any) => !bo.includes(d));
          const n = ev === 'days' ? lift.length : pick([2, 3, 4, 5].filter((x: any) => x !== lift.length));
          const picks = [...open].sort(() => R() - 0.5).slice(0, Math.min(n, open.length)).sort((x: any, y: any) => x - y);
          if (picks.length >= 2 && picks.length <= 5) {
            await A.liftDaysEdit(store, plan, a, picks, picks.length === lift.length, now, c.sessions);
            eventTag = `${ev} ${picks.join('')}`;
          }
        } else if (ev === 'rebuild') {
          const s = L.withSchedule(a);
          await store.savePlan(A.replaceRuns(L.buildRulePlan(s, now), s, now, c.sessions).plan);
        } else if (ev === 'longday' || ev === 'racedate' || ev === 'rpw' || ev === 'goal') {
          const f = L.formFromRunner(c.runner, a);
          const bo = L.blackoutsOf(a);
          if (ev === 'longday') f.longRunDay = pick(ALL.filter((d: any) => !bo.includes(d)));
          if (ev === 'rpw') { f.runsPerWeek = f.runsPerWeek === 3 ? 4 : 3; }
          if (ev === 'racedate') f.raceDate = R() < 0.3 ? '' : iso(dayAt(monday, 7 * pick([1, 2, 3, 5, 8, 12]) + pick(ALL)));
          if (ev === 'goal') { f.goal = pick(['first_5k', '5k', '10k', 'half']); if (R() < 0.5) f.ability = pick(['none', 'run_5min', 'run_15min', 'run_30min', 'run_60min']); }
          if (bo.includes(f.longRunDay)) f.longRunDay = ALL.find((d: any) => !bo.includes(d));
          eventTag = `${ev} ${JSON.stringify({ g: f.goal, a: f.ability, n: f.runsPerWeek, l: f.longRunDay, r: f.raceDate })}`;
          const restart = c.runner.goal !== f.goal || c.runner.ability !== f.ability;
          await L.saveRunner(store, { profile: c.profile, plan, sessions: c.sessions }, f, now, buildPlan);
          if (ev === 'rpw') st.rpwChangedAt = w;
          if (restart) {
            const nr = (await ctx()).runner; restarted = true; changedProgram = true;
            st.bestDoneMin = null; st.bestLong = null; st.builtCont = Math.max(ABILITY_MIN[nr.ability], 1); st.builtContDone = st.builtCont; st.easyStreakSinceSkip = 0;
            st.programStartW = w; st.rpwChangedAt = null; st.raceWeekAt = null;
            st.under16AtStart = now.getFullYear() - a.birthYear < 16;
          }
        } else if (ev === 'birthday') {
          await store.saveProfile('Sim', { ...a, birthYear: pick([startYear - 14, startYear - 35, startYear - 60]) });
        } else if (ev === 'limits') {
          await store.saveProfile('Sim', { ...a, limitations: (a.limitations || []).includes('knees') ? [] : ['knees'] });
        } else if (ev === 'stop') {
          await L.stopRunner(store, { profile: c.profile, plan });
          st.stopped = true; changedProgram = true;
        }
      } catch (e: any) { eventTag += ` (rejected: ${String(e.message).slice(0, 40)})`; }
      const c2 = await ctx();
      if (ev === 'birthday' || ev === 'limits') {
        if (JSON.stringify(c2.runner) !== JSON.stringify(c.runner)) V('A13 runner profile changed on birthday/limitations edit', `${id} w${w}`);
        const p1 = L.planRunWeek(c.runner, c.answers, now), p2 = L.planRunWeek(c2.runner, c2.answers, now);
        if (JSON.stringify(p1) !== JSON.stringify(p2)) V('A13 program week changed on birthday/limitations edit', `${id} w${w} ${ev}`);
      }
      if (c2.runner) {
        const post = planRuns(c2.plan);
        const placing = /^(blackout [+-]|days \d|daycount \d|rebuild|longday|racedate|rpw|goal)/.test(eventTag) && !/rejected/.test(eventTag);
        // By the checker's own record of what was done (60% of the planned run), on the day it was logged.
        const stillToDo = (() => { const used = new Set(); return post.filter((r: any) => { const l = logs.find((x: any) => x.done && !used.has(x) && x.kind === r.run.kind); if (l) { used.add(l); return false; } return true; }); })();
        for (const d of logs.filter((l: any) => l.done && L.isHardRun(l.kind))) {
          for (const r of stillToDo) if (!placing && L.isHardRun(r.run.kind) && r.dow === d.dow + 1) V('INFO a hard run still to do sits the day after a hard run done on another day than planned (nothing was placed again)', `${id} w${w} event=${eventTag} done=${d.kind}@${d.dow} todo=${r.run.kind}@${r.dow}`);
          for (const r of stillToDo) if (placing && L.isHardRun(r.run.kind) && r.dow === d.dow + 1) V('MIDWEEK re-placement puts a hard run the day after a hard run already DONE this week', `${id} w${w} event=${eventTag} done=${d.kind}@${d.dow} new=${r.run.kind}@${r.dow}`);
        }
        const used = new Set();
        const notDone = post.filter((r: any) => { const l = logs.find((x: any) => x.done && !used.has(x) && x.kind === r.run.kind); if (l) { used.add(l); return false; } return true; });
        const past = notDone.filter((r: any) => r.dow < eventDow);
        if (past.length && !restarted) {
          const onlyRace = past.every((r: any) => r.run.kind === 'race');
          V(placing ? (onlyRace ? 'INFO race day already gone and not logged stays on race day' : 'MIDWEEK re-placement leaves a not-done run on a day already gone') : 'INFO a not-done run sits on a day already gone (nothing was placed again)', `${id} w${w} event=${eventTag} past=${past.map((r: any) => r.run.kind + '@' + r.dow)}`);
        }
        const dupLong = logs.some((l: any) => l.done && l.kind === 'long') && notDone.some((r: any) => r.run.kind === 'long' && r.dow >= eventDow);
        if (dupLong && !restarted) V('MIDWEEK re-placement offers the long run again after it was already done this week', `${id} w${w} event=${eventTag}`);
        // When the edit changed which runs the week has, or how long they are (a race date added, moved or taken away, the runs a week),
        // a run that was done may no longer be one of them, or no longer be long enough to count for one.
        const sameWeek = weekKey(c2.runner, c2.answers) === kindsBefore;
        if (!restarted && !sameWeek && (L.weekParts(c2.plan, c2.sessions, now).done < tallyBefore || doneCover(post) < coverBefore)) V('INFO done tally lower after an edit that changed which runs the week has', `${id} w${w} event=${eventTag} [${post.map((r: any) => `${r.dow}:${r.run.kind}`).join(' ')}] logs=${logs.map((l: any) => `${l.dow}:${l.kind}${l.done ? '✓' : ''}`).join(' ')}`);
        if (!restarted && sameWeek) {
          if (L.weekParts(c2.plan, c2.sessions, now).done < tallyBefore) V('the done tally went DOWN across a mid-week change', `${id} w${w} event=${eventTag} ${tallyBefore} -> ${L.weekParts(c2.plan, c2.sessions, now).done} [${post.map((r: any) => `${r.dow}:${r.run.kind}`).join(' ')}] logs=${logs.map((l: any) => `${l.dow}:${l.kind}${l.done ? '✓' : ''}`).join(' ')}`);
          if (doneCover(post) < coverBefore) V('a done run is no longer on the plan after a mid-week change', `${id} w${w} event=${eventTag} [${post.map((r: any) => `${r.dow}:${r.run.kind}`).join(' ')}] logs=${logs.map((l: any) => `${l.dow}:${l.kind}${l.done ? '✓' : ''}`).join(' ')}`);
        }
        chk = checkPlan(c2, monday, now, `after-event(${eventTag})`, w) || chk;
      }
      if (trace) trace(`      ${'Mon,Tue,Wed,Thu,Fri,Sat,Sun'.split(',')[eventDow]}: ${eventTag}${c2.runner && chk ? ` -> ${chk.desc}` : ' -> running plan stopped'}`);
      if (c2.runner) for (const item of planRuns(c2.plan)) if (item.dow >= eventDow && !done.some((d: any) => d.dow === item.dow)) await doOne(item, monday);
    } else if (c.runner) {
      for (const item of planRuns(c.plan)) await doOne(item, monday);
    }
    // an extra unplanned run now and then
    if (randomish && c.runner && R() < 0.15) {
      const m = pick([15, 25, 40]);
      await logRun(manualEntry(null, m, R() < 0.5, pick(['easy', 'hard', null])), null, monday, pick(ALL), 7, { kind: 'free', plannedDow: null, credit: m, done: true, full: true });
    }

    // restart a stopped running plan a couple of weeks later
    const end = await ctx();
    if (!end.runner && st.stopped && R() < 0.5) {
      const f = { goal: opts.goal, ability: opts.ability, runsPerWeek: opts.rpw, longRunDay: ALL.find((d: any) => !L.blackoutsOf(end.answers).includes(d)), raceDate: '', surface: 'outdoor' };
      try {
        await L.saveRunner(store, { profile: end.profile, plan: end.plan, sessions: end.sessions }, f, dayAt(monday, 6, 20), buildPlan);
        st.stopped = false; st.bestDoneMin = null; st.bestLong = null; st.builtCont = ABILITY_MIN[opts.ability]; st.builtContDone = st.builtCont; st.easyStreakSinceSkip = 0;
        st.programStartW = w + 1; st.rpwChangedAt = null; st.raceWeekAt = null; changedProgram = true;
        st.under16AtStart = dayAt(monday, 6, 20).getFullYear() - end.answers.birthYear < 16;
        if (trace) trace('      Sunday: running plan started again');
      } catch { /* e.g. half not available */ }
    }

    // ---- bookkeeping for next week's assertions ----
    const fin = await ctx();
    const actual = Math.round(logs.reduce((s: any, l: any) => s + l.credit, 0));
    st.actual.set(w, actual);
    st.longest.set(w, Math.max(0, ...logs.map((l: any) => Math.round(l.credit))));
    if (logs.length) st.lastRanWeek = w;
    // History never loses a logged run.
    const have = new Set(fin.sessions.filter((s: any) => (s.cardio || []).some((x: any) => x.run)).map((s: any) => s.id));
    for (const s of st.allSids) if (!have.has(s)) { V('a logged run is missing from the history', `${id} w${w} ${s}`); break; }
    if (opts.eachWeek) await opts.eachWeek(fin, dayAt(monday, 6, 22));
    if (fin.runner && chk) {
      const finalRuns = planRuns(fin.plan);
      const finalMin = finalRuns.reduce((s: any, r: any) => s + L.runningMinutes(r.run), 0);
      const allDone = doneCount >= finalRuns.length && finalRuns.length > 0;
      if (allDone) st.bestDoneMin = Math.max(st.bestDoneMin || 0, finalMin);
      for (const r of finalRuns) { st.builtCont = Math.max(st.builtCont, contiguousMin(r.run)); if (r.run.kind === 'long') st.bestLong = Math.max(st.bestLong || 0, L.runningMinutes(r.run)); }
      st.builtContDone = Math.max(st.builtContDone, contDone);
      st.prevPlanHard = finalRuns.filter((r: any) => L.isHardRun(r.run.kind)).map((r: any) => r.dow);
      st.prevLoggedHard = hardLogged;
      st.prevWeekStart = monday;
      const allEasy = allDone && efforts.length >= finalRuns.length && efforts.every((e: any) => e === 'easy');
      st.easyStreakSinceSkip = allEasy ? st.easyStreakSinceSkip + 1 : 0;
      const rwEnd = L.planRunWeek(fin.runner, fin.answers, dayAt(monday, 6, 22));
      const fullCover = (() => { const used = new Set(); return finalRuns.every((r: any) => { const l = logs.find((x: any) => x.full && x.done && !used.has(x) && x.kind === r.run.kind); if (l) used.add(l); return Boolean(l); }); })();
      st.prev = { w, offered: finalRuns.length, allOfferedDone: fullCover, anyHard: efforts.includes('hard'), leftOff: Math.max(0, rwEnd.runs.length - finalRuns.length), changedProgram, desc: chk.desc };
      st.history.push({ w, step: fin.runner.step, mins: finalMin, actual, runs: finalRuns.map((r: any) => `${r.dow}:${r.run.kind}${L.runningMinutes(r.run)}`).join(' ') });
      if (trace) trace(`      really run: ${actual} min in ${logs.length} run(s) [${logs.map((l: any) => `${'MTWTFSS'[l.dow]}:${l.kind}${Math.round(l.credit)}${l.done ? '' : '(short)'}`).join(' ')}]${offeredAtOpen && leftOffAtOpen ? `; ${leftOffAtOpen} left off at open` : ''}`);
    } else { st.prevPlanHard = null; st.prevLoggedHard = []; st.prevWeekStart = null; st.prev = null; st.history.push({ w, step: null, actual }); }
  }
  return { id, history: st.history, final: await ctx() };
}

/** How many weeks a program needs to run to its end and a little beyond, by the final branch's plan lengths. */
export function horizon(H: any, opts: any) {
  const startYear = parse(opts.start || '2026-01-05').getFullYear();
  const mods = ({ normal: [35, []], age14: [14, []], age60: [60, []], knees: [35, ['knees']] } as Record<string, [number, string[]]>)[opts.mod] || [35, []];
  const m = { birthYear: startYear - mods[0], limitations: mods[1] };
  const now = parse(opts.start || '2026-01-05');
  const pace = H.runnerPace(m, now);
  const total = H.programWeeks({ goal: opts.goal, ability: opts.ability, runsPerWeek: opts.rpw, ...pace }, m, now);
  // A race that comes early is followed by building on to the end of the program, which is no later than this.
  return Math.max(34, Math.min(80, total + 8));
}

