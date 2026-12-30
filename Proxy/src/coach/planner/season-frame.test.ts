import assert from "node:assert/strict";
import test from "node:test";
import { seasonBlocks, seasonFrame, type SeasonFrameWeek } from "./season-frame";
import { localTime, runWeek, seasonContext, seasonRequest, strengthSession } from "./season-outline.fixtures";
import { addDays, weekdayOf } from "./training-weeks";
import type { CoachRequest } from "./types";

function frameOf(request: CoachRequest): SeasonFrameWeek[] {
  const frame = seasonFrame(request, seasonContext(request));
  assert.ok(frame);
  return frame;
}

const mondays = (weeks: SeasonFrameWeek[], pick: (week: SeasonFrameWeek) => boolean) => weeks.filter(pick).map((week) => week.monday);
const datesOf = (weeks: SeasonFrameWeek[], kind: "timed_5k" | "race") =>
  weeks.flatMap((week) => week.events.flatMap((event) => (event.kind === kind ? [event.date] : [])));
const hasStrengthTest = (week: SeasonFrameWeek) => week.events.some((event) => event.kind === "strength_test");

test("the frame holds 26 calendar weeks from the current Monday, also across a clock change", () => {
  const frame = frameOf(seasonRequest());
  assert.equal(frame.length, 26);
  assert.equal(frame[0].monday, "2026-12-28");
  assert.equal(frame[25].monday, "2027-06-21");
  assert.ok(frame.every((week, index) => weekdayOf(week.monday) === 0 && week.monday === addDays("2026-12-28", index * 7)));
});

test("a 5K goal far away gets rounds of base, threshold, speed and a test week", () => {
  const focus = frameOf(seasonRequest()).map((week) => week.focus);
  assert.deepEqual(focus, [
    ...Array(3).fill("aerobic_base"), ...Array(4).fill("threshold"), ...Array(3).fill("speed"), "test",
    ...Array(4).fill("aerobic_base"), ...Array(4).fill("threshold"), ...Array(3).fill("speed"), "test",
    ...Array(3).fill("aerobic_base")
  ]);
});

test("after three loading weeks comes an easier one, and the timed 5K falls in it on the long-run day", () => {
  const frame = frameOf(seasonRequest());
  assert.deepEqual(mondays(frame, (week) => week.kind === "easier"), ["2027-01-11", "2027-02-08", "2027-03-08", "2027-04-05", "2027-05-03", "2027-05-31"]);
  assert.deepEqual(datesOf(frame, "timed_5k"), ["2027-01-16", "2027-03-13", "2027-06-05"]);
  assert.ok(frame.filter((week) => week.events.some((event) => event.kind === "timed_5k")).every((week) => week.kind === "easier"));
});

test("a measured 5K needs no early test", () => {
  const { raceGoal } = seasonRequest().running!;
  const frame = frameOf(seasonRequest({}, { raceGoal: { ...raceGoal, currentMeasuredAt: localTime("2026-12-20") } }));
  assert.deepEqual(datesOf(frame, "timed_5k"), ["2027-03-13", "2027-06-05"]);
  // 84 days: a run on the evening of 31 October still counts in the spare week, on 23 January. One of the evening before does not.
  const first = (day: string) => datesOf(frameOf(seasonRequest({}, { raceGoal: { ...raceGoal, currentMeasuredAt: localTime(day, 19) } })), "timed_5k")[0];
  assert.deepEqual([first("2026-10-31"), first("2026-10-30")], ["2027-03-13", "2027-01-23"]);
});

test("a timed 5K that is planned or done this week keeps its own date, and none follows in the spare week", () => {
  const timed = (day: string, status: string) => ({
    ...strengthSession(day, undefined, status), id: `5k-${day}`, title: "5K test", discipline: "running" as const, runKind: "intervals", distanceKm: 8, exercises: []
  });
  const at = (today: string, session: ReturnType<typeof timed>) => frameOf(seasonRequest({ weekStart: localTime(today), plannedSessions: [session] }));
  assert.deepEqual(datesOf(at("2027-01-13", timed("2027-01-15", "planned")), "timed_5k").slice(0, 2), ["2027-01-15", "2027-03-13"], "moved to Friday by the week's plan");
  assert.deepEqual(datesOf(at("2027-01-17", timed("2027-01-16", "completed")), "timed_5k").slice(0, 2), ["2027-01-16", "2027-03-13"], "the day after it");
  assert.deepEqual(datesOf(at("2027-01-18", timed("2027-01-16", "completed")), "timed_5k").slice(0, 1), ["2027-03-13"], "last week's test is history");
  assert.deepEqual(datesOf(at("2027-01-17", timed("2027-01-16", "missed")), "timed_5k").slice(0, 2), ["2027-01-23", "2027-03-13"], "a missed one gets the spare week");
});

test("strength tests come at least six weeks apart, on a day that can take one", () => {
  const testWeeks = (request: CoachRequest) => {
    const frame = frameOf(request);
    assert.ok(frame.filter(hasStrengthTest).every((week) => week.kind === "loading"), "never in an easier week");
    return mondays(frame, hasStrengthTest);
  };
  // The baseline of 24 December counts as the first test, so the next is due on Thursday 4 February.
  // Friday 5 February is the day before the long run and the week after it is an easier one.
  assert.deepEqual(testWeeks(seasonRequest()), ["2027-02-15", "2027-04-12", "2027-06-07"]);
  assert.deepEqual(testWeeks(seasonRequest({}, { longRunDay: "sunday", runningDays: ["tuesday", "thursday", "sunday"] }))[0], "2027-02-01", "with the long run on Sunday that Friday can take it");
  const mondayToSaturday = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  assert.deepEqual(testWeeks(seasonRequest({ trainingDays: mondayToSaturday })), ["2027-02-15", "2027-03-29", "2027-05-10"]);
  assert.deepEqual(testWeeks(seasonRequest({ trainingDays: [] })), testWeeks(seasonRequest({ trainingDays: [...mondayToSaturday, "sunday"] })), "no chosen days means any day");
});

test("each exercise is tested in its own time, and pull-ups only with a bar", () => {
  const pullUpTest = { ...strengthSession("2027-01-20"), exercises: [
    { exercise: "pullUp" as const, sets: 1, targetReps: 6, targetSeconds: 0, plannedEffortLabel: "max_output" as const, plannedEffortStimulus: "test" as const }
  ] };
  const events = (request: CoachRequest) => frameOf(request).flatMap((week) => week.events.flatMap((event) => (event.kind === "strength_test" ? [[week.monday, event.metrics]] : [])));
  assert.deepEqual(events(seasonRequest({ weekStart: localTime("2027-01-22"), plannedSessions: [pullUpTest] })).slice(0, 2), [
    ["2027-02-15", ["pushUps", "plankSeconds"]],
    ["2027-03-15", ["pullUps"]]
  ]);
  assert.deepEqual(events(seasonRequest({ equipment: ["dumbbells"] }))[0], ["2027-02-15", ["pushUps", "plankSeconds"]]);
});

test("a sick week moves the easier weeks behind it", () => {
  const recentRuns = [
    ...runWeek("2026-12-07", 18), ...runWeek("2026-12-14", 18), ...runWeek("2026-12-21", 19), ...runWeek("2026-12-28", 20), ...runWeek("2027-01-04", 4)
  ];
  const frame = frameOf(seasonRequest({ weekStart: localTime("2027-01-11") }, { recentRuns }));
  assert.deepEqual(mondays(frame, (week) => week.kind === "easier").slice(0, 2), ["2027-02-01", "2027-03-01"]);
});

test("an easier week that is due now is the first week of the frame", () => {
  const recentRuns = [...runWeek("2026-12-14", 17), ...runWeek("2026-12-21", 19), ...runWeek("2026-12-28", 20), ...runWeek("2027-01-04", 21)];
  const frame = frameOf(seasonRequest({ weekStart: localTime("2027-01-13") }, { recentRuns }));
  assert.equal(frame[0].monday, "2027-01-11");
  assert.deepEqual(frame.slice(0, 5).map((week) => week.kind), ["easier", "loading", "loading", "loading", "easier"]);
});

// The frame is a forecast of the nightly rules. When the athlete does what it
// says, those rules must reach the same easier weeks and tests, week by week.
test("the nightly rules come to the same weeks when the athlete follows the frame", () => {
  const start = seasonRequest();
  const frame = frameOf(start);
  const runs = [...start.running!.recentRuns.filter((run) => run.completedAt < localTime("2026-12-28"))];
  const sessions = [...start.plannedSessions];
  let measuredAt: string | undefined;
  for (const week of frame) {
    // The plan of Monday, with everything up to Sunday done.
    const request = seasonRequest(
      { weekStart: localTime(week.monday), plannedSessions: sessions },
      { recentRuns: runs.filter((run) => run.completedAt >= localTime(addDays(week.monday, -70))), raceGoal: { ...start.running!.raceGoal, currentMeasuredAt: measuredAt } }
    );
    const context = seasonContext(request);
    assert.equal(context.periodization?.recoveryWeekDue, week.kind === "easier", `easier week of ${week.monday}`);
    assert.equal(context.season?.speedBlock?.focus, week.focus, `focus of ${week.monday}`);
    const timed = week.events.find((event) => event.kind === "timed_5k");
    assert.equal(context.season?.speedBlock?.testDue, timed !== undefined, `timed 5K in the week of ${week.monday}`);
    const ahead = frame.slice(frame.indexOf(week)).map(({ kind }) => kind);
    assert.deepEqual(frameOf(request).slice(0, ahead.length).map(({ kind }) => kind), ahead, `a frame made on ${week.monday}`);

    runs.push(...runWeek(week.monday, week.kind === "easier" ? 14 : 20));
    if (timed) {
      sessions.push({ id: `5k-${timed.date}`, scheduledDate: localTime(timed.date), title: "5K test", focus: "mixed", status: "completed", discipline: "running", runKind: "intervals", distanceKm: 8, exercises: [] });
      measuredAt = localTime(timed.date);
    }
  }
});

test("a race inside the frame brings its phases, a taper, the race week and easy weeks after it", () => {
  const frame = frameOf(seasonRequest({}, { raceGoal: { name: "Ridge 60", raceDate: localTime("2027-04-25"), distanceKm: 60, elevationGainM: 2400 } }));
  const around = frame.filter((week) => week.monday >= "2027-03-29" && week.monday <= "2027-05-17");
  assert.deepEqual(around.map((week) => [week.monday, week.focus, week.kind]), [
    ["2027-03-29", "peak", around[0].kind],
    ["2027-04-05", "taper", "taper"],
    ["2027-04-12", "taper", "taper"],
    ["2027-04-19", "taper", "race"],
    ["2027-04-26", "transition", "after_race"],
    ["2027-05-03", "transition", "after_race"],
    ["2027-05-10", "transition", "after_race"],
    ["2027-05-17", "general_preparation", "loading"]
  ]);
  assert.deepEqual(datesOf(frame, "race"), ["2027-04-25"]);
  assert.deepEqual(datesOf(frame, "timed_5k"), []);
  assert.ok(frame.filter(hasStrengthTest).every((week) => week.kind === "loading"), "no strength test in the taper, the race week or after it");
});

test("blocks end with their easier week, and the race gets blocks of its own", () => {
  const lengths = (request: CoachRequest) => seasonBlocks(frameOf(request)).map((block) => block.length);
  assert.deepEqual(lengths(seasonRequest()), [3, 4, 4, 4, 4, 4, 3]);
  const race = seasonBlocks(frameOf(seasonRequest({}, { raceGoal: { name: "Ridge 60", raceDate: localTime("2027-04-25"), distanceKm: 60, elevationGainM: 2400 } })));
  const kinds = race.map((block) => [...new Set(block.map((week) => week.kind))]);
  assert.ok(kinds.some((block) => block.join() === "taper,race"));
  assert.ok(kinds.some((block) => block.join() === "after_race"));
  assert.equal(race.flat().length, 26);
});

test("without a running goal or a plan start there is no frame", () => {
  const strengthOnly = seasonRequest({ running: undefined });
  assert.equal(seasonFrame(strengthOnly, seasonContext(strengthOnly)), null);
  const noStart = seasonRequest({ planBlockStartedAt: undefined });
  assert.equal(seasonFrame(noStart, seasonContext(noStart)), null);
});
