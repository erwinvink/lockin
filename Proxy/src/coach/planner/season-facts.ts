import { leastLine, DISTANCE_LIMITS, usualWeekKm, type UsualWeek } from "./season-distance";
import { seasonFrame, type SeasonFrameWeek } from "./season-frame";
import { workPaceSecPerKm } from "./season-hard-runs";
import { decidedBlocks, mostAfter, OUTLINE_LIMITS, outlineLimits, roundDown, stepShare, weekHolds, type OutlineLimits, type SeasonOutline } from "./season-outline";
import type { SeasonResearch } from "./season-research";
import { keptTopics, type SeasonReason } from "./season-review";
import { seasonHistory, seasonStart, type SeasonHistoryWeek, type SeasonStart } from "./season-start";
import { dayOfMidnight, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest } from "./types";

/** What one writing of the outline starts from. */
export type SeasonInput = {
  request: CoachRequest;
  context: CoachContext;
  /** The outline before this one. */
  previous: SeasonOutline | null;
  reasons: SeasonReason[];
  /** What was looked up about these goals, when it is there. */
  research?: SeasonResearch | null;
};

/**
 * What the rules make of tonight: the same numbers for what the season coach
 * reads, what its answer is held against and what is drawn from it.
 */
export type SeasonFacts = {
  today: DayKey;
  frame: SeasonFrameWeek[];
  /** The blocks the season coach decides about. */
  blocks: SeasonFrameWeek[][];
  history: SeasonHistoryWeek[];
  start: SeasonStart;
  limits: OutlineLimits;
  /** What the goal usually takes; null when nobody can say. */
  usualWeekKm: UsualWeek | null;
  /** The least the biggest week of each block holds, as far as the steps before it and its runs allow; null when it may hold less. */
  leastWeekKm: Array<number | null>;
  workPace: number;
};

/** Null without a calendar to plan on (season-frame.ts). */
export function seasonFacts(request: CoachRequest, context: CoachContext): SeasonFacts | null {
  const today = dayOfMidnight(request.weekStart, request.timeZone);
  const frame = seasonFrame(request, context);
  if (!frame || today === null) return null;
  const blocks = decidedBlocks(frame);
  const history = seasonHistory(request, context);
  const start = seasonStart(request, context, history);
  const limits = outlineLimits(request, context);
  const usual = usualWeekKm(request.running?.raceGoal);
  const line = leastLine({
    blocks, startKm: start.running.weeklyKm, usualLowKm: usual?.low ?? DISTANCE_LIMITS.generalWeekKm,
    daysHoldKm: weekHolds(limits.longestRunKm, limits.runsPerWeek), raceDay: limits.race?.day
  });
  let { weeklyKm: most, longestRunKm: longest, runsPerWeek: runs } = start.running;
  return {
    today, frame, blocks, history, start, limits, usualWeekKm: usual, workPace: workPaceSecPerKm(request),
    leastWeekKm: line.map((km, index) => {
      // In the round numbers of an answer: the coach can take no step between them.
      const step = stepShare(blocks[index]);
      longest = roundDown(Math.min(limits.longestRunKm, mostAfter("longestRunKm", longest, step)), "longestRunKm");
      runs = Math.min(limits.runsPerWeek, runs + OUTLINE_LIMITS.moreRunsPerBlock);
      if (km === null) return null;
      most = roundDown(Math.min(km, mostAfter("weekKm", most, step), weekHolds(longest, runs)), "weekKm");
      return most;
    })
  };
}

/** The normal weeks of a block whose hard runs the coach decides, by their Monday: a timed 5K is the hard run of its week, and weeks that stay keep theirs. */
export function hardRunWeeks(block: SeasonFrameWeek[], { previous, reasons }: Pick<SeasonInput, "previous" | "reasons">): DayKey[] {
  const stays = previous !== null && keptTopics(reasons).has("running") ? new Set(previous.weeks.map((week) => week.monday)) : new Set<DayKey>();
  return block
    .filter((week) => week.kind === "loading" && !week.events.some((event) => event.kind === "timed_5k") && !stays.has(week.monday))
    .map((week) => week.monday);
}
