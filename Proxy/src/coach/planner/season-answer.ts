import { GOAL_METRICS, METRIC_PLURAL, type GoalMetric } from "./goal-metrics";
import { blocksHeldBackBy, heldBack, leastLineWith, mayHoldBack, type HeldBackBy } from "./season-distance";
import { hardRunWeeks, seasonFacts, type SeasonFacts, type SeasonInput } from "./season-facts";
import { drawSeason, OUTLINE_VERSION, roundDown, type SeasonBlockAnswer, type SeasonDrawing, type SeasonEvidence, type SeasonExpectation, type SeasonOutline } from "./season-outline";
import type { SeasonFocus } from "./season-frame";
import { hardRunsGrow, hardRunText, isReadableHardRun, mostHardRuns, type HardRun } from "./season-hard-runs";
import type { SeasonResearch } from "./season-research";
import { keptTopics, seasonBasis, writtenAfresh } from "./season-review";
import { timeGoalOf } from "./speed-goal";
import { mondayOf, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest } from "./types";

/** The season coach's answer (references/season-outline.schema.json) and how it becomes the outline. */
export type SeasonAnswer = {
  summary: string;
  whatChanged: string;
  /** The findings the outline leans on, by their id in the request. */
  evidence: Array<{ finding: number; text: string }>;
  blocks: SeasonBlockAnswer[];
  /** The complaint in the athlete's data that keeps the distance under the least line, and what it means for them. */
  heldBackBy: HeldBackBy;
  expectations: SeasonOutline["expectations"];
  later: string;
  assumptions: string[];
};

export const SEASON_TEXT_LIMITS = {
  words: { summary: 60, whatChanged: 45, later: 30, purpose: 20, readyWhen: 20, note: 25, evidence: 30, heldBackBy: 25 },
  /** A text this much longer than asked goes back; a few words more do not. */
  tolerance: 1.25,
  assumptions: 3,
  evidence: 4,
  weeksKept: 12
} as const;

/** An expected result outside these shares of the current one is no forecast. */
const POSSIBLE = { race: { least: 0.8, most: 1.1 }, strength: { least: 0.8, most: 2, plus: 3 } } as const;

/**
 * `wrong`: no outline can come from it, because it cannot be drawn or goes
 * nowhere. `weak`: it can, but something in it needs work.
 */
export type SeasonProblems = { wrong: string[]; weak: string[] };

export function seasonProblems(answer: SeasonAnswer | null | undefined, input: SeasonInput): SeasonProblems {
  if (!answer || !Array.isArray(answer.blocks)) return { wrong: ["The answer must be one JSON object with blocks."], weak: [] };
  const facts = seasonFacts(input.request, input.context);
  const blockCount = facts?.blocks.length ?? 0;
  const numbers = answer.blocks.map((block) => block?.block);
  const wrong = numbers.length === blockCount && numbers.every((number, index) => number === index + 1) ? []
    : [`blocks must hold block 1 to ${blockCount} once each, in order; it holds ${numbers.join(", ") || "none"}.`];
  for (const block of answer.blocks) {
    const amounts = {
      biggestWeekKm: block?.running?.biggestWeekKm, longestRunKm: block?.running?.longestRunKm, runsPerWeek: block?.running?.runsPerWeek,
      "pullUps.weeklyReps": block?.pullUps?.weeklyReps, "pushUps.weeklyReps": block?.pushUps?.weeklyReps, "plank.weeklySeconds": block?.plank?.weeklySeconds
    };
    for (const [name, value] of Object.entries(amounts)) {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) wrong.push(`Block ${block?.block}: ${name} must be a number.`);
    }
    if (!Array.isArray(block?.running?.hardRuns)) wrong.push(`Block ${block?.block}: hardRuns must be a list.`);
  }
  const weak = [...evidenceProblems(answer, input.research ?? null), ...textProblems(answer, input.request)];
  // A line can only be judged when every block is there and readable.
  if (!facts || wrong.length > 0) return { wrong, weak };
  const drawn = drawAnswer(answer, input, facts);
  const resting = { wrong: [], weak: drawn.cycles.slice(0, drawn.resting).flatMap(unreadableHardRuns) };
  const found = [resting, ...hardRunProblems(drawn.cycles.slice(drawn.resting), facts), strengthProblems(input, facts, drawn)];
  return {
    wrong: found.flatMap((problems) => problems.wrong),
    weak: [...distanceProblems(answer, input, drawn), ...found.flatMap((problems) => problems.weak), ...weak]
  };
}

type LowBlock = { block: number; km: number; least: number; runs: number; longestRunKm: number; asked: number };
type DrawnAnswer = {
  drawing: SeasonDrawing;
  /** The blocks the coach decided about, in the order of the answer. */
  blocks: SeasonDrawing["blocks"];
  /** The blocks that stay under the least line by the coach's own choices. */
  low: LowBlock[];
  cycles: Cycle[];
  /** Why the distance may stay low, or the hard running may wait. */
  heldBackBy?: string;
  /** In how many of the blocks it may. */
  resting: number;
};

/**
 * The answer as it is stored. The checks look at this and not at the answer:
 * a limit can take away what an answer promises, and only what is drawn is
 * what the athlete gets.
 */
function drawAnswer(answer: SeasonAnswer, input: SeasonInput, facts: SeasonFacts): DrawnAnswer {
  const { previous, reasons, context } = input;
  const { frame, history, start, limits, workPace } = facts;
  const draw = (leastKm: SeasonFacts["leastWeekKm"]) => {
    const drawing = drawSeason({
      frame, history, start, limits, workPace, leastKm, answers: answer.blocks,
      ...(previous ? { kept: { outline: previous, topics: keptTopics(reasons) } } : {})
    });
    return { drawing, blocks: drawing.blocks.filter((block) => block.amounts !== null), cycles: cyclesOf(answer, input, facts, drawing) };
  };
  if (runningStays(input)) {
    const heldBackBy = previous?.heldBackBy;
    return { ...draw(heldBackBy ? [] : facts.leastWeekKm), low: [], heldBackBy, resting: heldBackBy ? answer.blocks.length : 0 };
  }
  const own = draw([]);
  const liftedTo = (leastKm: SeasonFacts["leastWeekKm"]) => {
    const lifted = draw(leastKm);
    const low = answer.blocks.flatMap(({ block, running }, index): LowBlock[] => {
      // What the rules themselves keep low is not the coach's doing.
      const least = Math.min(leastKm[index] ?? 0, lifted.blocks[index].amounts!.weekKm);
      const { weekKm: km, longestRunKm } = own.blocks[index].amounts!;
      const runs = own.drawing.weeks.find((week) => week.monday === own.blocks[index].from)?.runs ?? 0;
      return km < least ? [{ block, km, least, runs, longestRunKm, asked: running.biggestWeekKm }] : [];
    });
    return { ...lifted, low };
  };
  const healthy = liftedTo(facts.leastWeekKm);
  // A reason is kept when something leans on it, and then it is looked at again (season-review.ts).
  const leans = healthy.low.length > 0 || hardRunProblems(own.cycles, facts).some(({ wrong, weak }) => wrong.length + weak.length > 0);
  const heldBackBy = leans ? heldBack(answer.heldBackBy, context) : undefined;
  if (!heldBackBy) return { ...healthy, resting: 0 };
  const { complaint } = answer.heldBackBy;
  return { ...liftedTo(leastLineWith(complaint, facts.leastWeekKm, own.blocks[0].amounts!.weekKm)), heldBackBy, resting: Math.min(blocksHeldBackBy(complaint), answer.blocks.length) };
}

/** Nothing touched the running, so its weeks stay as they were drawn. */
const runningStays = ({ previous, reasons }: SeasonInput) => previous !== null && keptTopics(reasons).has("running");

/** The distance has to get somewhere, also after a complaint. This is the check that a coach cannot argue with. */
function distanceProblems(answer: SeasonAnswer, { context }: SeasonInput, { low, heldBackBy }: DrawnAnswer): string[] {
  if (low.length === 0) return [];
  const why = ({ km, asked, runs, longestRunKm }: LowBlock) =>
    (km < Math.floor(asked) ? ` (${runs} ${runs === 1 ? "run" : "runs"} a week with a longest run of ${longestRunKm} km ${runs === 1 ? "holds" : "hold"} no more)` : "");
  return [
    `The distance stays too low for this goal: ${low.map((block) => `block ${block.block} comes to ${block.km} km${why(block)} and needs at least ${block.least}`).join("; ")}. ` +
    "Raise it, with the longest run and the runs a week to match" +
    (heldBackBy ? ". A complaint holds back the cycle it is in. After that the line climbs on from there."
      : mayHoldBack(context) ? ", or name in heldBackBy the complaint in the athlete's data that holds it back."
      : `. Nothing in the athlete's data holds it back${answer.heldBackBy?.complaint !== "none" ? ", so the complaint in heldBackBy is none" : ""}.`)
  ];
}

/** One normal week: the hard runs the coach asked for and the ones that are drawn. */
type HardWeek = { monday: DayKey; focus: SeasonFocus; asked: HardRun[] | undefined; drawn: HardRun[]; hasRoom: boolean };
type Cycle = { block: number; weeks: HardWeek[] };

function cyclesOf(answer: SeasonAnswer, input: SeasonInput, { blocks }: SeasonFacts, drawing: SeasonDrawing): Cycle[] {
  return answer.blocks.map(({ block, running }, index) => ({
    block,
    weeks: hardRunWeeks(blocks[index], input).map((monday) => {
      const { focus, runs, hardRuns } = drawing.weeks.find((week) => week.monday === monday)!;
      const asked = running.hardRuns.find((entry) => entry?.week === monday)?.runs;
      return { monday, focus, asked: Array.isArray(asked) ? asked : undefined, drawn: hardRuns ?? [], hasRoom: mostHardRuns(runs ?? 0) > 0 };
    })
  }));
}

const mondaysOf = (weeks: HardWeek[]) => weeks.map((week) => week.monday).join(", ");
const isUnreadable = ({ asked }: HardWeek) => asked?.some((run) => !isReadableHardRun(run)) ?? false;

function unreadableHardRuns({ block, weeks }: Cycle): string[] {
  const unreadable = weeks.filter(isUnreadable);
  return unreadable.length > 0 ? [`Block ${block}, the week of ${mondaysOf(unreadable)}: a hard run has whole repeats and either whole meters or whole seconds, the other 0.`] : [];
}

/** What has to be right about the hard running of an athlete whose body does not hold it back. */
const hardRunProblems = (cycles: Cycle[], facts: SeasonFacts): SeasonProblems[] => [missingHardRuns(cycles), standingHardRuns(cycles, facts)];

/** Every normal week has its hard run. Only the first weeks may go without: there an athlete comes back. */
function missingHardRuns(cycles: Cycle[]): SeasonProblems {
  const found: SeasonProblems = { wrong: [], weak: [] };
  for (const cycle of cycles) {
    const { block, weeks } = cycle;
    const missing = weeks.filter((week) => !week.asked);
    const empty = block > 1 ? weeks.filter((week) => week.hasRoom && week.drawn.length === 0) : [];
    const without = empty.filter((week) => week.asked && !isUnreadable(week));
    // A cycle without any hard running is no cycle.
    found[empty.length > 0 && empty.length === weeks.length ? "wrong" : "weak"].push(
      ...unreadableHardRuns(cycle),
      ...(missing.length > 0 ? [`Block ${block}: hardRuns has no entry for the week of ${mondaysOf(missing)}.`] : []),
      ...(without.length > 0 ? [`Block ${block}: the week of ${mondaysOf(without)} has no hard run. Every normal week after the first block has one.`] : [])
    );
  }
  return found;
}

/** Hard running leads somewhere: up within every cycle after the first one, and from a cycle to the next one of its kind. */
function standingHardRuns(cycles: Cycle[], { limits, workPace }: SeasonFacts): SeasonProblems {
  const grows = (before: HardWeek, after: HardWeek) => hardRunsGrow(before.drawn, after.drawn, workPace);
  // From the first week with a hard run to the last one: one week alone shows nothing.
  const couldGrow = cycles.filter(({ block, weeks }) => block > 1 && weeks.filter((week) => week.hasRoom).length > 1).map(({ block, weeks }) => {
    const [first, ...later] = weeks.filter((week) => week.drawn.length > 0);
    const last = later.at(-1);
    return { block, first, last, growth: last ? grows(first, last) : null };
  });
  const still = couldGrow.flatMap(({ block, first, last, growth }) => last && growth === false
    ? [`Block ${block}: the hard run in the week of ${last.monday} (${hardWeekText(last)}) is no more than the one in the week of ${first.monday} (${hardWeekText(first)}). ` +
      "Let it grow within the cycle: a smaller start, more repetitions, or longer ones."]
    : []);
  // A cycle may change its kind, where the focus changes, and a week may be missing. But that is no growth, so it cannot be all there is.
  const unclear = couldGrow.flatMap(({ block, first, last, growth }) => !first || growth !== null ? [] : [
    `Block ${block}: ${last ? `the hard runs change from ${hardWeekText(first)} to ${hardWeekText(last)}` : `only the week of ${first.monday} has a hard run`}, so nothing shows that they grow. ` +
    "Keep one kind within the cycle, with more repetitions or longer ones from week to week."
  ]);
  const last = new Map<string, Cycle>();
  const returning = cycles.flatMap((cycle) => {
    const week = cycle.weeks.at(-1);
    if (!week?.drawn.length) return [];
    // After a race the athlete starts again, so what was before it does not compare.
    const kind = `${limits.race !== null && week.monday > limits.race.day} ${week.focus} ${week.drawn[0].effort}`;
    const before = last.get(kind);
    last.set(kind, cycle);
    // A cycle that the half year cuts short need not get as far.
    return before && cycle.weeks.length >= before.weeks.length && grows(before.weeks.at(-1)!, week) === false
      ? [`Block ${cycle.block}: the last hard run (${hardWeekText(week)}) is no more than the one of block ${before.block} (${hardWeekText(before.weeks.at(-1)!)}), the cycle of this kind before it. ` +
        "Let it end higher, with more repetitions or longer ones, or let the one before it end lower."]
      : [];
  });
  const goesNowhere = couldGrow.length > 0 && !couldGrow.some((cycle) => cycle.growth);
  return goesNowhere ? { wrong: [...still, ...unclear], weak: returning } : { wrong: [], weak: [...still, ...returning] };
}

/** "4 x 1000 m at 5K effort", with what the coach asked for when the week carries less. */
function hardWeekText({ asked, drawn }: HardWeek): string {
  const [is, was] = [drawn, (asked ?? []).filter(isReadableHardRun)].map((runs) => runs.map(hardRunText).join(" and "));
  return is === was ? is : `${is}, all that fits of ${was}`;
}

/** Half a year of strength work leads somewhere as well. */
function strengthProblems({ request, previous, reasons }: SeasonInput, { start, limits }: SeasonFacts, { blocks }: DrawnAnswer): SeasonProblems {
  const ends = blocks.at(-1)?.amounts;
  if (!ends) return { wrong: [], weak: [] };
  const now = (metric: GoalMetric) => roundDown(start[metric].weekly, metric);
  const canGrow = GOAL_METRICS.filter((metric) =>
    roundDown(limits.strength[metric].most, metric) > now(metric) && request.goals[metric] > start[metric].best && !(previous && keptTopics(reasons).has(metric)));
  const still = canGrow.filter((metric) => ends[metric] <= now(metric));
  const lines = still.map((metric) => `The weekly work of ${METRIC_PLURAL[metric]} ends the half year at ${ends[metric]}, no more than now. The goal is higher, so let it grow.`);
  return still.length > 0 && still.length === canGrow.length ? { wrong: lines, weak: [] } : { wrong: [], weak: lines };
}

function evidenceProblems(answer: SeasonAnswer, research: SeasonResearch | null): string[] {
  const known = new Set(research?.findings.map((finding) => finding.id));
  const unknown = (answer.evidence ?? []).filter((entry) => !known.has(entry?.finding)).map((entry) => entry?.finding);
  return [
    ...(unknown.length > 0 ? [`evidence names finding ${unknown.join(", ")}, which is not in research. Use the ids that are.`] : []),
    ...(known.size > 0 && (answer.evidence ?? []).length === 0 ? ["evidence is empty: name the findings this outline leans on."] : [])
  ];
}

function textProblems(answer: SeasonAnswer, request: CoachRequest): string[] {
  const problems: string[] = [];
  const raceKm = request.running?.raceGoal.distanceKm ?? 0;
  const { words } = SEASON_TEXT_LIMITS;
  const text = (name: string, value: unknown, most: number, { mayBeEmpty = false, mayNameAmounts = false } = {}) => {
    const written = typeof value === "string" ? value.trim() : "";
    const count = written ? written.split(/\s+/).length : 0;
    if (count === 0 && !mayBeEmpty) problems.push(`${name} is empty.`);
    if (count > most * SEASON_TEXT_LIMITS.tolerance) problems.push(`${name} has ${count} words: write at most ${most}.`);
    if (!mayNameAmounts && namesAmount(written, raceKm)) problems.push(`${name} names an amount. The app shows the amounts; leave them out of the text.`);
  };
  text("summary", answer.summary, words.summary);
  text("whatChanged", answer.whatChanged, words.whatChanged, { mayBeEmpty: true });
  for (const block of answer.blocks) {
    text(`Block ${block?.block}, running purpose`, block?.running?.purpose, words.purpose);
    text(`Block ${block?.block}, strengthPurpose`, block?.strengthPurpose, words.purpose);
    text(`Block ${block?.block}, readyWhen`, block?.readyWhen, words.readyWhen);
  }
  // What other athletes do is no amount of this outline.
  for (const entry of answer.evidence ?? []) text(`evidence for finding ${entry?.finding}`, entry?.text, words.evidence, { mayNameAmounts: true });
  text("heldBackBy.text", answer.heldBackBy?.text, words.heldBackBy, { mayBeEmpty: answer.heldBackBy?.complaint === "none" });
  text("later", answer.later, words.later);
  for (const [name, expected] of Object.entries(answer.expectations ?? {})) text(`expectations.${name}.note`, expected?.note, words.note);
  return problems;
}

/** Draws the outline from an answer without `wrong` problems. */
export function writeSeason(input: SeasonInput & { answer: SeasonAnswer }): { outline: SeasonOutline; notes: string[] } {
  const { request, context, answer, previous, research } = input;
  const facts = seasonFacts(request, context);
  if (!facts) throw new Error("The season outline needs a running goal and a plan start.");
  const { today, usualWeekKm } = facts;
  const { drawing: { weeks, blocks, notes }, heldBackBy } = drawAnswer(answer, input, facts);
  const raceKm = request.running?.raceGoal.distanceKm ?? 0;
  const tidy = (text: string | undefined) => withoutAmounts(text ?? "", raceKm);
  const [first, ...rest] = blocks;
  const before = previous?.blocks.find((block) => block.to === first.to);
  const evidence = evidenceOf(answer, research ?? null);
  return {
    notes,
    outline: {
      version: OUTLINE_VERSION,
      writtenOn: today,
      reviewedOn: mondayOf(today),
      basis: seasonBasis(request, context),
      ...(research ? { researchedOn: research.foundOn } : {}),
      summary: tidy(answer.summary),
      whatChanged: previous && !writtenAfresh(input.reasons) ? tidy(answer.whatChanged) : "",
      later: tidy(answer.later),
      assumptions: (answer.assumptions ?? []).map((line) => line.trim()).filter(Boolean).slice(0, SEASON_TEXT_LIMITS.assumptions),
      expectations: possibleResults(answer.expectations, request, context),
      ...(usualWeekKm ? { usualWeekKm } : {}),
      ...(heldBackBy ? { heldBackBy } : {}),
      ...(evidence.length > 0 ? { evidence } : {}),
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

/** The pages come from the research, never from the answer. */
function evidenceOf({ evidence }: SeasonAnswer, research: SeasonResearch | null): SeasonEvidence[] {
  return (evidence ?? []).flatMap(({ finding, text }) => {
    const sources = research?.findings.find((entry) => entry.id === finding)?.sources;
    return sources && text?.trim() ? [{ text: text.trim(), sources }] : [];
  }).slice(0, SEASON_TEXT_LIMITS.evidence);
}

/** How many blocks the season coach decides about today; 0 without a calendar to plan on. */
export function blocksToDecide(request: CoachRequest, context: CoachContext): number {
  return seasonFacts(request, context)?.blocks.length ?? 0;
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
const REPETITIONS = /\d+\s*[x×]\s*\d+/i;
const REPS_A_WEEK = /\d+\s*(?:(?:-|–|to|or)\s*\d+\s*)?(?:strict\s+|full\s+)?(?:reps?|repetitions?|pull-?ups?|push-?ups?|seconds?|s)\b[^.!?]{0,20}?\b(?:a|per|each|every)\s+week\b/i;

/** "26 km", "4 x 1000 m", "180 push-ups a week". The race's own distance is a name, not an amount. */
function namesAmount(text: string, raceKm: number): boolean {
  return REPETITIONS.test(text) || REPS_A_WEEK.test(text) || [...text.matchAll(KM)].some((match) => Number(match[1].replace(",", ".")) !== raceKm);
}

/** A limit can still change an amount after the coach wrote about it, so a sentence that names one is left out. */
function withoutAmounts(text: string, raceKm: number): string {
  return text.trim().split(/(?<=[.!?])\s+/).filter((sentence) => !namesAmount(sentence, raceKm)).join(" ");
}
