import assert from "node:assert/strict";
import test from "node:test";
import { zonedDateTimeToUTC } from "../local-time";
import { writeSeason } from "./season-answer";
import { diaryRequest, localTime, RESEARCH, seasonAnswer, seasonContext, strengthSession } from "./season-outline.fixtures";
import type { SeasonOutline } from "./season-outline";
import type { SeasonResearch } from "./season-research";
import { fitsTonight, reviewedOutline, seasonReview } from "./season-review";
import { addDays, mondayOf, type DayKey } from "./training-weeks";
import type { CoachRequest, PlannedSession, TrainingLog } from "./types";

// The invented athlete follows the outline of Monday 28 December: every week in the middle of its range.
const BEFORE: Record<DayKey, number> = { "2026-11-23": 12, "2026-11-30": 15, "2026-12-07": 17, "2026-12-14": 17, "2026-12-21": 18 };
const WRITTEN = "2026-12-28";
const TIMED_5K = "2027-01-16";

const outline = write(diaryRequest(WRITTEN, BEFORE));

function write(request: CoachRequest): SeasonOutline {
  return writeSeason({ request, context: seasonContext(request), answer: seasonAnswer(), previous: null, reasons: [] }).outline;
}

/** The weeks as the outline has them, up to `until`, with the ones that went differently. */
function lived(until: DayKey, changed: Record<DayKey, number> = {}): Record<DayKey, number> {
  const planned = outline.weeks.filter((week) => week.monday <= until).map((week) => [week.monday, Math.round((week.km!.low + week.km!.high) / 2)]);
  return { ...BEFORE, ...Object.fromEntries(planned), ...changed };
}

/** The outline as every Monday so far reviewed it: on a Monday this week's review is still to come. */
const reviewedBefore = (today: DayKey): SeasonOutline => ({ ...outline, reviewedOn: mondayOf(addDays(today, -1)) });

function reasonsOn(
  today: DayKey, changed: Record<DayKey, number> = {}, edit: (request: CoachRequest) => CoachRequest = (request) => request,
  from: SeasonOutline | null = reviewedBefore(today), research: SeasonResearch | null = null
) {
  const request = edit(diaryRequest(today, lived(today, changed), {}, {}, [TIMED_5K]));
  return seasonReview(from, request, seasonContext(request), research).map((reason) => ({ kind: reason.kind, opens: [...reason.opens], text: reason.text }));
}
const kindsOn = (...input: Parameters<typeof reasonsOn>) => reasonsOn(...input).map((reason) => reason.kind);

const ALL = ["running", "pullUps", "pushUps", "plankSeconds"];

test("without an outline there is a reason to write one, and none while everything goes as planned", () => {
  assert.deepEqual(kindsOn(WRITTEN, {}, undefined, null), ["first"]);
  for (const today of ["2026-12-28", "2026-12-31", "2027-01-04", "2027-01-08", "2027-01-11", "2027-01-15"]) assert.deepEqual(reasonsOn(today), [], today);
});

test("a new plan, another goal, other days or new rules change it the same night", () => {
  const thursday = "2026-12-31";
  const with_ = (change: Partial<CoachRequest>) => kindsOn(thursday, {}, (request) => ({ ...request, ...change }));
  const running = (change: Partial<NonNullable<CoachRequest["running"]>>) => kindsOn(thursday, {}, (request) => ({ ...request, running: { ...request.running!, ...change } }));
  assert.deepEqual(with_({ planBlockStartedAt: localTime("2026-12-30", 20) }), ["new_plan"]);
  assert.deepEqual(with_({ goals: { pullUps: 30, pushUps: 100, plankSeconds: 300 } }), ["goal"]);
  const race = diaryRequest(thursday, BEFORE).running!.raceGoal;
  assert.deepEqual(running({ raceGoal: { ...race, goalSeconds: 1080 } }), ["goal"]);
  assert.deepEqual(running({ raceGoal: { ...race, distanceKm: 10 } }), ["goal"]);
  assert.deepEqual(running({ raceGoal: { ...race, name: "Another name" } }), []);
  assert.deepEqual(running({ runningDays: ["monday", "wednesday", "saturday"] }), ["days"], "the same number of other days");
  assert.deepEqual(running({ longRunDay: "sunday", runningDays: ["tuesday", "thursday", "sunday"] }), ["days"]);
  assert.deepEqual(with_({ trainingDays: ["friday", "wednesday", "monday"] }), [], "the order says nothing");
  assert.deepEqual(with_({ weeklySessions: 1 }), ["days"], "fewer strength sessions on the same days");
  assert.deepEqual(with_({ weeklySessions: 5 }), [], "more sessions than days change nothing");
  assert.deepEqual(kindsOn(thursday, {}, undefined, { ...outline, version: outline.version - 1 }), ["version"]);
  assert.ok(reasonsOn(thursday, {}, undefined, { ...outline, version: outline.version - 1 }).every((reason) => reason.opens.join() === ALL.join()));
});

test("an outline of older rules is rewritten, and until then the week can lean on it", () => {
  const request = diaryRequest("2026-12-31", lived("2026-12-31"));
  const reasons = (from: SeasonOutline) => seasonReview(from, request, seasonContext(request));
  assert.equal(fitsTonight(reasons({ ...outline, version: outline.version - 1 })), true);
  assert.equal(fitsTonight(reasons({ ...outline, basis: { ...outline.basis, goals: { ...outline.basis.goals, pullUps: 30 } } })), false, "other goals");
});

test("new findings about the goals count the same night, once", () => {
  const thursday = "2026-12-31";
  const result = [{ kind: "research", opens: ALL, text: "The research about these goals is new." }];
  assert.deepEqual(reasonsOn(thursday, {}, undefined, outline, RESEARCH), result, "also in a week that was reviewed before");
  assert.deepEqual(reasonsOn(thursday, {}, undefined, { ...outline, researchedOn: RESEARCH.foundOn }, RESEARCH), []);
  assert.deepEqual(reasonsOn(thursday, {}, undefined, { ...outline, researchedOn: RESEARCH.foundOn }, { ...RESEARCH, foundOn: "2026-12-30" }), result);
  assert.deepEqual(reasonsOn(thursday, {}, undefined, { ...outline, researchedOn: RESEARCH.foundOn }), [], "findings about other goals are no findings");
});

test("a distance that was held back is looked at again on Monday, once the body no longer says so", () => {
  const heldBack = (today: DayKey) => ({ ...reviewedBefore(today), heldBackBy: "Your calf hurts." });
  const noted = (request: CoachRequest): CoachRequest => ({ ...request, profileNotes: "My calf hurts since December. Keep each strength session within 45 minutes." });
  assert.deepEqual(kindsOn("2026-12-31", {}, undefined, heldBack("2026-12-31")), [], "not in the middle of the week");
  assert.deepEqual(kindsOn("2027-01-04", {}, noted, heldBack("2027-01-04")), [], "the note is still there");
  assert.deepEqual(reasonsOn("2027-01-11", {}, noted, heldBack("2027-01-11")), [
    { kind: "recovered", opens: ["running"], text: 'The distance is held back: "Your calf hurts." Two weeks have passed, so see whether it still has to be.' }
  ], "a note can be older than the pain");
  assert.deepEqual(reasonsOn("2027-01-04", {}, undefined, heldBack("2027-01-04")), [
    { kind: "recovered", opens: ["running"], text: 'The distance was held back: "Your calf hurts." Nothing in the data says so any more.' }
  ]);
});

test("a trip to another time zone moves a chosen day, but not the plan", () => {
  const { raceGoal } = diaryRequest("2026-12-31", BEFORE).running!;
  const kinds = (timeZone: string, raceDay: DayKey, planStart: DayKey = "2026-12-24") => {
    const midnight = (day: DayKey) => zonedDateTimeToUTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8)), 0, 0, timeZone).toISOString();
    return kindsOn("2026-12-31", {}, (request) => ({
      ...request, timeZone, weekStart: midnight("2026-12-31"), planBlockStartedAt: midnight(planStart), running: { ...request.running!, raceGoal: { ...raceGoal, raceDate: midnight(raceDay) } }
    }));
  };
  // The race day was chosen at home; at the same moment it is still the day before in Lisbon, and in Tokyo it can be the day after.
  assert.deepEqual(kinds("Europe/Lisbon", "2028-12-23"), []);
  assert.deepEqual(kinds("Asia/Tokyo", "2028-12-25", "2026-12-25"), []);
  assert.deepEqual(kinds("Europe/Lisbon", "2028-12-22"), ["goal"]);
  assert.deepEqual(kinds("Europe/Amsterdam", "2028-12-23"), ["goal"], "at home a day earlier is another race day");
  assert.deepEqual(kinds("Europe/Amsterdam", "2028-12-24", "2026-12-25"), ["new_plan"]);
});

test("a plan block with another id is a new plan, whatever the day says", () => {
  const stored = (planBlockId: string | null) => ({ ...outline, basis: { ...outline.basis, planBlockId } });
  const kinds = (change: Partial<CoachRequest>, was: string | null) => kindsOn("2026-12-31", {}, (request) => ({ ...request, ...change }), stored(was));
  assert.deepEqual(kinds({ planBlockId: "a" }, "a"), []);
  assert.deepEqual(kinds({ planBlockId: "b" }, "a"), ["new_plan"], "started again on the same day");
  // Started again a day later and in another time zone: by the day alone it could be the same plan on a trip.
  const lisbon = { timeZone: "Europe/Lisbon", weekStart: "2026-12-31T00:00:00.000Z", planBlockStartedAt: "2026-12-25T00:00:00.000Z" };
  assert.deepEqual(kinds({ ...lisbon, planBlockId: "b" }, "a"), ["new_plan"]);
  assert.deepEqual(kinds({ ...lisbon, planBlockId: "a" }, "a"), []);
  assert.deepEqual([kinds({ planBlockId: "b" }, null), kinds({}, "a")], [[], []], "an app or an outline without one only has the day");
});

test("a request without a time zone is still about the same plan", () => {
  const { timeZone: _, ...request } = diaryRequest(WRITTEN, BEFORE);
  assert.equal(outline.basis.planStartedOn, "2026-12-24");
  assert.deepEqual(seasonReview(reviewedBefore(WRITTEN), request, seasonContext(request)), []);
});

test("a timed 5K waits for Monday and opens the running only", () => {
  assert.deepEqual(kindsOn("2027-01-17"), [], "Sunday, the day after it");
  const result = [{ kind: "test", opens: ["running"], text: "The timed 5K of 16 January took 25:00. Before it the time was an estimate of 28:45." }];
  assert.deepEqual(reasonsOn("2027-01-18"), result);
  assert.deepEqual(reasonsOn("2027-01-20", {}, undefined, reviewedBefore("2027-01-18")), result, "a Monday that failed is made up for later in the week");
});

test("a strength test waits for Monday, opens its own exercise, and only a new best counts", () => {
  const tested = (best: number) => (request: CoachRequest): CoachRequest => {
    const day = "2027-01-06";
    const session: PlannedSession = { ...strengthSession(day), id: "test", exercises: [{ exercise: "pullUp", sets: 1, targetReps: 5, targetSeconds: 0, plannedEffortLabel: "max_output", plannedEffortStimulus: "test" }] };
    const log: TrainingLog = {
      sessionId: "test", completedAt: localTime(day, 20), pullUps: best, pushUps: 0, plankSeconds: 0, loggedPullUps: true, loggedPushUps: false, loggedPlankSeconds: false,
      rpe: 9, painLevel: 0, fatigueLevel: 5, notes: ""
    };
    return { ...request, plannedSessions: [...request.plannedSessions.filter((entry) => entry.id !== `strength-${day}`), session], trainingLogs: [log] };
  };
  assert.deepEqual(kindsOn("2027-01-08", {}, tested(8)), []);
  assert.deepEqual(reasonsOn("2027-01-11", {}, tested(8)), [{ kind: "test", opens: ["pullUps"], text: "The best set of pull-ups is now 8, tested on 6 January. It was 5." }]);
  assert.deepEqual(kindsOn("2027-01-11", {}, tested(5)), [], "the same result changes nothing");
});

test("an old test is no decline once its log is no longer sent; a lower test is", () => {
  const stored = { ...reviewedBefore("2027-01-11"), basis: { ...outline.basis, best: { ...outline.basis.best, pushUps: 45 } } };
  const results = (...values: Array<[DayKey, number]>) => (request: CoachRequest): CoachRequest =>
    ({ ...request, strengthResults: values.map(([day, value]) => ({ metric: "pushUps", date: localTime(day), value, kind: "test" })) });
  assert.deepEqual(reasonsOn("2027-01-11", {}, results(["2026-12-26", 45]), stored), []);
  assert.deepEqual(reasonsOn("2027-01-11", {}, results(["2026-12-26", 45], ["2027-01-06", 41]), stored), [
    { kind: "test", opens: ["pushUps"], text: "The best set of push-ups is now 41, tested on 6 January. It was 45." }
  ]);
});

test("a week that was missed moves the easier weeks, which opens everything on Monday", () => {
  const missed = { "2027-01-04": 0 };
  assert.deepEqual(kindsOn("2027-01-08", missed), []);
  const [reason] = reasonsOn("2027-01-11", missed);
  assert.equal(reason.kind, "calendar");
  assert.deepEqual(reason.opens, ALL);
  assert.match(reason.text, /^The easier weeks moved: the first one is now in the week of 1 February instead of 11 January\./);
});

test("two normal weeks far from the plan on the same side open the running, one does not", () => {
  const planned = lived("2027-02-01");
  const more = (monday: DayKey) => Math.round(planned[monday] * 1.35);
  // Written again after the timed 5K, so its result is known.
  const known = write(diaryRequest("2027-01-18", lived("2027-01-18"), {}, {}, [TIMED_5K]));
  assert.deepEqual(kindsOn("2027-02-01", { "2027-01-25": more("2027-01-25") }, undefined, known), []);
  const [reason, ...rest] = reasonsOn("2027-02-01", { "2027-01-18": more("2027-01-18"), "2027-01-25": more("2027-01-25") }, undefined, known);
  assert.deepEqual([reason.kind, reason.opens, rest], ["training", ["running"], []]);
  assert.match(reason.text, /^The last two normal weeks held 2\d and 2\d km, where the plan had about 1\d and 1\d\./);
  assert.deepEqual(kindsOn("2027-02-01", { "2027-01-18": more("2027-01-18"), "2027-01-25": 16 }, undefined, known), [], "one more and one less");
});

test("with less than twenty weeks left the outline gets new weeks at its end and keeps the rest", () => {
  const short = { ...outline, weeks: outline.weeks.slice(0, 21) };
  assert.deepEqual(kindsOn("2027-01-04", {}, undefined, short), [], "20 weeks left");
  const [reason] = reasonsOn("2027-01-11", {}, undefined, short);
  assert.deepEqual([reason.kind, reason.opens], ["horizon", []]);
});

test("a review without a reason is over for this week and takes over new test dates", () => {
  const moved = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, events: week.events.filter((event) => event.kind !== "strength_test") })) };
  const request = diaryRequest("2027-01-04", lived("2027-01-04"));
  const reviewed = reviewedOutline(moved, request, seasonContext(request));
  assert.equal(reviewed.reviewedOn, "2027-01-04");
  assert.deepEqual(reviewed.weeks.map((week) => week.events), outline.weeks.map((week) => week.events));
  assert.deepEqual(reviewed.weeks.map((week) => week.km), outline.weeks.map((week) => week.km), "the amounts stay");
  assert.equal(addDays(reviewed.reviewedOn, 7), "2027-01-11");
});
