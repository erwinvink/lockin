import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ASSESSMENT_LIMITS } from "./assessment";
import { RECOVERY_CYCLE } from "./periodization";
import { RUNNING_LIMITS } from "./running-limits";
import { TAPER_LIMITS } from "./running-phase-limits";
import { SEASON_LIMITS } from "./season";
import { SEASON_TEXT_LIMITS, type SeasonAnswer } from "./season-answer";
import { SEASON_WEEKS } from "./season-frame";
import { seasonAnswer, seasonContext, seasonRequest } from "./season-outline.fixtures";
import { OUTLINE_LIMITS, SEASON_TOPICS, type SeasonLead, type StrengthFocus } from "./season-outline";
import { seasonRequestPayload } from "./season-request";
import { START_LIMITS } from "./season-start";
import { STRENGTH_LIMITS } from "./strength-limits";

// The season skill, from where the proxy loads it (server.ts), and its limits
// reference for use without the app's data (Codex, ChatGPT).
const ROOT = join(process.cwd(), "src", "coach", "skills", "season-coach-planner");
const read = (...path: string[]) => readFileSync(join(ROOT, ...path), "utf8");
const SKILL = read("SKILL.md");
const LIMITS = read("references", "limits.md");
const SCHEMA = JSON.parse(read("references", "season-outline.schema.json"));
const pct = (ratio: number) => `${Math.round(ratio * 100)}%`;

test("the season limits reference carries the code's numbers", () => {
  const { step, halfWidth, strengthShare } = OUTLINE_LIMITS;
  const { running, loadingWeeksBeforeRecovery } = RECOVERY_CYCLE;
  const { sessionBudgetRatio } = STRENGTH_LIMITS;
  const { postRace } = SEASON_LIMITS;
  assert.equal(loadingWeeksBeforeRecovery, 3);
  assert.equal(ASSESSMENT_LIMITS.dueAfterDays, 6 * 7);
  assert.deepEqual(START_LIMITS.afterQuietWeeks.map(({ weeks, share }) => [weeks, pct(share)]), [[4, "40%"], [2, "70%"]]);
  for (const expected of [
    `Show ${SEASON_WEEKS} of them`,
    "one after every three loading weeks",
    `one easy day per ${postRace.kmPerDay} km raced, at least ${postRace.minDays} and at most ${postRace.maxDays}`,
    `two sessions of ${STRENGTH_LIMITS.normalWeekGoalSets} sets at ${pct(STRENGTH_LIMITS.usefulFloorRatio)} of the best set`,
    `start at ${pct(START_LIMITS.afterQuietWeeks[1].share)} of the old level; after four or more at ${pct(START_LIMITS.afterQuietWeeks[0].share)}`,
    `| Biggest week, km | ${pct(step.weekKm.share)}, or ${step.weekKm.fixed} km if that is more | the longest run plus ${pct(OUTLINE_LIMITS.otherRunShare)} of it`,
    `| Longest run | ${pct(step.longestRunKm.share)}, or ${step.longestRunKm.fixed} km if that is more | half of`,
    `${pct(step.pullUps.share)}, or ${step.pullUps.fixed} pull-ups and ${step.pushUps.fixed} push-ups if that is more | ${START_LIMITS.mostStrengthSessions} sessions of ${sessionBudgetRatio.pullUps}x the best set for pull-ups, ${sessionBudgetRatio.pushUps}x for push-ups`,
    `| ${pct(step.plankSeconds.share)}, or ${step.plankSeconds.fixed} s if that is more | ${START_LIMITS.mostStrengthSessions} sessions of ${sessionBudgetRatio.plankSeconds}x`,
    `more than ${pct(RUNNING_LIMITS.weeklyJumpRatio)} (or ${RUNNING_LIMITS.weeklyMinimumStepKm} km) above the larger`,
    `60-${pct(running.weeklyKmTargetRatio.high)} of the average of the last four weeks, the long run at most ${pct(running.longRunRatio)}, about ${pct(strengthShare.easier)} of the strength work`,
    `it holds ${running.testWeekKm.low}-${running.testWeekKm.high} km`,
    `${pct(TAPER_LIMITS.weeklyRatio.taper_3w)}, then ${pct(TAPER_LIMITS.weeklyRatio.taper_2w)} of the usual distance`,
    `After it ${pct(TAPER_LIMITS.weeklyRatio.post_race_1w)}, then ${pct(TAPER_LIMITS.weeklyRatio.post_race_2w)}`,
    `about ${pct(halfWidth[0].share)} either side in the first three weeks, ${pct(halfWidth[1].share)} to week ${halfWidth[1].untilWeek}, ${pct(halfWidth[2].share)} to week ${halfWidth[2].untilWeek}, ${pct(halfWidth[3].share)} after that`
  ]) {
    assert.ok(LIMITS.includes(expected), `limits.md should say: ${expected}`);
  }
});

test("the season skill stays short, holds judgement and names what the request really has", () => {
  assert.ok(SKILL.length < 8_000, `SKILL.md is ${SKILL.length} characters`);
  const request = seasonRequest();
  const payload = JSON.stringify(seasonRequestPayload({
    request, context: seasonContext(request), previous: null, reasons: [{ kind: "first", text: "First.", opens: SEASON_TOPICS }], repair: { messages: ["x"], previousAnswer: seasonAnswer() }
  }));
  for (const key of ["why", "calendar", "limits", "start", "history", "athlete", "runningFocus", "repairRequest", "previousAnswer"]) {
    assert.ok(SKILL.includes(`\`${key}\``) || SKILL.includes(`${key}.blocks`), `SKILL.md explains ${key}`);
    assert.ok(payload.includes(`"${key}":`), `the request has ${key}`);
  }
  assert.match(SKILL, /`previousOutline`/);
  assert.match(SKILL, /`stays`/);
  for (const computed of ["firstBlockAtMost", "mayRise", "20%", "27", "17:30"]) assert.ok(!SKILL.includes(computed), `SKILL.md repeats ${computed}`);
});

test("the skill asks for the text lengths the server accepts", () => {
  const { words, assumptions } = SEASON_TEXT_LIMITS;
  assert.equal(assumptions, 3);
  assert.match(SKILL, new RegExp(`\`summary\`: .*At most ${words.summary} words`));
  assert.match(SKILL, new RegExp(`at most ${words.purpose} words: what this block does`));
  assert.match(SKILL, new RegExp(`\`later\`: in at most ${words.later} words`));
  assert.match(SKILL, new RegExp(`\`note\`: at most ${words.note} words`));
});

test("the schema is strict and has the fields of the answer", () => {
  const keys = (value: object) => Object.keys(value);
  const answer: SeasonAnswer = seasonAnswer();
  assert.deepEqual(SCHEMA.required, keys(SCHEMA.properties));
  assert.deepEqual([...SCHEMA.required].sort(), keys(answer).sort());
  const block = SCHEMA.properties.blocks.items;
  assert.deepEqual([...block.required].sort(), keys(answer.blocks[0]).sort());
  for (const part of ["running", "pullUps", "pushUps", "plank"] as const) {
    assert.deepEqual([...block.properties[part].required].sort(), keys(answer.blocks[0][part]).sort());
  }
  assert.deepEqual([...SCHEMA.properties.expectations.required].sort(), keys(answer.expectations).sort());
  const leads: Record<SeasonLead, true> = { running_distance: true, running_speed: true, pull_ups: true, push_ups: true };
  const focus: Record<StrengthFocus, true> = { strength: true, volume: true, density: true, long_sets: true, hold: true };
  assert.deepEqual(block.properties.leads.enum, keys(leads));
  assert.deepEqual(block.properties.pullUps.properties.focus.enum, keys(focus));
  for (const word of keys(focus)) assert.ok(SKILL.includes(`\`${word}\``), `SKILL.md explains ${word}`);

  const open = (schema: Record<string, unknown>, path = "root"): string[] => {
    if (Array.isArray(schema.enum) && schema.type !== "string") return [`${path}: an enum without a type`];
    if (schema.type === "array") return open(schema.items as Record<string, unknown>, `${path}[]`);
    if (schema.type !== "object") return [];
    const properties = schema.properties as Record<string, Record<string, unknown>>;
    const loose = schema.additionalProperties !== false || JSON.stringify(schema.required) !== JSON.stringify(keys(properties)) ? [path] : [];
    return [...loose, ...Object.entries(properties).flatMap(([key, value]) => open(value, `${path}.${key}`))];
  };
  assert.deepEqual(open(SCHEMA), [], "structured output needs closed objects with every field required");
});

test("the season skill holds no personal data and routes away from weeks and workouts", () => {
  const all = [SKILL, LIMITS, read("references", "by-goal.md"), read("agents", "openai.yaml")].join("\n");
  assert.doesNotMatch(all, /erwin|lockin/i);
  assert.match(SKILL, /Do not use for one week or one workout/);
  assert.match(read("agents", "openai.yaml"), /\$season-coach-planner/);
});
