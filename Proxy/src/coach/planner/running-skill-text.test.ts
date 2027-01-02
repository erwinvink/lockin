import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { RUNNING_FLOOR_LIMITS, RUNNING_LIMITS } from "./running-guardrails";
import { RECOVERY_CYCLE } from "./periodization";
import { RECOVERY_RUN_LIMITS, TAPER_LIMITS } from "./running-phase-limits";
import { fitRunSteps, RUN_STEP_LIMITS } from "./run-steps";
import { SEASON_LIMITS } from "./season";
import { COMPLAINTS } from "./season-distance";
import type { RunWorkoutLine } from "./types";
import { WELLNESS_GATE_LIMITS } from "./wellness-gate";

// The running planner skill, from where the proxy loads it (server.ts), and
// its limits reference for use without the app's data (Codex, ChatGPT).
const ROOT = join(process.cwd(), "src", "coach", "skills", "running-coach-planner");
const SKILL = readFileSync(join(ROOT, "SKILL.md"), "utf8");
const LIMITS = readFileSync(join(ROOT, "references", "limits.md"), "utf8");
const FIVE_K = readFileSync(join(ROOT, "references", "5k-speed.md"), "utf8");
const SCHEMA = JSON.parse(readFileSync(join(ROOT, "references", "running-week.schema.json"), "utf8"));
const pct = (ratio: number) => `${Math.round(ratio * 100)}%`;

test("the running limits reference carries the code's numbers", () => {
  const { weeklyRatio, longRunRatio } = TAPER_LIMITS;
  const gate = WELLNESS_GATE_LIMITS;
  const { postRace } = SEASON_LIMITS;
  for (const expected of [
    `at most ${pct(RUNNING_LIMITS.weeklyJumpRatio)} (or ${RUNNING_LIMITS.weeklyMinimumStepKm} km, if that is more) above the larger`,
    `At most ${RUNNING_LIMITS.returningFromBreakCapKm} km in the first week back`,
    `at least ${pct(RUNNING_FLOOR_LIMITS.weeklyKmRatio)} of the 4-week average`,
    `${RUNNING_LIMITS.longRunCapRatio}x the longest training run of the last ${RUNNING_LIMITS.longRunWindowDays} days`,
    `${RUNNING_LIMITS.weeklyClimbRatio}x the 4-week average, or ${RUNNING_LIMITS.weeklyClimbMinimumM} m`,
    `a race of ${RUNNING_LIMITS.backToBackMinRaceKm} km or more, ${RUNNING_LIMITS.backToBackWeeksToRace.min}-${RUNNING_LIMITS.backToBackWeeksToRace.max} weeks out`,
    `60-${pct(RECOVERY_RUN_LIMITS.weeklyKmRatio)} of the 4-week average, the long run at most ${pct(RECOVERY_RUN_LIMITS.longRunRatio)} of the recent longest`,
    `With a timed 5K at a low volume it holds ${RECOVERY_CYCLE.running.testWeekKm.low}-${RECOVERY_CYCLE.running.testWeekKm.high} km`,
    `| 15-21 days before | at most ${pct(weeklyRatio.taper_3w)} | at most ${pct(longRunRatio.taper_3w!)} of the recent longest |`,
    `| 8-14 days before | 50-${pct(weeklyRatio.taper_2w)} | at most ${pct(longRunRatio.taper_2w!)} of the recent longest |`,
    `each at most half a normal easy run and ${TAPER_LIMITS.shortRunMaxKm} km`,
    `| Days 1-7 after | at most ${pct(weeklyRatio.post_race_1w)} |`,
    `| Day 8 to the end of the window | at most ${pct(weeklyRatio.post_race_2w)} |`,
    `In the last ${TAPER_LIMITS.noHillsWithinDays} days: no hill session`,
    `one day per ${postRace.kmPerDay} km raced, at least ${postRace.minDays} and at most ${postRace.maxDays} days`,
    gate.belowBaselineStatuses.join(" or "),
    `sleep score below ${gate.poorSleepScoreBelow} on ${gate.poorNightsNeeded} of the last ${gate.nightsWindow} nights`,
    `next ${gate.gateHours} hours`
  ]) {
    assert.ok(LIMITS.includes(expected), `limits.md should say: ${expected}`);
  }
});

// A capable model plans worse when every computed limit is repeated as prose:
// the skill holds judgement, the request holds the limits.
test("the running skill stays short and leaves the computed limits to the request", () => {
  assert.ok(SKILL.length < 9_000, `SKILL.md is ${SKILL.length} characters`);
  assert.match(SKILL, /`outputRules` with `guardrails`/);
  assert.match(SKILL, /Notes and flags never waive a limit/);
  for (const computed of ["capKm", "minKm", "capM", "1.15x", "computedRelaxations"]) {
    assert.ok(!SKILL.includes(computed), `SKILL.md repeats a computed limit: ${computed}`);
  }
});

// season-direction.ts sends these; the skill says how to use them.
test("the running skill makes the days add up to the half year, and never as a debt", () => {
  const section = SKILL.split("\n## ").find((text) => text.startsWith("The half-year outline"));
  assert.ok(section, "SKILL.md explains the outline");
  for (const field of ["outputRules.seasonOutline", "purpose", "wholeWeek", "doneAndToday", "runsOnTheseDays", "dayOffsets", "hardRuns", "heldBackBy"]) assert.ok(section.includes(`\`${field}\``), field);
  assert.match(section, /the number of runs, the long run, and the others on average\. A hard run with its warm-up is longer, so the easy runs are shorter, down to 3 km/);
  assert.match(section, /In a range of runs, the extra ones can come later\./, "a run the week has no room for is not in the number");
  assert.doesNotMatch(section, /still needs/, "the whole week less what is done is another number of runs after a missed or an extra one");
  assert.match(section, /Missed and extra runs and tonight's limits are already in it: there is nothing to catch up/, "the number of runs done and told is not always that of the week");
  assert.match(section, /Start from them: the same effort, about the same work/);
  assert.match(section, /You choose pace, jogs and day, or a later day of that week/, "the plan may hold only the first days of a week");
  assert.match(section, /On tired legs or after a bad one: fewer repetitions, not fewer kilometres\./, "only a complaint takes distance off");
  assert.doesNotMatch(SKILL, /never earns an extra run|a direction, not a target/, "the days have to add up");
  assert.match(FIVE_K, /When the half-year outline names the week's hard runs, start from those/);
});

test("the coach can say which complaint keeps the week under the half year, before it writes the runs", () => {
  const { heldBackBy } = SCHEMA.properties;
  assert.deepEqual(SCHEMA.required, ["summary", "safetyFlags", "heldBackBy", "sessions"]);
  assert.deepEqual(Object.keys(SCHEMA.properties), SCHEMA.required);
  assert.deepEqual(heldBackBy.properties.complaint, { type: "string", enum: [...COMPLAINTS] });
  assert.deepEqual([heldBackBy.required, heldBackBy.additionalProperties], [Object.keys(heldBackBy.properties), false]);
  assert.match(SKILL, /a complaint that is there now and touches running/);
  assert.match(SKILL, /Choose it in `heldBackBy`, name it in its `text`/, "code doesn't believe a complaint without words");
  assert.match(SKILL, /their usual "weak" and a sore elbow are `none`, with no text/);
});

test("a timed 5K has two easy days on both sides", () => {
  assert.match(FIVE_K, /two days before it without hard running or strength/);
  assert.match(FIVE_K, /the only quality session of its week/, "a plan can hold days of the week after it, with a hard run of their own");
  assert.match(FIVE_K, /keep the next two days/);
});

// speed-goal.ts sends every timed 5K there has been, however long ago.
test("the timed 5Ks show what each block brought, and the current time sets the pace", () => {
  const section = FIVE_K.split("\n## ").find((text) => text.startsWith("Goal pace and current pace"));
  assert.match(section ?? "", /`timed5Ks`.*paces come from the current time/);
});

test("the running skill describes a workout the way run-steps.ts adds it up", () => {
  assert.match(SKILL, /one fewer than the repetitions/);
  assert.match(SKILL, /add up to `distanceKm`/);

  const line = (part: RunWorkoutLine["part"], meters: number, repeats = 1, jogMeters = 0): RunWorkoutLine => ({
    part, repeats, meters, seconds: 0, jogMeters, jogSeconds: 0
  });
  assert.ok(SKILL.includes("| Intervals, 6.4 km | `warmup` 2000 m; `run` 6 × 400 m, jog 200 m; `cooldown` 1000 m |"));
  const steps = fitRunSteps({
    title: "Intervals", kind: "intervals", distanceKm: 6.4, durationMinutes: 38, target: { type: "pace", low: 259, high: 269 },
    workout: [line("warmup", 2000), line("run", 400, 6, 200), line("cooldown", 1000)]
  });
  assert.deepEqual(
    [steps[0], steps[1], steps[2], steps.at(-1), steps.length],
    [{ kind: "warmup", meters: 2000 }, { kind: "work", meters: 400 }, { kind: "recover", meters: 200 }, { kind: "cooldown", meters: 1000 }, 13],
    "the example goes through unchanged"
  );
});

test("the schema, the skill and the code know the same workout parts", () => {
  const workout = SCHEMA.properties.sessions.items.properties.workout.items;
  const parts: Record<RunWorkoutLine["part"], true> = { warmup: true, run: true, strides: true, cooldown: true };
  const fields: Record<keyof RunWorkoutLine, true> = { part: true, repeats: true, meters: true, seconds: true, jogMeters: true, jogSeconds: true };
  assert.deepEqual(workout.properties.part.enum, Object.keys(parts));
  assert.deepEqual(workout.required, Object.keys(fields), "structured output needs every field");
  assert.deepEqual(Object.keys(workout.properties), Object.keys(fields));
  assert.equal(workout.properties.repeats.maximum, RUN_STEP_LIMITS.maxRepeats);
  const section = SKILL.split("\n## ").find((text) => text.startsWith("The workout"));
  assert.ok(section, "SKILL.md explains the workout");
  for (const word of [...Object.keys(parts), ...Object.keys(fields).filter((field) => field !== "part")]) {
    assert.ok(section.includes(`\`${word}\``), `the workout section explains ${word}`);
  }
});
