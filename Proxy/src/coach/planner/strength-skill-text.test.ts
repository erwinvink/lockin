import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ASSESSMENT_LIMITS } from "./assessment";
import { buildCoachContext } from "./build-coach-context";
import { EFFORT_LIMITS } from "./effort-flags";
import { coachReferencePointsFor } from "./compute-training-signals";
import { computeSeason, SEASON_LIMITS } from "./season";
import type { StrengthFocus } from "./season-outline";
import { strengthGuardrailsForPrompt, strengthProgressionPlan } from "./strength-guardrails";
import { percent, STRENGTH_LIMITS } from "./strength-limits";
import { STRENGTH_PHASE_LIMITS, strengthPhaseForPrompt } from "./strength-phase";

// The strength planner skill, from where the proxy loads it (server.ts), and
// its limits reference for use without the app's data.
const ROOT = join(process.cwd(), "src", "coach", "skills", "fitness-coach-planner");
const SKILL = readFileSync(join(ROOT, "SKILL.md"), "utf8");
const LIMITS = readFileSync(join(ROOT, "references", "limits.md"), "utf8");

// The app's request carries the computed limits; limits.md states them for use
// without that data (Codex, ChatGPT). It must keep the code's numbers.
test("the strength limits reference carries the code's numbers", () => {
  const { workingCapRatio: cap, sessionBudgetRatio: budget, maxHardSessions } = STRENGTH_LIMITS;
  const { overreaching, recovery, race, postRace } = STRENGTH_PHASE_LIMITS;
  const rest = ASSESSMENT_LIMITS.restBetweenTestsMinutes;
  for (const expected of [
    `| ${percent(cap.pullUps)}% of best | ${percent(cap.pushUps)}% of best | ${percent(cap.plankSeconds)}% of best |`,
    `| ${budget.pullUps.toFixed(1)}x best | ${budget.pushUps.toFixed(1)}x best | ${budget.plankSeconds.toFixed(1)}x best |`,
    `at least ${percent(STRENGTH_LIMITS.usefulFloorRatio)}% of the best`,
    `${STRENGTH_LIMITS.normalWeekGoalSets}-${STRENGTH_LIMITS.goalSets.max} sets`,
    `at least ${STRENGTH_LIMITS.minSessions.normalWeek} strength sessions`,
    `in at least ${STRENGTH_LIMITS.minSessionsPerGoalExercise} sessions`,
    `At most ${maxHardSessions.withRunning} hard sessions beside running, ${maxHardSessions.strengthOnly} without`,
    `more than ${STRENGTH_LIMITS.maxConsecutiveHardDays} consecutive days`,
    `After ${STRENGTH_LIMITS.missedSessionsLowerMinimum} or more missed sessions in 14 days`,
    `due ${ASSESSMENT_LIMITS.dueAfterDays} days after the last one, or ${ASSESSMENT_LIMITS.blockedDueAfterDays} days when progress is stuck, and never sooner than ${ASSESSMENT_LIMITS.spacingDays} days`,
    `${rest.min}-${rest.max} minutes between exercises`,
    `last ${SEASON_LIMITS.phaseUntilDays.taper} days before a race or in the ${ASSESSMENT_LIMITS.postRaceNoTestDays} days after it`,
    `${EFFORT_LIMITS.abovePlanLogs} of the last ${EFFORT_LIMITS.window} sessions`,
    `within ${EFFORT_LIMITS.coSignalDays} days`,
    `${overreaching.responseDays.min}-${overreaching.responseDays.max} days: hold or one step back`,
    `at most ${percent(overreaching.hardSetRatio)}% of the usual hard sets`,
    `At most ${percent(recovery.hardSetRatio)}% of the usual hard sets, ${recovery.maxHardSessions} hard session, ${STRENGTH_LIMITS.goalSets.min}-${recovery.maxGoalSets} sets`,
    `only on the last ${recovery.testDays} days`,
    `Last ${race.lightWithinDays} days before a race`,
    `nothing hard in the last ${race.noHardWithinDays} days`,
    `Days 1-${postRace.noHardThroughDay} after a race`,
    `Days ${postRace.noHardThroughDay + 1}-${postRace.atMostHardThroughDay} after a race`
  ]) {
    assert.ok(LIMITS.includes(expected), `limits.md should say: ${expected}`);
  }
});

// A capable model plans worse when every computed limit is repeated as prose:
// the skill holds judgement, the request holds the limits.
test("the strength skill stays short and leaves the computed limits to the request", () => {
  assert.ok(SKILL.length < 9_000, `SKILL.md is ${SKILL.length} characters`);
  assert.match(SKILL, /`outputRules` with `strengthGuardrails`/);
  assert.match(SKILL, /Notes and flags never waive a limit/);
  for (const computed of ["maxSetsOnTopTarget", "allowedTopTarget", "sessionBudget", "hardSetCap", "42 days"]) {
    assert.ok(!SKILL.includes(computed), `SKILL.md repeats a computed limit: ${computed}`);
  }
});

// season-direction.ts sends these; the skill says how to use them.
test("the strength skill explains every focus of the half-year outline and never makes it a debt", () => {
  const section = SKILL.split("\n## ").find((text) => text.startsWith("The half-year outline"));
  assert.ok(section, "SKILL.md explains the outline");
  const focus: Record<StrengthFocus, true> = { strength: true, volume: true, density: true, long_sets: true, hold: true };
  for (const name of ["outputRules.seasonOutline", "focus", "wholeWeek", "doneAndToday", ...Object.keys(focus)]) assert.ok(section.includes(`\`${name}\``), name);
  assert.match(section, /missed reps stay behind/);
  assert.match(SKILL, /the two days before a timed 5K/);
});

// Code review M1: the numbers in the code-written prompt text come from the
// constants the rules enforce, so a changed limit changes its text too.
test("the strength prompt states the numbers of the constants it enforces", () => {
  const context = buildCoachContext({
    model: "test-model", baseline: { pullUps: 8, pushUps: 40, plankSeconds: 90 }, goals: { pullUps: 20, pushUps: 100, plankSeconds: 300 },
    profileNotes: "", weekStart: "2026-11-16T00:00:00Z", weeklySessions: 3, trainingDays: [], trainingDayOffsets: [], equipment: ["pullUpBar"],
    targetDate: "2027-11-01T00:00:00Z", plannedSessions: [], trainingLogs: []
  }, new Date("2026-11-16T01:30:00Z"));
  const guardrails = strengthGuardrailsForPrompt(context) as Record<string, string>;
  const { overreaching, recovery, race } = STRENGTH_PHASE_LIMITS;
  const expectations: Array<[text: string, expected: string[]]> = [
    [guardrails.assessmentRule, [
      `${ASSESSMENT_LIMITS.dueAfterDays} days`, `${ASSESSMENT_LIMITS.blockedDueAfterDays} days`, `last ${SEASON_LIMITS.phaseUntilDays.taper} days before the race`,
      `${race.lightWithinDays}-day strength taper`, `post-race days 1-${ASSESSMENT_LIMITS.postRaceNoTestDays}`, `last ${recovery.testDays} days`,
      `at least ${ASSESSMENT_LIMITS.spacingDays} days apart`
    ]],
    [guardrails.sessionBudgetRule, [`${STRENGTH_LIMITS.sessionBudgetRatio.pullUps.toFixed(1)}x`, `${STRENGTH_LIMITS.sessionBudgetRatio.pushUps.toFixed(1)}x`]],
    [guardrails.sessionCountRule, [`${STRENGTH_LIMITS.minSessions.normalWeek} in a normal week whatever the running week`]],
    [guardrails.hardSessionRule, [`more than ${STRENGTH_LIMITS.maxConsecutiveHardDays} consecutive days`]],
    [overreachingNote(), [`next ${overreaching.responseDays.min}-${overreaching.responseDays.max} days`, `${percent(1 - overreaching.hardSetRatio)}-${percent(overreaching.hardSetCutUpTo)}%`]],
    [recoveryRule(), [`${percent(1 - recovery.hardSetRatio)}-${percent(recovery.hardSetCutUpTo)}%`, `about ${percent(recovery.hardSetRatio)}%`, `last ${recovery.testDays} days`]]
  ];
  for (const [text, expected] of expectations) {
    for (const part of expected) assert.ok(text.includes(part), `${part} in: ${text}`);
  }
});

/** The overreaching rule as the prompt states it (a hand-built overreaching context). */
function overreachingNote(): string {
  const context = buildCoachContext({
    model: "test-model", baseline: { pullUps: 8, pushUps: 40, plankSeconds: 90 }, goals: { pullUps: 20, pushUps: 100, plankSeconds: 300 },
    profileNotes: "", weekStart: "2026-11-16T00:00:00Z", weeklySessions: 3, trainingDays: [], trainingDayOffsets: [], equipment: ["pullUpBar"],
    targetDate: "2027-11-01T00:00:00Z", plannedSessions: [], trainingLogs: []
  }, new Date("2026-11-16T01:30:00Z"));
  const overreaching = {
    ...context,
    readiness: { ...context.readiness, state: "overreaching" as const },
    periodization: { ...context.periodization!, lastLoadingWeekHardSets: 10 }
  };
  return `${(strengthGuardrailsForPrompt(overreaching) as { overreaching: { rule: string } }).overreaching.rule} ${strengthProgressionPlan(overreaching).pushUps.note}`;
}

/** The recovery-week rule as the prompt states it. */
function recoveryRule(): string {
  const phase = strengthPhaseForPrompt({
    recoveryWeeks: [{ reason: "3:1", dayOffsets: [1, 2, 3, 4, 5, 6], leads: true, startsOn: null, hardSetsDone: 0, hardSetCap: 6, referenceHardSets: 10, maxHardSessions: 1, maxGoalSets: 3, testDayOffsets: [5, 6] }],
    raceTaper: null,
    postRace: null
  }) as { recoveryWeekRule: string };
  return phase.recoveryWeekRule;
}

// Task 8: the planner cannot prescribe heavy leg strength or plyometrics yet
// (Part 2), so the coach read no longer promises them.
test("the coach read reference points make no heavy-strength or plyometrics claim", () => {
  const race = { name: "Ridge Ultra", raceDate: "2026-12-19T00:00:00Z", distanceKm: 54 };
  for (const weekStart of ["2026-11-16T00:00:00Z", "2027-03-01T00:00:00Z", "2026-12-10T00:00:00Z"]) {
    for (const point of coachReferencePointsFor(computeSeason(race, weekStart))) {
      assert.ok(!/1RM|plyometric|ultra build/i.test(point), `${weekStart}: ${point}`);
    }
  }
});
