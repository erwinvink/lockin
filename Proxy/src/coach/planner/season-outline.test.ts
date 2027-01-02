import assert from "node:assert/strict";
import test from "node:test";
import { runningGuardrails } from "./running-guardrails";
import { seasonBlocks, seasonFrame } from "./season-frame";
import type { HardRun } from "./season-hard-runs";
import { blockAnswer, diaryRequest, everyWeek, localTime, seasonContext, seasonRequest, STEADY, THREE_600, type Tops } from "./season-outline.fixtures";
import { drawSeason, outlineLimits, type SeasonBlockAnswer, type SeasonDrawing, type SeasonOutline, type SeasonOutlineWeek } from "./season-outline";
import { seasonHistory, seasonStart } from "./season-start";
import { addDays, type DayKey } from "./training-weeks";
import type { CoachRequest } from "./types";

type Running = Partial<SeasonBlockAnswer["running"]>;
/** `running`: what the coach chose beside the distances, for every block or by block. `stays`: the weeks of an older drawing whose running nothing touched. */
function draw(tops: Tops[], request: CoachRequest = seasonRequest(), { running = () => ({}), leastKm, stays }: { running?: (block: number) => Running; leastKm?: Array<number | null>; stays?: SeasonDrawing } = {}) {
  const context = seasonContext(request);
  const history = seasonHistory(request, context);
  const start = seasonStart(request, context, history);
  const answers = tops.map((top, index) => blockAnswer(index + 1, top)).map((answer) => ({ ...answer, running: { ...answer.running, ...running(answer.block) } }));
  return drawSeason({ frame: seasonFrame(request, context)!, start, history, limits: outlineLimits(request, context), workPace: 345, answers, leastKm, ...(stays ? { kept: { outline: stays as unknown as SeasonOutline, topics: new Set(["running" as const]) } } : {}) });
}

const AMBITIOUS: Tops[] = [[60, 30, 90, 900, 2000], [80, 40, 90, 900, 2000], [90, 45, 90, 900, 2000], [99, 50, 90, 900, 2000], [99, 50, 90, 900, 2000], [99, 50, 90, 900, 2000], [99, 50, 90, 900, 2000]];

const km = (week: SeasonOutlineWeek) => (week.km ? [week.km.low, week.km.high] : null);

test("a block repeats the top of the one before it, climbs to its own and ends in an easier week", () => {
  const { weeks } = draw(STEADY);
  assert.equal(weeks.length, 26);
  assert.deepEqual(weeks.slice(0, 7).map((week) => [week.monday, week.kind, km(week)]), [
    ["2026-12-28", "loading", [16, 18]],
    ["2027-01-04", "loading", [18, 20]],
    ["2027-01-11", "easier", [14, 17]],
    ["2027-01-18", "loading", [17, 20]],
    ["2027-01-25", "loading", [18, 22]],
    ["2027-02-01", "loading", [18, 23]],
    ["2027-02-08", "easier", [11, 14]]
  ]);
  assert.deepEqual(weeks.slice(3, 7).map((week) => week.longestRunKm), [8, 8, 8.5, 5.5]);
  assert.equal(weeks[2].longestRunKm, null, "the timed 5K takes the place of the long run");
});

test("the ranges widen towards the end of the half year", () => {
  const { weeks } = draw(STEADY);
  const width = (week: SeasonOutlineWeek) => (week.km!.high - week.km!.low) / (week.km!.high + week.km!.low);
  assert.ok(width(weeks[1]) < width(weeks[13]) && width(weeks[13]) < width(weeks[25]), weeks.map(km).join(" | "));
});

test("a step that is too big is brought back to what a block may add", () => {
  const { blocks, notes } = draw(AMBITIOUS);
  const tops = blocks.map((entry) => entry.amounts!);
  // From 17 km: 4 km a block, half of it in the first one, which has two loading weeks left. Later 20% is more than 4 km.
  assert.deepEqual(tops.map((top) => top.weekKm).slice(0, 4), [19, 23, 27, 32]);
  assert.ok(tops.every((top, index) => index === 0 || top.weekKm <= Math.max(1.2 * tops[index - 1].weekKm, tops[index - 1].weekKm + 4)));
  assert.ok(tops.every((top) => top.longestRunKm <= 16 && top.longestRunKm <= top.weekKm / 2), "a 5 km runner needs no longer run");
  assert.ok(tops.every((top) => top.pullUps <= 45 && top.pushUps <= 315 && top.plankSeconds <= 630), "three sessions at the session budget");
  assert.ok(notes.some((note) => /^Block 1: biggest week 60 km became 19 km/.test(note)), notes.join("\n"));
  assert.deepEqual(draw(STEADY).notes, []);
});

test("an answer below the least useful work is raised, and a real step down is kept", () => {
  const down = STEADY.map((top, index): Tops => (index === 3 ? [18, 8, 0, 0, 0] : [...top]));
  const { blocks, weeks } = draw(down);
  assert.equal(blocks[3].amounts!.weekKm, 18, "a block may hold less than the one before it");
  assert.deepEqual([blocks[3].amounts!.pullUps, blocks[3].amounts!.pushUps, blocks[3].amounts!.plankSeconds], [21, 120, 190], "70% of the block before, and never less than useful work");
  assert.deepEqual(weeks.slice(11, 14).map((week) => week.km!.high), [20, 20, 20], "a step down starts in its first week");
});

test("a week of a strength test holds the work, an easier week two thirds of it", () => {
  const { weeks } = draw(STEADY);
  const testWeek = weeks.find((week) => week.events.some((event) => event.kind === "strength_test"))!;
  assert.equal(testWeek.monday, "2027-02-15");
  const middle = (range: { low: number; high: number } | null) => (range!.low + range!.high) / 2;
  assert.ok(middle(testWeek.pullUps) >= 27);
  const [before, easier] = [weeks[5], weeks[6]];
  assert.ok(Math.abs(middle(easier.pushUps) / middle(before.pushUps) - 0.65) < 0.05);
});

test("without a bar, or with a best of one, there are no strict pull-ups to count", () => {
  for (const request of [seasonRequest({ equipment: ["dumbbells"] }), seasonRequest({ baseline: { pullUps: 1, pushUps: 30, plankSeconds: 60 } })]) {
    const { weeks, blocks } = draw(STEADY, request);
    assert.ok(weeks.every((week) => week.pullUps === null) && blocks.every((entry) => entry.amounts!.pullUps === 0));
    assert.ok(weeks.every((week) => week.pushUps !== null));
  }
});

test("no week asks for more strict work than its strength sessions can hold", () => {
  const one = seasonRequest({ trainingDays: ["monday"] });
  // One session: three sets of 3 pull-ups at least, and three times the best of 5 at most.
  assert.deepEqual(outlineLimits(one, seasonContext(one)).strength.pullUps, { least: 9, most: 15, set: 3 });
  const { weeks } = draw(STEADY, one);
  assert.ok(weeks.every((week) => week.pullUps!.high <= 15 && week.pushUps!.high <= 105 && week.plankSeconds!.high <= 210), JSON.stringify(weeks[0]));

  for (const sessions of [1, 2, 3, 5]) {
    for (let best = 2; best <= 60; best += 1) {
      const request = seasonRequest({ weeklySessions: sessions, trainingDays: undefined, baseline: { pullUps: best, pushUps: best, plankSeconds: 5 * best }, plannedSessions: [] });
      const { strength } = outlineLimits(request, seasonContext(request));
      for (const { least, most } of Object.values(strength)) assert.ok(least > 0 && least <= most, `${sessions} sessions, best ${best}: ${least} to ${most}`);
      assert.ok(strength.pullUps.most <= Math.min(3, sessions) * 3 * best);
    }
  }
});

test("the week of a timed 5K holds no more than its running days can", () => {
  const testWeek = (runningDays: string[]) => km(draw(STEADY, seasonRequest({}, { runningDays })).weeks.find((week) => week.events.some((event) => event.kind === "timed_5k"))!);
  assert.deepEqual(testWeek(["saturday"]), [7, 8], "the timed 5K with its warm-up and cool-down");
  assert.deepEqual(testWeek(["tuesday", "saturday"]), [13, 14], "and one easy run of 6 km, beside a longest run of 8 km");
  assert.deepEqual(testWeek(["tuesday", "thursday", "saturday"]), [14, 17]);
});

test("an older app that sends no running days still gets an outline", () => {
  const request = seasonRequest();
  delete (request.running as { runningDays?: string[] }).runningDays;
  assert.equal(outlineLimits(request, seasonContext(request)).runsPerWeek, 5);
});

test("a race inside the half year brings a taper, a race week and easy weeks after it, by the race rules", () => {
  const base = seasonRequest();
  const request = seasonRequest({}, { raceGoal: { ...base.running!.raceGoal, raceDate: localTime("2027-05-01"), distanceKm: 10 } });
  const context = seasonContext(request);
  const frame = seasonFrame(request, context)!;
  const training = seasonBlocks(frame).filter((weeks) => weeks.some((week) => week.kind === "loading")).length;
  const { weeks, blocks } = draw(Array.from({ length: training }, (_, index): Tops => [19 + index * 2, 8, 27, 162, 270]), request);
  const race = weeks.findIndex((week) => week.kind === "race");
  const before = weeks.slice(race - 6, race - 2).map((week) => week.km!.high);
  assert.ok(weeks[race - 1].km!.high < weeks[race - 2].km!.high && weeks[race - 2].km!.high < Math.max(...before));
  assert.ok(weeks[race].km!.high <= 0.45 * Math.max(...before), "short easy runs beside the race");
  assert.ok(weeks[race + 1].km!.high <= 0.75 * Math.max(...before));
  const raceBlock = blocks.find((entry) => entry.from === weeks[race - 2].monday)!;
  assert.equal(raceBlock.amounts, null, "nothing to decide: the race rules set these weeks");
});

// The acceptance check. An athlete who follows the outline must find every week of it allowed by the limits
// of that night: the lower and the upper line are lived for 26 weeks, and each Monday the real guardrails are asked.
for (const [name, tops] of [["steady", STEADY], ["ambitious", AMBITIOUS]] as const) {
  for (const line of ["low", "high"] as const) {
    test(`every week of a ${name} outline fits the nightly limits for someone on its ${line} side`, () => {
      const today: DayKey = "2026-12-28";
      const lived: Record<DayKey, number> = { "2026-11-23": 12, "2026-11-30": 15, "2026-12-07": 17, "2026-12-14": 17, "2026-12-21": 18 };
      const { weeks } = draw([...tops], diaryRequest(today, lived));
      const timed5Ks = weeks.flatMap((week) => week.events.flatMap((event) => (event.kind === "timed_5k" ? [event.date] : [])));
      for (const week of weeks) {
        const asPlanned = { ...lived, [week.monday]: week.km![line], [addDays(week.monday, 7)]: week.km![line] };
        const context = seasonContext(diaryRequest(week.monday, asPlanned, {}, {}, timed5Ks));
        const guardrails = runningGuardrails(context);
        const limit = guardrails.weeklyVolume;
        assert.ok(limit.kind === "capped");
        assert.equal(context.periodization?.recoveryWeekDue, week.kind === "easier", `${week.monday}: ${context.periodization?.recoveryWeekReason}`);
        assert.ok(week.km![line] <= limit.capKm, `${week.monday} (${week.kind}): ${week.km![line]} km against ${limit.capKm} km, ${limit.basis}`);
        if (week.kind === "loading") {
          const floor = guardrails.floors.weeklyKm.minKm;
          assert.ok(floor === null || week.km!.high >= floor, `${week.monday}: ${week.km!.high} km against at least ${floor} km`);
        }
        lived[week.monday] = week.km![line];
      }
    });
  }
}

const FREE = seasonRequest({}, { runningDays: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] });
const run = (effort: HardRun["effort"], repeats: number, meters: number, seconds = 0): HardRun => ({ effort, repeats, meters, seconds });

test("a block may have one run a week more than the block before, up to the free days", () => {
  const { weeks, notes } = draw(STEADY, FREE, { running: (block) => ({ runsPerWeek: block === 1 ? 3 : 6 }) });
  const runsOf = (block: number) => [...new Set(weeks.slice(...[[0, 3], [3, 7], [7, 11], [11, 15]][block - 1]).filter((week) => week.kind === "loading").map((week) => week.runs))];
  assert.deepEqual([1, 2, 3, 4].map(runsOf), [[3], [4], [5], [5]], "five runs is the most a week holds");
  assert.ok(notes.includes("Block 2: 6 runs a week became 4."), notes.join("\n"));
  const three = draw(STEADY, seasonRequest(), { running: () => ({ runsPerWeek: 5 }) });
  assert.ok(three.weeks.every((week) => week.runs === 3), "three free days");
});

test("an easier week has no more runs than its distance holds, and the next block goes on from the building weeks", () => {
  const five = { running: () => ({ runsPerWeek: 5 }) };
  const first = draw(STEADY, FREE, five);
  const runs = ({ weeks }: SeasonDrawing) => weeks.map((week) => week.runs);
  // The week of 8 February: 11 to 14 km, with a longest run of 5.5 km and a hard run of 3.5 km.
  assert.deepEqual([km(first.weeks[6]), first.weeks[6].longestRunKm, first.weeks[6].hardRuns], [[11, 14], 5.5, [{ ...THREE_600, repeats: 2, meters: 650 }]]);
  assert.deepEqual(runs(first).slice(3, 11), [5, 5, 5, 3, 5, 5, 5, 4]);
  // The weeks up to that one stay, and the blocks after it are drawn again.
  assert.deepEqual(runs(draw(STEADY, FREE, { ...five, stays: { ...first, weeks: first.weeks.slice(0, 7) } })), runs(first));
});

test("a week holds no more than the runs the coach chose", () => {
  const wide = STEADY.map(([, , ...strength]): Tops => [40, 9, ...strength]);
  const biggest = (runsPerWeek: number) => draw(wide, FREE, { running: () => ({ runsPerWeek }) }).blocks.at(-1)!.amounts!.weekKm;
  assert.deepEqual([biggest(2), biggest(3)], [15, 22], "9 km and one or two runs of three quarters of it");
  assert.ok(biggest(4) > biggest(3));
});

test("every normal week has the hard runs the coach chose, an easier week half of the last ones, and the week of a timed 5K none", () => {
  const grows = (block: number): Running => ({ hardRuns: everyWeek(run("threshold", block + 1, 500), run("fast", 4, 100)).map((entry, index) => ({ ...entry, runs: [{ ...entry.runs[0], repeats: block + 1 + (index % 2) }, entry.runs[1]] })) });
  const { weeks } = draw(STEADY, seasonRequest(), { running: grows });
  const repeats = (week: SeasonOutlineWeek) => week.hardRuns!.map((entry) => `${entry.repeats}x${entry.meters}`).join("+");
  assert.deepEqual(weeks.slice(0, 7).map((week) => [week.kind, repeats(week)]), [
    ["loading", "3x500"], ["loading", "2x500"], ["easier", ""], ["loading", "3x500"], ["loading", "4x500"], ["loading", "3x500"], ["easier", "2x500"]
  ], "three runs a week have room for one hard run");
  assert.ok(weeks.filter((week) => week.events.some((event) => event.kind === "timed_5k")).every((week) => week.hardRuns!.length === 0));
});

test("hard running that a week cannot carry is cut, and the log says so", () => {
  const { weeks, notes } = draw(STEADY, seasonRequest(), { running: () => ({ hardRuns: everyWeek(run("threshold", 8, 1000)) }) });
  const share = (week: SeasonOutlineWeek) => week.hardRuns!.reduce((sum, entry) => sum + entry.repeats * entry.meters, 0) / 500 / (week.km!.low + week.km!.high);
  assert.ok(weeks.every((week) => share(week) <= 0.2), weeks.map(share).join(", "));
  assert.ok(notes.includes("Block 1: hard runs in the week of 2026-12-28: 8 x 1000 m at threshold effort became 3 x 1000 m at threshold effort."), notes.join("\n"));
});

test("a distance that stands still is lifted to the least line, with a longest run that carries it", () => {
  const flat = STEADY.map(([, , ...strength]): Tops => [18, 7, ...strength]);
  const leastKm = [18, 20, 22, 24, 26, 28, 31];
  const { blocks, notes } = draw(flat, FREE, { running: () => ({ runsPerWeek: 4 }), leastKm });
  assert.deepEqual(blocks.map((block) => block.amounts!.weekKm), leastKm);
  assert.deepEqual(blocks.map((block) => block.amounts!.longestRunKm), [7, 7, 7, 7.5, 8, 9, 10], "4 runs: the longest one and three of three quarters of it");
  assert.ok(notes.includes("Block 7: biggest week 18 km became 31 km."), notes.join("\n"));
  // The steps of a block come first: from 17 km the second block holds 23 km at most.
  assert.deepEqual(draw(flat, FREE, { running: () => ({ runsPerWeek: 5 }), leastKm: [30, 30, 30, 30, 30, 30, 30] }).blocks.map((block) => block.amounts!.weekKm), [19, 23, 27, 30, 30, 30, 30]);
  assert.deepEqual(draw(flat, FREE, { running: () => ({ runsPerWeek: 4 }), leastKm: [null, null, null, null, null, null, null] }).blocks.map((block) => block.amounts!.weekKm), [18, 18, 18, 18, 18, 18, 18]);
});

test("too few runs for the least distance become as many as it takes", () => {
  const leastKm = [18, 20, 22, 24, 26, 28, 31];
  const { blocks, weeks, notes } = draw(STEADY, FREE, { running: () => ({ runsPerWeek: 1 }), leastKm });
  assert.ok(blocks.every((block, index) => block.amounts!.weekKm >= leastKm[index]), blocks.map((block) => block.amounts!.weekKm).join(", "));
  assert.ok(weeks.every((week) => week.runs === 3), "three runs hold it, so the fourth stays the coach's choice");
  assert.ok(weeks.filter((week) => week.kind === "loading").every((week) => week.hardRuns!.length === 1), "and with them the hard runs are back");
  assert.ok(notes.includes("Block 1: 1 runs a week became 3."), notes.join("\n"));
  const runs = (request: CoachRequest) => {
    const { weeks } = draw(STEADY, request, { running: () => ({ runsPerWeek: 1 }) });
    return [weeks[0].runs, weeks.at(-1)!.runs];
  };
  assert.deepEqual(runs(FREE), [1, 2], "without a least distance one run is enough to begin with, and later two: a hard run needs an easy one beside it");
  assert.deepEqual(runs(seasonRequest({}, { runningDays: ["saturday"] })), [1, 1], "who has one day runs once");
});

test("an easier week after a week without a hard run has none either", () => {
  const only = (...mondays: DayKey[]): Running => ({ hardRuns: everyWeek(THREE_600).map((entry) => (mondays.includes(entry.week) ? entry : { ...entry, runs: [] })) });
  const easier = (running: Running) => draw(STEADY, seasonRequest(), { running: () => running }).weeks[6];
  assert.deepEqual(easier(only("2027-01-18")).hardRuns, []);
  assert.deepEqual(easier(only("2027-02-01")).hardRuns, [{ ...THREE_600, repeats: 2 }]);
});

test("a week names the km of its hard runs, timed ones at the athlete's pace", () => {
  const { weeks } = draw(STEADY, seasonRequest(), { running: () => ({ hardRuns: everyWeek(run("hills", 10, 0, 30)) }) });
  assert.equal(weeks[0].hardKm, 0.9, "300 seconds at 5:45 per km");
  assert.equal(weeks[2].hardKm, 0, "the week of a timed 5K");
});

test("around a race no runs are counted: the race rules decide", () => {
  const request = seasonRequest({}, { raceGoal: { ...seasonRequest().running!.raceGoal, raceDate: localTime("2027-05-01"), distanceKm: 10 } });
  const training = seasonBlocks(seasonFrame(request, seasonContext(request))!).filter((weeks) => weeks.some((week) => week.kind === "loading")).length;
  const { weeks } = draw(Array.from({ length: training }, (): Tops => [18, 8, 27, 162, 270]), request);
  for (const week of weeks) {
    const counted = week.kind === "loading" || week.kind === "easier";
    assert.deepEqual([week.runs !== undefined, week.hardRuns !== undefined], [counted, counted], `${week.monday} ${week.kind}`);
  }
  assert.deepEqual(weeks[0].hardRuns, [THREE_600]);
});

test("after a race the running starts from the easy weeks, not from the long runs before it", () => {
  const raceGoal = { ...seasonRequest().running!.raceGoal, raceDate: localTime("2027-05-15"), distanceKm: 42, elevationGainM: 1400, goalSeconds: undefined, currentSeconds: undefined };
  const request = diaryRequest("2027-01-06", { "2026-12-07": 34, "2026-12-14": 36, "2026-12-21": 25, "2026-12-28": 35, "2027-01-04": 37 }, {}, { runningDays: ["tuesday", "thursday", "saturday", "sunday"], raceGoal });
  const strength = [27, 165, 270] as const;
  const { weeks, notes } = draw([[35, 14, ...strength], [42, 17, ...strength], [48, 20, ...strength], [55, 25, ...strength], [50, 24, ...strength], [28, 12, ...strength], [28, 12, ...strength]], request);
  const after = weeks.slice(weeks.findIndex((week) => week.kind === "race") + 1);
  assert.deepEqual(notes.filter((note) => /^Block [89]/.test(note)), [], "the block after the race may start as low as the coach judges right");
  const loading = after.filter((week) => week.kind === "loading");
  assert.ok(loading.every((week) => week.longestRunKm! <= 12), loading.map((week) => week.longestRunKm).join(", "));
  const easier = after.find((week) => week.kind === "easier")!;
  assert.ok(easier.longestRunKm! <= 0.75 * 12, `an easier week with a longest run of ${easier.longestRunKm} km`);
});
