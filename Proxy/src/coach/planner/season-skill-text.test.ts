import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ASSESSMENT_LIMITS } from "./assessment";
import { RESEARCH_JOB_LIMITS } from "../season-research-job";
import { RECOVERY_CYCLE } from "./periodization";
import { RUNNING_LIMITS } from "./running-limits";
import { TAPER_LIMITS } from "./running-phase-limits";
import { SEASON_LIMITS } from "./season";
import { SEASON_TEXT_LIMITS, type SeasonAnswer } from "./season-answer";
import { COMPLAINTS, DISTANCE_LIMITS, USUAL_WEEK_KM } from "./season-distance";
import { SEASON_WEEKS, type SeasonFocus } from "./season-frame";
import { HARD_RUN_EFFORTS, HARD_RUN_LIMITS, mostHardRuns } from "./season-hard-runs";
import { seasonAnswer, seasonContext, seasonRequest } from "./season-outline.fixtures";
import { OUTLINE_LIMITS, SEASON_TOPICS, type SeasonLead, type StrengthFocus } from "./season-outline";
import { seasonRequestPayload } from "./season-request";
import { RESEARCH_LIMITS } from "./season-research";
import { clock } from "./speed-goal";
import { START_LIMITS } from "./season-start";
import { STRENGTH_LIMITS } from "./strength-limits";

// The season skill, from where the proxy loads it (server.ts), and its limits
// reference for use without the app's data (Codex, ChatGPT).
const ROOT = join(process.cwd(), "src", "coach", "skills", "season-coach-planner");
const read = (...path: string[]) => readFileSync(join(ROOT, ...path), "utf8");
const SKILL = read("SKILL.md");
const LIMITS = read("references", "limits.md");
const RUNNING = read("references", "running.md");
const STRENGTH = read("references", "strength.md");
const RESEARCH = read("references", "research.md");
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
    "three building weeks and the easier week that closes them",
    `one easy day per ${postRace.kmPerDay} km raced, at least ${postRace.minDays} and at most ${postRace.maxDays}`,
    `two sessions of ${STRENGTH_LIMITS.normalWeekGoalSets} sets at ${pct(STRENGTH_LIMITS.usefulFloorRatio)} of the best set`,
    `start at ${pct(START_LIMITS.afterQuietWeeks[1].share)} of the old level; after four or more at ${pct(START_LIMITS.afterQuietWeeks[0].share)}`,
    `| Biggest week, km | ${pct(step.weekKm.share)}, or ${step.weekKm.fixed} km if that is more | the longest run plus ${pct(OUTLINE_LIMITS.otherRunShare)} of it`,
    `| Longest run | ${pct(step.longestRunKm.share)}, or ${step.longestRunKm.fixed} km if that is more | half of`,
    `| Runs a week | ${OUTLINE_LIMITS.moreRunsPerBlock} | ${OUTLINE_LIMITS.mostRunsPerWeek} |`,
    `take ${DISTANCE_LIMITS.generalWeekKm} km for that low end`,
    `${(0.5 ** DISTANCE_LIMITS.timePower).toFixed(2)} times as long`,
    `and about ${pct(strengthShare.taper)} of the strength work`,
    `within ${pct(HARD_RUN_LIMITS.weekShare)} of the week's distance`,
    `${pct(step.pullUps.share)}, or ${step.pullUps.fixed} pull-ups and ${step.pushUps.fixed} push-ups if that is more | ${START_LIMITS.mostStrengthSessions} sessions of ${sessionBudgetRatio.pullUps}x the best set for pull-ups, ${sessionBudgetRatio.pushUps}x for push-ups`,
    `| ${pct(step.plankSeconds.share)}, or ${step.plankSeconds.fixed} s if that is more | ${START_LIMITS.mostStrengthSessions} sessions of ${sessionBudgetRatio.plankSeconds}x`,
    `more than ${pct(RUNNING_LIMITS.weeklyJumpRatio)} (or ${RUNNING_LIMITS.weeklyMinimumStepKm} km) above the larger`,
    `60-${pct(running.weeklyKmTargetRatio.high)} of the average of the last four weeks, the long run at most ${pct(running.longRunRatio)}, one hard run with about half the repetitions, about ${pct(strengthShare.easier)} of the strength work`,
    `it holds ${running.testWeekKm.low}-${running.testWeekKm.high} km`,
    `${pct(TAPER_LIMITS.weeklyRatio.taper_3w)}, then ${pct(TAPER_LIMITS.weeklyRatio.taper_2w)} of the usual distance`,
    `After the race ${pct(TAPER_LIMITS.weeklyRatio.post_race_1w)}, then ${pct(TAPER_LIMITS.weeklyRatio.post_race_2w)}`,
    `about ${pct(halfWidth[0].share)} either side in the first three weeks, ${pct(halfWidth[1].share)} to week ${halfWidth[1].untilWeek}, ${pct(halfWidth[2].share)} to week ${halfWidth[2].untilWeek}, ${pct(halfWidth[3].share)} after that`
  ]) {
    assert.ok(LIMITS.includes(expected), `limits.md should say: ${expected}`);
  }
  assert.match(LIMITS, /one a week with two to four runs, two with five, none with a single run/);
  assert.match(LIMITS, /\*\*Easier week:\*\* .*It has no more runs than fit in its distance, none of them under 3 km\./);
  assert.equal(RUNNING_LIMITS.easyRunMinimumKm, 3);
  assert.deepEqual([1, 2, 3, 4, 5].map(mostHardRuns), [0, 1, 1, 1, 2]);
  assert.match(LIMITS, /halfway to the low end/);
  assert.ok(LIMITS.includes(`keeps at least that, and at least ${pct(DISTANCE_LIMITS.keptShare)} of what they run now`));
  assert.match(RUNNING, /Inside or above it, distance grows slowly/);
  assert.deepEqual([DISTANCE_LIMITS.leastShareOfGap, HARD_RUN_LIMITS.easierShare], [0.5, 0.5]);
});

test("the running reference has the code's usual weeks, every effort and every focus", () => {
  const cells = (values: string[]) => `| ${values.join(" | ")} |`;
  assert.ok(RUNNING.includes(cells(["5 km", ...USUAL_WEEK_KM.map((row) => clock(row.fiveKSeconds))])));
  assert.ok(RUNNING.includes(cells(["km a week", ...USUAL_WEEK_KM.map((row) => `${row.low}-${row.high}`)])));
  for (const effort of HARD_RUN_EFFORTS) assert.match(RUNNING, new RegExp(`\`${effort}\`: `), `running.md says what ${effort} is`);
  const focus: Record<Exclude<SeasonFocus, "test" | "taper" | "transition">, true> = { aerobic_base: true, general_preparation: true, threshold: true, base: true, speed: true, build: true, peak: true };
  for (const name of Object.keys(focus)) assert.ok(RUNNING.includes(`\`${name}\``), `running.md says which hard run goes with ${name}`);
});

test("every example cycle of hard runs grows and fits the week it is meant for", () => {
  const rows = [...RUNNING.matchAll(/^\| (\d+)-(\d+) km \| (.+) \|$/gm)];
  assert.equal(rows.length, 5);
  const before = new Map<number, number>();
  for (const [, low, high, cycles] of rows) {
    const weekKm = (Number(low) + Number(high)) / 2;
    cycles.split(" | ").forEach((cell, kind) => {
      const [, first, second, third, length, unit] = cell.match(/^(\d+), (\d+), (\d+) × (\d+) (m|s)$/)!;
      const km = (repeats: string) => (Number(repeats) * (unit === "m" ? Number(length) : (Number(length) / HARD_RUN_LIMITS.ordinaryPaceSecPerKm) * 1000)) / 1000;
      assert.ok(Number(first) <= Number(second) && Number(second) <= Number(third) && Number(first) < Number(third), cell);
      assert.ok(km(third) <= HARD_RUN_LIMITS.weekShare * weekKm, `${cell} is too much for ${weekKm} km`);
      assert.ok(km(third) > (before.get(kind) ?? 0), `${cell} is more than in the smaller week`);
      before.set(kind, km(third));
    });
  }
});

test("running.md says exactly which dose counts, and a complaint takes off no more than a block may fall", () => {
  assert.match(RUNNING, /within 2 km of a boundary the smaller dose/);
  assert.match(RUNNING, /stays the smaller one, with the dose of a smaller week: `fast`/);
  assert.match(RUNNING, /take off a quarter or more\./);
  assert.ok(0.25 <= 1 - OUTLINE_LIMITS.leastShare);
});

test("an example cycle takes no more minutes than the page allows, for someone who usually runs that far", () => {
  const [, threshold, fiveK] = RUNNING.match(/`threshold` stays within about (\d+) minutes in one session, `five_k` within about (\d+)/)!.map(Number);
  for (const [, low, high, cycles] of RUNNING.matchAll(/^\| (\d+)-(\d+) km \| (.+) \|$/gm)) {
    const runner = USUAL_WEEK_KM.find((row) => row.low + row.high <= Number(low) + Number(high)) ?? USUAL_WEEK_KM.at(-1)!;
    const minutes = (cell: string, slower: number) => {
      const [, most, meters] = cell.match(/(\d+) × (\d+) m$/)!.map(Number);
      return (most * meters * (runner.fiveKSeconds / 5 + slower)) / 1000 / 60;
    };
    const [, , atThreshold, at5K] = cycles.split(" | ");
    // About 20 seconds per km slower than a 5K can be held for an hour.
    assert.ok(minutes(atThreshold, 20) <= 1.1 * threshold, `${atThreshold} takes ${minutes(atThreshold, 20)} minutes`);
    assert.ok(minutes(at5K, 0) <= 1.1 * fiveK, `${at5K} takes ${minutes(at5K, 0)} minutes`);
  }
});

test("the season skill stays short, holds judgement and names what the request really has", () => {
  assert.ok(SKILL.length < 8_000, `SKILL.md is ${SKILL.length} characters`);
  const request = seasonRequest();
  const payload = JSON.stringify(seasonRequestPayload({
    request, context: seasonContext(request), previous: null, reasons: [{ kind: "first", text: "First.", opens: SEASON_TOPICS }],
    research: { about: "", foundOn: "2026-12-30", findings: [{ id: 1, text: "Runners run.", sources: [{ title: "Runs", url: "https://example.org" }] }] },
    repair: { messages: ["x"], previousAnswer: seasonAnswer() }
  }));
  for (const key of ["why", "calendar", "leastWeekKm", "hardRunWeeks", "runningFocus", "usualWeekKm", "research", "start", "history", "runs", "athlete", "limits", "repairRequest", "previousAnswer"]) {
    assert.ok(SKILL.includes(`\`${key}\``), `SKILL.md explains ${key}`);
    assert.ok(payload.includes(`"${key}":`), `the request has ${key}`);
  }
  for (const key of ["previousOutline", "stays", "heldBackBy", "evidence", "readyWhen", "leads"]) assert.ok(SKILL.includes(`\`${key}\``), `SKILL.md explains ${key}`);
  for (const computed of ["firstBlockAtMost", "mostAboveBlockBefore", "20%", "27", "17:30"]) assert.ok(!SKILL.includes(computed), `SKILL.md repeats ${computed}`);
});

test("the season skill asks what the goal takes before it plans, and for a line that climbs in distance and in hard running", () => {
  assert.match(SKILL, /What do these goals take\? Where is this athlete now\?/);
  assert.match(SKILL, /`leastWeekKm` is the floor, not the target/);
  assert.match(SKILL, /a step in every block, also when strength leads/);
  assert.match(SKILL, /Each of the `hardRunWeeks` gets a hard run/);
  assert.match(SKILL, /One kind per cycle/);
  assert.match(SKILL, /Look the goals up yourself with `references\/research\.md` before you plan/);
  assert.match(SKILL, /standing still only because that felt safe/);
  for (const page of ["running.md", "strength.md", "research.md", "limits.md"]) assert.ok(SKILL.includes(`\`references/${page}\``), `SKILL.md names ${page}`);
});

test("the research instructions ask for what the server can read, inside what one search may use", () => {
  assert.ok(RESEARCH.includes(`6 to ${RESEARCH_LIMITS.findings} findings`));
  assert.ok(6 >= RESEARCH_JOB_LIMITS.leastFindings);
  assert.match(RESEARCH, /one line that starts with "- ".* ends with the link to its page/);
  assert.match(RESEARCH, /never with a name or a note about the athlete/);
});

test("the skill asks for the text lengths the server accepts", () => {
  const { words, assumptions } = SEASON_TEXT_LIMITS;
  assert.equal(assumptions, 3);
  assert.match(SKILL, new RegExp(`\`summary\`: .*At most ${words.summary} words`));
  assert.match(SKILL, new RegExp(`at most ${words.purpose} words: what this block does`));
  assert.equal(words.readyWhen, words.purpose);
  assert.match(SKILL, /`readyWhen` is one sentence of that length/);
  assert.match(SKILL, new RegExp(`\`whatChanged\` says .*in at most ${words.whatChanged} words`));
  assert.match(SKILL, new RegExp(`\`later\`: in at most ${words.later} words`));
  assert.match(SKILL, new RegExp(`\`note\`: at most ${words.note} words`));
  assert.match(SKILL, new RegExp(`\`heldBackBy\`[^.]* in at most ${words.heldBackBy} words`));
  assert.match(SKILL, new RegExp(`\`text\` says in at most ${words.evidence} words`));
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
  const { heldBackBy } = SCHEMA.properties;
  assert.deepEqual([...heldBackBy.required].sort(), keys(answer.heldBackBy).sort());
  assert.deepEqual(heldBackBy.properties.complaint.enum, [...COMPLAINTS]);
  assert.match(SKILL, /Caution, a break that is over and their usual "weak" are no complaint: `none`, with no text\./);
  assert.match(SKILL, /It holds back the cycle it is in; then the line climbs on from there/);
  assert.match(SKILL, /Only a limit that their own note says will last, [^.]*: `lasting_limit`\./);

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
  const all = [SKILL, LIMITS, RUNNING, STRENGTH, RESEARCH, read("agents", "openai.yaml")].join("\n");
  assert.doesNotMatch(all, /erwin|lockin/i);
  assert.match(SKILL, /Do not use for one week or one workout/);
  assert.match(read("agents", "openai.yaml"), /\$season-coach-planner/);
});
