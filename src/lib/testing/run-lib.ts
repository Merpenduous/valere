// Every function the simulator (run-sim.ts) calls, as one object. The
// simulator takes the app's functions as an argument, so the same checker can
// be pointed at any version of them; this is the version in this folder.
// Test support only: nothing in the app imports it.
import * as cardio from '../cardio';
import * as plan from '../plan';
import * as run from '../run';
import * as runLog from '../run-log';
import * as runPlan from '../run-plan';
import * as runProgram from '../run-program';
import * as runTimer from '../run-timer';
import * as runnerSetup from '../runner-setup';

export function runLib(): Record<string, unknown> {
  return { ...plan, ...run, ...runProgram, ...runPlan, ...runnerSetup, ...runLog, ...runTimer, ...cardio };
}
