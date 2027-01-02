import assert from "node:assert/strict";
import test from "node:test";
import { runningGuardrails } from "./running-guardrails";
import { writeSeason } from "./season-answer";
import { diaryRequest, localTime, NOTHING, seasonAnswer, seasonContext, SORE_CALF, withPastPlan } from "./season-outline.fixtures";
import type { SeasonOutline } from "./season-outline";
import { leastKm, lengthenRuns, seasonChangeSignals, seasonWeekAsks, seasonWishes, type SeasonWeekAsk } from "./season-week";
import { addDays, dayOfMidnight, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest, RunKind, RunningWeek, RunSummary } from "./types";
import { validateRunningWeek } from "./validate-running-week";

const BEFORE: Record<DayKey, number> = { "2026-11-23": 12, "2026-11-30": 15, "2026-12-07": 17, "2026-12-14": 17, "2026-12-21": 18 };
const WEEKS = { ...BEFORE, "2026-12-28": 18, "2027-01-04": 19, "2027-01-11": 14, "2027-01-18": 20 };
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

function asks(request: CoachRequest, options: { from?: SeasonOutline; edit?: (context: CoachContext) => CoachContext; through?: number } = {}): SeasonWeekAsk[] {
  const built = seasonContext(request);
  const context = options.edit?.(built) ?? built;
  return seasonWeekAsks({ outline: options.from ?? outline, request, context, guardrails: runningGuardrails(context), through: options.through });
}
/** How long the half year makes the runs on these days. */
const sizes = (list: SeasonWeekAsk[]) => list.map((ask) => [ask.monday, ask.dayOffsets, ask.long && ask.long.on !== "later" ? ask.long.km : null, ask.other.runs > 0 ? [ask.other.km.low, ask.other.km.high] : null]);

const run = (dayOffset: number, kind: RunKind, distanceKm: number): RunningWeek["sessions"][number] => ({
  title: `${kind} run`, dayOffset, kind, purpose: "Run.", distanceKm, durationMinutes: Math.round(distanceKm * 6.5), elevationMeters: 0, target: { type: "none", low: 0, high: 0 }, zone: "Zone 2", notes: []
});
/** The km that belong on the days of each week when the plan has runs on these days. */
function least(request: CoachRequest, sessions: RunningWeek["sessions"], options: Parameters<typeof asks>[1] = {}): number[] {
  const context = options.edit?.(seasonContext(request)) ?? seasonContext(request);
  return asks(request, options).map((ask) => leastKm(ask, sessions, runningGuardrails(context)));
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
  const plan = (km: number) => asks({ ...request, plannedSessions: request.plannedSessions.map((session) => (session.id === "run-2026-12-29" ? { ...session, distanceKm: km } : session)) })[0].lengths;
  assert.deepEqual(plan(8), { longRunKm: 7, otherRunsAverageKm: "3" });
  // With 9 km on Tuesday the week is full with its long run.
  assert.deepEqual(plan(9), { longRunKm: 7 });
});

test("the last days of a week only hold the runs that are still to come", () => {
  // Friday: Tuesday and Thursday are behind, only the long run is left. The next week has one of its three runs on these days.
  assert.deepEqual(sizes(asks(on("2027-01-01"))), [["2026-12-28", [1, 2], 7, null], ["2027-01-04", [3, 4, 5, 6], null, [5, 6]]]);
  // Sunday: the whole next week is in the plan.
  assert.deepEqual(sizes(asks(on("2027-01-03"))), [["2027-01-04", [1, 2, 3, 4, 5, 6], 8, [5, 6]]]);
});

/** The same athlete with every day but Sunday free. */
function everyDay(today: DayKey, weeksKm = WEEKS): CoachRequest {
  const request = on(today, weeksKm);
  const names = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const offsets = [1, 2, 3, 4, 5, 6].filter((offset) => new Date(`${addDays(today, offset)}T12:00:00Z`).getUTCDay() !== 0);
  return { ...request, running: { ...request.running!, runningDays: names, runningDayOffsets: offsets } };
}

test("with more running days than runs the days that come later may hold their part", () => {
  // Thursday: Monday, Tuesday and Wednesday of the next week are in the plan, Thursday to Saturday come later.
  const request = everyDay("2026-12-31");
  const next = (...sessions: RunningWeek["sessions"]) => least(request, sessions)[1];
  assert.equal(next(), 0, "two easy runs and the long one still fit on the days after these");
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
  const told = (request: CoachRequest) => asks(request, { from: wide }).map((ask) => ({ ...ask, longest: Number(ask.lengths.otherRunsAverageKm?.split(" to ").at(-1) ?? 0) }));
  const check = (name: string, request: CoachRequest) => {
    const today = dayOfMidnight(request.weekStart, request.timeZone)!;
    const { weeklyVolume, today: todayRun } = runningGuardrails(seasonContext(request));
    assert.ok(weeklyVolume.kind === "capped");
    const leftKm = weeklyVolume.capKm - (todayRun?.distanceKm ?? 0);
    const list = told(request);
    const here = list.reduce((sum, { lengths, dayOffsets, other, longest }) => {
      const days = dayOffsets.filter((offset) => ![0, 6].includes(new Date(`${addDays(today, offset)}T12:00:00Z`).getUTCDay()));
      return sum + (lengths.longRunKm ?? 0) + Math.min(days.length, other.runs) * longest;
    }, 0);
    assert.ok(here <= leftKm + 0.05, `${name}: ${here} km at the longest, and ${leftKm} km fit`);
    const next = list.at(-1)!;
    const nextWeek = next.long!.km + next.other.runs * next.longest;
    assert.ok(nextWeek <= weeklyVolume.capKm + 0.05, `${name}: ${nextWeek} km in the next week, and a week holds ${weeklyVolume.capKm} km`);
  };
  for (const today of ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]) check(today, everyDay(today));
  // Without today's long run the seven days hold more, and the next week doesn't.
  const saturday = everyDay("2027-01-02");
  check("no long run today", { ...saturday, plannedSessions: saturday.plannedSessions.filter((session) => session.id !== "run-2027-01-02") });
  assert.deepEqual(told(everyDay("2027-01-03")).map(({ lengths }) => lengths), [{ longRunKm: 7, otherRunsAverageKm: "3 to 3.5" }]);
});

test("where tonight's limits hold less than the week, the long run gives way before the others get too short to run", () => {
  // 19 km in five runs: 6.5 km and four of 3.1 km. After weeks of 15 km the seven days hold 18 km, and 95% of that is asked.
  const fiveRuns = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, km: { low: 19, high: 24 }, longestRunKm: 6.5, runs: 5, hardRuns: [] })) };
  const told = (weekKm: number) => {
    const weeks = { ...WEEKS, "2026-12-07": weekKm, "2026-12-14": weekKm, "2026-12-21": weekKm, "2026-12-28": weekKm };
    return asks(everyDay("2027-01-03", weeks), { from: fiveRuns }).map((ask) => ask.lengths);
  };
  assert.deepEqual(told(15), [{ longRunKm: 5, otherRunsAverageKm: "3" }]);
  // With less than that the long run would be as short as the others, so the coach finds its own way.
  assert.equal(told(12)[0].otherRunsAverageKm, undefined);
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

test("without a day for the long run its place follows from the plan", () => {
  const request = on("2026-12-30");
  const free = { ...request, running: { ...request.running!, longRunDay: undefined, longRunDayOffset: undefined } };
  assert.equal(least(free, [run(1, "easy", 4), run(3, "long", 6)])[0], 10.6);
  // Of the next week only Tuesday is in the plan. Its long run can wait, so it takes no room from the runs before it.
  assert.deepEqual(asks(free).map((ask) => ask.lengths), [{ longRunKm: 7, otherRunsAverageKm: "4 to 5.5" }, { longRunKm: 8, otherRunsAverageKm: "5 to 6" }]);
  assert.equal(dayOfMidnight(free.weekStart, free.timeZone), "2026-12-30");
});

/** Tonight's plan without one of last night, so nothing but the week itself bounds a run. */
const fresh = (request: CoachRequest): CoachRequest => ({
  ...request, plannedSessions: request.plannedSessions.filter((session) => session.discipline !== "running" || Date.parse(session.scheduledDate) <= Date.parse(request.weekStart))
});
type Plan = { sessions: RunningWeek["sessions"]; heldBackBy?: RunningWeek["heldBackBy"] };
function tonight(request: CoachRequest, plan: Plan, edit?: (context: CoachContext) => CoachContext, from = outline) {
  const context = edit?.(seasonContext(request)) ?? seasonContext(request);
  const guardrails = runningGuardrails(context);
  const list = seasonWeekAsks({ outline: from, request, context, guardrails });
  const week: RunningWeek = { summary: "", safetyFlags: [], ...plan };
  const longer = lengthenRuns(week, list, context, guardrails);
  return {
    km: longer.week.sessions.map((session) => session.distanceKm), ...longer,
    wishes: seasonWishes(longer.week, list, context, guardrails),
    messages: (sessions: RunningWeek["sessions"]) => validateRunningWeek({ ...week, sessions }, context, guardrails).messages
  };
}
const SHORT = [run(1, "easy", 3), run(3, "long", 5.5), run(6, "tempo", 4)];

test("a plan under the half year gets longer runs, the one furthest from its own length first", () => {
  const { km, week, adjustments, wishes, messages } = tonight(fresh(on("2026-12-30")), { sessions: SHORT });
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
  const { km, adjustments } = tonight(fresh(on("2026-12-30")), { sessions });
  assert.deepEqual([km, adjustments], [[3.5, 7.1, 5], []]);
});

test("from one night to the next a run gets 15% longer at most", () => {
  const request = on("2026-12-30");
  const lastNight = { ...request, plannedSessions: request.plannedSessions.map((session) => ({ ...session, ...(session.id === "run-2026-12-31" ? { distanceKm: 3 } : session.id === "run-2027-01-02" ? { distanceKm: 5 } : {}) })) };
  const { km, wishes } = tonight(lastNight, { sessions: [run(1, "easy", 3), run(3, "long", 5), run(6, "tempo", 5)] });
  assert.deepEqual(km, [3.5, 5.7, 5]);
  assert.equal(wishes.length, 1, "what is left is for the coach");
});

test("recovery runs grow last, and a day that has to stay easy or a timed run never does", () => {
  const sunday = fresh(on("2027-01-03"));
  assert.deepEqual(tonight(sunday, { sessions: [run(2, "recovery", 3), run(4, "easy", 4), run(6, "long", 6)] }).km, [4, 6, 8], "18 km belong to this week");
  // Poor nights keep tomorrow easy, so its run stays as short as the coach made it.
  const gated = (context: CoachContext): CoachContext => ({ ...context, garmin: { wellness: [1, 2, 3].map((days) => ({ date: addDays("2026-12-30", -days), sleepScore: 30 })) } as unknown as CoachContext["garmin"] });
  assert.deepEqual(tonight(fresh(on("2026-12-30")), { sessions: SHORT }, gated).km, [3, 7, 5]);
  const trial = { ...run(1, "tempo", 3), title: "3K time trial" };
  assert.deepEqual(tonight(fresh(on("2026-12-30")), { sessions: [trial, ...SHORT.slice(1)] }).km, [3, 7, 5]);
});

test("a hard run on the day of the long run is never stretched into the long run", () => {
  const { km, wishes } = tonight(fresh(on("2026-12-30")), { sessions: [run(1, "easy", 4), run(3, "tempo", 5), run(6, "easy", 5)] });
  // Every other run of this week is 3.6 to 5.6 km.
  assert.deepEqual(km, [5.5, 5.5, 5]);
  assert.match(wishes.join(" "), /10\.6 km of it belong on offset 1, 2, 3 or 4, and the plan has 11 km there: the long run is missing\. The long run is 7 km/);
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
  const request = { ...fresh(on("2026-12-30")), profileNotes: "My calf hurts since yesterday." };
  const plan = (heldBackBy: RunningWeek["heldBackBy"], from = request) => {
    const { km, wishes } = tonight(from, { sessions: SHORT, heldBackBy });
    return [km, wishes.length];
  };
  assert.deepEqual(plan(SORE_CALF), [[3, 5.5, 4], 0]);
  assert.deepEqual(plan(NOTHING), [[4, 7, 5], 0]);
  assert.deepEqual(plan(SORE_CALF, { ...request, profileNotes: "" }), [[4, 7, 5], 0], "nothing in tonight's data knows that calf");
});

test("what runs can't reach by growing is asked of the coach, with the run that is missing", () => {
  const { wishes, adjustments } = tonight(fresh(on("2026-12-30")), { sessions: [run(3, "long", 6), run(6, "tempo", 5)] });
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
  assert.match(wishes(run(2, "tempo", 5), run(3, "easy", 5), run(4, "easy", 5))[0], /: the long run is missing\. /);
  assert.match(wishes(run(2, "tempo", 5), run(4, "easy", 5))[0], /: the long run and 1 other run are missing\. /);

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
  const behind = (kind: RunKind) => {
    const later = fresh(on("2027-01-07"));
    return tonight({ ...later, plannedSessions: later.plannedSessions.map((session) => (session.id === "run-2027-01-05" ? { ...session, runKind: kind } : session)) }, { sessions: [run(2, "long", 8), run(5, "tempo", 5)] }).wishes;
  };
  assert.deepEqual(behind("tempo"), []);
  assert.deepEqual(behind("easy"), [], "and no day before the long run can take one any more");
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
