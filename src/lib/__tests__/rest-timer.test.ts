import { describe, expect, it } from '@jest/globals';

import { addRest, buzzDue, restGone, restLeft, restSecondsFor, startRest, workoutSeconds } from '../rest-timer';

const t0 = Date.parse('2026-12-07T18:00:00Z');

describe('restSecondsFor', () => {
  it('rests longest after big leg lifts and shortest after small moves and core', () => {
    expect(restSecondsFor({ name: 'Goblet squat', weightLb: 40 })).toBe(120);
    expect(restSecondsFor({ name: 'Romanian deadlift', weightLb: 65 })).toBe(120);
    expect(restSecondsFor({ name: 'Dumbbell bench press', weightLb: 30 })).toBe(90);
    expect(restSecondsFor({ name: 'Glute bridge', weightLb: null })).toBe(90);
    expect(restSecondsFor({ name: 'Dumbbell lateral raise', weightLb: 5 })).toBe(60);
    expect(restSecondsFor({ name: 'Dead bug', weightLb: null })).toBe(60);
    expect(restSecondsFor({ name: 'Farmer hold', timed: true, weightLb: 40 })).toBe(60);
  });
});

describe('the rest clock', () => {
  it('goes by the clock, so a locked phone comes back to the right time', () => {
    const rest = startRest(t0, 90);
    expect(restLeft(rest, t0)).toBe(90);
    expect(restLeft(rest, t0 + 60_400)).toBe(30);
    expect(restLeft(rest, t0 + 90_000)).toBe(0);
    expect(restLeft(rest, t0 + 600_000)).toBe(0);
  });
  it('is never longer than it was when the phone’s clock is set back', () => {
    expect(restLeft(startRest(t0, 90), t0 - 3_600_000)).toBe(90);
  });
  it('adds 30 seconds, from now once the time is up', () => {
    const rest = startRest(t0, 60);
    expect(restLeft(addRest(rest, t0 + 10_000, 30), t0 + 10_000)).toBe(80);
    expect(restLeft(addRest(rest, t0 + 75_000, 30), t0 + 75_000)).toBe(30);
  });
  it('buzzes only as the rest ends, and leaves the bar up for a minute', () => {
    const rest = startRest(t0, 60);
    expect(buzzDue(rest, t0 + 59_900)).toBe(false);
    expect(buzzDue(rest, t0 + 60_200)).toBe(true);
    expect(buzzDue(rest, t0 + 200_000)).toBe(false);
    expect(restGone(rest, t0 + 100_000)).toBe(false);
    expect(restGone(rest, t0 + 121_000)).toBe(true);
  });
});

describe('workoutSeconds', () => {
  it('adds this sitting to the ones before', () => {
    expect(workoutSeconds(600, t0, t0 + 90_500)).toBe(690);
    expect(workoutSeconds(600, t0, t0 - 5000)).toBe(600);
  });
});
