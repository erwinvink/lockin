import assert from "node:assert/strict";
import test from "node:test";
import { writeSeason } from "./season-answer";
import { runningGuardrails } from "./running-guardrails";
import { seasonDirection } from "./season-direction";
import { diaryRequest, seasonAnswer, seasonContext, withPastPlan } from "./season-outline.fixtures";
import type { SeasonOutline } from "./season-outline";
import { seasonWeekAsks } from "./season-week";
import type { DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest } from "./types";

const BEFORE: Record<DayKey, number> = { "2026-11-23": 12, "2026-11-30": 15, "2026-12-07": 17, "2026-12-14": 17, "2026-12-21": 18 };
const weeks = { ...BEFORE, "2026-12-28": 18, "2027-01-04": 19, "2027-01-11": 14, "2027-01-18": 20 };
const outline = write(diaryRequest("2026-12-28", BEFORE));

function write(request: CoachRequest): SeasonOutline {
  return writeSeason({ request, context: seasonContext(request), answer: seasonAnswer(), previous: null, reasons: [] }).outline;
}
function withoutRunOn(day: DayKey, request: CoachRequest): CoachRequest {
  request.running!.recentRuns = request.running!.recentRuns.filter((run) => !run.completedAt.startsWith(day));
  return request;
}
function on(today: DayKey, discipline: "running" | "strength", options: { weeksKm?: Record<DayKey, number>; from?: SeasonOutline; edit?: (context: CoachContext) => CoachContext } = {}) {
  const request = diaryRequest(today, options.weeksKm ?? weeks);
  const context = seasonContext(request);
  return seasonDirection(options.from ?? outline, request, options.edit?.(context) ?? context, discipline);
}

test("the running coach reads what each calendar week is for, about how much it holds and what comes next", () => {
  const direction = on("2026-12-30", "running")!;
  assert.deepEqual(direction, {
    weeks: [
      {
        from: "2026-12-28", until: "2027-01-03", dayOffsets: [1, 2, 3, 4], kind: "normal week", leads: "running_distance", runningFocus: "aerobic_base",
        purpose: "Running of block 1.", hardRuns: ["3 x 600 m at threshold effort"],
        wholeWeek: { km: "16 to 18", longestRunKm: 7, runs: 3 }, doneAndToday: { km: 5.4, runs: 1, hardRuns: 0 }
      },
      {
        from: "2027-01-04", until: "2027-01-10", dayOffsets: [5, 6], kind: "normal week", leads: "running_distance", runningFocus: "aerobic_base",
        purpose: "Running of block 1.", hardRuns: ["3 x 610 m at threshold effort"], wholeWeek: { km: "18 to 20", longestRunKm: 8, runs: 3 }
      }
    ],
    next: { from: "2027-01-18", leads: "running_distance", runningFocus: ["threshold"], purpose: "Running of block 2." }
  });
});

test("the running coach reads how many runs belong on tonight's days and how long they are, so that they add up to the week", () => {
  const lengths = (today: DayKey, weeksKm: Record<DayKey, number> = weeks) => {
    const request = withPastPlan(diaryRequest(today, weeksKm));
    const context = seasonContext(request);
    const asks = seasonWeekAsks({ outline, request, context, guardrails: runningGuardrails(context) });
    return seasonDirection(outline, request, context, "running", asks)!.weeks.map((week) => week.runsOnTheseDays);
  };
  // 5.4 km was planned for Tuesday: with these the week holds 16 to 18 km.
  assert.deepEqual(lengths("2026-12-30"), [{ runs: 2, longRunKm: 7, otherRunsAverageKm: "4 to 5.5" }, { runs: 1, otherRunsAverageKm: "5 to 6" }]);
  assert.deepEqual(lengths("2027-01-01"), [{ runs: 1, longRunKm: 7 }, { runs: 2, otherRunsAverageKm: "5 to 6" }], "Friday: only the long run is left of this week");
  // After two weeks without running the seven days hold 10.2 km, and the rules want a third run on Tuesday in the week of the timed 5K: these are as long as fits beside it.
  assert.deepEqual(lengths("2027-01-06", { ...weeks, "2026-12-21": 0, "2026-12-28": 0, "2027-01-04": 0 })[0], { runs: 2, longRunKm: 3.5, otherRunsAverageKm: "3" });
  assert.ok(on("2026-12-30", "running")!.weeks.every((week) => week.runsOnTheseDays === undefined), "nothing to ask, nothing to say");
});

test("the strength coach reads the kind of work per exercise and the strict work of a whole week", () => {
  const direction = on("2026-12-30", "strength")!;
  const [week] = direction.weeks;
  assert.equal(week.purpose, "Strength of block 1.");
  assert.deepEqual(week.focus, { pullUps: "strength", pushUps: "volume", plank: "hold" });
  assert.deepEqual(Object.keys(week.wholeWeek!), ["pullUps", "pushUps", "plankSeconds"]);
  // Monday's session is done and Wednesday's is today's: 9 pull-ups each.
  assert.deepEqual(week.doneAndToday, { pullUps: 18, pushUps: 108, plankSeconds: 180 });
  assert.equal(direction.next!.purpose, "Strength of block 2.");
  assert.deepEqual(direction.next!.focus, { pullUps: "strength", pushUps: "volume", plank: "hold" });
  assert.equal(JSON.stringify(direction).includes("km"), false);
  assert.ok(direction.weeks.every((each) => !("hardRuns" in each)), "the hard runs are for the running coach");
});

test("a hard run that is done or planned today counts for its week", () => {
  const request = diaryRequest("2026-12-31", weeks);
  request.running!.recentRuns = request.running!.recentRuns.map((run) => (run.completedAt.startsWith("2026-12-29") ? { ...run, kind: "tempo" as const } : run));
  const done = () => seasonDirection(outline, request, seasonContext(request), "running")!.weeks[0].doneAndToday;
  assert.deepEqual(done(), { km: 10.8, runs: 2, hardRuns: 1 }, "Tuesday's tempo run and today's easy one");
  request.plannedSessions = request.plannedSessions.map((session) => (session.id === "run-2026-12-31" ? { ...session, runKind: "intervals" } : session));
  assert.deepEqual(done(), { km: 10.8, runs: 2, hardRuns: 2 });
});

test("the hard run stays in sight when the week can no longer hold its distance, and waits while the athlete is not ready", () => {
  const missed = { weeksKm: { ...weeks, "2027-01-04": 0 } };
  const [week] = on("2027-01-08", "running", missed)!.weeks;
  assert.deepEqual([week.wholeWeek, week.hardRuns], [undefined, ["3 x 610 m at threshold effort"]]);
  const tired = (context: CoachContext): CoachContext => ({ ...context, readiness: { ...context.readiness, state: "recovery_needed" } });
  assert.ok(on("2026-12-30", "running", { edit: tired })!.weeks.every((each) => each.hardRuns === undefined));
  const older = { ...outline, weeks: outline.weeks.map(({ runs: _, hardRuns: __, ...rest }) => rest) };
  const [before] = on("2026-12-30", "running", { from: older })!.weeks;
  assert.deepEqual([before.hardRuns, before.wholeWeek], [undefined, { km: "16 to 18", longestRunKm: 7 }], "an outline of before says nothing about them");
});

test("a recovery week says so and names the timed 5K with its day", () => {
  const [week, after] = on("2027-01-13", "running", { from: write(diaryRequest("2027-01-11", weeks)) })!.weeks;
  assert.equal(week.kind, "recovery week");
  assert.deepEqual(week.tests, ["timed 5K on 2027-01-16 (dayOffset 3)"]);
  assert.deepEqual(week.hardRuns, [], "the timed 5K is the hard run of its week");
  assert.equal(after.kind, "normal week");
  assert.equal(after.tests, undefined);
});

test("a timed 5K that joined the week later takes the place of its hard run and its long run", () => {
  const request = diaryRequest("2026-12-30", weeks);
  request.plannedSessions = request.plannedSessions.map((session) => (session.id === "run-2027-01-02" ? { ...session, title: "5K test", runKind: "intervals" } : session));
  const [week] = seasonDirection(outline, request, seasonContext(request), "running")!.weeks;
  assert.deepEqual(week.tests, ["timed 5K on 2027-01-02 (dayOffset 3)"]);
  assert.deepEqual([week.hardRuns, week.wholeWeek], [[], { km: "16 to 18", runs: 3 }]);
});

test("on Sunday only the next week is left, and both coaches still see what follows it", () => {
  const direction = on("2027-01-03", "running")!;
  assert.deepEqual(direction.weeks.map((week) => [week.from, week.dayOffsets]), [["2027-01-04", [1, 2, 3, 4, 5, 6]]]);
  assert.equal(direction.weeks[0].doneAndToday, undefined);
});

test("amounts wait while the athlete is not ready, the calendar moved or the week can no longer hold them", () => {
  const amounts = (...input: Parameters<typeof on>) => on(...input)!.weeks.map((week) => week.wholeWeek !== undefined);
  assert.deepEqual(amounts("2026-12-30", "running"), [true, true]);
  const tired = (context: CoachContext): CoachContext => ({ ...context, readiness: { ...context.readiness, state: "recovery_needed" } });
  assert.deepEqual(amounts("2026-12-30", "running", { edit: tired }), [false, false]);
  assert.deepEqual(amounts("2026-12-30", "strength", { edit: tired }), [false, false]);

  // Nothing was run this week, and two days are left: no reason to chase the distance of a whole week.
  const missed = { weeksKm: { ...weeks, "2027-01-04": 0 } };
  const shown = (today: DayKey) => on(today, "running", missed)!.weeks.map((week) => [week.from, week.kind, week.wholeWeek !== undefined]);
  assert.deepEqual(shown("2027-01-08"), [["2027-01-04", "normal week", false], ["2027-01-11", "normal week", false]]);
  // The easier week comes later now. Until the outline is written again only the job of the week holds.
  assert.deepEqual(shown("2027-01-12")[0], ["2027-01-11", "normal week", false]);
  assert.equal(on("2027-01-12", "running", missed)!.weeks[0].purpose, "Running of block 1.");
});

test("the week of a timed 5K names no distance that the days left can't hold", () => {
  const missed = { from: write(diaryRequest("2027-01-11", weeks)), weeksKm: { ...weeks, "2027-01-11": 0 } };
  const shown = (today: DayKey) => on(today, "running", missed)!.weeks[0].wholeWeek;
  assert.deepEqual(shown("2027-01-11"), { km: "14 to 17", runs: 3 });
  // Thursday, nothing run yet and only Saturday's timed 5K left.
  assert.equal(shown("2027-01-14"), undefined);
});

test("one strength session a week is no reason to name the work of three", () => {
  const request = { ...diaryRequest("2026-12-29", weeks), weeklySessions: 1, trainingDays: undefined, trainingDayOffsets: [1, 2, 3, 4, 5, 6] };
  // Monday's session was missed: one session can't hold the 25 pull-ups of a week with three of them.
  request.plannedSessions = request.plannedSessions.filter((session) => session.status !== "completed" || session.discipline === "running");
  assert.equal(seasonDirection(outline, request, seasonContext(request), "strength")!.weeks[0].wholeWeek, undefined);
});

test("the next week is as light as tonight's limits make it, also before the calendar moves on Monday", () => {
  const next = (request: CoachRequest) => {
    const context = seasonContext(request);
    const [, week] = seasonDirection(outline, request, context, "running")!.weeks;
    return [week.kind, week.wholeWeek?.km, context.periodization!.recoveryWeeks.flatMap((easier) => easier.dayOffsets)];
  };
  assert.deepEqual(next(diaryRequest("2027-01-07", weeks)), ["recovery week", "14 to 17", [4, 5, 6]]);
  // One run missed makes this a quiet week, so the easier week is not due yet.
  assert.deepEqual(next(withoutRunOn("2027-01-05", diaryRequest("2027-01-07", weeks))), ["normal week", undefined, []]);
  // An easier week that was trained through is followed by another one.
  assert.deepEqual(next(diaryRequest("2027-01-14", { ...weeks, "2027-01-11": 26 })), ["recovery week", undefined, [1, 2, 3, 4, 5, 6]]);
});

test("today's run belongs to this week, so it takes nothing from the next one", () => {
  // Thursday, with Tuesday's run missed and 5.4 km planned for today.
  const request = withoutRunOn("2026-12-29", diaryRequest("2026-12-31", weeks));
  const [current, next] = seasonDirection(outline, request, seasonContext(request), "running")!.weeks;
  assert.deepEqual([current.doneAndToday, current.wholeWeek], [{ km: 5.4, runs: 1, hardRuns: 0 }, undefined]);
  assert.deepEqual(next.wholeWeek, { km: "18 to 20", longestRunKm: 8, runs: 3 });
});

test("an outline that holds none of these days gives no direction", () => {
  const old = { ...outline, weeks: outline.weeks.filter((week) => week.monday < "2027-01-04") };
  assert.deepEqual(on("2026-12-30", "running", { from: old })!.weeks.map((week) => week.from), ["2026-12-28"]);
  assert.equal(on("2027-01-08", "running", { from: old }), null);
});
