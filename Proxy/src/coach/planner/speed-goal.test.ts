import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { coachReferencePointsFor } from "./compute-training-signals";
import { clampRunningWeek, runningGuardrails } from "./running-guardrails";
import { contextWith, recoveryContext, run, runningWeek, runSummary, todayPlanned } from "./running.fixtures";
import { computeSeason, hybridCoachReadLens } from "./season";
import { computeSpeedBlock, isTimedRun, SPEED_GOAL, speedFocusAt, TEST_EFFORT, TEST_TITLE, testWeeksAround, timeGoalOf } from "./speed-goal";
import type { PlannedSession, RunningRequest, WeeklyPlan, CoachContext } from "./types";
import { withoutLegsBeforeHardRuns } from "./validate-combined-week";
import { validateRunningWeek } from "./validate-running-week";

const START = "2026-12-24T00:00:00Z";
const day = (days: number) => new Date(Date.parse(START) + days * 86_400_000).toISOString();
const race = { name: "Fit at forty", raceDate: day(730), distanceKm: 5, elevationGainM: 0 };

test("running leads a two-year 5K goal, while an ultra that far out stays strength led", () => {
  const fast = computeSeason(race, START);
  assert.equal(fast.emphasis, "run_led");
  assert.equal(fast.speedGoal, true);
  const ultra = computeSeason({ ...race, distanceKm: 50 }, START);
  assert.equal(ultra.emphasis, "strength_led");
  assert.equal(ultra.speedGoal, undefined);
  assert.equal(computeSeason(race, day(725)).emphasis, "taper");
});

test("the 12-week block runs base, threshold, speed, test and then starts again", () => {
  const focus = (week: number) => speedFocusAt({ planBlockStartedAt: START }, day((week - 1) * 7))?.focus;
  assert.deepEqual([1, 4, 5, 8, 9, 11, 12, 13].map(focus), [
    "aerobic_base", "aerobic_base", "threshold", "threshold", "speed", "speed", "test", "aerobic_base"
  ]);
  assert.equal(speedFocusAt({ planBlockStartedAt: START }, day(12 * 7))?.block, 2);
  assert.equal(speedFocusAt({}, START), null);
});

test("a finished 5K test is not planned twice in its test week", () => {
  const today = 11 * 7; // Thursday of week 12
  const weekStart = day(today);
  const session = (offset: number, status: string): PlannedSession => ({ id: "t", scheduledDate: day(today + offset), title: TEST_TITLE, focus: "mixed", status });
  const due = (plannedSessions: PlannedSession[]) => computeSpeedBlock({ planBlockStartedAt: START, weekStart, plannedSessions, running: { raceGoal: race } })?.testDue;
  assert.equal(due([]), true);
  assert.equal(due([session(-1, "completed")]), false);
  assert.equal(due([session(0, "planned")]), false);
  assert.equal(due([session(-1, "missed")]), true);
  assert.equal(due([session(-40, "completed")]), true);
  assert.equal(due([session(2, "planned")]), true, "a test planned for later this week is still due");
});

const goalTime = { ...race, goalSeconds: 1050, currentSeconds: 1725 };
const speedBlock = (weekStart: string, raceGoal: RunningRequest["raceGoal"], plannedSessions: PlannedSession[] = [], days: Partial<RunningRequest> = {}) =>
  computeSpeedBlock({ planBlockStartedAt: START, weekStart, plannedSessions, running: { raceGoal, ...days } });

test("only the two titles of a timed run count, whatever else a run is called", () => {
  const timed = (title: unknown) => isTimedRun({ title } as { title?: string });
  assert.deepEqual(["5K test", "First 5k Test", "3K time trial", "Uphill time trial", undefined, 17].map(timed), [true, true, true, false, false, false]);
});

test("while the 5K time is an estimate, the base weeks end with a timed 5K, with one spare week", () => {
  const testWeeks = (raceGoal: RunningRequest["raceGoal"]) =>
    Array.from({ length: 12 }, (_, index) => index + 1).filter((week) => speedBlock(day((week - 1) * 7), raceGoal)?.testDue);
  assert.deepEqual(testWeeks(goalTime), [4, 5, 12]);
  assert.deepEqual(testWeeks({ ...goalTime, currentMeasuredAt: day(20) }), [12], "a measured time needs no extra test");
  assert.deepEqual(testWeeks({ ...race, currentSeconds: 1725, currentMeasuredAt: day(20) }), [12], "also when there is no goal time");
  assert.deepEqual(testWeeks({ ...goalTime, currentSeconds: undefined }), [4, 5, 12], "no time at all needs one too");
});

test("a timed 5K is planned once the long-run day of its week is in reach, so the days before it stay easy", () => {
  // The plan started on Thursday 24 December, so week 4 is Monday 11 to Sunday 17 January
  // (days 18-24) and the long runs are on Saturdays (days 2, 9, 16, 23, ...).
  const due = (today: number) => {
    const longRunDayOffset = [1, 2, 3, 4, 5, 6].find((offset) => (today + offset) % 7 === 2);
    const block = speedBlock(day(today), goalTime, [], { longRunDayOffset });
    return block?.testDue ? block.testFromDayOffset : null;
  };
  assert.equal(due(16), null, "only the first days of the test week are in reach, not its long-run day");
  assert.deepEqual([17, 18, 20, 21, 22].map(due), [1, 1, 1, 1, 1]);
  assert.equal(due(31), null, "the spare week is over tomorrow");
  assert.equal(due(72), null);
  assert.deepEqual([73, 77].map(due), [1, 1], "week 12 works the same way");
  assert.equal(due(80), null, "week 12 is over tomorrow");
  assert.match(speedBlock(day(17), goalTime, [], { longRunDayOffset: 6 })?.reason ?? "", /The next timed 5K comes in week 4, which starts on 11 January\./);
});

test("a timed 5K is only due on a running day of its week", () => {
  const due = (today: number, runningDayOffsets: number[]) => {
    const block = speedBlock(day(today), goalTime, [], { runningDays: ["saturday"], runningDayOffsets });
    return block?.testDue ? block.testFromDayOffset : null;
  };
  assert.equal(due(18, [2, 5]), 2, "the first running day of week 4");
  assert.equal(due(79, [1, 5]), 1, "one day of week 12 is left, and it is a running day");
  assert.equal(due(79, [5]), null, "the next running day is in the next block");
  assert.equal(due(21, []), null);
});

test("the first timed 5K is run once, and its week stays easy afterwards", () => {
  const ran = (at: number, title = TEST_TITLE): PlannedSession => ({ id: "t", scheduledDate: day(at), title, focus: "mixed", status: "completed" });
  // Run on the Saturday of week 4; the athlete has not saved the time yet.
  const after = speedBlock(day(24), goalTime, [ran(23)]);
  assert.equal(after?.testDue, false);
  assert.equal(after?.testedThisWeek, true);
  assert.equal(speedBlock(day(23), goalTime, [{ ...ran(23), status: "planned" }])?.testedThisWeek, true, "set for today");
  assert.equal(speedBlock(day(22), goalTime)?.testedThisWeek, false);
  assert.match(after?.reason ?? "", /The timed 5K is done or set for today: the rest of this training week is easy, and so are the two days after the test\./);
  assert.match(speedBlock(day(24), { ...goalTime, currentMeasuredAt: day(23) }, [ran(23)])?.reason ?? "", /the two days after the test/);
  // The spare week is a normal threshold week again.
  const spare = speedBlock(day(25), goalTime, [ran(23)]);
  assert.equal(spare?.testDue, false);
  assert.equal(spare?.testedThisWeek, false);
  assert.doesNotMatch(spare?.reason ?? "", /timed 5K is done/);
  assert.equal(speedBlock(day(24), goalTime, [ran(23, "3K time trial")])?.testDue, false, "a 3K time trial takes the test's place");
});

test("from Friday on the plan works on the next week's focus, while the timed 5K keeps its calendar", () => {
  // Week 4 is Monday 11 to Sunday 17 January (days 18-24); week 5 opens the threshold weeks.
  const focus = (today: number) => {
    const block = speedBlock(day(today), goalTime)!;
    return [block.weekOfBlock, block.focus];
  };
  assert.deepEqual([18, 21, 22, 24, 25].map(focus), [[4, "aerobic_base"], [4, "aerobic_base"], [5, "threshold"], [5, "threshold"], [5, "threshold"]]);
  const friday = speedBlock(day(22), goalTime)!;
  assert.equal(friday.testDue, true, "the timed 5K of week 4 is still to come");
  assert.match(friday.reason, /^Week 5 of 12 in training block 1 \(from 18 January\), threshold: .* The current 5K time is an estimate, so this week has a timed 5K\./);
  assert.match(speedBlock(day(21), goalTime)!.reason, /^Week 4 of 12 in training block 1, aerobic base/);
});

test("the weeks around a plan say where a timed 5K belongs", () => {
  const around = (today: number, sessions: PlannedSession[] = [], days: Partial<RunningRequest> = {}) =>
    testWeeksAround({ planBlockStartedAt: START, weekStart: day(today), plannedSessions: sessions, running: { raceGoal: goalTime, ...days } });
  const none = { thisWeek: false, nextWeek: false, beyondPlan: false };
  const test5K = (at: number, status: string): PlannedSession => ({ id: "t", scheduledDate: day(at), title: TEST_TITLE, focus: "mixed", status });
  assert.deepEqual(around(7), none);
  assert.deepEqual(around(14), { thisWeek: false, nextWeek: true, beyondPlan: true }, "week 4 holds it, but its day is not in reach");
  assert.deepEqual(around(17, [], { longRunDayOffset: 6 }), { thisWeek: false, nextWeek: true, beyondPlan: false }, "now it is");
  assert.deepEqual(around(19, [test5K(23, "planned")]), { thisWeek: true, nextWeek: false, beyondPlan: false }, "the spare week stays free");
  assert.deepEqual(around(24, [test5K(23, "completed")]), { thisWeek: true, nextWeek: false, beyondPlan: false });
  assert.deepEqual(testWeeksAround({ weekStart: day(0), plannedSessions: [] }), none, "no plan start, no calendar");
});

test("the block names the date of the next timed 5K in the athlete's own time zone", () => {
  const reason = (weekStart: string, planBlockStartedAt: string, timeZone?: string) =>
    computeSpeedBlock({ planBlockStartedAt, weekStart, plannedSessions: [], timeZone, running: { raceGoal: goalTime } })?.reason ?? "";
  assert.match(reason("2026-12-28T23:00:00Z", "2026-12-23T23:00:00Z", "Europe/Amsterdam"), /starts on 11 January\./);
  assert.match(reason("2026-12-28T11:00:00Z", "2026-12-23T11:00:00Z", "Pacific/Auckland"), /starts on 11 January\./);
  assert.match(reason("2026-12-28T23:00:00Z", "2026-12-23T23:00:00Z", "no such zone"), /starts on 11 January\./);
});

test("the block says when the next timed 5K comes and why the first one is early", () => {
  assert.match(speedBlock(day(4), goalTime)?.reason ?? "", /The next timed 5K comes in week 4, which starts on 11 January\./);
  assert.match(speedBlock(day(4), { ...goalTime, currentMeasuredAt: day(0) })?.reason ?? "", /comes in week 12, which starts on 8 March\./);
  const due = speedBlock(day(22), goalTime)?.reason ?? "";
  assert.match(due, /The current 5K time is an estimate, so this week has a timed 5K\./);
  assert.doesNotMatch(due, /next timed 5K/);
  assert.match(speedBlock(day(36), goalTime)?.reason ?? "", /comes in week 12, which starts on 8 March\./);
  assert.doesNotMatch(speedBlock(day(11 * 7), goalTime)?.reason ?? "", /next timed 5K|estimate/);
});

test("the time goal is given in paces, and an estimate never reads as measured", () => {
  assert.deepEqual(timeGoalOf({ ...race, goalSeconds: 1050, currentSeconds: 1725 }, START), {
    goalTime: "17:30", goalPacePerKm: "3:30", currentTime: "28:45", currentPacePerKm: "5:45", currentIsMeasured: false, secondsToGain: 675
  });
  const measured = (daysAgo: number) => timeGoalOf({ ...race, goalSeconds: 1050, currentSeconds: 1500, currentMeasuredAt: day(-daysAgo) }, START)?.currentIsMeasured;
  assert.equal(measured(10), true);
  assert.equal(measured(SPEED_GOAL.measuredForDays + 1), false);
  assert.deepEqual(
    timeGoalOf({ ...race, goalSeconds: 1050, currentSeconds: 1200, timed5Ks: [{ date: "2027-03-13T23:30:00Z", seconds: 1200 }, { date: "2027-01-16T09:00:00Z", seconds: 1290 }] }, START, "Europe/Amsterdam")?.timed5Ks,
    [{ day: "2027-01-16", time: "21:30" }, { day: "2027-03-14", time: "20:00" }],
    "every result stays visible, the oldest first and on the athlete's own day"
  );
  assert.equal(timeGoalOf(race, START), undefined);
  assert.equal(timeGoalOf({ ...race, goalSeconds: "fast" as unknown as number }, START), undefined);
});

test("leg work comes off the day before a hard run and stays elsewhere", () => {
  const session = (dayOffset: number) => ({ title: `Day ${dayOffset}`, dayOffset, exercises: [{ exercise: "pushUp" }, { exercise: "splitSquat" }] });
  const plan = { sessions: [session(1), session(3)] } as unknown as WeeklyPlan;
  const context = { season: computeSeason(race, START) } as unknown as CoachContext;
  const result = withoutLegsBeforeHardRuns(plan, [{ dayOffset: 2, kind: "intervals" }, { dayOffset: 4, kind: "easy" }], context);
  assert.deepEqual(result.plan.sessions.map((entry) => entry.exercises.length), [1, 2]);
  assert.equal(result.adjustments.length, 1);
});

test("a 5K goal gets a 5K coach's read, without ultra advice", () => {
  const season = computeSeason(race, START);
  assert.match(hybridCoachReadLens(season), /5K coach/);
  assert.doesNotMatch(hybridCoachReadLens(season), /ultra|descent/i);
  assert.ok(coachReferencePointsFor(season).every((point) => !/downhill|race distance is the key/i.test(point)));
});

test("the 5K reference states the computed block weeks and the exact test title", () => {
  const text = readFileSync(join(process.cwd(), "src", "coach", "skills", "running-coach-planner", "references", "5k-speed.md"), "utf8");
  const until = SPEED_GOAL.focusUntilWeek;
  assert.ok(text.includes(`"${TEST_TITLE}"`));
  assert.ok(text.includes(`"${TEST_EFFORT}"`), "the coach knows the test shows no pace, so its notes do not point at one");
  assert.ok(text.includes(`| \`aerobic_base\` | 1-${until.aerobic_base} |`));
  assert.ok(text.includes(`| \`threshold\` | ${until.aerobic_base + 1}-${until.threshold} |`));
  assert.ok(text.includes(`| \`speed\` | ${until.threshold + 1}-${until.speed} |`));
  assert.ok(text.includes(`| \`test\` | ${until.test} |`));
});

test("a timed 5K keeps its length in a recovery week and may be the longest run on any day", () => {
  const context = recoveryContext();
  const guardrails = runningGuardrails(context);
  const week = (km: number) => runningWeek([run("Easy", 1, "easy", 5), run(TEST_TITLE, 3, "intervals", km), run("Long run", 5, "long", 14), run("Easy", 6, "easy", 5)]);
  const { sessions } = clampRunningWeek(week(14), context, guardrails).week;
  assert.equal(sessions[1].distanceKm, 14);
  assert.ok(sessions[2].distanceKm < 14, "the long run gives up the kilometres");
  const messages = (km: number) => validateRunningWeek(week(km), context, guardrails).messages.join(" ");
  assert.doesNotMatch(messages(15), /longest run must land/);
  assert.doesNotMatch(messages(8), /warm-up and a cool-down/);
  assert.match(messages(5.4), /warm-up and a cool-down/);

  // The easy runs are at their shortest, so only the long run is left to give.
  context.periodization!.recoveryWeeks[0].weeklyKmCap = 21;
  const trial = runningWeek([run("Easy", 1, "easy", 3), run("3K time trial", 3, "intervals", 6), run("Long run", 5, "long", 14), run("Easy", 6, "easy", 3)]);
  const shortened = clampRunningWeek(trial, context, runningGuardrails(context)).week.sessions;
  assert.deepEqual(shortened.map((session) => session.distanceKm), [3, 6, 9, 3], "the shorter trial keeps its length too");
});

test("a timed 5K on the long-run day takes the place of the long run, so another run may be longer", () => {
  const context = contextWith({ runningDays: ["tuesday", "thursday", "saturday"], runningDayOffsets: [1, 3, 5], longRunDayOffset: 5 });
  const messages = (title: string) => validateRunningWeek(runningWeek([run("Easy", 1, "easy", 11), run("Easy", 3, "easy", 10), run(title, 5, "intervals", 8)]), context).messages.join(" ");
  assert.doesNotMatch(messages(TEST_TITLE), /longest run must land/);
  assert.match(messages("5 x 800 m"), /longest run must land/);
});

test("a timed 5K that no longer fits after today's run waits for a later plan", () => {
  const messages = (title: string, weeklyKmCap: number, todayKm: number) => {
    const context = recoveryContext();
    context.periodization!.recoveryWeeks[0].weeklyKmCap = weeklyKmCap;
    context.todayPlannedRuns = todayPlanned("easy", todayKm);
    return validateRunningWeek(runningWeek([run(title, 5, "intervals", 6)]), context, runningGuardrails(context)).messages.join(" ");
  };
  assert.match(messages(TEST_TITLE, 17, 11), /leave the 5K test for a later plan/);
  assert.match(messages("3K time trial", 17, 11), /leave the 5K test for a later plan/, "tomorrow the 5K fits, so no shorter trial tonight");
  assert.doesNotMatch(messages(TEST_TITLE, 17, 9.5), /later plan/, "7.5 km left: a shorter test fits");
  assert.doesNotMatch(messages("3K time trial", 6, 0), /later plan/, "this week never holds the 5K, so the shorter trial may stay");
});

test("a timed 5K has no pace to hold, so the watch never calls the athlete too fast", () => {
  const context = contextWith({ recentRuns: [runSummary(2, 8, "easy"), runSummary(5, 8, "easy"), runSummary(9, 8, "easy")] });
  const paced = (title: string, dayOffset: number) => ({ ...run(title, dayOffset, "intervals", 8), target: { type: "pace" as const, low: 330, high: 350 }, zone: "Zone 4" });
  const { sessions } = clampRunningWeek(runningWeek([paced("5 x 800 m", 2), paced(TEST_TITLE, 5)]), context, runningGuardrails(context)).week;
  assert.deepEqual(sessions.map((session) => [session.target.type, session.target.low, session.target.high, session.zone]), [
    ["pace", 330, 350, "Zone 4"],
    ["none", 0, 0, "Best effort"]
  ]);
});

test("the least number of runs leaves the timed 5K its length", () => {
  const minRuns = (testDue: boolean, todayKm = 0) => {
    const context = recoveryContext();
    context.periodization!.recoveryWeeks[0].weeklyKmCap = 17;
    context.season = { ...computeSeason(race, START), speedBlock: { ...speedBlock(day(21), goalTime)!, testDue } };
    if (todayKm > 0) context.todayPlannedRuns = todayPlanned("easy", todayKm);
    return runningGuardrails(context).frequency;
  };
  assert.equal(minRuns(true)?.minRuns, 4, "8 km for the test and three easy runs of 3 km");
  assert.equal(minRuns(true, 4.5)?.minRuns, 2, "12.5 km left: the test and one easy run");
  assert.match(minRuns(true, 4.5)?.basis ?? "", /timed 5K/);
  assert.equal(minRuns(true, 9.5)?.minRuns, 1, "7.5 km left: only a shorter test fits");
  assert.equal(minRuns(false, 4.5)?.minRuns, 3, "no test: four runs, and today's is one of them");
});

test("with one hard run too many in a recovery week the timed 5K stays", () => {
  const context = recoveryContext();
  const week = runningWeek([run("Easy", 1, "easy", 5), run("Short hills", 2, "hills", 6), run(TEST_TITLE, 5, "intervals", 8)]);
  const { sessions } = clampRunningWeek(week, context, runningGuardrails(context)).week;
  assert.deepEqual(sessions.map((session) => session.kind), ["easy", "easy", "intervals"]);
  assert.equal(sessions[2].title, TEST_TITLE);
});

test("after a quiet spell the week restarts from the runs the athlete handles, inside the cap", () => {
  const recentRuns = [runSummary(40, 5, "easy"), runSummary(37, 3.6, "easy"), runSummary(34, 5.3, "easy"), runSummary(16, 7, "easy"), runSummary(2, 7.2, "easy")];
  const quiet = runningGuardrails(contextWith({ recentRuns, baselineWeeklyKm: 3.6, longestRecentRunKm: 7.2 }));
  assert.ok(quiet.weeklyVolume.kind === "capped");
  assert.equal(quiet.weeklyVolume.capKm, 10.2);
  assert.equal(quiet.floors.weeklyKm.minKm, 9.5);
  assert.match(quiet.floors.weeklyKm.reason, /quiet spell/);

  const tired = recentRuns.map((summary, index) => (index === 4 ? { ...summary, feelScore: 1 } : summary));
  assert.equal(runningGuardrails(contextWith({ recentRuns: tired, baselineWeeklyKm: 3.6, longestRecentRunKm: 7.2 })).floors.weeklyKm.minKm, null);
});
