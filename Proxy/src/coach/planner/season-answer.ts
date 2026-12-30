import { GOAL_METRICS, type GoalMetric } from "./goal-metrics";
import { decidedBlocks, drawSeason, outlineLimits, OUTLINE_VERSION, type SeasonBlockAnswer, type SeasonExpectation, type SeasonOutline } from "./season-outline";
import { seasonFrame } from "./season-frame";
import { keptTopics, seasonBasis, type SeasonReason } from "./season-review";
import { seasonHistory, seasonStart } from "./season-start";
import { timeGoalOf } from "./speed-goal";
import { dayOfMidnight, mondayOf } from "./training-weeks";
import type { CoachContext, CoachRequest } from "./types";

/** The season coach's answer (references/season-outline.schema.json) and how it becomes the outline. */
export type SeasonAnswer = {
  summary: string;
  whatChanged: string;
  blocks: SeasonBlockAnswer[];
  expectations: SeasonOutline["expectations"];
  later: string;
  assumptions: string[];
};

export const SEASON_TEXT_LIMITS = {
  words: { summary: 60, whatChanged: 45, later: 30, purpose: 20, readyWhen: 20, note: 25 },
  /** A text this much longer than asked goes back; a few words more do not. */
  tolerance: 1.25,
  assumptions: 3,
  weeksKept: 12
} as const;

/** An expected result outside these shares of the current one is no forecast. */
const POSSIBLE = { race: { least: 0.8, most: 1.1 }, strength: { least: 0.8, most: 2, plus: 3 } } as const;

/** `wrong`: the outline cannot be drawn from it. `untidy`: it can, but the texts need work. */
export type SeasonProblems = { wrong: string[]; untidy: string[] };

export function seasonProblems(answer: SeasonAnswer | null | undefined, blockCount: number, raceKm: number): SeasonProblems {
  if (!answer || !Array.isArray(answer.blocks)) return { wrong: ["The answer must be one JSON object with blocks."], untidy: [] };
  const wrong: string[] = [];
  const untidy: string[] = [];
  const numbers = answer.blocks.map((block) => block?.block);
  if (numbers.length !== blockCount || numbers.some((number, index) => number !== index + 1)) {
    wrong.push(`blocks must hold block 1 to ${blockCount} once each, in order; it holds ${numbers.join(", ") || "none"}.`);
  }
  const text = (name: string, value: unknown, words: number, mayBeEmpty = false) => {
    const written = typeof value === "string" ? value.trim() : "";
    const count = written ? written.split(/\s+/).length : 0;
    if (count === 0 && !mayBeEmpty) untidy.push(`${name} is empty.`);
    if (count > words * SEASON_TEXT_LIMITS.tolerance) untidy.push(`${name} has ${count} words: write at most ${words}.`);
    if (namesAmount(written, raceKm)) untidy.push(`${name} names a weekly amount. The app shows the amounts; leave them out of the text.`);
  };
  const { words } = SEASON_TEXT_LIMITS;
  text("summary", answer.summary, words.summary);
  text("whatChanged", answer.whatChanged, words.whatChanged, true);
  for (const block of answer.blocks) {
    const amounts = {
      biggestWeekKm: block?.running?.biggestWeekKm, longestRunKm: block?.running?.longestRunKm, "pullUps.weeklyReps": block?.pullUps?.weeklyReps,
      "pushUps.weeklyReps": block?.pushUps?.weeklyReps, "plank.weeklySeconds": block?.plank?.weeklySeconds
    };
    for (const [name, value] of Object.entries(amounts)) {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) wrong.push(`Block ${block?.block}: ${name} must be a number.`);
    }
    text(`Block ${block?.block}, running purpose`, block?.running?.purpose, words.purpose);
    text(`Block ${block?.block}, strengthPurpose`, block?.strengthPurpose, words.purpose);
    text(`Block ${block?.block}, readyWhen`, block?.readyWhen, words.readyWhen);
  }
  text("later", answer.later, words.later);
  for (const [name, expected] of Object.entries(answer.expectations ?? {})) text(`expectations.${name}.note`, expected?.note, words.note);
  return { wrong, untidy };
}

/** Draws the outline from an answer without `wrong` problems. */
export function writeSeason(input: {
  request: CoachRequest;
  context: CoachContext;
  answer: SeasonAnswer;
  previous: SeasonOutline | null;
  reasons: SeasonReason[];
}): { outline: SeasonOutline; notes: string[] } {
  const { request, context, answer, previous } = input;
  const today = dayOfMidnight(request.weekStart, request.timeZone);
  const frame = seasonFrame(request, context);
  if (!frame || today === null) throw new Error("The season outline needs a running goal and a plan start.");
  const history = seasonHistory(request, context);
  const { weeks, blocks, notes } = drawSeason({
    frame,
    history,
    start: seasonStart(request, context, history),
    limits: outlineLimits(request, context),
    answers: answer.blocks,
    ...(previous ? { kept: { outline: previous, topics: keptTopics(input.reasons) } } : {})
  });
  const raceKm = request.running?.raceGoal.distanceKm ?? 0;
  const tidy = (text: string | undefined) => withoutAmounts(text ?? "", raceKm);
  const [first, ...rest] = blocks;
  const before = previous?.blocks.find((block) => block.to === first.to);
  return {
    notes,
    outline: {
      version: OUTLINE_VERSION,
      writtenOn: today,
      reviewedOn: mondayOf(today),
      basis: seasonBasis(request, context),
      summary: tidy(answer.summary),
      whatChanged: previous ? tidy(answer.whatChanged) : "",
      later: tidy(answer.later),
      assumptions: (answer.assumptions ?? []).map((line) => line.trim()).filter(Boolean).slice(0, SEASON_TEXT_LIMITS.assumptions),
      expectations: possibleResults(answer.expectations, request, context),
      weeks: [...(previous?.weeks ?? []).filter((week) => week.monday < weeks[0].monday).slice(-SEASON_TEXT_LIMITS.weeksKept), ...weeks],
      // A block that is under way keeps the week it started in.
      blocks: [{ ...first, from: before && before.from < first.from ? before.from : first.from }, ...rest].map((block) => ({
        ...block,
        choice: block.choice && {
          ...block.choice,
          runningPurpose: tidy(block.choice.runningPurpose), strengthPurpose: tidy(block.choice.strengthPurpose), readyWhen: tidy(block.choice.readyWhen)
        }
      }))
    }
  };
}

/** How many blocks the season coach decides about today; 0 without a calendar to plan on. */
export function blocksToDecide(request: CoachRequest, context: CoachContext): number {
  const frame = seasonFrame(request, context);
  return frame ? decidedBlocks(frame).length : 0;
}

/** Whole ranges that could happen from here. The goal is no forecast, and an estimated time is no start. */
function possibleResults(answer: SeasonAnswer["expectations"] | undefined, request: CoachRequest, context: CoachContext): SeasonOutline["expectations"] {
  const race = request.running?.raceGoal;
  const measured = race !== undefined && timeGoalOf(race, request.weekStart)?.currentIsMeasured === true;
  const current = race?.currentSeconds ?? 0;
  const result = (expected: SeasonExpectation | undefined, least: number, most: number, open: string): SeasonExpectation => {
    const { low, high, note } = expected ?? { low: null, high: null, note: "" };
    if (low === null && high === null) return { low, high, note: note?.trim() || open };
    return low !== null && high !== null && low <= high && low >= least && high <= most ? { low: Math.round(low), high: Math.round(high), note: note?.trim() ?? "" } : { low: null, high: null, note: open };
  };
  const strength = (metric: GoalMetric) => {
    const best = context.history.bestRecentTests[metric] ?? request.baseline[metric];
    const { least, most, plus } = POSSIBLE.strength;
    return result(answer?.[metric], least * best, Math.max(most * best, best + plus), "Your next test will tell.");
  };
  const distance = race && race.distanceKm !== 5 ? `${race.distanceKm} km` : "5K";
  return {
    raceSeconds: result(answer?.raceSeconds, measured ? POSSIBLE.race.least * current : Number.POSITIVE_INFINITY, POSSIBLE.race.most * current, `Your next timed ${distance === "5K" ? "5K" : "run"} will tell.`),
    ...(Object.fromEntries(GOAL_METRICS.map((metric) => [metric, strength(metric)])) as Record<GoalMetric, SeasonExpectation>)
  };
}

const KM = /(\d+(?:[.,]\d+)?)\s*(?:(?:-|–|to|or)\s*\d+(?:[.,]\d+)?\s*)?(?:km|kilomet(?:er|re)s?)\b/gi;
const REPS_A_WEEK = /\d+\s*(?:(?:-|–|to|or)\s*\d+\s*)?(?:strict\s+|full\s+)?(?:reps?|repetitions?|pull-?ups?|push-?ups?|seconds?|s)\b[^.!?]{0,20}?\b(?:a|per|each|every)\s+week\b/i;

/** "26 km", "180 push-ups a week". The race's own distance is a name, not an amount. */
function namesAmount(text: string, raceKm: number): boolean {
  return REPS_A_WEEK.test(text) || [...text.matchAll(KM)].some((match) => Number(match[1].replace(",", ".")) !== raceKm);
}

/** A limit can still change an amount after the coach wrote about it, so a sentence that names one is left out. */
function withoutAmounts(text: string, raceKm: number): string {
  return text.trim().split(/(?<=[.!?])\s+/).filter((sentence) => !namesAmount(sentence, raceKm)).join(" ");
}
