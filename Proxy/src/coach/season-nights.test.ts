import assert from "node:assert/strict";
import test from "node:test";
import { PlanOvertakenError, runCombinedWeekPipeline, type CombinedPipelineDeps, type Generated, type RepairInput, type RunningPlannerGuidance } from "./plan-pipeline";
import { buildCoachContext } from "./planner/build-coach-context";
import { fitRunSteps } from "./planner/run-steps";
import { writeSeason } from "./planner/season-answer";
import { seasonFrame } from "./planner/season-frame";
import { diaryRequest, localTime, NOTHING, seasonAnswer, seasonContext, SORE_CALF, withPastPlan, withRunNote } from "./planner/season-outline.fixtures";
import type { SeasonOutline } from "./planner/season-outline";
import { addDays, mondayOf, WEEKDAYS, weekdayOf, type DayKey } from "./planner/training-weeks";
import type { CoachRequest, PlannedSession, RunKind, RunningWeek, RunStep, RunSummary } from "./planner/types";

// The exact days against the half year: nights through the real pipeline with a scripted coach.

const BEFORE: Record<DayKey, number> = { "2026-11-23": 12, "2026-11-30": 15, "2026-12-07": 17, "2026-12-14": 17, "2026-12-21": 18 };
const WEEKS = { ...BEFORE, "2026-12-28": 18, "2027-01-04": 19, "2027-01-11": 14, "2027-01-18": 20 };
const start = diaryRequest("2026-12-28", BEFORE);
const outline: SeasonOutline = writeSeason({ request: start, context: seasonContext(start), answer: seasonAnswer(), previous: null, reasons: [] }).outline;

const run = (dayOffset: number, kind: RunKind, distanceKm: number, title = `${kind} run`): RunningWeek["sessions"][number] => ({
  title, dayOffset, kind, purpose: "The usual week.", distanceKm, durationMinutes: Math.round(distanceKm * 6.5), elevationMeters: 0, target: { type: "none", low: 0, high: 0 }, zone: "Zone 2", notes: []
});
/** One strength day, today: no strength is left to plan, so every call is about the runs. */
const onlyRuns = (request: CoachRequest): CoachRequest => ({
  ...request, weeklySessions: 1, trainingDays: [WEEKDAYS[weekdayOf(new Date(Date.parse(request.weekStart) + 12 * 60 * 60 * 1000).toISOString().slice(0, 10))]], trainingDayOffsets: [],
  plannedSessions: request.plannedSessions.filter((session) => session.discipline === "running")
});
const withoutPlan = (request: CoachRequest): CoachRequest => ({ ...request, plannedSessions: request.plannedSessions.filter((session) => Date.parse(session.scheduledDate) <= Date.parse(request.weekStart)) });

type Coach = (guidance: RunningPlannerGuidance, repair?: RepairInput<RunningWeek>) => Generated<RunningWeek> | RunningWeek["sessions"] | (Pick<RunningWeek, "sessions"> & Partial<RunningWeek>);
async function night(request: CoachRequest, coach: Coach, season: SeasonOutline | null = outline, deps: Partial<CombinedPipelineDeps> = {}) {
  const now = new Date(Date.parse(request.weekStart) + 90 * 60 * 1000);
  const context = buildCoachContext(request, now);
  const guidance: RunningPlannerGuidance[] = [];
  const asked: string[][] = [];
  const recorded: string[] = [];
  const result = await runCombinedWeekPipeline({
    context, now, season: season && { outline: season, request },
    generateRunning: async (next, repair) => {
      guidance.push(next);
      if (repair) asked.push(repair.messages);
      const answer = coach(next, repair);
      if ("ok" in answer) return answer;
      return { ok: true, value: { summary: "The week.", safetyFlags: [], ...(Array.isArray(answer) ? { sessions: answer } : answer) } };
    },
    generateStrength: async () => ({ ok: true, value: { summary: "Build: no strength day left this week.", contextState: context.readiness.state, safetyFlags: ["The week's only strength day is today."], sessions: [] } }),
    recordValidationFailure: async (phase) => { recorded.push(phase); },
    ...deps
  });
  assert.ok(result.ok, `${request.weekStart}: ${JSON.stringify(result)}`);
  return { km: result.runningWeek.sessions.map((session) => session.distanceKm), ...result, guidance: guidance[0], asked, recorded, context };
}

/** Wednesday, with the hard run of this week behind: 10.6 km belong on Thursday and Saturday, and 5 km on the Tuesday after them. */
const WEDNESDAY = tempoOnTuesday(onlyRuns(withoutPlan(withPastPlan(diaryRequest("2026-12-30", WEEKS)))));
function tempoOnTuesday(request: CoachRequest): CoachRequest {
  return { ...request, plannedSessions: request.plannedSessions.map((session) => (session.id === "run-2026-12-29" ? { ...session, runKind: "tempo" } : session)) };
}
const SHORT = [run(1, "easy", 3), run(3, "long", 5.5), run(6, "tempo", 4)];

test("the runs of a night add up to the half year without another call", async () => {
  const { km, asked, guidance, runningWeek, adjustments, repairs } = await night(WEDNESDAY, () => SHORT);
  assert.deepEqual(km, [4, 7, 5]);
  assert.deepEqual([asked, repairs], [[], 0]);
  assert.deepEqual(guidance.season!.map((ask) => ask.onTheseDays), [{ runs: 2, longRunKm: 7, otherRunsAverageKm: "4 to 5.5" }, { runs: 1, otherRunsAverageKm: "5 to 6" }], "the coach was told");
  assert.ok(runningWeek.sessions.every((session) => session.steps!.reduce((sum, step) => sum + step.meters, 0) === session.distanceKm * 1000), "the app and the watch get the same distance");
  assert.ok(adjustments.some((line) => line.startsWith("Half year, week of 28 December")));
  assert.deepEqual((await night(WEDNESDAY, () => [run(1, "easy", 5), run(3, "long", 7), run(6, "tempo", 5)], null)).guidance.season, undefined, "no half year, no numbers");
});

test("a hard run that grows gets more easy running, never more hard running", async () => {
  // Written without a workout, so code makes one that goes with the distance.
  const hardPart = (steps: RunStep[]) => steps.filter((step) => step.kind === "work").map((step) => step.seconds ?? step.meters);
  for (const kind of ["tempo", "intervals", "hills"] as const) {
    const planned = run(6, kind, 4);
    const grown = (await night(WEDNESDAY, () => [...SHORT.slice(0, 2), planned])).runningWeek.sessions[2];
    assert.equal(grown.distanceKm, 5, kind);
    assert.deepEqual(hardPart(grown.steps!), hardPart(fitRunSteps(planned)), kind);
  }
  // 4 km holds four of the five repetitions the coach wrote. The fifth would fit in 5 km.
  const written = { ...run(6, "intervals", 4), workout: [{ part: "run" as const, repeats: 5, meters: 400, seconds: 0, jogMeters: 200, jogSeconds: 0 }] };
  const four = (await night(WEDNESDAY, () => [...SHORT.slice(0, 2), written])).runningWeek.sessions[2];
  assert.deepEqual([four.distanceKm, hardPart(four.steps!)], [5, [400, 400, 400, 400]]);
  // 3 km at 3:00 per km holds two fast minutes, and a minute per km would be three.
  const fast = { ...run(6, "intervals", 3), durationMinutes: 12, target: { type: "pace" as const, low: 175, high: 185 } };
  assert.deepEqual(hardPart(fitRunSteps(fast)), [60, 60]);
  assert.deepEqual(hardPart((await night(WEDNESDAY, () => [...SHORT.slice(0, 2), fast])).runningWeek.sessions[2].steps!), [60, 60]);
});

/** The same Wednesday with the plan made last night: it ends on Monday, and has this week's hard run on Thursday and its long run on Saturday. */
const withLastNight = (thursdayKm: number, saturdayKm: number): CoachRequest => {
  const km: Record<string, number> = { "run-2026-12-31": thursdayKm, "run-2027-01-02": saturdayKm };
  const request = onlyRuns(withPastPlan(diaryRequest("2026-12-30", WEEKS)));
  return {
    ...request, currentPlanGeneratedAt: localTime("2026-12-29", 1.5),
    plannedSessions: request.plannedSessions.filter((session) => session.scheduledDate < localTime("2027-01-05"))
      .map((session) => ({ ...session, distanceKm: km[session.id] ?? session.distanceKm, ...(session.id === "run-2026-12-31" ? { runKind: "tempo" } : {}) }))
  };
};
/** From 3 and 5 km code makes these runs 15% longer at most, so what is left is for the coach. This plan breaks no rule. */
const TOO_SHORT = withLastNight(3, 5);
const KEPT_SHORT = [run(1, "tempo", 3), run(3, "long", 5), run(6, "easy", 5.5)];

test("what code can't add is asked for once, and the plan with it is the plan", async () => {
  const { km, asked, repairs, recorded, adjustments } = await night(TOO_SHORT, (_, repair) => (repair ? [run(1, "tempo", 4), run(3, "long", 7), run(6, "easy", 5)] : KEPT_SHORT));
  assert.equal(asked.length, 1);
  assert.match(asked[0].join(" "), /^The week of 28 December has 16 to 18 km in the half year, in 3 runs\. 10\.6 km of it belong on offset 1, 2, 3 or 4, and the plan has 9\.3 km there\./);
  assert.deepEqual([km, repairs, recorded], [[4, 7, 5], 1, ["running_half_year"]]);
  assert.ok(!adjustments.some((line) => line.includes("still open")), adjustments.join(" "));
});

test("a plan never fails on the half year", async () => {
  const answers: Record<string, Coach> = {
    "the coach stays with it": () => KEPT_SHORT,
    "the second plan breaks a rule": (_, repair) => (repair ? [run(1, "tempo", 4), run(3, "long", 7), run(4, "easy", 5)] : KEPT_SHORT),
    "the call is refused": (_, repair) => (repair ? { ok: false, status: 503, body: "busy" } : KEPT_SHORT),
    "the answer is broken": (_, repair) => { if (repair) throw new SyntaxError("Unexpected end of JSON input"); return KEPT_SHORT; }
  };
  for (const [name, coach] of Object.entries(answers)) {
    const { km, asked, adjustments } = await night(TOO_SHORT, coach);
    assert.equal(asked.length, 1, name);
    assert.deepEqual(km, [3.5, 5.8, 5.5], name);
    assert.ok(adjustments.some((line) => line.startsWith("Half year, still open: The week of 28 December")), `${name}: ${adjustments.join(" ")}`);
  }
});

test("the second plan only counts when it comes closer to the half year", async () => {
  // It breaks no rule either, but this week's hard run went to the next one.
  const { runningWeek, repairs, recorded } = await night(TOO_SHORT, (_, repair) => (repair ? [run(1, "easy", 3), run(3, "long", 5), run(6, "tempo", 5.5)] : KEPT_SHORT));
  assert.deepEqual(runningWeek.sessions.map(({ kind }) => kind), ["tempo", "long", "easy"]);
  assert.deepEqual([repairs, recorded], [1, ["running_half_year", "running_half_year_no_closer"]]);
});

test("a plan that is made again after it failed asks nothing extra", async () => {
  // Every try of a night would ask the same question once more.
  const again = { isRetry: true };
  const { km, asked, repairs, adjustments } = await night(TOO_SHORT, () => KEPT_SHORT, outline, again);
  assert.deepEqual([km, asked, repairs], [[3.5, 5.8, 5.5], [], 0]);
  assert.ok(adjustments.some((line) => line.startsWith("Half year, still open: The week of 28 December")), "the log still says it");
  // A repair that is needed anyway takes it along.
  const broken = await night(WEDNESDAY, (_, repair) => (repair ? [run(1, "easy", 4), run(3, "long", 7), run(6, "tempo", 5)] : [run(2, "easy", 4), run(6, "tempo", 5)]), outline, again);
  assert.equal(broken.asked.length, 1);
  assert.ok(broken.asked[0].some((message) => message.includes("half year")), broken.asked[0].join("\n"));
});

test("a newer plan still stops this one before the extra question", async () => {
  let calls = 0;
  const now = new Date(Date.parse(TOO_SHORT.weekStart) + 90 * 60 * 1000);
  const plan = runCombinedWeekPipeline({
    context: buildCoachContext(TOO_SHORT, now), now, season: { outline, request: TOO_SHORT },
    beforeCall: async () => { calls += 1; if (calls === 2) throw new PlanOvertakenError(); },
    generateRunning: async () => ({ ok: true, value: { summary: "", safetyFlags: [], sessions: KEPT_SHORT } }),
    generateStrength: async () => assert.fail("no strength week is made for a plan nobody wants"),
    recordValidationFailure: async () => undefined
  });
  await assert.rejects(plan, PlanOvertakenError);
});

test("one repair is asked for everything at once", async () => {
  const { asked } = await night(WEDNESDAY, (_, repair) => (repair ? [run(1, "easy", 4), run(3, "long", 7), run(6, "tempo", 5)] : [run(2, "easy", 4), run(6, "tempo", 5)]));
  assert.equal(asked.length, 1);
  assert.ok(asked[0].some((message) => message.includes("non-running day")) && asked[0].some((message) => message.includes("half year")), asked[0].join("\n"));
});

test("a week with as many runs as the half year has is enough", async () => {
  // Five free days, and three runs a week in the half year. From Sunday the plan holds the whole next week.
  const request = onlyRuns(withoutPlan(withPastPlan(diaryRequest("2027-01-03", WEEKS, {}, { runningDays: ["monday", "tuesday", "thursday", "friday", "saturday"] }))));
  const { asked, guidance } = await night(request, () => [run(2, "tempo", 5), run(4, "easy", 5), run(6, "long", 8)]);
  assert.deepEqual(asked, []);
  assert.equal((guidance.guardrails.frequency as { minRuns: number }).minRuns, 3);
});

test("the run count never asks for more runs than the half year has on these days", async () => {
  // A Sunday without its long run, and the next one is a day after this plan. That leaves three of the four runs of next week.
  const request = onlyRuns(withoutPlan(withPastPlan(diaryRequest("2027-01-03", WEEKS, {}, { runningDays: ["monday", "tuesday", "thursday", "friday", "sunday"], longRunDay: "sunday" }))));
  const fourRuns = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, runs: 4, km: week.km && { low: 18, high: 21 }, longestRunKm: 7.5, hardRuns: [] })) };
  const { asked, guidance } = await night(request, () => [run(1, "easy", 5), run(2, "tempo", 5), run(4, "easy", 5)], fourRuns);
  assert.deepEqual(guidance.season!.map((ask) => ask.onTheseDays.runs), [3]);
  const { minRuns, basis } = guidance.guardrails.frequency as { minRuns: number; basis: string };
  assert.equal(minRuns, 3);
  assert.match(basis, /the half year has 3 runs on these days/);
  assert.deepEqual(asked, []);
});

test("a complaint that is there keeps the runs short, and only the log hears of it", async () => {
  const sore = { ...WEDNESDAY, profileNotes: "My calf hurts since yesterday." };
  const plan = (heldBackBy: RunningWeek["heldBackBy"]) => night(sore, () => ({ sessions: [run(1, "easy", 4), run(3, "long", 7), run(6, "tempo", 4)], heldBackBy }));
  const kept = await plan(SORE_CALF);
  assert.deepEqual(kept.km, [4, 7, 4]);
  assert.ok(kept.adjustments.includes("Half year: the runs stay as the coach made them (pain_or_injury)."));
  assert.ok(!("heldBackBy" in kept.runningWeek));
  assert.deepEqual((await plan(NOTHING)).km, [4, 7, 5]);
  const { km, adjustments } = await night(WEDNESDAY, () => ({ sessions: [run(1, "easy", 4), run(3, "long", 7), run(6, "tempo", 4)], heldBackBy: SORE_CALF }));
  assert.deepEqual(km, [4, 7, 5]);
  assert.ok(adjustments.includes("Half year: nothing in tonight's data knows the complaint the coach named (pain_or_injury)."));
});

test("the log names the complaint in a week where the half year asks nothing too, because last night's plan is not kept then", async () => {
  const sore = withRunNote(withLastNight(5.4, 6.5), "2026-12-29", "Left calf hurt from the second km.");
  const { guidance, adjustments } = await night(sore, () => ({ sessions: [run(1, "tempo", 4), run(3, "long", 5.4), run(6, "easy", 5.4)], heldBackBy: SORE_CALF }), { ...outline, weeks: [] });
  assert.deepEqual(guidance.season, []);
  assert.ok(adjustments.some((line) => line.includes("(pain_or_injury)")), adjustments.join(" "));
});

test("last night's plan brings nothing back that the coach took out for a complaint", async () => {
  // Nothing else changed since last night, so a run would be kept within 15% of what it was.
  const sore = withRunNote(withLastNight(5.4, 6.5), "2026-12-29", "Left calf hurt from the second km.");
  const plan = (heldBackBy: RunningWeek["heldBackBy"]) => night(sore, () => ({ sessions: [run(1, "tempo", 4), run(3, "long", 5.4), run(6, "easy", 5.4)], heldBackBy }));
  const { km, guidance, adjustments } = await plan(SORE_CALF);
  assert.deepEqual(guidance.continuity?.changeSignals, [], "no computed signal knows the calf");
  assert.deepEqual(km, [4, 5.4, 5.4]);
  assert.ok(adjustments.every((line) => !line.startsWith("Continuity")), adjustments.join(" "));
  assert.ok((await plan(NOTHING)).adjustments.some((line) => line.startsWith("Continuity, offset 1: 4 km kept")));
});

test("last night's plan is no plan to keep when it can't become the week of the half year", async () => {
  const answer = () => [run(1, "tempo", 5.4), run(3, "long", 7), run(6, "easy", 5)];
  assert.deepEqual((await night(withLastNight(5.4, 6.5), answer)).guidance.continuity?.changeSignals, []);
  const { keepUnlessChanged, changeSignals } = (await night(TOO_SHORT, answer)).guidance.continuity!;
  assert.equal(keepUnlessChanged, false);
  assert.match(changeSignals.join(" "), /The planned week of 28 December is under the half year: kept within 15% it reaches 9\.3 km on the days that are left, where 10\.6 km belong\./);
});

/** Lives through the half year: every night the pipeline plans, and the athlete runs what is planned for today. */
async function halfYear(coach: (today: DayKey, offsets: number[], guidance: RunningPlannerGuidance, plan: PlannedSession[]) => RunningWeek["sessions"], nights = 181) {
  const firstDay = "2026-12-28";
  let plan: PlannedSession[] = [];
  const runs: RunSummary[] = [...start.running!.recentRuns];
  const kinds = new Map<DayKey, string>();
  let raceGoal = start.running!.raceGoal;
  let calls = 0;
  for (let index = 0; index < nights; index += 1) {
    const today = addDays(firstDay, index);
    const offsets = [1, 2, 3, 4, 5, 6].filter((offset) => [1, 3, 5].includes(weekdayOf(addDays(today, offset))));
    const request = onlyRuns({
      ...start, weekStart: localTime(today), plannedSessions: plan, ...(index > 0 ? { currentPlanGeneratedAt: localTime(addDays(today, -1), 1.5) } : {}),
      running: { ...start.running!, raceGoal, runningDayOffsets: offsets, longRunDayOffset: offsets.find((offset) => weekdayOf(addDays(today, offset)) === 5), recentRuns: runs.filter((entry) => entry.completedAt >= localTime(addDays(today, -70))) }
    });
    const { runningWeek, asked, context } = await night(request, (guidance) => coach(today, offsets, guidance, plan));
    calls += 1 + asked.length;
    kinds.set(mondayOf(today), seasonFrame(request, context)![0].kind);
    const session = (entry: RunningWeek["sessions"][number]): PlannedSession => ({
      id: `run-${addDays(today, entry.dayOffset)}`, scheduledDate: localTime(addDays(today, entry.dayOffset)), title: entry.title, focus: "mixed", status: "planned", exercises: [],
      discipline: "running", runKind: entry.kind, distanceKm: entry.distanceKm
    });
    plan = [...plan.filter((entry) => entry.scheduledDate <= localTime(today)), ...runningWeek.sessions.map(session)];
    const todays = plan.find((entry) => entry.scheduledDate === localTime(today));
    if (!todays) continue;
    todays.status = "completed";
    runs.push({ completedAt: localTime(today, 18), distanceKm: todays.distanceKm!, movingSeconds: Math.round(todays.distanceKm! * 390), elevationGainM: 10, kind: todays.runKind });
    if (todays.title === "5K test") raceGoal = { ...raceGoal, currentSeconds: 1500, currentMeasuredAt: localTime(today, 18) };
  }
  const weeks = outline.weeks
    .filter((week) => addDays(week.monday, 6) < addDays(firstDay, nights) && week.events.every((event) => event.kind !== "timed_5k") && kinds.get(week.monday) === week.kind)
    .map((week) => ({ monday: week.monday, ...week.km!, km: Math.round(10 * plan.filter((entry) => entry.scheduledDate >= localTime(week.monday) && entry.scheduledDate < localTime(addDays(week.monday, 7))).reduce((sum, entry) => sum + entry.distanceKm!, 0)) / 10 }));
  return { weeks, calls, nights };
}

const testDay = (today: DayKey, offsets: number[]) => offsets.find((offset) => outline.weeks.some((week) => week.events.some((event) => event.kind === "timed_5k" && event.date === addDays(today, offset))));

test("half a year of nights adds up to the half year, also with a coach who never reads it", async () => {
  // Every night the week the athlete is used to: 5, 5 and 7 km.
  const habit: Parameters<typeof halfYear>[0] = (today, offsets, guidance, plan) => offsets.map((offset) => {
    if (offset === testDay(today, offsets)) return run(offset, "intervals", 8, "5K test");
    const kept = guidance.continuity?.keepUnlessChanged ? plan.find((entry) => entry.scheduledDate === localTime(addDays(today, offset))) : undefined;
    const weekday = weekdayOf(addDays(today, offset));
    const nearTest = offsets.some((other) => other === testDay(today, offsets) && Math.abs(other - offset) <= 2);
    return kept ? run(offset, kept.runKind as RunKind, kept.distanceKm!) : run(offset, weekday === 5 ? "long" : weekday === 1 && !nearTest ? "tempo" : "easy", weekday === 5 ? 7 : 5);
  });
  const { weeks } = await halfYear(habit);
  assert.ok(weeks.length >= 20, `${weeks.length} weeks to look at`);
  for (const week of weeks) assert.ok(week.km >= week.low - 0.05 && week.km <= week.high + 0.05, `${week.monday}: ${week.km} km, ${week.low} to ${week.high} in the half year`);
  assert.ok(weeks.at(-1)!.km > 1.4 * weeks[0].km, "and the running grew");
});
