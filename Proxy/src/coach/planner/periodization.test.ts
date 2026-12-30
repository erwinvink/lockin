import assert from "node:assert/strict";
import test from "node:test";
import { buildCoachContext } from "./build-coach-context";
import { computePeriodization } from "./periodization";
import { runningGuardrails } from "./running-guardrails";
import { POST_RACE_STRENGTH_TEXT } from "./season";
import type { CoachRequest, PlannedSession, RunSummary, TrainingLog } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
const BLOCK_START = "2026-07-06T00:00:00.000Z"; // a Monday

/** Local midnight of block day `day` (1-based) of block week `week`. */
function blockDay(week: number, day: number): string {
  return new Date(Date.parse(BLOCK_START) + ((week - 1) * 7 + (day - 1)) * DAY_MS).toISOString();
}

/** A week of four runs (easy, tempo, long, easy) totalling `km`; weeks <= 0 are before the block. */
function weekOfRuns(week: number, km: number): RunSummary[] {
  const parts: Array<[number, number, string]> = [
    [1, 0.2, "easy"],
    [3, 0.25, "tempo"],
    [5, 0.4, "long"],
    [6, 0.15, "easy"]
  ];
  return parts.map(([day, share, kind]) => ({
    completedAt: new Date(Date.parse(blockDay(week, day)) + 8 * 60 * 60 * 1000).toISOString(),
    distanceKm: Math.round(km * share * 10) / 10,
    movingSeconds: Math.round(km * share * 360),
    elevationGainM: 100,
    kind
  }));
}

function runsFor(weeklyKm: Record<number, number>): RunSummary[] {
  return Object.entries(weeklyKm).flatMap(([week, km]) => weekOfRuns(Number(week), km));
}

function request(options: {
  weekStart: string;
  weeklyKm?: Record<number, number>;
  raceDate?: string;
  raceDistanceKm?: number;
  planBlockStartedAt?: string | null;
  trainingLogs?: TrainingLog[];
  plannedSessions?: PlannedSession[];
  running?: boolean;
}): CoachRequest {
  return {
    model: "test-model",
    baseline: { pullUps: 8, pushUps: 30, plankSeconds: 90 },
    goals: { pullUps: 20, pushUps: 60, plankSeconds: 180 },
    profileNotes: "",
    weekStart: options.weekStart,
    weeklySessions: 3,
    trainingDays: [],
    trainingDayOffsets: [],
    equipment: ["pullUpBar"],
    targetDate: "2027-07-01T00:00:00Z",
    trainingLogs: options.trainingLogs ?? [],
    plannedSessions: options.plannedSessions ?? [],
    ...(options.planBlockStartedAt === null ? {} : { planBlockStartedAt: options.planBlockStartedAt ?? BLOCK_START }),
    running: options.running === false
      ? undefined
      : {
          raceGoal: { name: "Trail 75K", raceDate: options.raceDate ?? "2026-12-12T00:00:00Z", distanceKm: options.raceDistanceKm ?? 75, elevationGainM: 3000 },
          baselineWeeklyKm: 40,
          longestRecentRunKm: 20,
          runningDays: [],
          runningDayOffsets: [],
          recentRuns: runsFor(options.weeklyKm ?? {})
        }
  };
}

function periodization(req: CoachRequest) {
  const now = new Date(Date.parse(req.weekStart) + 2 * 60 * 60 * 1000);
  const context = buildCoachContext(req, now);
  assert.ok(context.periodization);
  return context.periodization;
}

const STEADY = { [-3]: 40, [-2]: 40, [-1]: 40, 0: 40, 1: 42, 2: 45, 3: 48 };

test("three loading weeks since the block start make block week 4 a planned recovery week", () => {
  const result = periodization(request({ weekStart: blockDay(4, 1), weeklyKm: STEADY }));

  assert.equal(result.blockWeek, 4);
  assert.equal(result.loadingWeeksSinceRecovery, 3);
  assert.equal(result.recoveryWeekDue, true);
  assert.match(result.recoveryWeekReason, /3 loading weeks since the block start: block week 4 is a planned recovery week/);
  assert.ok(result.recoveryWeekReason.endsWith("Running and strength both back off together this week."), result.recoveryWeekReason);
  assert.deepEqual(result.recentWeeks.map((week) => week.classification), ["loading", "loading", "loading"]);
  // The four block weeks before week 4 (weeks 0-3) average 43.75 km.
  assert.equal(result.recoveryWeeks[0].referenceWeeklyKm, 43.8);
  assert.equal(result.recoveryWeeks[0].weeklyKmCap, 32.9, "75% of 43.8 km");
  assert.deepEqual(result.recoveryWeeks[0].targetWeeklyKm, { low: 26.3, high: 32.9 });
  assert.equal(result.recoveryWeeks[0].longRunCapKm, 13.4, "70% of the 19.2 km long run");
  assert.equal(result.recoveryWeeks[0].maxQualityRuns, 1);
  assert.equal(result.recoveryWeeks[0].startsAt, BLOCK_START.replace("07-06", "07-27"));
});

test("a race in a loading week is not the recovery week's long-run reference", () => {
  const req = request({ weekStart: blockDay(4, 1), weeklyKm: STEADY });
  req.running!.recentRuns.push({ completedAt: new Date(Date.parse(blockDay(2, 7)) + 8 * 60 * 60 * 1000).toISOString(), distanceKm: 30, movingSeconds: 10800, elevationGainM: 600, kind: "race" });
  const result = periodization(req);

  assert.equal(result.recoveryWeekDue, true);
  assert.equal(result.recoveryWeeks[0].longRunCapKm, 13.4, "70% of the 19.2 km training long run, not of the 30 km race");
});

// Training weeks are calendar weeks (training-weeks.ts), whatever day the plan started on.
test("a plan that starts on a Thursday has its recovery week from Monday to Sunday", () => {
  const at = (week: number, day: number, planBlockStartedAt = blockDay(1, 4)) =>
    periodization(request({ weekStart: blockDay(week, day), weeklyKm: STEADY, planBlockStartedAt }));

  assert.equal(at(3, 7).recoveryWeekDue, false, "the Sunday before it");
  const monday = at(4, 1);
  assert.equal(monday.blockWeek, 4);
  assert.equal(monday.recoveryWeekDue, true);
  assert.equal(monday.recoveryWeeks[0].startsAt, blockDay(4, 1));
  assert.equal(monday.recoveryWeeks[0].endsAt, blockDay(5, 1));
  assert.equal(at(4, 7).recoveryWeekDue, true, "its own Sunday");

  // From Friday on, the plan's first training week is the next one.
  assert.equal(at(4, 1, blockDay(0, 5)).blockWeek, 4);
  assert.equal(at(4, 1, blockDay(0, 5)).recoveryWeekDue, true);
  assert.equal(at(4, 1, blockDay(0, 4)).blockWeek, 5);
});

test("a first week that began before the plan is not taken for a rest because it is short", () => {
  const shortFirstWeek = (planBlockStartedAt: string) =>
    periodization(request({ weekStart: blockDay(4, 1), weeklyKm: { ...STEADY, 1: 20 }, planBlockStartedAt }));

  const thursday = shortFirstWeek(blockDay(1, 4));
  assert.deepEqual(thursday.recentWeeks.map((week) => week.classification), ["loading", "loading", "loading"]);
  assert.equal(thursday.recoveryWeekDue, true, "week 4 stays the easier week, with the timed 5K in it");
  const monday = shortFirstWeek(blockDay(1, 1));
  assert.equal(monday.recentWeeks[0].classification, "low_volume", "a whole week of the plan at half the volume is one");
  assert.equal(monday.recoveryWeekDue, false);
});

test("two loading weeks are not enough yet", () => {
  const result = periodization(request({ weekStart: blockDay(3, 2), weeklyKm: STEADY }));

  assert.equal(result.loadingWeeksSinceRecovery, 2);
  assert.equal(result.recoveryWeekDue, false);
  assert.match(result.recoveryWeekReason, /2 loading weeks since the block start/);
  // This third week makes it three, so the last planned day, the Monday after it, is the first easier one.
  assert.deepEqual(result.recoveryWeeks[0].dayOffsets, [6]);
  assert.deepEqual(periodization(request({ weekStart: blockDay(2, 2), weeklyKm: STEADY })).recoveryWeeks, [], "a week earlier there is none in sight");
});

test("the decision is the same on every night of the recovery week", () => {
  for (const day of [1, 3, 5, 7]) {
    const weeklyKm = { ...STEADY, 4: 30 };
    const result = periodization(request({ weekStart: blockDay(4, day), weeklyKm }));
    assert.equal(result.recoveryWeekDue, true, `block day ${day}`);
    assert.equal(result.recoveryWeeks[0].weeklyKmCap, 32.9, `stable cap on block day ${day}`);
  }
});

test("a low-volume week (illness, travel) resets the count", () => {
  const result = periodization(request({ weekStart: blockDay(4, 1), weeklyKm: { ...STEADY, 2: 20 } }));

  assert.deepEqual(result.recentWeeks.map((week) => week.classification), ["loading", "low_volume", "loading"]);
  assert.equal(result.loadingWeeksSinceRecovery, 1);
  assert.equal(result.recoveryWeekDue, false);
  assert.equal(result.lastUnloadingWeek?.blockWeek, 2);
});

test("a reactive offload (pain or very weak feedback; for a strength-only athlete also a deloaded session) resets the count", () => {
  const painLog: TrainingLog = {
    sessionId: "s", completedAt: blockDay(2, 3), pullUps: 8, pushUps: 30, plankSeconds: 90,
    loggedPullUps: true, loggedPushUps: true, loggedPlankSeconds: true, rpe: 7, painLevel: 5, fatigueLevel: 5, notes: ""
  };
  const withPain = periodization(request({ weekStart: blockDay(4, 1), weeklyKm: STEADY, trainingLogs: [painLog] }));
  assert.equal(withPain.recentWeeks[1].classification, "reactive_offload");
  assert.match(withPain.recentWeeks[1].note, /pain 5\/10/);
  assert.equal(withPain.recoveryWeekDue, false);

  const deloaded: PlannedSession = {
    id: "d", scheduledDate: blockDay(3, 2), title: "Pull strength", focus: "pull", status: "deload",
    exercises: [{ exercise: "pullUp", sets: 2, targetReps: 4, targetSeconds: 0, plannedEffortLabel: "light" }]
  };
  // A deloaded strength session is a strength-side signal: it resets a
  // strength-only athlete's count, never a hybrid athlete's running count (Task 8 review).
  const strengthOnlyDeload = periodization(request({ weekStart: blockDay(4, 1), running: false, plannedSessions: [deloaded] }));
  assert.equal(strengthOnlyDeload.recentWeeks.at(-1)?.classification, "reactive_offload");
  assert.equal(strengthOnlyDeload.loadingWeeksSinceRecovery, 0);
  const hybridDeload = periodization(request({ weekStart: blockDay(4, 1), weeklyKm: STEADY, plannedSessions: [deloaded] }));
  assert.equal(hybridDeload.recentWeeks[2].classification, "loading", hybridDeload.recentWeeks[2].note);
  assert.equal(hybridDeload.recoveryWeekDue, true);
});

test("a recovery week that was done resets the cycle; one trained through does not", () => {
  const followed = { ...STEADY, 4: 30, 5: 46, 6: 48, 7: 50 };
  assert.equal(periodization(request({ weekStart: blockDay(7, 1), weeklyKm: followed })).recoveryWeekDue, false);
  const again = periodization(request({ weekStart: blockDay(8, 1), weeklyKm: followed }));
  assert.equal(again.recoveryWeekDue, true);
  assert.match(again.recoveryWeekReason, /since the last unloading week \(block week 4: planned recovery week, done lighter\)/);

  const ignored = periodization(request({ weekStart: blockDay(5, 1), weeklyKm: { ...STEADY, 4: 48 } }));
  assert.equal(ignored.recentWeeks.at(-1)?.note, "planned recovery week trained through (48 km)");
  assert.equal(ignored.loadingWeeksSinceRecovery, 4);
  assert.equal(ignored.recoveryWeekDue, true, "still needs its recovery week");
});

/** Block week 4 of a 5K goal whose current time is an estimate, about 15 km a week. */
const LOW_VOLUME = { [-3]: 14, [-2]: 14, [-1]: 14, 0: 14, 1: 14, 2: 15, 3: 17 };

function fiveKRequest(weekStart: string, weeklyKm: Record<number, number>, plannedSessions: PlannedSession[] = []): CoachRequest {
  return request({ weekStart, weeklyKm, plannedSessions, raceDate: "2028-07-01T00:00:00Z", raceDistanceKm: 5 });
}

function plannedRunOn(scheduledDate: string, title: string, distanceKm: number, status = "planned"): PlannedSession {
  return { id: `${title}-${scheduledDate}`, scheduledDate, title, focus: "mixed", status, exercises: [], discipline: "running", runKind: title === "5K test" ? "intervals" : "easy", distanceKm };
}

test("a recovery week with a timed 5K has room for it and three easy runs, also at a low volume", () => {
  const recoveryKm = (day: number, sessions: PlannedSession[] = [], weeklyKm: Record<number, number> = LOW_VOLUME, measured = false) => {
    const req = fiveKRequest(blockDay(4, day), weeklyKm, sessions);
    if (measured) Object.assign(req.running!.raceGoal, { goalSeconds: 1050, currentSeconds: 1500, currentMeasuredAt: blockDay(2, 1) });
    for (const session of sessions.filter((entry) => entry.status === "completed")) {
      req.running!.recentRuns.push({ completedAt: session.scheduledDate, distanceKm: session.distanceKm!, movingSeconds: 2900, elevationGainM: 0, kind: "intervals" });
    }
    const context = buildCoachContext(req, new Date(Date.parse(req.weekStart) + 2 * 60 * 60 * 1000));
    const guardrails = runningGuardrails(context);
    const recovery = context.periodization!.recoveryWeeks[0];
    assert.equal(guardrails.phase.recoveryWeeks[0].weeklyKmCap, recovery.weeklyKmCap, "the coach reads the limit that is enforced");
    // On Monday it is the limit of the plan as a whole; later in the week it holds for the days left of it.
    const limit = guardrails.weeklyVolume;
    if (day === 1) assert.ok(limit.kind === "capped" && limit.capKm === recovery.weeklyKmCap);
    return { capKm: recovery.weeklyKmCap, basis: "basis" in limit ? limit.basis : "", target: recovery.targetWeeklyKm };
  };
  const due = recoveryKm(1);
  assert.equal(due.capKm, 17, "8 km for the test and 9 km easy instead of 75% of 15 km");
  assert.deepEqual(due.target, { low: 14, high: 17 });
  assert.match(due.basis, /room for the timed 5K/);
  assert.equal(recoveryKm(3, [plannedRunOn(blockDay(4, 3), "5K test", 8)]).capKm, 17, "on the test day the easy runs after it still fit");
  assert.equal(recoveryKm(4, [plannedRunOn(blockDay(4, 3), "5K test", 8, "completed")]).capKm, 17, "the days after it stay as planned");
  const usual = recoveryKm(1, [], LOW_VOLUME, true);
  assert.equal(usual.capKm, 11.3, "no test this week: 75% as always");
  assert.doesNotMatch(usual.basis, /timed 5K/);
  assert.equal(recoveryKm(1, [], STEADY).capKm, 32.9, "enough room already");
});

test("a recovery week with the timed 5K in it counts as done, so no second one follows", () => {
  const kmInWeek4 = (easyKm: number, title: string, status = "completed") => {
    const req = fiveKRequest(blockDay(5, 1), LOW_VOLUME, [plannedRunOn(blockDay(4, 3), title, 8, status)]);
    const done = (day: number, distanceKm: number, kind: string): RunSummary =>
      ({ completedAt: new Date(Date.parse(blockDay(4, day)) + 8 * 60 * 60 * 1000).toISOString(), distanceKm, movingSeconds: distanceKm * 380, elevationGainM: 0, kind });
    req.running!.recentRuns.push(done(1, 3.5, "easy"), done(3, 8.2, "intervals"), done(5, easyKm, "easy"), done(7, easyKm, "easy"));
    return periodization(req);
  };
  assert.equal(kmInWeek4(3.3, "5K test").recentWeeks.at(-1)?.classification, "recovery");
  assert.equal(kmInWeek4(3.3, "5K test").recoveryWeekDue, false);
  assert.equal(kmInWeek4(3.3, "Intervals").recoveryWeekDue, true, "without a test the same kilometres were no recovery week");
  assert.equal(kmInWeek4(3.3, "5K test", "missed").recoveryWeekDue, true, "a test that was not run changes nothing");
  assert.equal(kmInWeek4(3.3, "5K test", "planned").recoveryWeekDue, true);
  assert.equal(kmInWeek4(6, "5K test").recoveryWeekDue, true, "a full week around the test was trained through");
});

test("a session on the first day of a week stays in that week after the clocks change", () => {
  // Local midnight comes an hour earlier once summer time has started, and an hour later when it ends.
  const testInWeek4 = (hours: number) => {
    const midnight = new Date(Date.parse(blockDay(4, 1)) + hours * 60 * 60 * 1000).toISOString();
    const req = fiveKRequest(blockDay(5, 1), LOW_VOLUME, [plannedRunOn(midnight, "5K test", 8, "completed")]);
    req.running!.recentRuns.push(...weekOfRuns(4, 21));
    return periodization(req).recentWeeks.at(-1)?.classification;
  };
  assert.deepEqual([0, -1, 1].map(testInWeek4), ["recovery", "recovery", "recovery"]);
});

test("a recovery week stays recognised when its first day still held a long run", () => {
  // Day 1 of block week 4 was planned the night before, as a loading day.
  const runs = runsFor({ ...STEADY, 5: 46, 6: 47 });
  runs.push(
    { completedAt: `${blockDay(4, 1).slice(0, 10)}T08:00:00.000Z`, distanceKm: 20, movingSeconds: 7200, elevationGainM: 300, kind: "long" },
    { completedAt: `${blockDay(4, 3).slice(0, 10)}T08:00:00.000Z`, distanceKm: 8, movingSeconds: 2900, elevationGainM: 50, kind: "easy" },
    { completedAt: `${blockDay(4, 5).slice(0, 10)}T08:00:00.000Z`, distanceKm: 13, movingSeconds: 4700, elevationGainM: 100, kind: "long" },
    { completedAt: `${blockDay(4, 7).slice(0, 10)}T08:00:00.000Z`, distanceKm: 8, movingSeconds: 2900, elevationGainM: 50, kind: "easy" }
  );
  const req = request({ weekStart: blockDay(7, 1), weeklyKm: {} });
  req.running!.recentRuns = runs;

  const result = periodization(req);

  assert.equal(result.recentWeeks.find((week) => week.blockWeek === 4)?.classification, "recovery", "49 km in total, 29 km after day 1");
  assert.equal(result.recoveryWeekDue, false);
});

test("the taper, the post-race weeks and a reactive state replace the planned recovery week", () => {
  const taper = periodization(request({ weekStart: blockDay(4, 1), weeklyKm: STEADY, raceDate: "2026-08-12T00:00:00Z" }));
  assert.equal(taper.recoveryWeekDue, false);
  assert.match(taper.recoveryWeekReason, /The race is 16 days away: the taper takes the place of planned recovery weeks/);

  const painNow: TrainingLog = {
    sessionId: "s", completedAt: new Date(Date.parse(blockDay(4, 1)) - 6 * 60 * 60 * 1000).toISOString(), pullUps: 8, pushUps: 30,
    plankSeconds: 90, loggedPullUps: true, loggedPushUps: true, loggedPlankSeconds: true, rpe: 7, painLevel: 6, fatigueLevel: 5, notes: ""
  };
  // The pain log falls on the last day of week 3, so week 3 is a reactive offload as well.
  const reactive = periodization(request({ weekStart: blockDay(4, 1), weeklyKm: STEADY, trainingLogs: [painNow] }));
  assert.equal(reactive.recoveryWeekDue, false);
});

// The post-race window follows the race (season.ts): 7 days after 21 km, 25 after 100 km.
function daysBeforeBlockStart(days: number): string {
  return new Date(Date.parse(BLOCK_START) - days * DAY_MS).toISOString();
}

test("after a 21 km race on day 10 nothing is post-race any more", () => {
  const result = periodization(request({ weekStart: BLOCK_START, weeklyKm: STEADY, raceDate: daysBeforeBlockStart(10), raceDistanceKm: 21 }));

  assert.doesNotMatch(result.recoveryWeekReason, /post-race/);
  assert.match(result.recoveryWeekReason, /0 loading weeks since the block start/);
});

test("after a 100 km race on day 20 the post-race treatment still applies", () => {
  const today = periodization(request({ weekStart: BLOCK_START, weeklyKm: STEADY, raceDate: daysBeforeBlockStart(20), raceDistanceKm: 100 }));
  assert.equal(today.recoveryWeekDue, false);
  assert.equal(today.recoveryWeekReason, `The race was 20 days ago: running recovers first while ${POST_RACE_STRENGTH_TEXT}; the post-race window replaces the planned recovery week.`);

  // Block week 1 started 16 days after the race: a post-race week, not a loading week.
  const nextWeek = periodization(request({ weekStart: blockDay(2, 1), weeklyKm: STEADY, raceDate: daysBeforeBlockStart(16), raceDistanceKm: 100 }));
  assert.deepEqual(nextWeek.recentWeeks.map((week) => [week.blockWeek, week.classification, week.note]), [[1, "taper_or_race", "post-race"]]);
});

test("without a block start planned recovery weeks are off", () => {
  const result = periodization(request({ weekStart: blockDay(4, 1), weeklyKm: STEADY, planBlockStartedAt: null }));

  assert.equal(result.recoveryWeekDue, false);
  assert.equal(result.blockWeek, null);
  assert.match(result.recoveryWeekReason, /No plan block start/);
});

test("a strength-only athlete's recovery week follows executed hard sets", () => {
  const sessions: PlannedSession[] = [];
  for (const week of [-1, 0, 1, 2, 3]) {
    for (const day of [1, 3, 5]) {
      sessions.push({
        id: `w${week}d${day}`,
        scheduledDate: blockDay(week, day),
        title: "Strength",
        focus: "mixed",
        status: "completed",
        exercises: [
          { exercise: "pullUp", sets: 4, targetReps: 6, targetSeconds: 0, plannedEffortLabel: "hard", plannedEffortStimulus: "strength" },
          { exercise: "pushUp", sets: 4, targetReps: 20, targetSeconds: 0, plannedEffortLabel: "hard", plannedEffortStimulus: "volume" },
          { exercise: "plank", sets: 3, targetReps: 0, targetSeconds: 60, plannedEffortLabel: "medium", plannedEffortStimulus: "volume" }
        ]
      });
    }
  }

  const result = periodization(request({ weekStart: blockDay(4, 1), running: false, plannedSessions: sessions }));

  assert.equal(result.recoveryWeekDue, true);
  assert.ok(result.recoveryWeekReason.endsWith("Strength backs off this week."), result.recoveryWeekReason);
  assert.equal(result.recoveryWeeks[0].referenceHardStrengthSets, 24);
  assert.equal(result.recoveryWeeks[0].hardStrengthSetCap, 14);
  assert.equal(result.recoveryWeeks[0].weeklyKmCap, null);
});

test("a computed recovery need takes the place of the planned recovery week", () => {
  const req = request({ weekStart: blockDay(4, 1), weeklyKm: STEADY });
  const result = computePeriodization({ request: req, readinessState: "recovery_needed", now: new Date(blockDay(4, 1)) });

  assert.equal(result.loadingWeeksSinceRecovery, 3);
  assert.equal(result.recoveryWeekDue, false);
  assert.match(result.recoveryWeekReason, /but a computed recovery need \(logged pain of 4 or more, or very weak feedback\) already backs off this week\.$/);
});

// Task 8: overreaching comes from strength logs and eases only the strength
// week, so it no longer stands in for the running side of the 3:1 recovery
// week; the planned recovery week goes ahead for both disciplines.
test("strength-only overreaching does not take the place of the planned recovery week", () => {
  const req = request({ weekStart: blockDay(4, 1), weeklyKm: STEADY });
  const result = computePeriodization({ request: req, readinessState: "overreaching", now: new Date(blockDay(4, 1)) });

  assert.equal(result.loadingWeeksSinceRecovery, 3);
  assert.equal(result.recoveryWeekDue, true, result.recoveryWeekReason);
});

// Effort is judged against the plan (effort-flags.ts): planned tests and
// very_hard work rated as planned do not make a week a reactive offload;
// near-max ratings on work planned below very_hard still do.
test("a week of tests and planned very-hard work rated as planned is not a reactive offload", () => {
  const sessionFor = (id: string, day: string, label: "hard" | "very_hard" | "max_output"): PlannedSession => ({
    id, scheduledDate: day, title: "Strength", focus: "mixed", status: "completed",
    exercises: [{ exercise: "pushUp", sets: label === "max_output" ? 1 : 3, targetReps: 24, targetSeconds: 0, plannedEffortLabel: label, plannedEffortStimulus: label === "max_output" ? "test" : "strength" }]
  });
  const logFor = (id: string, day: string, rpe: number, plannedRPE: number): TrainingLog => ({
    sessionId: id, completedAt: new Date(Date.parse(day) + 17 * 60 * 60 * 1000).toISOString(), pullUps: 8, pushUps: 24, plankSeconds: 90,
    loggedPullUps: false, loggedPushUps: true, loggedPlankSeconds: false, rpe, plannedRPE, painLevel: 0, fatigueLevel: 5, notes: ""
  });
  const week = (labels: Array<"hard" | "very_hard" | "max_output">, rpes: number[], plannedRPEs: number[]) => {
    const days = [blockDay(2, 1), blockDay(2, 3), blockDay(2, 5)];
    return request({
      weekStart: blockDay(4, 1),
      weeklyKm: STEADY,
      plannedSessions: days.map((day, index) => sessionFor(`w${index}`, day, labels[index])),
      trainingLogs: days.map((day, index) => logFor(`w${index}`, day, rpes[index], plannedRPEs[index]))
    });
  };

  const asPlanned = periodization(week(["max_output", "very_hard", "max_output"], [10, 9, 10], [10, 9, 10]));
  assert.equal(asPlanned.recentWeeks[1].classification, "loading", asPlanned.recentWeeks[1].note);

  // Off-plan near-max ratings are a strength-only athlete's reactive offload
  // (a hybrid athlete's count ignores strength effort ratings: test below).
  const offPlan = periodization({ ...week(["hard", "hard", "hard"], [9, 9, 9], [7, 7, 7]), running: undefined });
  const ratedWeek = offPlan.recentWeeks.find((summary) => summary.blockWeek === 2);
  assert.equal(ratedWeek?.classification, "reactive_offload");
  assert.match(ratedWeek?.note ?? "", /3 sessions at RPE 9 or higher/);
});

// Task 8 review (probe three-one-reset.ts): one strength week of 3 sessions
// rated RPE 9 on work planned hard reset the hybrid 3:1 count and pushed the
// running recovery week out by about 5 weeks. For a hybrid athlete a week is
// unloading only from pain 4+ or very weak feedback, a planned recovery week,
// the taper or race window, or a real drop in running km; strength effort
// ratings and deloaded strength sessions alone never reset it.
test("strength effort ratings alone never reset a hybrid athlete's 3:1 count", () => {
  const days = [blockDay(2, 1), blockDay(2, 3), blockDay(2, 5)];
  const req = (rpe: number) => request({
    weekStart: blockDay(4, 1),
    weeklyKm: STEADY,
    plannedSessions: days.map((day, index) => ({
      id: `w${index}`, scheduledDate: day, title: "Strength", focus: "mixed", status: "completed",
      exercises: [{ exercise: "pushUp", sets: 3, targetReps: 24, targetSeconds: 0, plannedEffortLabel: "hard", plannedEffortStimulus: "strength" }]
    })),
    trainingLogs: days.map((day, index) => ({
      sessionId: `w${index}`, completedAt: new Date(Date.parse(day) + 17 * 60 * 60 * 1000).toISOString(), pullUps: 8, pushUps: 24, plankSeconds: 90,
      loggedPullUps: false, loggedPushUps: true, loggedPlankSeconds: false, rpe, plannedRPE: 7, painLevel: 0, fatigueLevel: 5, notes: ""
    }))
  });

  for (const rpe of [7, 9]) {
    const result = periodization(req(rpe));
    assert.deepEqual(result.recentWeeks.map((week) => [week.blockWeek, week.classification]), [[1, "loading"], [2, "loading"], [3, "loading"]], `RPE ${rpe}`);
    assert.equal(result.recoveryWeekDue, true, `RPE ${rpe}: ${result.recoveryWeekReason}`);
  }
});
