import { GOAL_METRICS, type GoalMetric } from "./goal-metrics";
import type { SeasonAnswer } from "./season-answer";
import { seasonBlocks, seasonEventText, seasonFrame, type SeasonFrameWeek } from "./season-frame";
import {
  mostAfter,
  OUTLINE_LIMITS,
  outlineLimits,
  roundDown,
  stepShare,
  type OutlineLimits,
  type SeasonAmounts,
  type SeasonOutline,
  type SeasonTopic,
  type SeasonTrack
} from "./season-outline";
import { keptTopics, type SeasonReason } from "./season-review";
import { seasonHistory, seasonStart, type SeasonStart } from "./season-start";
import { timeGoalOf } from "./speed-goal";
import { addDays, dayOfMidnight, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest } from "./types";

/**
 * What the season coach reads: the calendar in blocks, the limits, where the
 * athlete starts, the last ten weeks and, on a rewrite, the outline before it.
 * Small on purpose: this coach decides about months, not about workouts.
 */
export function seasonRequestPayload(input: {
  request: CoachRequest;
  context: CoachContext;
  previous: SeasonOutline | null;
  reasons: SeasonReason[];
  repair?: { messages: string[]; previousAnswer: SeasonAnswer };
}): Record<string, unknown> {
  const { request, context, previous, reasons } = input;
  const frame = seasonFrame(request, context) ?? [];
  const history = seasonHistory(request, context);
  const start = seasonStart(request, context, history);
  const limits = outlineLimits(request, context);
  const today = dayOfMidnight(request.weekStart, request.timeZone);
  const race = request.running?.raceGoal;
  const blocks = seasonBlocks(frame);
  const decided = blocks.filter((weeks) => weeks.some((week) => week.kind === "loading"));
  const around = blocks.filter((weeks) => weeks.some((week) => week.kind === "taper" || week.kind === "race" || week.kind === "after_race"));

  return {
    why: reasons.map((reason) => reason.text),
    today,
    calendar: {
      weeks: "Every week runs from Monday to Sunday.",
      blocks: decided.map((weeks, index) => blockForPrompt(weeks, index + 1, previous, keptTopics(reasons))),
      ...(around.length > 0 ? { aroundTheRace: around.map(raceWeeksForPrompt) } : {})
    },
    limits: limitsForPrompt(start, decided[0] ?? [], limits, around.length > 0),
    start: {
      running: { ...start.running, weeklyKm: roundDown(start.running.weeklyKm, "weekKm"), longestRunKm: roundDown(start.running.longestRunKm, "longestRunKm") },
      ...Object.fromEntries(GOAL_METRICS.map((metric) => [metric, strengthStart(start[metric], metric, request, context)]))
    },
    history: history.map(({ monday, soFar, note, ...week }) => ({ week: monday, ...(soFar ? { soFar } : {}), ...week, ...(note ? { note } : {}) })),
    athlete: {
      goals: request.goals,
      race: race && {
        name: race.name, date: dayOfMidnight(race.raceDate, request.timeZone), distanceKm: race.distanceKm, climbM: race.elevationGainM,
        ...timeGoalOf(race, request.weekStart, request.timeZone)
      },
      runningDays: request.running?.runningDays ?? [],
      longRunDay: request.running?.longRunDay ?? null,
      strengthDays: request.trainingDays ?? [],
      ...(request.equipment.length > 0 ? { equipment: request.equipment } : {}),
      readiness: context.readiness.state,
      ...(context.readiness.riskFlags.length > 0 ? { warningSigns: context.readiness.riskFlags } : {}),
      notes: context.profile.profileNotes
    },
    ...(previous ? { previousOutline: previousForPrompt(previous, frame[0]?.monday ?? "", history) } : {}),
    ...(input.repair ? { repairRequest: { messages: input.repair.messages, previousAnswer: input.repair.previousAnswer } } : {})
  };
}

/** The answer format with exactly this many blocks. */
export function schemaForBlocks(schema: Record<string, unknown>, blockCount: number): Record<string, unknown> {
  const properties = schema.properties as Record<string, Record<string, unknown>>;
  return { ...schema, properties: { ...properties, blocks: { ...properties.blocks, minItems: blockCount, maxItems: blockCount } } };
}

const RISE = (share: number) => (share >= 1 ? "a full step" : share > 0 ? "half a step" : "nothing: repeat the block before");

function blockForPrompt(weeks: SeasonFrameWeek[], block: number, previous: SeasonOutline | null, kept: ReadonlySet<SeasonTopic>): Record<string, unknown> {
  const easier = weeks.find((week) => week.kind === "easier");
  const stays = staysOf(weeks, previous, kept);
  return {
    block,
    from: weeks[0].monday,
    until: addDays(weeks.at(-1)!.monday, 6),
    loadingWeeks: weeks.filter((week) => week.kind === "loading").length,
    ...(easier ? { easierWeekFrom: easier.monday } : {}),
    runningFocus: [...new Set(weeks.filter((week) => week.kind === "loading").map((week) => week.focus))],
    tests: weeks.flatMap((week) => week.events.map((event) => seasonEventText(event, week.monday))),
    mayRise: RISE(stepShare(weeks)),
    ...(Object.keys(stays).length > 0 ? { stays } : {})
  };
}

/** The amounts of the old outline that nothing touched. They are fixed: the coach repeats them. */
function staysOf(weeks: SeasonFrameWeek[], previous: SeasonOutline | null, kept: ReadonlySet<SeasonTopic>): Record<string, number> {
  const amounts = previous?.blocks.find((block) => block.to === weeks.at(-1)!.monday)?.amounts;
  if (!amounts) return {};
  return {
    ...(kept.has("running") ? { biggestWeekKm: amounts.weekKm, longestRunKm: amounts.longestRunKm } : {}),
    ...Object.fromEntries(GOAL_METRICS.filter((metric) => kept.has(metric)).map((metric) => [metric, amounts[metric]]))
  };
}

function raceWeeksForPrompt(weeks: SeasonFrameWeek[]): Record<string, unknown> {
  const race = weeks.flatMap((week) => week.events).find((event) => event.kind === "race");
  return {
    from: weeks[0].monday,
    until: addDays(weeks.at(-1)!.monday, 6),
    what: race && "date" in race ? `taper and race on ${race.date}` : weeks[0].kind === "after_race" ? "easy weeks after the race" : "taper"
  };
}

function limitsForPrompt(start: SeasonStart, firstBlock: SeasonFrameWeek[], limits: OutlineLimits, hasRace: boolean): Record<string, unknown> {
  const { step, otherRunShare, leastShare } = OUTLINE_LIMITS;
  const before: SeasonAmounts = {
    weekKm: start.running.weeklyKm, longestRunKm: start.running.longestRunKm,
    pullUps: start.pullUps.weekly, pushUps: start.pushUps.weekly, plankSeconds: start.plankSeconds.weekly
  };
  const most = (track: SeasonTrack) => {
    const cap = track === "weekKm" ? Number.POSITIVE_INFINITY : track === "longestRunKm" ? limits.longestRunKm : limits.strength[track].most;
    return roundDown(Math.min(cap, mostAfter(track, before[track], stepShare(firstBlock))), track);
  };
  const rule = (track: SeasonTrack, unit: string) => `${Math.round(step[track].share * 100)}%, or ${step[track].fixed}${unit} when that is more`;
  const factor = Math.round((1 + otherRunShare * (limits.runsPerWeek - 1)) * 100) / 100;
  return {
    aFullStep: {
      biggestWeekKm: rule("weekKm", " km"), longestRunKm: rule("longestRunKm", " km"),
      pullUps: rule("pullUps", ""), pushUps: rule("pushUps", ""), plankSeconds: rule("plankSeconds", " seconds"),
      note: `The most a block may hold above the block before it. mayRise says how much of it a block may take. A block may also hold less, down to ${Math.round(leastShare * 100)}%${hasRace ? ", and after the race as little as you judge right" : ""}.`
    },
    firstBlockAtMost: {
      biggestWeekKm: most("weekKm"), longestRunKm: most("longestRunKm"), pullUps: most("pullUps"), pushUps: most("pushUps"), plankSeconds: most("plankSeconds")
    },
    longestRunKmAtMost: limits.longestRunKm,
    runsInAWeek: `The free days hold at most ${limits.runsPerWeek} runs. The longest run and ${Math.round(otherRunShare * 100)}% of it on every other run fill a week, so biggestWeekKm stays at or below ${factor} × longestRunKm.`,
    strengthWeek: Object.fromEntries(GOAL_METRICS.map((metric) => {
      const { least, most: top } = limits.strength[metric];
      return [metric, top > 0 ? { least: Math.ceil(least / OUTLINE_LIMITS.unit[metric]) * OUTLINE_LIMITS.unit[metric], most: top } : "not counted yet: answer 0"];
    }))
  };
}

function strengthStart({ best, weekly }: SeasonStart[GoalMetric], metric: GoalMetric, request: CoachRequest, context: CoachContext): Record<string, unknown> {
  const tests = context.history.strengthTests?.[metric] ?? [];
  const planStart = dayOfMidnight(request.planBlockStartedAt ?? "", request.timeZone);
  const last = tests.filter((test) => planStart === null || test.day > planStart).at(-1);
  const since = last ? `the test on ${last.day}` : `the start of the plan, ${planStart}`;
  const bestFrom = !last && planStart === null ? null
    : best > (last?.result ?? request.baseline[metric]) ? `a better set after ${since}`
      : last ? since : `the athlete's own number at ${since}`;
  return { best, bestFrom, ...(tests.length > 0 ? { tests } : {}), [metric === "plankSeconds" ? "secondsAWeek" : "strictRepsAWeek"]: roundDown(weekly, metric) };
}

function previousForPrompt(previous: SeasonOutline, thisMonday: DayKey, history: ReturnType<typeof seasonHistory>): Record<string, unknown> {
  const done = new Map(history.map((week) => [week.monday, week.km]));
  return {
    writtenOn: previous.writtenOn,
    summary: previous.summary,
    blocks: previous.blocks.filter((block) => block.to >= thisMonday && block.amounts).map((block) => ({
      from: block.from, until: addDays(block.to, 6),
      biggestWeekKm: block.amounts!.weekKm, longestRunKm: block.amounts!.longestRunKm,
      pullUps: block.amounts!.pullUps, pushUps: block.amounts!.pushUps, plankSeconds: block.amounts!.plankSeconds,
      ...block.choice
    })),
    expectations: previous.expectations,
    later: previous.later,
    weeksSoFar: previous.weeks.filter((week) => week.monday < thisMonday && done.has(week.monday)).map((week) => ({
      week: week.monday, kind: week.kind, plannedKm: week.km && `${week.km.low}-${week.km.high}`, doneKm: done.get(week.monday)
    }))
  };
}
