import assert from "node:assert/strict";
import test from "node:test";
import { runningGuardrails, weeklyBudgetAfterToday, type RunningGuardrails } from "./running-guardrails";
import { writeSeason } from "./season-answer";
import { diaryRequest, localTime, NOTHING, seasonAnswer, seasonContext, SORE_CALF, withPastPlan, withRunNote } from "./season-outline.fixtures";
import type { SeasonOutline } from "./season-outline";
import { seasonRuns, seasonWeekAsks } from "./season-week";
import { leastKm, lengthenRuns, seasonChangeSignals, seasonNotes, seasonShortBy, seasonWishes } from "./season-week-plan";
import { withSeasonRunCount, type SeasonWeekAsk } from "./season-week-runs";
import { addDays, WEEKDAYS, weekdayOf, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest, RunKind, RunningWeek, RunSummary } from "./types";
import { validateRunningWeek } from "./validate-running-week";

const BEFORE: Record<DayKey, number> = { "2026-11-23": 12, "2026-11-30": 15, "2026-12-07": 17, "2026-12-14": 17, "2026-12-21": 18 };
const WEEKS = { ...BEFORE, "2026-12-28": 18, "2027-01-04": 19, "2027-01-11": 14, "2027-01-18": 20 };
/** With the recovery week of 8 February. */
const UNTIL_FEBRUARY = { ...WEEKS, "2027-01-11": 16, "2027-01-18": 19, "2027-01-25": 20, "2027-02-01": 21, "2027-02-08": 13, "2027-02-15": 21 };
const outline = write(diaryRequest("2026-12-28", BEFORE));

function write(request: CoachRequest): SeasonOutline {
  return writeSeason({ request, context: seasonContext(request), answer: seasonAnswer(), previous: null, reasons: [] }).outline;
}

const on = (today: DayKey, weeksKm: Record<DayKey, number> = WEEKS) => withPastPlan(diaryRequest(today, weeksKm));
/** The athlete ran something else on that day than the plan had: nothing, or another distance. */
function ran(day: DayKey, km: number, request: CoachRequest): CoachRequest {
  const runs = request.running!.recentRuns.flatMap((run): RunSummary[] => (run.completedAt.startsWith(day) ? (km > 0 ? [{ ...run, distanceKm: km }] : []) : [run]));
  return {
    ...request, running: { ...request.running!, recentRuns: runs },
    plannedSessions: request.plannedSessions.map((session) => (session.id === `run-${day}` && km === 0 ? { ...session, status: "missed" } : session))
  };
}

/** A run that nobody planned, on top of what that day had. */
const unplanned = (day: DayKey, distanceKm: number, kind: RunKind, request: CoachRequest): CoachRequest => ({
  ...request, running: { ...request.running!, recentRuns: [...request.running!.recentRuns, { completedAt: localTime(day, 20), distanceKm, movingSeconds: distanceKm * 390, elevationGainM: 0, kind }] }
});

/** Tonight's limits as the pipeline makes them: with the number of runs the half year has a week. */
const limitsOf = (request: CoachRequest, context: CoachContext, from = outline) => runningGuardrails(context, { seasonRuns: seasonRuns({ outline: from, request, context }) });
function asks(request: CoachRequest, options: { from?: SeasonOutline; edit?: (context: CoachContext) => CoachContext; limits?: (guardrails: RunningGuardrails) => RunningGuardrails; through?: number } = {}): SeasonWeekAsk[] {
  const built = seasonContext(request);
  const context = options.edit?.(built) ?? built;
  const limits = limitsOf(request, context, options.from);
  return seasonWeekAsks({ outline: options.from ?? outline, request, context, guardrails: options.limits?.(limits) ?? limits, through: options.through });
}
/** Without the least that tonight's rules want of the seven days. */
const noMinimum = (guardrails: RunningGuardrails): RunningGuardrails => ({ ...guardrails, floors: { ...guardrails.floors, weeklyKm: { minKm: null, reason: "" } } });
/** How long the half year makes the runs on these days. */
const sizes = (list: SeasonWeekAsk[]) => list.map((ask) => [ask.monday, ask.dayOffsets, ask.long && ask.long.on !== "later" ? ask.long.km : null, ask.other.runs > 0 ? [ask.other.km.low, ask.other.km.high] : null]);

const run = (dayOffset: number, kind: RunKind, distanceKm: number): RunningWeek["sessions"][number] => ({
  title: `${kind} run`, dayOffset, kind, purpose: "Run.", distanceKm, durationMinutes: Math.round(distanceKm * 6.5), elevationMeters: 0, target: { type: "none", low: 0, high: 0 }, zone: "Zone 2", notes: []
});
/** The km that belong on the days of each week when the plan has runs on these days. */
function least(request: CoachRequest, sessions: RunningWeek["sessions"], options: Parameters<typeof asks>[1] = {}): number[] {
  const context = options.edit?.(seasonContext(request)) ?? seasonContext(request);
  return asks(request, options).map((ask) => leastKm(ask, sessions, limitsOf(request, context, options.from)));
}
const USUAL = [run(1, "easy", 4), run(3, "long", 6), run(6, "easy", 4)];

test("the runs that are left get the length that makes the week what the half year says", () => {
  // Wednesday: 5.4 km was planned for Tuesday. The half year has 16 to 18 km in three runs, the longest of 7 km.
  const request = on("2026-12-30");
  assert.deepEqual(sizes(asks(request)), [
    ["2026-12-28", [1, 2, 3, 4], 7, [3.6, 5.6]],
    // 18 to 20 km in three runs with a longest of 8 km. Its long run comes after these days.
    ["2027-01-04", [5, 6], null, [5, 6]]
  ]);
  assert.deepEqual(least(request, USUAL), [10.6, 5]);
});

test("missed kilometres stay behind: the plan of a day counts, run or not", () => {
  const request = on("2026-12-30");
  assert.deepEqual(least(ran("2026-12-29", 0, request), USUAL), least(request, USUAL));
  // The app was not opened on Tuesday evening, so the night doesn't know whether that run was done.
  const unknown = { ...request, plannedSessions: request.plannedSessions.filter((session) => session.id !== "run-2026-12-29"), unreportedSessions: request.plannedSessions.filter((session) => session.id === "run-2026-12-29") };
  assert.deepEqual(least(ran("2026-12-29", 0, unknown), USUAL), least(request, USUAL));
});

test("in a week without a plan behind it, what was run counts as the plan", () => {
  // The plan started on Wednesday, and Tuesday already had a run.
  assert.deepEqual(asks(diaryRequest("2026-12-30", WEEKS)), asks(on("2026-12-30")));
});

test("running more than planned takes nothing off the next days until the week is full", () => {
  assert.deepEqual(least(ran("2026-12-29", 7, on("2026-12-30")), USUAL)[0], 10.6);
  // 9 km on Tuesday: the half year has at most 18 km in this week.
  assert.deepEqual(least(ran("2026-12-29", 9, on("2026-12-30")), USUAL)[0], 9);
});

test("a day that was planned too short is made up for by 15% on a run at most, never by a big weekend", () => {
  const request = on("2026-12-30");
  const short = { ...request, plannedSessions: request.plannedSessions.map((session) => (session.id === "run-2026-12-29" ? { ...session, distanceKm: 2 } : session)) };
  // 7 km would be left for Thursday. An ordinary run of this week is 4.5 km, so it gets 5.2.
  assert.deepEqual(sizes(asks(short))[0], ["2026-12-28", [1, 2, 3, 4], 7, [5.2, 5.6]]);
});

test("no run is told shorter than 3 km, so the easy runs beside a long hard run keep a length", () => {
  // Tuesday took 8 of the 16 to 18 km and the long run takes 7.
  const request = ran("2026-12-29", 8, on("2026-12-30"));
  const plan = (km: number) => asks({ ...request, plannedSessions: request.plannedSessions.map((session) => (session.id === "run-2026-12-29" ? { ...session, distanceKm: km } : session)) })[0].onTheseDays;
  // The hard run of this week is still to come: 3 x 600 m with its jogs and the shortest warm-up is 3.7 km.
  assert.deepEqual(plan(8), { runs: 2, longRunKm: 7, otherRunsAverageKm: "3.5" });
});

test("after a run nobody planned the long run stays as long, and an easy run the week has no room for is not told", () => {
  // Tuesday's 5.4 km as planned, and 4 km on Monday that nobody planned: with a long run of 7 km the week has 16.4 of its 16 to 18 km.
  const extra = (kind: RunKind, request = on("2026-12-30")) => unplanned("2026-12-28", 4, kind, request);
  // Thursday, Friday and the days after them are free: tonight's rules want four runs on six of them.
  const fourRuns = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, runs: 4, hardRuns: [] })) };
  assert.deepEqual(asks(extra("easy", everyDay("2026-12-30")), { from: fourRuns }).map((ask) => ask.onTheseDays.runs), [2, 2]);
  // With three running days the rules want a run on each of them, so that number is told.
  assert.deepEqual(asks(extra("tempo"))[0].onTheseDays, { runs: 2, longRunKm: 7, otherRunsAverageKm: "3" });
  // The hard run that is still to come keeps its place.
  assert.deepEqual(asks(extra("easy"))[0].onTheseDays, { runs: 2, longRunKm: 7, otherRunsAverageKm: "3.5" });
  assert.match(tonight(fresh(extra("easy")), { sessions: [run(3, "long", 7), run(6, "easy", 5)] }).wishes.join(), /: 1 run is missing beside the long run\./);
  // Tuesday's run was missed and Monday's came in its place: that is one run that moved, and nothing changes.
  assert.deepEqual(asks(ran("2026-12-29", 0, extra("easy")))[0].onTheseDays, asks(on("2026-12-30"))[0].onTheseDays);
});

test("a recovery week that is nearly full after an extra run only asks for the runs it still holds", () => {
  // Its limit is no range: 11 to 14 km in three runs, and never more than 14.3 km.
  const weeks = UNTIL_FEBRUARY;
  const wednesday = (extraKm: number) => asks(extraKm > 0 ? unplanned("2027-02-08", extraKm, "easy", on("2027-02-10", weeks)) : on("2027-02-10", weeks)).find((ask) => ask.monday === "2027-02-08")?.onTheseDays;
  assert.deepEqual(wednesday(0), { runs: 2, longRunKm: 5.5, otherRunsAverageKm: "3 to 4.5" });
  assert.deepEqual(wednesday(2), { runs: 2, longRunKm: 5, otherRunsAverageKm: "3" });
  // 5.4 km are left, and then 2.4: too short for a run, so the days stay free.
  assert.deepEqual(wednesday(5), { runs: 1, longRunKm: 5 });
  assert.equal(wednesday(8), undefined);
});

test("a recovery week that is full holds none of the runs tonight's rules want", () => {
  // Friday, with 5 km too many on Monday: 1.5 km are left of the recovery week, too little for a run on Saturday.
  const friday = unplanned("2027-02-08", 5, "easy", withPastPlan(diaryRequest("2027-02-12", UNTIL_FEBRUARY, {}, { runningDays: ["monday", "tuesday", "thursday", "saturday"], longRunDay: "saturday" })));
  const numbers = (from: SeasonOutline) => {
    const guardrails = limitsOf(friday, seasonContext(friday), from);
    const list = asks(friday, { from });
    return [list.map((ask) => [ask.dayOffsets, ask.onTheseDays.runs]), guardrails.frequency!.minRuns, withSeasonRunCount(guardrails, list).frequency!.minRuns];
  };
  // So Monday, Tuesday and Thursday hold all three runs the rules want.
  const fiveRuns = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, runs: 5 })) };
  assert.deepEqual(numbers(fiveRuns), [[[[3, 4, 5, 6], 3]], 3, 3]);
  // A week of three runs has two of them before its long run on Saturday, and then the rules want no more.
  assert.deepEqual(numbers(outline), [[[[3, 4, 5, 6], 2]], 3, 2]);
});

test("a recovery week that is nearly full takes no run from the week after it", () => {
  // Thursday, with 3 km too many on Monday: 3.5 km are left of the recovery week, for Saturday's long run. Tuesday is in the next week, and the seven days hold its run.
  const thursday = unplanned("2027-02-08", 3, "easy", on("2027-02-11", UNTIL_FEBRUARY));
  assert.deepEqual(asks(thursday).map((ask) => [ask.dayOffsets, ask.onTheseDays]), [[[1, 2, 3], { runs: 1, longRunKm: 3.5 }], [[4, 5, 6], { runs: 1, otherRunsAverageKm: "5 to 6.5" }]]);
});

test("with room for a run the numbers never leave the plan empty", () => {
  // Monday, after weeks of 7 km: today's 7 km leave 3 km of the seven days.
  const weeks = Object.fromEntries(Object.keys(WEEKS).map((monday) => [monday, 7]));
  const monday = unplanned("2026-12-28", 7, "easy", on("2026-12-28", weeks));
  assert.equal(weeklyBudgetAfterToday(limitsOf(monday, seasonContext(monday))), 3);
  assert.deepEqual(asks(monday).map((ask) => ask.onTheseDays), [{ runs: 1, longRunKm: 3 }]);
  // Tuesday with a recovery week that is full, and Monday in the next one.
  const small = Object.fromEntries(Object.keys(UNTIL_FEBRUARY).map((day) => [day, 8]));
  const tuesday = unplanned("2027-02-02", 5, "easy", withPastPlan(diaryRequest("2027-02-02", small, {}, { runningDays: ["monday", "thursday", "saturday"], longRunDay: "saturday" })));
  assert.deepEqual(asks(tuesday).map((ask) => [ask.dayOffsets, ask.onTheseDays.runs]), [[[6], 1]]);
});

test("a long run that comes after other runs stays the longest one", () => {
  // Thursday, after weeks of 10 km: today's 6 km leave 7 km of the seven days. The long run is on Tuesday, after this week's run on Saturday.
  const weeks = Object.fromEntries(Object.keys(WEEKS).map((monday) => [monday, 10]));
  const thursday = unplanned("2026-12-31", 6, "easy", withPastPlan(diaryRequest("2026-12-31", weeks, {}, { longRunDay: "tuesday" })));
  const told = asks(thursday).map((ask) => ask.onTheseDays);
  assert.deepEqual(told, [{ runs: 1, otherRunsAverageKm: "3" }, { runs: 1, longRunKm: 3 }]);
  assert.deepEqual(tonight(fresh(thursday), { sessions: [] }).messages([run(2, "tempo", 3), run(5, "long", 3)]), []);
  // After weeks of 12 km the two runs before it are shorter than they would be, so Tuesday's stays as long.
  const medium = Object.fromEntries(Object.keys(UNTIL_FEBRUARY).map((day) => [day, ["2027-01-11", "2027-02-08"].includes(day) ? 8 : 12]));
  const [thisWeek, nextWeek] = asks(withPastPlan(diaryRequest("2027-02-17", medium, {}, { longRunDay: "tuesday" }))).map((ask) => ask.onTheseDays);
  assert.deepEqual([thisWeek, nextWeek], [{ runs: 2, otherRunsAverageKm: "4" }, { runs: 1, longRunKm: 4 }]);
  // Friday, after weeks of 17 km with 5 km today: 15 km are left for Saturday's run, Monday's long run and Thursday's run.
  const level = (km: number) => Object.fromEntries(Object.keys(WEEKS).map((monday) => [monday, km]));
  const more = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 25, high: 31 }, longestRunKm: 9, runs: 3, hardRuns: [] })) };
  const friday = unplanned("2027-01-01", 5, "easy", withPastPlan(diaryRequest("2027-01-01", level(17), {}, { runningDays: ["monday", "thursday", "saturday"], longRunDay: "monday" })));
  for (const { longRunKm, others } of [longest(asks(friday, { from: more })), longest(asks(withPastPlan(diaryRequest("2027-01-02", level(8), {}, { runningDays: ["tuesday", "wednesday", "friday", "sunday"], longRunDay: "sunday" })), { from: more }))]) {
    assert.ok(others.every((km) => km <= longRunKm), `${others.join(" and ")} km beside a long run of ${longRunKm} km`);
  }
});

/** The long run and the longest average of the others, as they are told. */
const longest = (list: SeasonWeekAsk[]) => ({
  longRunKm: Math.max(...list.map(({ onTheseDays }) => onTheseDays.longRunKm ?? 0)),
  others: list.flatMap(({ onTheseDays: { otherRunsAverageKm } }) => (otherRunsAverageKm ? [Number(otherRunsAverageKm.split(" to ").at(-1))] : []))
});

test("the coach is told how many runs belong on these days, and whether some can come later", () => {
  const fiveRuns = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 18, high: 20 }, longestRunKm: 6, runs: 5, hardRuns: [] })) };
  const runs = (request: CoachRequest) => asks(request, { from: fiveRuns }).map((ask) => ask.onTheseDays.runs);
  // Wednesday: Thursday, Friday and Saturday's long run are left of this week. Of the next one Monday and Tuesday are in the plan, and three more days come after them.
  assert.deepEqual(runs(everyDay("2026-12-30")), [3, "1 to 2"]);
  assert.deepEqual(runs(everyDay("2027-01-03")), [5]);
  // A missed run stays behind, so it is not in the number.
  assert.deepEqual(asks(ran("2026-12-29", 0, on("2026-12-30"))).map((ask) => ask.onTheseDays.runs), [2, 1]);
  // Thursday: of the next week only Monday to Wednesday are in the plan, and this athlete runs on Tuesday.
  assert.deepEqual(asks(on("2026-12-31"), { through: 4 }).map((ask) => ask.onTheseDays), [{ runs: 1, longRunKm: 7 }, { runs: 0 }]);
  // Friday: four runs could come from Monday to Thursday, and one of them on the Friday after that. Today's 3 km leave room for three.
  const friday = everyDay("2027-01-01");
  const today = { ...friday.plannedSessions.find((session) => session.id === "run-2026-12-31")!, id: "run-2027-01-01", scheduledDate: friday.weekStart, status: "planned" as const, distanceKm: 3 };
  assert.deepEqual(asks({ ...friday, plannedSessions: [...friday.plannedSessions.filter((session) => session.scheduledDate < friday.weekStart), today] }, { from: fiveRuns })[1].onTheseDays, { runs: 3, otherRunsAverageKm: "3 to 3.5" });
});

test("on the evening before a week its days hold the runs and the distance that the half year has", () => {
  const sixDays = { runningDays: WEEKDAYS.slice(0, 6) };
  const first = diaryRequest("2026-12-28", BEFORE, {}, sixDays);
  const answer = seasonAnswer();
  for (const block of answer.blocks) block.running.runsPerWeek = block.block < 3 ? 4 : 5;
  const { weeks } = writeSeason({ request: first, context: seasonContext(first), answer, previous: null, reasons: [] }).outline;
  const from = { ...outline, weeks };
  const middle = Object.fromEntries(weeks.map((week) => [week.monday, Math.round((week.km!.low + week.km!.high) / 2)]));
  // The weeks of a timed 5K have numbers of their own, and so does the first week: it is under way.
  const told = weeks.slice(1).filter((week) => week.longestRunKm !== null).map((week) => {
    const sunday = addDays(week.monday, -1);
    const lived = { ...BEFORE, ...Object.fromEntries(Object.entries(middle).filter(([monday]) => monday < week.monday)) };
    const timed = weeks.flatMap((entry) => entry.events.flatMap((event) => (event.kind === "timed_5k" && event.date < sunday ? [event.date] : [])));
    const [{ onTheseDays }] = asks(withPastPlan(diaryRequest(sunday, lived, {}, sixDays, timed)), { from });
    const km = onTheseDays.otherRunsAverageKm!.split(" to ").map((each) => onTheseDays.longRunKm! + (Number(onTheseDays.runs) - 1) * Number(each));
    return { week, runs: onTheseDays.runs, fits: km.every((total) => total >= week.km!.low - 0.5 && total <= week.km!.high + 0.5) };
  });
  assert.deepEqual(told.map(({ week, runs }) => [week.monday, runs]), told.map(({ week }) => [week.monday, week.runs]));
  assert.ok(new Set(told.map(({ runs }) => runs)).size > 1, "an easier week has fewer runs than the weeks around it");
  assert.deepEqual(told.filter(({ fits }) => !fits).map(({ week }) => week.monday), []);
});

test("no run is asked where none can be: without a running day left, or with less than a short run left under the cap", () => {
  // Friday with this week's long run today: Saturday and Sunday are no running days.
  const friday = withPastPlan(diaryRequest("2027-01-01", WEEKS, {}, { runningDays: ["tuesday", "thursday", "friday"], longRunDay: "friday" }));
  assert.deepEqual([asks(friday)[0].dayOffsets, asks(friday)[0].onTheseDays], [[1, 2], { runs: 0 }]);
  // Saturday: today's 10 km and tomorrow's long run of 8 km leave 2.5 km for the week after them.
  const saturday = fresh(withPastPlan(diaryRequest("2027-01-02", WEEKS, {}, { runningDays: ["monday", "thursday", "saturday", "sunday"], longRunDay: "sunday" })));
  const full = { ...saturday, plannedSessions: saturday.plannedSessions.map((session) => (session.scheduledDate === saturday.weekStart ? { ...session, distanceKm: 10 } : session)) };
  assert.match(tonight(full, { sessions: [run(1, "long", 7)] }).wishes.join(), /3\.5 km of it belong on offset 2, 3, 4, 5 or 6/);
  assert.deepEqual(tonight(full, { sessions: [run(1, "long", 8)] }).wishes, []);
});

test("a hard run that is still to come has room for its warm-up and jogs, also in a week that is nearly full", () => {
  const weeks = { ...WEEKS, "2026-12-07": 27, "2026-12-14": 28, "2026-12-21": 29, "2026-12-28": 18 };
  const told = (request: CoachRequest, repeats: number) => {
    const from = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 25, high: 33 }, longestRunKm: 9.5, runs: 5, hardRuns: [{ effort: "threshold" as const, repeats, meters: 1000, seconds: 0 }] })) };
    return asks(request, { from })[0].onTheseDays;
  };
  const wednesday = unplanned("2026-12-28", 11, "easy", everyDay("2026-12-30", weeks));
  // 16.4 of at most 33 km are done and the long run takes 9.5. 1 x 1000 m fits in the 3.5 km that two other runs then have.
  assert.deepEqual(told(wednesday, 1), { runs: 3, longRunKm: 9.5, otherRunsAverageKm: "3.5" });
  // 4 x 1000 m takes 6.1 km with its jogs and the shortest warm-up. An easy run of 3 km beside it would make the week 35 km. So the hard run is the only other one, at 6 km: the seven days don't hold 6.5.
  assert.deepEqual(told(wednesday, 4), { runs: 2, longRunKm: 9.5, otherRunsAverageKm: "6" });
  // Thursday: only the day before the long run is left. It can't take a hard run, so its run keeps an easy run's length.
  const thursday = unplanned("2026-12-28", 11, "easy", everyDay("2026-12-31", weeks));
  assert.deepEqual(told(thursday, 4), told(thursday, 1));
});

test("a hard run that is the only other run of these days is held to its own length", () => {
  // The same Wednesday: 4 x 1000 m takes 6.1 km and the long run 9.5.
  const weeks = { ...WEEKS, "2026-12-07": 27, "2026-12-14": 28, "2026-12-21": 29, "2026-12-28": 18 };
  const from = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 25, high: 33 }, longestRunKm: 9.5, runs: 5, hardRuns: [{ effort: "threshold" as const, repeats: 4, meters: 1000, seconds: 0 }] })) };
  const wednesday = fresh(unplanned("2026-12-28", 11, "easy", everyDay("2026-12-30", weeks)));
  const nextWeek = [run(5, "easy", 5), run(6, "easy", 5)];
  assert.deepEqual(tonight(wednesday, { sessions: [run(1, "tempo", 4.5), run(3, "long", 9.5), ...nextWeek] }, undefined, from).km, [6.1, 9.5, 5, 5]);
  assert.deepEqual(tonight(wednesday, { sessions: [run(1, "tempo", 6.5), run(3, "long", 9.5), ...nextWeek] }, undefined, from).adjustments, []);
});

test("after a big extra run the numbers still hold tonight's weekly minimum", () => {
  // Wednesday, with 8 km too many on Monday: this week is full, and the last seven days make the minimum 16.1 km. 7 km, 3.5 km and 5 km would be 15.5. Next Tuesday's run has the room.
  const wednesday = unplanned("2026-12-28", 8, "easy", on("2026-12-30"));
  assert.equal(limitsOf(wednesday, seasonContext(wednesday)).floors.weeklyKm.minKm, 16.1);
  assert.deepEqual(asks(wednesday).map((ask) => ask.onTheseDays), [{ runs: 2, longRunKm: 7, otherRunsAverageKm: "3.5" }, { runs: 1, otherRunsAverageKm: "6" }]);
  assert.deepEqual(tonight(fresh(wednesday), { sessions: [] }).messages([run(1, "tempo", 3.5), run(3, "long", 7), run(6, "easy", 6)]), []);
  // With five runs a week a second run of next week could come on its later days. 9.5 km, two of 3.5 km and one of 5.5 km are 22, and the rules want 23.6. So both belong on these days.
  const weeks = { ...WEEKS, "2026-12-07": 27, "2026-12-14": 28, "2026-12-21": 29, "2026-12-28": 18 };
  const fiveRuns = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 25, high: 33 }, longestRunKm: 9.5, runs: 5, hardRuns: [] })) };
  const numbers = (limits?: typeof noMinimum) => asks(unplanned("2026-12-28", 11, "easy", everyDay("2026-12-30", weeks)), { from: fiveRuns, limits }).map((ask) => ask.onTheseDays);
  assert.deepEqual(numbers(noMinimum), [{ runs: 3, longRunKm: 9.5, otherRunsAverageKm: "3.5" }, { runs: "1 to 2", otherRunsAverageKm: "4 to 5.5" }]);
  assert.deepEqual(numbers(), [{ runs: 3, longRunKm: 9.5, otherRunsAverageKm: "3.5" }, { runs: 2, otherRunsAverageKm: "4 to 5.5" }]);
  // Saturday without its long run: the next one is a day too late for this plan, and the rules want 14.6 km of the six days before it. Four runs of 3.5 km are 14.
  const saturday = everyDay("2027-01-02");
  const noLongRun = { ...saturday, plannedSessions: saturday.plannedSessions.filter((session) => session.id !== "run-2027-01-02") };
  const wide = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 18, high: 40 }, longestRunKm: 7, runs: 5, hardRuns: [] })) };
  assert.deepEqual(asks(noLongRun, { from: wide, limits: noMinimum })[1].onTheseDays, { runs: 4, otherRunsAverageKm: "3 to 3.5" });
  assert.deepEqual(asks(noLongRun, { from: wide })[1].onTheseDays, { runs: 4, otherRunsAverageKm: "4" });
  // Wednesday before an easier week, after weeks of about 28 km: the rules want 20.1 km. The easier week goes to the end of its range before a run of this week gets as long as the long run.
  const longWeeks = Object.fromEntries(Object.entries({ ...UNTIL_FEBRUARY, "2027-01-11": 13 }).map(([monday, km]) => [monday, Math.round(1.4 * km)]));
  const beforeEasier = (from: CoachRequest) => asks(unplanned("2027-02-01", 6, "easy", from)).map((ask) => ask.onTheseDays);
  assert.deepEqual(beforeEasier(on("2027-02-03", longWeeks)), [{ runs: 2, longRunKm: 8.5, otherRunsAverageKm: "8" }, { runs: 1, otherRunsAverageKm: "4" }]);
  // With more running days its second run can come now as well, and then no run has to get longer than its range.
  assert.deepEqual(beforeEasier(everyDay("2027-02-03", longWeeks)), [{ runs: 2, longRunKm: 8.5, otherRunsAverageKm: "4" }, { runs: 2, otherRunsAverageKm: "4" }]);
  // Thursday in the week before a timed 5K on Tuesday, the long-run day. With today's 7.8 km and that 5K of 8 km the run on Saturday needs 4.8 km for a minimum of 20.6.
  const level = Object.fromEntries(Object.keys(WEEKS).map((monday) => [monday, monday === "2027-01-11" ? 17 : 26]));
  const thursday = unplanned("2027-01-04", 13, "easy", withPastPlan(diaryRequest("2027-01-07", level, {}, { runningDays: ["tuesday", "thursday", "saturday"], longRunDay: "tuesday" })));
  const before = write(diaryRequest("2026-12-28", Object.fromEntries(Object.keys(BEFORE).map((monday) => [monday, 26])), {}, { runningDays: ["tuesday", "thursday", "saturday"], longRunDay: "tuesday" }));
  assert.equal(limitsOf(thursday, seasonContext(thursday), before).floors.weeklyKm.minKm, 20.6);
  assert.deepEqual(asks(thursday, { from: before }).map((ask) => ask.onTheseDays), [{ runs: 1, otherRunsAverageKm: "5" }]);
});

test("the lengths are only rounded up while the week holds that, and a run that misses a few hundred metres keeps its place", () => {
  const told = (km: { low: number; high: number }, meters: number) => {
    const from = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km, longestRunKm: 5, runs: 4, hardRuns: [{ effort: "five_k" as const, repeats: 2, meters, seconds: 0 }] })) };
    return asks(everyDay("2027-01-03"), { from, limits: noMinimum })[0].onTheseDays;
  };
  // 2 x 800 m is 3.3 km with its jog and the shortest warm-up. With 5 km and two runs of 3 km that is 14.3 km: 3.1 on average, and 3.5 would be 15.5.
  assert.deepEqual(told({ low: 11, high: 14 }, 800), { runs: 4, longRunKm: 5, otherRunsAverageKm: "3" });
  assert.deepEqual(told({ low: 15.8, high: 16.2 }, 800), { runs: 4, longRunKm: 5, otherRunsAverageKm: "3.5" }, "3.6 to 3.7 km");
  // 2 x 1500 m is 4.7 km, and then the week is full before its last easy run. Tonight's rules want four runs, so it stays.
  assert.deepEqual(told({ low: 11, high: 14 }, 1500), { runs: 4, longRunKm: 5, otherRunsAverageKm: "3.5" });
});

test("the last days of a week only hold the runs that are still to come", () => {
  // Friday: Tuesday and Thursday are behind, only the long run is left. The next week has one of its three runs on these days.
  assert.deepEqual(sizes(asks(on("2027-01-01"))), [["2026-12-28", [1, 2], 7, null], ["2027-01-04", [3, 4, 5, 6], null, [5, 6]]]);
  // Sunday: the whole next week is in the plan.
  assert.deepEqual(sizes(asks(on("2027-01-03"))), [["2027-01-04", [1, 2, 3, 4, 5, 6], 8, [5, 6]]]);
});

/** The same athlete with every day but Sunday free. */
function everyDay(today: DayKey, weeksKm: Record<DayKey, number> = WEEKS): CoachRequest {
  const request = on(today, weeksKm);
  const names = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const offsets = [1, 2, 3, 4, 5, 6].filter((offset) => new Date(`${addDays(today, offset)}T12:00:00Z`).getUTCDay() !== 0);
  return { ...request, running: { ...request.running!, runningDays: names, runningDayOffsets: offsets } };
}

test("with more running days than runs the days that come later may hold their part", () => {
  // Thursday: Monday, Tuesday and Wednesday of the next week are in the plan, Thursday to Saturday come later. The weeks before were longer, so the seven days hold both parts.
  const request = everyDay("2026-12-31", { ...WEEKS, "2026-12-07": 22, "2026-12-14": 22, "2026-12-21": 22 });
  const next = (...sessions: RunningWeek["sessions"]) => least(request, sessions)[1];
  assert.deepEqual(asks(request).map((ask) => ask.onTheseDays.runs), [1, "1 to 2"]);
  assert.equal(next(), 5, "tonight's rules want three runs in seven days, and the other two still fit on the days after these");
  assert.equal(next(run(4, "easy", 5)), 5);
  assert.equal(next(run(4, "easy", 5), run(6, "easy", 5)), 10);
  assert.equal(next(run(4, "easy", 3), run(5, "easy", 3), run(6, "easy", 3)), 10, "a run more makes each of them shorter, not the week longer");
});

test("nothing is asked that tonight's limits do not hold", () => {
  // Two weeks without running: the cap of the seven days is lower than the week of the half year.
  const back = on("2027-01-06", { ...WEEKS, "2026-12-21": 0, "2026-12-28": 0, "2027-01-04": 0 });
  const context = seasonContext(back);
  const cap = runningGuardrails(context).weeklyVolume;
  assert.ok(cap.kind === "capped");
  const [current] = least(back, [run(1, "easy", 4), run(3, "long", 4)]);
  assert.ok(current > 0, "the way back up is still asked");
  assert.ok(current <= 0.95 * cap.capKm + 0.05, `${current} km with a cap of ${cap.capKm} km`);
  // What the plan has on this week's days is used up when the next one comes.
  const both = least(on("2026-12-30"), [run(1, "easy", 9), run(3, "long", 8), run(6, "easy", 4)]);
  assert.ok(both[1] < 5, `${both[1]} km are left for next week`);
});

test("the longest lengths it tells fit tonight's limits together, with the long run that comes later", () => {
  const wide = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 18, high: 40 }, longestRunKm: 7, runs: 5, hardRuns: [] })) };
  const told = (request: CoachRequest) => asks(request, { from: wide, limits: noMinimum }).map((ask) => ({ ...ask, longest: Number(ask.onTheseDays.otherRunsAverageKm?.split(" to ").at(-1) ?? 0) }));
  const check = (name: string, request: CoachRequest) => {
    const { weeklyVolume, today: todayRun } = runningGuardrails(seasonContext(request));
    assert.ok(weeklyVolume.kind === "capped");
    const leftKm = weeklyVolume.capKm - (todayRun?.distanceKm ?? 0);
    const list = told(request);
    const here = list.reduce((sum, { onTheseDays: { longRunKm }, runs, longest }) => sum + (longRunKm ?? 0) + (runs.high - (longRunKm ? 1 : 0)) * longest, 0);
    assert.ok(here <= leftKm + 0.05, `${name}: ${here} km at the longest, and ${leftKm} km fit`);
    const next = list.at(-1)!;
    const nextWeek = next.long!.km + next.other.runs * next.longest;
    assert.ok(nextWeek <= weeklyVolume.capKm + 0.05, `${name}: ${nextWeek} km in the next week, and a week holds ${weeklyVolume.capKm} km`);
  };
  for (const today of ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]) check(today, everyDay(today));
  // Without today's long run the seven days hold more, and the next week doesn't.
  const saturday = everyDay("2027-01-02");
  check("no long run today", { ...saturday, plannedSessions: saturday.plannedSessions.filter((session) => session.id !== "run-2027-01-02") });
  assert.deepEqual(told(everyDay("2027-01-03")).map(({ onTheseDays }) => onTheseDays), [{ runs: 5, longRunKm: 7, otherRunsAverageKm: "3 to 3.5" }]);
});

test("where tonight's limits hold less than the week, the long run gives way before the others get too short to run", () => {
  // 19 km in five runs: 6.5 km and four of 3.1 km. After weeks of 15 km the seven days hold 18 km, and 95% of that is asked.
  const fiveRuns = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 19, high: 24 }, longestRunKm: 6.5, runs: 5, hardRuns: [] })) };
  const sunday = (weekKm: number) => {
    const weeks = { ...WEEKS, "2026-12-07": weekKm, "2026-12-14": weekKm, "2026-12-21": weekKm, "2026-12-28": weekKm };
    return everyDay("2027-01-03", weeks);
  };
  const told = (weekKm: number) => asks(sunday(weekKm), { from: fiveRuns }).map((ask) => ask.onTheseDays);
  assert.deepEqual(told(15), [{ runs: 5, longRunKm: 5, otherRunsAverageKm: "3" }]);
  // After weeks of 12 km they hold 15 km. 95% of that is four runs of 3 km at least, and not five.
  assert.deepEqual(told(12), [{ runs: 4, longRunKm: 5, otherRunsAverageKm: "3" }]);
  const { wishes } = tonight(fresh(sunday(12)), { sessions: [run(6, "long", 5)] }, undefined, fiveRuns);
  assert.match(wishes.join(), /14\.3 km of it belong on offset 1, 2, 3, 4, 5 or 6, and the plan has 6\.5 km there: 3 runs are missing beside the long run\. /);
});

test("the numbers leave room for every run tonight's rules still want beside them", () => {
  // Wednesday, after weeks of 13 km: the seven days hold 16.4 km, and 95% of that is asked. The long run and two others of this week would take 13.7 km, and next Monday or Tuesday needs a run as well.
  const fiveRuns = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 19, high: 24 }, longestRunKm: 6.5, runs: 5, hardRuns: [] })) };
  const wednesday = everyDay("2026-12-30", { ...WEEKS, "2026-12-07": 13, "2026-12-14": 13, "2026-12-21": 13, "2026-12-28": 13 });
  assert.deepEqual(asks(wednesday, { from: fiveRuns }).map((ask) => ask.onTheseDays), [{ runs: 3, longRunKm: 6.5, otherRunsAverageKm: "3" }, { runs: 1, otherRunsAverageKm: "3" }]);
  // Friday, after two weeks without running. Saturday's long run could be 8 km, but the week of the timed 5K after it has no numbers, and the rules want two runs there.
  const friday = (weeksKm: Record<DayKey, number>) => {
    const request = on("2027-01-08", { ...WEEKS, "2026-12-28": 0, "2027-01-04": 0, ...weeksKm });
    const { frequency, weeklyVolume } = runningGuardrails(seasonContext(request));
    assert.equal(frequency?.minRuns, 3);
    return [weeklyVolume.kind === "capped" && weeklyVolume.capKm, ...asks(request).map((ask) => [ask.dayOffsets, ask.onTheseDays])];
  };
  assert.deepEqual(friday({}), [13.5, [[1, 2], { runs: 1, longRunKm: 6.5 }]]);
  // After three weeks: three runs of 3 km are all the seven days hold, and the rules want all three.
  assert.deepEqual(friday({ "2026-12-21": 0 }), [9, [[1, 2], { runs: 1, longRunKm: 3 }]]);
});

test("a timed 5K that is due keeps its room beside the numbers", () => {
  // Thursday: 17 km are left of the cap, and Saturday's timed 5K takes 8 of them. Of the week after it Monday, Tuesday and Wednesday are in the plan: two runs of 4 to 4.5 km fit, and not three.
  const fourRuns = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: week.longestRunKm === null ? week.km : { low: 19, high: 24 }, longestRunKm: week.longestRunKm && 7, runs: 4, hardRuns: [] })) };
  const thursday = everyDay("2027-01-14", { ...WEEKS, "2027-01-04": 20 });
  const context = seasonContext(thursday);
  assert.ok(context.season?.speedBlock?.testDue);
  assert.equal(weeklyBudgetAfterToday(runningGuardrails(context)), 17);
  assert.deepEqual(asks(thursday, { from: fourRuns }).map((ask) => [ask.dayOffsets, ask.onTheseDays]), [[[4, 5, 6], { runs: "1 to 2", otherRunsAverageKm: "4 to 4.5" }]]);
});

test("the numbers and tonight's rules never ask for more than fits, whatever the night", () => {
  const fiveRuns = { ...outline, weeks: outline.weeks.map((week) => (week.longestRunKm === null ? week : { ...week, km: { low: 25, high: 33 }, longestRunKm: 9.5, runs: 5, hardRuns: [] })) };
  // From the days before the week of the timed 5K to the days after it, for a little and a lot of running, with the long run at the end and in the middle of the week.
  for (const level of [10, 17]) for (const longRunDay of ["saturday", "wednesday"]) for (const from of [outline, fiveRuns]) for (let day = 0; day < 14; day += 1) {
    const today = addDays("2027-01-05", day);
    const weeks = Object.fromEntries(Object.keys(WEEKS).map((monday) => [monday, monday === "2027-01-11" ? level * 0.7 : level]));
    const plain = everyDay(today, weeks);
    const longRunDayOffset = plain.running!.runningDayOffsets!.find((offset) => WEEKDAYS[weekdayOf(addDays(today, offset))] === longRunDay);
    const request = { ...plain, running: { ...plain.running!, longRunDay, longRunDayOffset } };
    const context = seasonContext(request);
    const guardrails = limitsOf(request, context, from);
    const list = seasonWeekAsks({ outline: from, request, context, guardrails });
    const rules = guardrails.relaxations.length > 0 ? 0 : withSeasonRunCount(guardrails, list).frequency!.minRuns;
    const free = guardrails.availability.offsets.filter((offset) => !list.some((ask) => ask.dayOffsets.includes(offset))).length;
    const told = list.reduce((sum, { onTheseDays: { longRunKm = 0, otherRunsAverageKm = "0" }, runs }) => ({
      low: sum.low + runs.low, high: sum.high + runs.high, km: sum.km + longRunKm + (runs.high - (longRunKm ? 1 : 0)) * Number(otherRunsAverageKm.split(" to ").at(-1))
    }), { low: 0, high: 0, km: 0 });
    const name = `${today}, ${level} km a week, long run on ${longRunDay}, ${from === outline ? 3 : 5} runs: ${JSON.stringify(list.map((ask) => ask.onTheseDays))}`;
    if (list.length === 0) continue;
    assert.ok(told.low + free >= rules, `${name} and the rules want ${rules} runs with ${free} other free days`);
    const testKm = context.season?.speedBlock?.testDue ? 8 : 0;
    const besideKm = Math.max(testKm, testKm + 3 * (rules - told.high - (testKm > 0 ? 1 : 0)), 3 * (rules - told.high));
    assert.ok(told.km + besideKm <= weeklyBudgetAfterToday(guardrails)! + 0.05, `${name} with ${besideKm} km beside them, and ${weeklyBudgetAfterToday(guardrails)} km fit`);
  }
});

test("a plan made exactly as told passes tonight's rules, also after a big extra run", () => {
  const fiveRuns = { ...outline, weeks: outline.weeks.map((week) => (week.longestRunKm === null ? week : { ...week, km: { low: 25, high: 33 }, longestRunKm: 9.5, runs: 5, hardRuns: [] })) };
  for (const longRunDay of ["saturday", "wednesday"]) for (const from of [outline, fiveRuns]) for (const extraKm of [0, 8]) for (let day = 0; day < 7; day += 1) {
    // Up to the days before the week of the timed 5K: after that not every day has numbers.
    const today = addDays("2026-12-29", day);
    const plain = everyDay(today);
    const longRunDayOffset = plain.running!.runningDayOffsets!.find((offset) => WEEKDAYS[weekdayOf(addDays(today, offset))] === longRunDay);
    const own = { ...plain, running: { ...plain.running!, longRunDay, longRunDayOffset } };
    const request = extraKm > 0 ? unplanned(addDays(today, -1), extraKm, "easy", own) : own;
    const context = seasonContext(request);
    const limits = limitsOf(request, context, from);
    const list = seasonWeekAsks({ outline: from, request, context, guardrails: limits });
    const guardrails = withSeasonRunCount(limits, list);
    for (const end of [0, -1]) {
      const sessions = list.flatMap(({ dayOffsets, long, onTheseDays: { runs, longRunKm, otherRunsAverageKm = "0" } }) => {
        const [count, km] = [runs, otherRunsAverageKm].map((range) => Number(String(range).split(" to ").at(end)));
        const days = guardrails.availability.offsets.filter((offset) => dayOffsets.includes(offset) && offset !== long?.dayOffset);
        return [...(longRunKm ? [run(long!.dayOffset, "long", longRunKm)] : []), ...days.slice(0, count - (longRunKm ? 1 : 0)).map((offset) => run(offset, "easy", km))];
      }).sort((a, b) => a.dayOffset - b.dayOffset);
      const { messages } = validateRunningWeek({ summary: "", safetyFlags: [], sessions }, context, guardrails);
      const plan = `${today}, long run on ${longRunDay}, ${from === outline ? 3 : 5} runs, ${extraKm} km extra: ${sessions.map(({ dayOffset, distanceKm }) => `${dayOffset}: ${distanceKm}`).join(", ")}`;
      // The numbers don't say which run is the hard one.
      assert.deepEqual(messages.filter((message) => !/quality session/.test(message)), [], plan);
    }
  }
});

test("where tonight's limits hold much less than the week, a run is left out before the long run is no longer one", () => {
  // Weeks of 14 km: the seven days hold 17 km. Five runs would leave 4 km for a long run of 6.4. Four are what tonight's rules want, and then it keeps most of its length.
  const fiveRuns = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 25, high: 33 }, longestRunKm: 9.5, runs: 5, hardRuns: [] })) };
  const sunday = (weekKm: number) => asks(everyDay("2027-01-03", Object.fromEntries(Object.keys(WEEKS).map((monday) => [monday, weekKm]))), { from: fiveRuns })[0].onTheseDays;
  assert.deepEqual(sunday(14), { runs: 4, longRunKm: 5.5, otherRunsAverageKm: "3.5" });
  // What the other runs lose by rounding goes to the long run.
  assert.deepEqual(sunday(12), { runs: 4, longRunKm: 5, otherRunsAverageKm: "3" });
});

test("tomorrow's long run goes before the last run of the week after it", () => {
  // Friday, after weeks of 12 km and with 4 km today: the seven days hold 11 km more. Saturday has a long run of 5.5 km, and the next week could use three runs from Monday to Thursday.
  const fiveRuns = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 25, high: 33 }, longestRunKm: 9.5, runs: 5, hardRuns: [] })) };
  const friday = everyDay("2027-01-01", Object.fromEntries(Object.keys(WEEKS).map((monday) => [monday, 12])));
  const today = { ...friday.plannedSessions.find((session) => session.id === "run-2026-12-31")!, id: "run-2027-01-01", scheduledDate: friday.weekStart, status: "planned" as const, distanceKm: 4 };
  const list = asks({ ...friday, plannedSessions: [...friday.plannedSessions.filter((session) => session.scheduledDate < friday.weekStart), today] }, { from: fiveRuns });
  // Tonight's rules want three runs beside today's.
  assert.deepEqual(list.map((ask) => [ask.dayOffsets, ask.onTheseDays]), [[[1, 2], { runs: 1, longRunKm: 4 }], [[3, 4, 5, 6], { runs: 2, otherRunsAverageKm: "3" }]]);
});

test("nothing is asked in a week whose longest run is shorter than a run", () => {
  // The recovery week of somebody who runs 10 km a week: its longest run is 2.8 km.
  const weeks = Object.fromEntries([...Object.keys(WEEKS), "2027-01-25", "2027-02-01"].map((monday) => [monday, 10]));
  assert.deepEqual(asks(on("2027-02-08", weeks)).filter((ask) => ask.monday === "2027-02-08"), []);
});

test("nothing is asked of an athlete who is not ready, in the week of a timed 5K, or when the calendar moved", () => {
  const tired = (context: CoachContext): CoachContext => ({ ...context, readiness: { ...context.readiness, state: "recovery_needed" } });
  assert.deepEqual(asks(on("2026-12-30"), { edit: tired }), []);
  assert.deepEqual(asks(on("2027-01-12"), { from: write(diaryRequest("2027-01-11", WEEKS)) }).map((ask) => ask.monday), ["2027-01-18"], "the timed 5K is on 16 January");
  // The easier week comes later now.
  assert.ok(asks(on("2027-01-12", { ...WEEKS, "2027-01-04": 0 })).every((ask) => ask.monday !== "2027-01-11"));
  const older = { ...outline, weeks: outline.weeks.map(({ runs: _, hardRuns: __, ...rest }) => rest) };
  assert.deepEqual(asks(on("2026-12-30"), { from: older }), [], "an outline of before doesn't say how many runs a week has");
});

test("the days of the plan made last night are judged without the day that is new", () => {
  const request = on("2026-12-30");
  assert.deepEqual(asks(request, { through: 5 }).map((ask) => ask.dayOffsets), [[1, 2, 3, 4], [5]]);
  // Tuesday is the new day, so nothing of the next week belongs on Monday yet.
  assert.equal(least(request, USUAL.slice(0, 2), { through: 5 })[1], 0);
});

test("without a chosen day the long run is on the latest running day of the week, as the app shows it", () => {
  // Tuesday, Thursday and Saturday.
  const request = on("2026-12-30");
  const withDay = (longRunDay?: string) => asks({ ...request, running: { ...request.running!, longRunDay, longRunDayOffset: undefined } });
  assert.equal(withDay("saturday")[0].long?.dayOffset, 3);
  assert.deepEqual([withDay(), withDay("sunday")], [withDay("saturday"), withDay("saturday")], "a day without running is no day for it");
  // Without running days every day is one, and the week ends on Sunday.
  const free = { ...request, running: { ...request.running!, runningDays: [], runningDayOffsets: [], longRunDay: undefined, longRunDayOffset: undefined } };
  assert.equal(asks(free)[0].long?.dayOffset, 4);
});

/** Tonight's plan without one of last night, so nothing but the week itself bounds a run. */
const fresh = (request: CoachRequest): CoachRequest => ({
  ...request, plannedSessions: request.plannedSessions.filter((session) => session.discipline !== "running" || Date.parse(session.scheduledDate) <= Date.parse(request.weekStart))
});
/** That day's run was planned as this kind. */
const planned = (day: DayKey, kind: RunKind, request: CoachRequest): CoachRequest => ({
  ...request, plannedSessions: request.plannedSessions.map((session) => (session.id === `run-${day}` ? { ...session, runKind: kind } : session))
});
/** Wednesday, with the hard run of this week behind: it was planned for Tuesday. */
const WEDNESDAY = planned("2026-12-29", "tempo", fresh(on("2026-12-30")));
type Plan = { sessions: RunningWeek["sessions"]; heldBackBy?: RunningWeek["heldBackBy"] };
function tonight(request: CoachRequest, plan: Plan, edit?: (context: CoachContext) => CoachContext, from = outline) {
  const context = edit?.(seasonContext(request)) ?? seasonContext(request);
  const limits = limitsOf(request, context, from);
  const list = seasonWeekAsks({ outline: from, request, context, guardrails: limits });
  const guardrails = withSeasonRunCount(limits, list);
  const week: RunningWeek = { summary: "", safetyFlags: [], ...plan };
  const longer = lengthenRuns(week, list, context, guardrails);
  return {
    km: longer.week.sessions.map((session) => session.distanceKm), ...longer,
    wishes: seasonWishes(longer.week, list, context, guardrails),
    notes: seasonNotes(longer.week, list, context, guardrails),
    messages: (sessions: RunningWeek["sessions"]) => validateRunningWeek({ ...week, sessions }, context, guardrails).messages,
    shortBy: (sessions: RunningWeek["sessions"]) => seasonShortBy({ ...week, sessions }, list, context, guardrails)
  };
}
const SHORT = [run(1, "easy", 3), run(3, "long", 5.5), run(6, "tempo", 4)];
const poorNights = (context: CoachContext): CoachContext => ({ ...context, garmin: { wellness: [1, 2, 3].map((days) => ({ date: addDays("2026-12-30", -days), sleepScore: 30 })) } as unknown as CoachContext["garmin"] });

test("a plan under the half year gets longer runs, the one furthest from its own length first", () => {
  const { km, week, adjustments, wishes, messages } = tonight(WEDNESDAY, { sessions: SHORT });
  // 10.6 km belong on this week's days and 5 km on the Tuesday after them.
  assert.deepEqual(km, [4, 7, 5]);
  assert.deepEqual(wishes, []);
  assert.deepEqual([messages(SHORT).length, messages(week.sessions)], [1, []], "the week was also under its own minimum");
  const [easy, , tempo] = week.sessions;
  assert.equal(easy.durationMinutes, Math.round(Math.round(3 * 6.5) * 4 / 3), "the same pace");
  assert.deepEqual([easy.kind, tempo.kind], ["easy", "tempo"]);
  assert.deepEqual(easy.notes, ["Made a little longer, so your week adds up to your half year."]);
  assert.ok(week.sessions.every((session) => session.notes.every((note) => !/\d/.test(note))));
  assert.deepEqual(adjustments, [
    "Half year, week of 28 December: 8.5 km became 11 km, 10.6 km belong on these days.",
    "Half year, week of 4 January: 4 km became 5 km, 5 km belong on these days."
  ]);
});

test("a plan that holds the week is left alone, also when one run is short", () => {
  const sessions = [run(1, "easy", 3.5), run(3, "long", 7.1), run(6, "easy", 5)];
  const { km, adjustments } = tonight(WEDNESDAY, { sessions });
  assert.deepEqual([km, adjustments], [[3.5, 7.1, 5], []]);
});

test("from one night to the next a run gets 15% longer at most", () => {
  const request = planned("2026-12-29", "tempo", on("2026-12-30"));
  const lastNight = { ...request, plannedSessions: request.plannedSessions.map((session) => ({ ...session, ...(session.id === "run-2026-12-31" ? { distanceKm: 3 } : session.id === "run-2027-01-02" ? { distanceKm: 5 } : {}) })) };
  const { km, wishes } = tonight(lastNight, { sessions: [run(1, "easy", 3), run(3, "long", 5), run(6, "tempo", 5)] });
  assert.deepEqual(km, [3.5, 5.8, 5], "rounded as in a plan that is kept");
  assert.equal(wishes.length, 1, "what is left is for the coach");
});

test("growth never solves one problem with another", () => {
  const request = fresh(withPastPlan(diaryRequest("2027-01-03", WEEKS, {}, { runningDays: ["tuesday", "friday", "saturday"] })));
  // 13.5 km is under the weekly minimum of 14.9 km. A long Saturday would solve that, right after Friday's tempo.
  const { km, messages, week } = tonight(request, { sessions: [run(2, "easy", 4.5), run(5, "tempo", 4), run(6, "easy", 5)] });
  assert.equal(km[2], 5);
  assert.deepEqual(messages(week.sessions), [], "the other two hold the minimum");
});

test("a run that is too short to count gets the length of the shortest run", () => {
  for (const km of [2.6, 2.95]) assert.deepEqual(tonight(WEDNESDAY, { sessions: [run(1, "easy", km), run(3, "long", 8), run(6, "easy", 5)] }).km, [3, 8, 5]);
  assert.deepEqual(tonight(WEDNESDAY, { sessions: [run(1, "easy", 2), run(3, "long", 9), run(6, "easy", 5)] }, poorNights).km, [2, 9, 5], "not on a day that has to stay as it is");
});

test("two plans are measured against the same number of runs, so leaving one out brings no plan closer", () => {
  const weeks = { ...WEEKS, "2026-12-07": 30, "2026-12-14": 30, "2026-12-21": 30, "2026-12-28": 30 };
  const from = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 26, high: 30 }, longestRunKm: 7, runs: 5, hardRuns: [] })) };
  const thisWeek = [run(1, "easy", 5), run(2, "easy", 5), run(3, "long", 7)];
  const plan = (...next: RunningWeek["sessions"]) => tonight(fresh(everyDay("2026-12-30", weeks)), { sessions: [...thisWeek, ...next] }, undefined, from);
  // Monday and Tuesday hold one or two runs of about 5 km.
  assert.deepEqual(plan(run(5, "easy", 5)).wishes, []);
  assert.ok(plan(run(5, "recovery", 3), run(6, "recovery", 3)).shortBy([...thisWeek, run(5, "easy", 3), run(6, "easy", 3.5)]) < plan(run(5, "easy", 5)).shortBy([...thisWeek, run(5, "easy", 5)]));
});

test("recovery runs grow last, and a day that has to stay easy or a timed run never does", () => {
  const sunday = fresh(on("2027-01-03"));
  assert.deepEqual(tonight(sunday, { sessions: [run(2, "recovery", 3), run(4, "easy", 4), run(6, "long", 6)] }).km, [4, 6, 8], "18 km belong to this week");
  // Poor nights keep tomorrow easy, so its run stays as short as the coach made it.
  assert.deepEqual(tonight(WEDNESDAY, { sessions: SHORT }, poorNights).km, [3, 7, 5]);
  const trial = { ...run(1, "tempo", 3), title: "3K time trial" };
  assert.deepEqual(tonight(WEDNESDAY, { sessions: [trial, ...SHORT.slice(1)] }).km, [3, 7, 5]);
});

test("a hard run on the day of the long run is never stretched into the long run", () => {
  const { km, wishes } = tonight(WEDNESDAY, { sessions: [run(1, "easy", 4), run(3, "tempo", 5), run(6, "easy", 5)] });
  // Every other run of this week is 3.6 to 5.6 km.
  assert.deepEqual(km, [5.5, 5.5, 5]);
  assert.match(wishes.join(" "), /10\.6 km of it belong on offset 1, 2, 3 or 4, and the plan has 11 km there: the long run on offset 3 is missing\. The long run is 7 km/);
});

test("an easy run on the day of the long run only grows where a long run may be", () => {
  const request = fresh(withPastPlan(diaryRequest("2027-01-03", WEEKS, {}, { runningDays: ["tuesday", "friday", "saturday"] })));
  const plan = (friday: RunKind) => tonight(request, { sessions: [run(2, "tempo", 5), run(5, friday, 4.5), run(6, "easy", 5)] });
  assert.equal(plan("easy").km[2], 8);
  // With a hard run on Friday a long Saturday would be the third hard run in three, and the second in a row.
  const { km, wishes } = plan("tempo");
  assert.deepEqual(km, [5, 5, 5]);
  assert.match(wishes.join(" "), /18 km of it belong on offset 1, 2, 3, 4, 5 or 6, and the plan has 15 km there/);
});

test("a longer run never breaks a rule of tonight", () => {
  // The long run has to be the longest: an easy run stops where it would pass the one on Saturday.
  const request = fresh(on("2027-01-03"));
  const sessions = [run(2, "tempo", 5), run(4, "easy", 4.5), run(6, "long", 4.5)];
  const lastNight = (context: CoachContext): CoachContext => ({ ...context, currentPlan: { runs: [{ dayOffset: 6, distanceKm: 4.5 }], strengthSessions: [], changeSignals: [] } as unknown as CoachContext["currentPlan"] });
  const { km, messages, week } = tonight(request, { sessions }, lastNight);
  assert.ok(km[1] <= km[2] && km[0] <= km[2], km.join(", "));
  assert.ok(messages(week.sessions).length <= messages(sessions).length);
});

test("a complaint that is there keeps the plan as the coach wrote it, and caution doesn't", () => {
  const request = { ...WEDNESDAY, profileNotes: "My calf hurts since yesterday." };
  const plan = (heldBackBy: RunningWeek["heldBackBy"], from = request) => {
    const { km, wishes } = tonight(from, { sessions: SHORT, heldBackBy });
    return [km, wishes.length];
  };
  assert.deepEqual(plan(SORE_CALF), [[3, 5.5, 4], 0]);
  assert.deepEqual(plan(NOTHING), [[4, 7, 5], 0]);
  assert.deepEqual(plan(SORE_CALF, { ...request, profileNotes: "" }), [[4, 7, 5], 0], "nothing in tonight's data knows that calf");
});

test("tonight a small sign is enough for a complaint: a run that is too long for a sore calf can't be taken back", () => {
  const plain = WEDNESDAY;
  const km = (request: CoachRequest, heldBackBy: RunningWeek["heldBackBy"] = SORE_CALF, edit?: (context: CoachContext) => CoachContext) => tonight(request, { sessions: SHORT, heldBackBy }, edit).km;
  const afterStrength = (day: DayKey, painLevel: number, notes = ""): CoachRequest => ({
    ...plain, trainingLogs: [{
      sessionId: `strength-${day}`, completedAt: localTime(day, 19), pullUps: 3, pushUps: 18, plankSeconds: 30, loggedPullUps: true, loggedPushUps: true, loggedPlankSeconds: true,
      rpe: 7, plannedRPE: 7, painLevel, fatigueLevel: 5, notes
    }]
  });
  const afterRun = (day: DayKey, notes: string): CoachRequest => withRunNote(plain, day, notes);
  const [stays, grows] = [[3, 5.5, 4], [4, 7, 5]];
  assert.deepEqual(km(afterStrength("2026-12-28", 2)), stays, "a little pain in a strength session");
  assert.deepEqual(km(afterStrength("2026-12-28", 0, "Left calf is tight.")), stays, "what the athlete wrote with one");
  assert.deepEqual(km(afterRun("2026-12-29", "Left calf hurt from the second km.")), stays, "what the athlete wrote with a run");
  assert.deepEqual(km(plain, { complaint: "poor_recovery", text: "You slept badly twice." }, poorNights), stays, "what the watch measured");

  assert.deepEqual(km(afterStrength("2026-12-28", 0, " ")), grows, "nothing to go on");
  assert.deepEqual(km(afterStrength("2026-12-14", 2, "Left calf is tight.")), grows, "more than two weeks ago");
  assert.deepEqual(km(afterRun("2026-12-29", "Never more than 15 km."), { complaint: "lasting_limit", text: "Never more than 15 km." }), grows, "what lasts is in the note in their profile");
});

test("what runs can't reach by growing is asked of the coach, with the run that is missing", () => {
  const { wishes, adjustments } = tonight(WEDNESDAY, { sessions: [run(3, "long", 6), run(6, "tempo", 5)] });
  assert.equal(wishes.length, 1);
  assert.match(wishes[0], /^The week of 28 December has 16 to 18 km in the half year, in 3 runs\. 10\.6 km of it belong on offset 1, 2, 3 or 4, and the plan has 7 km there: 1 run is missing beside the long run\. /);
  assert.match(wishes[0], /The long run is 7 km, the other runs 4 to 5\.5 km on average\./);
  assert.match(wishes[0], /`heldBackBy`/);
  assert.deepEqual(adjustments, ["Half year, week of 28 December: 6 km became 7 km, 10.6 km belong on these days."]);
});

test("a run that is missing is asked for, also when the other runs hold the distance", () => {
  const fourRuns = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 18, high: 24 }, longestRunKm: 8, runs: 4, hardRuns: [] })) };
  const wishes = (...sessions: RunningWeek["sessions"]) => tonight(fresh(everyDay("2027-01-03")), { sessions }, undefined, fourRuns).wishes;
  const [wish, ...more] = wishes(run(2, "tempo", 5), run(4, "easy", 5), run(6, "long", 8));
  assert.deepEqual(more, []);
  assert.match(wish, /^The week of 4 January has 18 to 24 km in the half year, in 4 runs\. 17\.9 km of it belong on offset 1, 2, 3, 4, 5 or 6, and the plan has 18 km there: 1 run is missing beside the long run\. The long run is 8 km, the other runs 3\.5 to 4 km on average\. /);
  assert.deepEqual(wishes(run(2, "tempo", 5), run(3, "easy", 4), run(4, "easy", 4), run(6, "long", 8)), []);
  assert.match(wishes(run(2, "tempo", 5), run(3, "easy", 5), run(4, "easy", 5))[0], /: the long run on offset 6 is missing\. /);
  assert.match(wishes(run(2, "tempo", 5), run(4, "easy", 5))[0], /: the long run on offset 6 and 1 other run are missing\. /);

  // The plan made last night misses it as well, so that is no plan to keep.
  const request = { ...everyDay("2027-01-03"), currentPlanGeneratedAt: localTime("2027-01-02", 1.5) };
  const lastNight = { ...request, plannedSessions: request.plannedSessions.filter((session) => session.id !== "run-2027-01-09") };
  const context = seasonContext(lastNight);
  assert.deepEqual(seasonChangeSignals({ outline: fourRuns, request: lastNight, context, guardrails: runningGuardrails(context) }), ["The planned week of 4 January has 1 run too few for the half year."]);
});

test("a hard run of the half year that the week still misses is asked for on a day that can take it", () => {
  // From Sunday the plan holds the whole next week. The half year has one hard run in it.
  const request = fresh(on("2027-01-03"));
  const sessions = [run(2, "easy", 5), run(4, "easy", 5), run(6, "long", 8)];
  const [wish, ...more] = tonight(request, { sessions }).wishes;
  assert.deepEqual(more, []);
  assert.equal(wish, "The week of 4 January has 1 hard run beside the long run in the half year (3 x 610 m at threshold effort), and the plan has none. Make the run on offset 2 that one.");
  assert.deepEqual(tonight(request, { sessions: [run(2, "tempo", 5), ...sessions.slice(1)] }).wishes, []);
  // On Thursday night Tuesday's hard run is behind, done or not.
  const behind = (kind: RunKind) => tonight(planned("2027-01-05", kind, fresh(on("2027-01-07"))), { sessions: [run(2, "long", 8), run(5, "tempo", 5)] });
  assert.deepEqual([behind("tempo").wishes, behind("tempo").notes], [[], []]);
  assert.deepEqual(behind("easy").wishes, [], "no day before the long run can take one any more");
  assert.deepEqual(behind("easy").notes, ["Half year: the week of 4 January stays without a hard run it should have, because none of its days can take one."]);
});

test("a hard run that stands in the wrong week goes back to its own", () => {
  // Wednesday: Tuesday's run was an easy one, so this week still misses its hard run. The plan has one next Tuesday, and that week has Thursday for it.
  const request = fresh(on("2026-12-30"));
  const sessions = [run(1, "easy", 4), run(3, "long", 7), run(6, "tempo", 5)];
  const [wish, ...more] = tonight(request, { sessions }).wishes;
  assert.deepEqual(more, []);
  assert.equal(wish, "The week of 28 December has 1 hard run beside the long run in the half year (3 x 600 m at threshold effort), and the plan has none. Make the run on offset 1 that one, and the run on offset 6 an easy run: its own week doesn't need a hard one on these days.");
  assert.deepEqual(tonight(request, { sessions: [run(1, "tempo", 4), run(3, "long", 7), run(6, "easy", 5)] }).wishes, []);
});

test("a run that is missing is the hard run when the week misses that too", () => {
  const wishes = (request: CoachRequest, ...sessions: RunningWeek["sessions"]) => tonight(request, { sessions }).wishes;
  const [both, ...more] = wishes(fresh(on("2027-01-03")), run(6, "long", 8));
  assert.deepEqual(more, []);
  assert.match(both, /: 2 runs are missing beside the long run\. .* Make the run you add on offset 2 the hard run of that week: 3 x 610 m at threshold effort\. Stay under it only/);
  // Friday's easy run is there, but it can't be a hard one on the day before the long run. Tuesday can.
  const [one, ...others] = wishes(fresh(withPastPlan(diaryRequest("2027-01-03", WEEKS, {}, { runningDays: ["tuesday", "friday", "saturday"] }))), run(5, "easy", 5), run(6, "long", 8));
  assert.deepEqual(others, []);
  assert.match(one, /: 1 run is missing beside the long run\. .* Make the run you add on offset 2 the hard run of that week: /);
});

test("last night's plan is kept while it can still become the week of the half year", () => {
  const signals = (request: CoachRequest) => {
    const context = seasonContext(request);
    return seasonChangeSignals({ outline, request, context, guardrails: runningGuardrails(context) });
  };
  const request = { ...on("2026-12-31"), currentPlanGeneratedAt: localTime("2026-12-30", 1.5) };
  const withPlan = (km: Record<string, number>) => ({ ...request, plannedSessions: request.plannedSessions.flatMap((session) => (session.id in km ? (km[session.id] > 0 ? [{ ...session, distanceKm: km[session.id] }] : []) : [session])) });
  // Saturday has the long run and Tuesday an easy run. Wednesday is new tonight.
  assert.deepEqual(signals(withPlan({ "run-2027-01-02": 6.5, "run-2027-01-05": 4.6 })), []);
  assert.deepEqual(signals(withPlan({ "run-2027-01-02": 3.5, "run-2027-01-05": 5 })), [
    "The planned week of 28 December is under the half year: kept within 15% it reaches 4 km on the days that are left, where 5.2 km belong."
  ]);
  assert.equal(signals({ ...withPlan({}), plannedSessions: [] }).length, 0, "without a plan there is nothing to keep");
});
