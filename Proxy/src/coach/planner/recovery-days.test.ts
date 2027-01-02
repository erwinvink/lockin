import assert from "node:assert/strict";
import test from "node:test";
import { run, runningWeek } from "./running.fixtures";
import { clampRunningWeek, runningGuardrails, runningGuardrailsForPrompt } from "./running-guardrails";
import { diaryRequest, localTime, seasonContext, seasonRequest, strengthSession } from "./season-outline.fixtures";
import { clampWeeklyPlan, exposureMetrics, maxHardStrengthSessions, minStrengthSessions } from "./strength-guardrails";
import { lighterPhaseText, strengthPhase, strengthPhaseActive, strengthSessionRule } from "./strength-phase";
import { addDays, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest, WeeklyPlan } from "./types";
import { validateRunningWeek } from "./validate-running-week";
import { validateWeeklyPlan } from "./validate-week-plan";

// The nightly plan holds the six days after today, so most nights it touches
// two calendar weeks. Every planned day follows the rules of its own week.
// The invented athlete: easier week 11-17 January with a timed 5K on Saturday
// 16 January, runs on Tuesday, Thursday and Saturday, strength on Monday,
// Wednesday and Friday.
const WEEKS: Record<DayKey, number> = {
  "2026-11-23": 16, "2026-11-30": 17, "2026-12-07": 18, "2026-12-14": 18,
  "2026-12-21": 18, "2026-12-28": 18, "2027-01-04": 19, "2027-01-11": 14, "2027-01-18": 19
};

const requestOn = (today: DayKey, weeks: Record<DayKey, number> = {}, overrides: Partial<CoachRequest> = {}) => diaryRequest(today, { ...WEEKS, ...weeks }, overrides);
const on = (today: DayKey, weeks: Record<DayKey, number> = {}, overrides: Partial<CoachRequest> = {}): CoachContext => seasonContext(requestOn(today, weeks, overrides));
/** The easier weeks that today or the planned days are in. */
const recovery = (context: CoachContext) => context.periodization!.recoveryWeeks;
/** The one easier week of a plan that has one. */
const theWeek = (context: CoachContext) => {
  assert.equal(recovery(context).length, 1);
  return recovery(context)[0];
};

test("the planned days that fall in an easier week are known days before it starts", () => {
  assert.deepEqual(recovery(on("2027-01-04")), [], "Monday: the plan ends on Sunday, before it");
  const days = (today: DayKey) => [theWeek(on(today)).dayOffsets, theWeek(on(today)).startsAt];
  const monday = localTime("2027-01-11");
  assert.deepEqual(days("2027-01-05"), [[6], monday]);
  assert.deepEqual(days("2027-01-07"), [[4, 5, 6], monday]);
  assert.deepEqual(days("2027-01-10"), [[1, 2, 3, 4, 5, 6], monday]);
  assert.deepEqual(days("2027-01-11"), [[1, 2, 3, 4, 5, 6], monday]);
  assert.deepEqual(days("2027-01-14"), [[1, 2, 3], monday]);
  assert.deepEqual(days("2027-01-17"), [[], monday], "Sunday: the whole plan is next week");
  assert.equal(on("2027-01-10").periodization?.recoveryWeekDue, false, "today itself is a normal day");
  assert.equal(on("2027-01-17").periodization?.recoveryWeekDue, true);
  assert.match(theWeek(on("2027-01-07")).reason!, /^3 loading weeks since the block start, this one included: block week 4, from Monday 11 January, is a planned recovery week \(3:1\)\./);
});

test("the limits of the coming easier week count this week as it is planned", () => {
  const ahead = theWeek(on("2027-01-07"));
  const arrived = theWeek(on("2027-01-11"));
  assert.equal(ahead.weeklyKmCap, arrived.weeklyKmCap);
  assert.equal(ahead.longRunCapKm, arrived.longRunCapKm);
  assert.equal(ahead.hardStrengthSetCap, arrived.hardStrengthSetCap);
  assert.equal(ahead.roomForTest, true, "it holds the timed 5K");
});

test("a week that turns out low moves the easier week instead of announcing it", () => {
  assert.deepEqual(recovery(on("2027-01-10", { "2027-01-04": 9 })), [], "half of it is not run: that was the rest");
  const pain = { sessionId: "strength-2027-01-06", completedAt: localTime("2027-01-06", 20), pullUps: 3, pushUps: 18, plankSeconds: 30, loggedPullUps: true, loggedPushUps: true, loggedPlankSeconds: true, rpe: 6, painLevel: 5, fatigueLevel: 5, notes: "" };
  assert.deepEqual(recovery(on("2027-01-08", {}, { trainingLogs: [pain] })), [], "logged pain already makes this the lighter week");
});

const week = (...runs: Array<Parameters<typeof run>>) => runningWeek(runs.map((entry) => run(...entry)));

test("on the Sunday that ends an easier week the coming week is a normal one", () => {
  const context = on("2027-01-17");
  const guardrails = runningGuardrails(context);
  assert.deepEqual(guardrails.phase.recoveryWeeks, []);
  assert.deepEqual(guardrails.relaxations, []);
  assert.equal(guardrails.floors.qualityRun.required, true);
  assert.deepEqual(guardrails.qualityLimits, []);
  const normal = week(["Tempo", 2, "tempo", 5], ["Easy run", 4, "easy", 5], ["Long run", 6, "long", 8]);
  assert.deepEqual(validateRunningWeek(normal, context).messages, []);
  assert.equal(strengthPhaseActive(strengthPhase(context)), false);
  assert.equal(minStrengthSessions(context), 3);
});

test("on the Sunday before an easier week the coming week is already light", () => {
  const context = on("2027-01-10");
  const guardrails = runningGuardrails(context);
  assert.deepEqual(guardrails.relaxations.map((entry) => entry.code), ["planned_recovery_week"]);
  const messages = validateRunningWeek(week(["Easy run", 2, "easy", 6], ["Easy run", 4, "easy", 6], ["5K test", 6, "intervals", 8]), context).messages;
  assert.equal(messages.length, 1, messages.join("\n"));
  assert.match(messages[0], /recovery week: 20 km planned there, above the 17 km left of its 17 km cap \(0 km done\)/);
  assert.deepEqual(validateRunningWeek(week(["Easy run", 2, "easy", 4], ["Easy run", 4, "easy", 4], ["5K test", 6, "intervals", 8]), context).messages, []);
  assert.equal(strengthPhaseActive(strengthPhase(context)), true);
  assert.equal(minStrengthSessions(context), 0);
});

test("a week that is half easier limits only its easier days", () => {
  // Friday 15 January: Saturday and Sunday are the easier week, Monday to Thursday the next one.
  const context = on("2027-01-15");
  const guardrails = runningGuardrails(context);
  assert.deepEqual(guardrails.phase.recoveryWeeks.map((easier) => easier.dayOffsets), [[1, 2]]);
  assert.deepEqual(guardrails.relaxations, [], "most of the plan is a normal week");
  assert.equal(guardrails.floors.qualityRun.required, true);

  // 8.4 of the 17 km are done (Tuesday and Thursday), so 8.6 km are left for Saturday.
  assert.equal(guardrails.phase.recoveryWeeks[0].kmLeft, 8.6);
  const good = week(["5K test", 1, "intervals", 8], ["Tempo", 4, "tempo", 5], ["Easy run", 6, "easy", 5]);
  assert.deepEqual(validateRunningWeek(good, context).messages, []);
  const long = week(["Long run", 1, "long", 9], ["Tempo", 4, "tempo", 5], ["Easy run", 6, "easy", 5]);
  const messages = validateRunningWeek(long, context).messages.join("\n");
  assert.match(messages, /Run 1 \(Long run\) is 9 km; in a recovery week the long run stays at or below 70% of the recent longest run/);
  assert.match(messages, /offsets? 1 or 2 .*recovery week.*8\.6 km/);
  assert.doesNotMatch(messages, /Run 2|Run 3/);
  const { week: clamped } = clampRunningWeek(long, context);
  assert.ok(clamped.sessions[0].distanceKm <= 5.5, `${clamped.sessions[0].distanceKm} km`);
  assert.deepEqual(clamped.sessions.slice(1).map((session) => session.distanceKm), [5, 5]);
});

/** Friday 15 January before a half marathon, so no timed 5K gives the easier week more room: Saturday belongs to it, Tuesday and Thursday do not. */
function fridayBeforeRace(easierWeekKm: number, extraOnMonday = 0, runningDays = ["tuesday", "thursday", "saturday"]): CoachContext {
  const race = seasonRequest().running!.raceGoal;
  const steady = { "2026-12-14": 20, "2026-12-21": 20, "2026-12-28": 20, "2027-01-04": 20, "2027-01-11": easierWeekKm };
  const request = diaryRequest("2027-01-15", steady, {}, { raceGoal: { ...race, distanceKm: 21 }, runningDays });
  request.plannedSessions = request.plannedSessions.filter((session) => session.discipline !== "running");
  if (extraOnMonday > 0) request.running!.recentRuns.push({ ...request.running!.recentRuns[0], distanceKm: extraOnMonday, completedAt: localTime("2027-01-11", 18) });
  return seasonContext(request);
}

test("the week before an easier week has had its hard run when the days that are over hold one", () => {
  // Wednesday: Thursday and Saturday are the last runs of the normal week, and Tuesday the 12th is light.
  const floor = (today: DayKey, kinds: Record<DayKey, string>) => {
    const request = requestOn(today);
    const recentRuns = request.running!.recentRuns.map((done) => ({ ...done, kind: kinds[done.completedAt.slice(0, 10)] ?? done.kind }));
    return runningGuardrails(seasonContext({ ...request, running: { ...request.running!, recentRuns } })).floors.qualityRun;
  };
  assert.equal(floor("2027-01-06", {}).required, true, "Tuesday was easy, so Thursday can still be the hard one");
  assert.equal(floor("2027-01-06", { "2027-01-02": "tempo" }).required, true, "last Saturday belongs to the week before");
  const had = floor("2027-01-06", { "2027-01-05": "tempo" });
  assert.equal(had.required, false);
  assert.match(had.reason, /^the days before the recovery week already had their tempo run/);
  // In the middle of normal weeks the plan itself holds the next Tuesday.
  assert.equal(floor("2026-12-30", { "2026-12-29": "tempo" }).required, true);
});

test("a long run that an easier week keeps short may be shorter than a run of the normal week after it", () => {
  // 12 of the 15 km are done, so 3 km are left for Saturday.
  const context = fridayBeforeRace(20);
  assert.equal(runningGuardrails(context).phase.recoveryWeeks[0].kmLeft, 3);
  assert.deepEqual(validateRunningWeek(week(["Long run", 1, "long", 3], ["Tempo", 4, "tempo", 5], ["Easy run", 6, "easy", 5]), context).messages, []);
  // Between two normal days it still has to be the longest.
  const friday = on("2027-01-08");
  assert.match(validateRunningWeek(week(["Long run", 1, "long", 5], ["Easy run", 4, "easy", 6]), friday).messages.join("\n"), /longest run must land on the selected long-run day/);
});

test("a day that has no room left in its easier week stays free, and the other days do not make up for it", () => {
  const context = fridayBeforeRace(20, 4);
  const guardrails = runningGuardrails(context);
  assert.equal(guardrails.phase.recoveryWeeks[0].kmLeft, 0);
  assert.equal(guardrails.frequency?.minRuns, 2);
  assert.deepEqual(validateRunningWeek(week(["Tempo", 4, "tempo", 5], ["Easy run", 6, "easy", 5]), context).messages, []);
  // Four normal days ask four sevenths of a normal week: 85% of 21 km.
  assert.equal(guardrails.floors.weeklyKm.minKm, 10.2);
  assert.equal(runningGuardrails(fridayBeforeRace(20)).floors.weeklyKm.minKm, 12.7, "and the 3 km that Saturday can hold");
});

test("when no running day has room left, the plan holds no run", () => {
  for (const runningDays of [["friday", "saturday"], ["saturday", "sunday"]]) {
    const full = fridayBeforeRace(20, 4, runningDays);
    assert.equal(runningGuardrails(full).phase.recoveryWeeks[0].kmLeft, 0);
    assert.deepEqual(validateRunningWeek(week(), full).messages, [], runningDays.join());
    assert.notDeepEqual(validateRunningWeek(week(["Easy run", 1, "easy", 3]), full).messages, []);
  }
  // With room on one of the days it still asks for a run: 3 km on Saturday, or a normal Tuesday.
  for (const context of [fridayBeforeRace(20, 0, ["friday", "saturday"]), fridayBeforeRace(20, 4, ["saturday", "tuesday"])]) {
    assert.match(validateRunningWeek(week(), context).messages.join("\n"), /at least one run/);
  }
});

test("days of the coming easier week leave room for its timed 5K", () => {
  // Thursday 7 January: Tuesday 12 January is in the easier week, the timed 5K on Saturday 16 is not in reach yet.
  const context = on("2027-01-07");
  const tempo = week(["Long run", 2, "long", 7.6], ["Tempo", 5, "tempo", 5]);
  assert.match(validateRunningWeek(tempo, context).messages.join("\n"), /1 quality session.*recovery week/);
  assert.equal(clampRunningWeek(tempo, context).week.sessions[1].kind, "easy");
  assert.deepEqual(validateRunningWeek(week(["Long run", 2, "long", 7.6], ["Easy run", 5, "easy", 4]), context).messages, []);
  assert.equal(runningGuardrails(context).floors.qualityRun.required, false, "its only free running day is in the easier week");
});

test("the planner reads which days are easier, what is done and what is left", () => {
  const guardrails = runningGuardrailsForPrompt(runningGuardrails(on("2027-01-15")));
  const [prompt] = guardrails.recoveryWeeks as Array<Record<string, unknown>>;
  assert.deepEqual(prompt.dayOffsets, [1, 2]);
  assert.equal(prompt.weeklyKmCap, 17);
  assert.equal(prompt.kmDone, 8.4);
  assert.equal(prompt.kmLeft, 8.6);
  assert.match(String(guardrails.recoveryWeekRule), /only its dayOffsets are in it, and the other days are normal training/);
});

const strengthWeek = (sessions: Array<[number, "medium" | "hard"]>): WeeklyPlan => ({
  contextState: "building",
  summary: "Build: three sessions.",
  safetyFlags: [],
  sessions: sessions.map(([dayOffset, label]) => {
    const effort = { label, stimulus: "strength" as const, targetRPE: label === "hard" ? 7 : 6, targetRIR: 3, reason: "r" };
    const work = { restSeconds: 120, intensity: label === "hard" ? "Hard" : "Medium", plannedEffort: effort, notes: "" };
    return {
      title: "Strength", dayOffset, focus: "mixed" as const, estimatedMinutes: 40, plannedEffort: effort, progressionRationale: "r",
      exercises: [
        { ...work, exercise: "pullUp", sets: 4, reps: 3, seconds: 0 },
        { ...work, exercise: "pushUp", sets: 4, reps: 18, seconds: 0 },
        { ...work, exercise: "plank", sets: 4, reps: 0, seconds: 30 }
      ]
    };
  })
} as unknown as WeeklyPlan);

test("strength follows the week of each day as well", () => {
  // Thursday 14 January: Friday is easier, Monday and Wednesday are not.
  const thursday = on("2027-01-14");
  assert.deepEqual(strengthPhase(thursday).recoveryWeeks.map((easier) => easier.dayOffsets), [[1, 2, 3]]);
  assert.equal(strengthSessionRule(1, strengthPhase(thursday)).source, "recovery_week");
  assert.equal(strengthSessionRule(4, strengthPhase(thursday)).light, false);

  // Friday: the plan belongs to the next week, so it is a normal one again.
  const friday = on("2027-01-15");
  assert.equal(strengthPhaseActive(strengthPhase(friday)), false);
  assert.equal(lighterPhaseText(strengthPhase(friday)), null);
  assert.equal(minStrengthSessions(friday), 2, "Monday and Wednesday");
  assert.deepEqual(exposureMetrics(friday), ["pullUps", "pushUps", "plankSeconds"]);
  assert.equal(maxHardStrengthSessions(friday), 2);

  const before = on("2027-01-08");
  assert.equal(strengthPhaseActive(strengthPhase(before)), true, "from Friday on most planned days are in the easier week");
  assert.equal(lighterPhaseText(strengthPhase(before)), "The week from 11 January is a planned recovery week");
});

test("the one hard session and the hard sets of an easier week count what is already done", () => {
  // The hard session of the easier week was on Monday 11 January; today is Tuesday.
  const context = on("2027-01-12");
  const phase = strengthPhase(context);
  assert.equal(phase.recoveryWeeks[0].maxHardSessions, 0);
  const messages = validateWeeklyPlan({ ...strengthWeek([[1, "hard"], [3, "medium"], [6, "hard"]]), summary: "Offload: lighter." }, context).messages.join("\n");
  assert.match(messages, /1 hard strength session.*0 .*recovery week/);
  assert.doesNotMatch(messages, /offset 6/);
  const { plan } = clampWeeklyPlan({ ...strengthWeek([[1, "hard"], [3, "medium"], [6, "hard"]]), summary: "Offload: lighter." }, context);
  assert.deepEqual(plan.sessions.map((session) => session.plannedEffort.label), ["medium", "medium", "hard"], "the Monday after it may be hard");
  assert.ok(plan.sessions.slice(0, 2).every((session) => session.exercises.every((exercise) => exercise.sets <= 3)));
});

test("an athlete who trained through the easier week gets the next one light as well, each with its own limits", () => {
  const context = on("2027-01-15", { "2027-01-11": 22 });
  assert.deepEqual(recovery(context).map((easier) => easier.dayOffsets), [[1, 2], [3, 4, 5, 6]]);
  assert.match(recovery(context)[1].reason!, /this one included: block week 5, from Monday 18 January, is a planned recovery week/);
  assert.equal(lighterPhaseText(strengthPhase(context)), "The week from 18 January is a planned recovery week", "the plan belongs to the second one");
  assert.equal(minStrengthSessions(context), 0);
  // The timed 5K of Saturday keeps its place.
  assert.deepEqual(validateRunningWeek(week(["5K test", 1, "intervals", 8], ["Easy run", 4, "easy", 4], ["Easy run", 6, "easy", 4]), context).messages, []);
});

test("the room that an easier week keeps for the timed 5K is for no other run", () => {
  // Friday 15 January: 18 km are done where the easier week holds 17, with a tempo in them. Saturday can only be the timed 5K.
  const request = requestOn("2027-01-15", { "2027-01-11": 30 });
  request.running!.recentRuns.at(-1)!.kind = "tempo";
  const context = seasonContext(request);
  const guardrails = runningGuardrails(context);
  const messages = (...runs: Parameters<typeof week>) => validateRunningWeek(week(...runs), context).messages.join("\n");
  const kinds = (...runs: Parameters<typeof week>) => clampRunningWeek(week(...runs), context).week.sessions.map(({ kind, distanceKm }) => [kind, distanceKm]);

  assert.equal(messages(["5K test", 1, "intervals", 8], ["Easy run", 4, "easy", 4], ["Easy run", 6, "easy", 4]), "");
  assert.deepEqual(kinds(["5K test", 1, "intervals", 8], ["Easy run", 4, "easy", 4]), [["intervals", 8], ["easy", 4]]);
  assert.equal(messages(["Easy run", 4, "easy", 4], ["Easy run", 6, "easy", 4]), "", "or it stays free");

  const borrowed = messages(["Tempo", 1, "tempo", 5], ["5K test", 4, "intervals", 8], ["Easy run", 6, "easy", 4]);
  assert.match(borrowed, /5 km planned there, above the 0 km left of its 17 km cap \(18 km done\).*Only the timed 5K still fits there/);
  assert.match(borrowed, /already done or set for today \(only the timed 5K still fits\), so at most 0/);
  assert.deepEqual(kinds(["Tempo", 1, "tempo", 5], ["5K test", 4, "intervals", 8])[0], ["easy", 5], "and an easy run has no room either");
  assert.match(messages(["Easy run", 1, "easy", 5], ["Easy run", 4, "easy", 4], ["Easy run", 6, "easy", 4]), /0 km left/);
  assert.match(messages(["5K test", 1, "intervals", 7], ["Easy run", 2, "easy", 1], ["Easy run", 4, "easy", 4]), /8 km planned there, above the 7 km that the timed 5K keeps/, "a shorter one leaves nothing over");

  const prompt = runningGuardrailsForPrompt(guardrails);
  const [easier] = prompt.recoveryWeeks as Array<Record<string, unknown>>;
  assert.deepEqual([easier.kmLeft, easier.maxQualityRuns, easier.fitsTimed5K], [0, 0, true]);
  assert.match(String(prompt.recoveryWeekRule), /fitsTimed5K.*timed 5K.*no other run/);
});

test("a week without a timed 5K in reach says nothing about its room", () => {
  const prompt = runningGuardrailsForPrompt(runningGuardrails(on("2027-01-07")));
  assert.equal("fitsTimed5K" in (prompt.recoveryWeeks as object[])[0], false);
  assert.doesNotMatch(String(prompt.recoveryWeekRule), /fitsTimed5K/);
});

test("training through an easier week gives its last days no new room", () => {
  // 18 km are done where the easier week holds 15.
  const context = fridayBeforeRace(30);
  const guardrails = runningGuardrails(context);
  assert.equal(guardrails.frequency?.minRuns, 2);
  const long = week(["Long run", 1, "long", 5], ["Easy run", 4, "easy", 4], ["Easy run", 6, "easy", 4]);
  assert.match(validateRunningWeek(long, context).messages.join("\n"), /offsets? 1 or 2 .*recovery week.*0 km left of its 15 km cap \(18 km done\)/);
  assert.deepEqual(validateRunningWeek(week(["Tempo", 4, "tempo", 5], ["Easy run", 6, "easy", 5]), context).messages, []);
  // The easier week after it has its own cap, and nothing of this one counts in it.
  assert.match(validateRunningWeek(week(["Tempo", 4, "tempo", 8], ["Easy run", 6, "easy", 8]), context).messages.join("\n"), /offsets? 3, 4, 5 or 6 .*recovery week: 16 km planned there, above the 14\.6 km left of its 14\.6 km cap \(0 km done\)/);
  const prompt = runningGuardrailsForPrompt(guardrails).recoveryWeeks as Array<Record<string, unknown>>;
  assert.deepEqual(prompt.map(({ dayOffsets, kmDone, kmLeft, maxQualityRuns }) => ({ dayOffsets, kmDone, kmLeft, maxQualityRuns })), [
    { dayOffsets: [1, 2], kmDone: 18, kmLeft: 0, maxQualityRuns: 1 },
    { dayOffsets: [3, 4, 5, 6], kmDone: 0, kmLeft: 14.6, maxQualityRuns: 1 }
  ]);
});

test("the second of two easier weeks has the same limits before it starts and on its Monday", () => {
  const friday = fridayBeforeRace(30);
  const { recentRuns, raceGoal } = friday.running!;
  // Nothing is run in the weekend.
  const monday = diaryRequest("2027-01-18", { "2027-01-18": 20 }, {}, { recentRuns, raceGoal });
  assert.equal(theWeek(seasonContext(monday)).weeklyKmCap, recovery(friday)[1].weeklyKmCap);
  assert.equal(theWeek(seasonContext(monday)).longRunCapKm, recovery(friday)[1].longRunCapKm);
});

test("the last run of an easier week is no part of the easier week that starts the day after it", () => {
  // Sunday 17 January: the easier week was trained through, and today's tempo closes it.
  const race = seasonRequest().running!.raceGoal;
  const steady = { "2026-12-14": 20, "2026-12-21": 20, "2026-12-28": 20, "2027-01-04": 20, "2027-01-11": 20 };
  const request = diaryRequest("2027-01-17", steady, {}, { raceGoal: { ...race, distanceKm: 21 } });
  request.plannedSessions = request.plannedSessions.filter((session) => session.discipline !== "running");
  Object.assign(request.running!.recentRuns.at(-1)!, { completedAt: localTime("2027-01-17", 10), kind: "tempo" });
  const context = seasonContext(request, 15);
  const guardrails = runningGuardrails(context);
  assert.equal(guardrails.today?.distanceKm, 8);
  const [next, ...others] = guardrails.phase.recoveryWeeks;
  assert.deepEqual(others, []);
  assert.deepEqual([next.dayOffsets, next.kmDone, next.kmLeft, next.maxQualityRuns], [[1, 2, 3, 4, 5, 6], 0, next.weeklyKmCap, 1]);
  assert.deepEqual(validateRunningWeek(week(["Tempo", 2, "tempo", 4], ["Easy run", 4, "easy", 4], ["Easy run", 6, "easy", 5]), context).messages, []);
});

test("the hard work of an easier week that was trained through does not come back either", () => {
  // Wednesday 13 January. Monday had the hard strength session, Tuesday a tempo run.
  const request = requestOn("2027-01-13", { "2027-01-11": 34 });
  request.running!.raceGoal.distanceKm = 21;
  request.running!.recentRuns.at(-1)!.kind = "tempo";
  const context = seasonContext(request);
  assert.deepEqual(recovery(context).map((easier) => easier.dayOffsets), [[1, 2, 3, 4], [5, 6]]);

  const { week: clamped } = clampRunningWeek(week(["Tempo", 1, "tempo", 3], ["Tempo", 6, "tempo", 4]), context);
  assert.deepEqual(clamped.sessions.map((session) => session.kind), ["easy", "tempo"], "the Tuesday after it may be fast");

  const plan = { ...strengthWeek([[2, "hard"], [5, "hard"]]), summary: "Offload: lighter." };
  assert.match(validateWeeklyPlan(plan, context).messages.join("\n"), /1 hard strength session.*offset 1, 2, 3 or 4; at most 0 fit there in the planned recovery week, which already had one/);
  assert.deepEqual(clampWeeklyPlan(plan, context).plan.sessions.map((session) => session.plannedEffort.label), ["medium", "hard"]);
});

test("a week that starts on the day after the clocks change starts at midnight", () => {
  // The clocks go forward on Sunday 28 March 2027 and back on Sunday 31 October 2027.
  for (const [planStart, monday] of [["2027-03-08", "2027-03-29"], ["2027-10-11", "2027-11-01"]]) {
    const steady = Object.fromEntries([-28, -21, -14, -7, 0].map((days) => [addDays(monday, days), 20]));
    const context = seasonContext(diaryRequest(monday, steady, { planBlockStartedAt: localTime(planStart) }));
    assert.equal(theWeek(context).startsAt, localTime(monday), monday);
    assert.equal(theWeek(context).endsAt, localTime(addDays(monday, 7)));
    assert.equal(theWeek(context).done?.hardStrengthSessions, 1, "Monday's hard session counts");
  }
});

/** Tries runs of many lengths on the free running days until a week passes. */
function somePlanPasses(context: CoachContext): boolean {
  const guardrails = runningGuardrails(context);
  const longRunDay = context.running!.longRunDayOffset;
  const easier = guardrails.phase.recoveryWeeks.flatMap(({ dayOffsets }) => dayOffsets);
  const lengths = [2, 3, 4, 5, 6, 8, 10];
  const days = guardrails.availability.offsets;
  for (const without of [undefined, ...days]) {
    const used = days.filter((day) => day !== without);
    for (const kind of ["easy", "long", "intervals"] as const) {
      for (const fast of [undefined, ...used.filter((day) => day !== longRunDay)]) {
        for (const long of lengths) for (const normal of lengths) for (const light of easier.length > 0 ? lengths : [0]) {
          const plan = week(...used.map((day): Parameters<typeof run> => {
            if (day === longRunDay) return [kind === "intervals" ? "5K test" : "Run", day, kind, long];
            return ["Run", day, day === fast ? "tempo" : "easy", easier.includes(day) ? light : normal];
          }));
          if (validateRunningWeek(plan, context, guardrails).accepted) return true;
        }
      }
    }
  }
  return false;
}

test("whatever was run before and in an easier week, every evening around it has a week that passes", () => {
  const race = seasonRequest().running!.raceGoal;
  const weeksBefore = [["as planned", 20, 15], ["trained through", 20, 32], ["half missed", 20, 8], ["low before it", 9, 14]] as const;
  for (const [name, before, easier] of weeksBefore) {
    for (const distanceKm of [5, 21]) {
      for (let today: DayKey = "2027-01-07"; today <= "2027-01-20"; today = addDays(today, 1)) {
        const weeks = { "2026-12-14": 20, "2026-12-21": 20, "2026-12-28": 20, "2027-01-04": before, "2027-01-11": easier, "2027-01-18": 20 };
        const request = diaryRequest(today, weeks, {}, { raceGoal: { ...race, distanceKm } });
        request.plannedSessions = request.plannedSessions.filter((session) => session.discipline !== "running");
        assert.ok(somePlanPasses(seasonContext(request)), `${name}, race of ${distanceKm} km, ${today}`);
      }
    }
  }
});

test("a session planned for a day keeps its rules from night to night", () => {
  // Tuesday 12 January as every night before it sees it.
  const seen: Array<[number, number | null, string | null]> = [];
  for (let today = "2027-01-06"; today < "2027-01-12"; today = addDays(today, 1)) {
    const offset = Math.round((Date.parse("2027-01-12") - Date.parse(today)) / 86_400_000);
    const easier = runningGuardrails(on(today)).phase.recoveryWeeks.find(({ dayOffsets }) => dayOffsets.includes(offset));
    seen.push([offset, easier?.weeklyKmCap ?? null, easier ? "easier" : null]);
  }
  assert.deepEqual(seen.map(([, cap, kind]) => [cap, kind]), Array(6).fill([17, "easier"]));
  assert.ok(strengthSession("2027-01-11").exercises!.length > 0);
});
