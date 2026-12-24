import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { RUNNING_FLOOR_LIMITS, RUNNING_LIMITS } from "./running-guardrails";
import { RECOVERY_RUN_LIMITS, TAPER_LIMITS } from "./running-phase-limits";
import { SEASON_LIMITS } from "./season";
import { WELLNESS_GATE_LIMITS } from "./wellness-gate";

// The running planner skill, from where the proxy loads it (server.ts), and
// its limits reference for use without the app's data (Codex, ChatGPT).
const ROOT = join(process.cwd(), "src", "coach", "skills", "running-coach-planner");
const SKILL = readFileSync(join(ROOT, "SKILL.md"), "utf8");
const LIMITS = readFileSync(join(ROOT, "references", "limits.md"), "utf8");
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

test("the running skill describes interval distances the way run-steps.ts adds them up", () => {
  assert.match(SKILL, /one fewer than the repetitions/);
  assert.match(SKILL, /add up to `distanceKm`/);
});
