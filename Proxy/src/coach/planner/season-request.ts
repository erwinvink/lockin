import { GOAL_METRICS, type GoalMetric } from "./goal-metrics";
import { median } from "./numbers";
import { NORMAL_READINESS_STATES } from "./readiness-state";
import { easyRunReference } from "./running-guardrails";
import { RUNNING_LIMITS } from "./running-limits";
import type { SeasonAnswer } from "./season-answer";
import { hardRunWeeks, seasonFacts, type SeasonFacts, type SeasonInput } from "./season-facts";
import { seasonBlocks, seasonEventText, type SeasonFrameWeek } from "./season-frame";
import { HARD_RUN_LIMITS, hardRunText, mostHardRuns } from "./season-hard-runs";
import { mostAfter, OUTLINE_LIMITS, roundDown, stepShare, weekHolds, type SeasonAmounts, type SeasonOutline, type SeasonOutlineWeek, type SeasonTopic, type SeasonTrack } from "./season-outline";
import { researchText } from "./season-research";
import { keptTopics, writtenAfresh } from "./season-review";
import type { SeasonHistoryWeek, SeasonStart } from "./season-start";
import { clock, timeGoalOf } from "./speed-goal";
import { addDays, dayOfInstant, dayOfMidnight, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest, RunRepetitions, RunSummary } from "./types";

/** The single runs of these weeks go to the season coach; the weeks before them only as totals. */
const RUN_WEEKS = 6;
/** Signs of little data. The history shows that by itself, and it says nothing about the body. */
const LITTLE_DATA: ReadonlySet<string> = new Set(["insufficient_training_history", "low_last_full_month_training_count"]);

/**
 * What the season coach reads: the calendar in blocks, the limits, where the
 * athlete starts, how they really ran, what was found about their goals and,
 * on a rewrite, the outline before it.
 */
export function seasonRequestPayload(input: SeasonInput & { repair?: { messages: string[]; previousAnswer: SeasonAnswer } }): Record<string, unknown> {
  const { request, context, previous, reasons, research } = input;
  const facts = seasonFacts(request, context);
  if (!facts) throw new Error("The season outline needs a running goal and a plan start.");
  const { start, history, usualWeekKm } = facts;
  const race = request.running?.raceGoal;
  const warningSigns = context.readiness.riskFlags.filter((flag) => !LITTLE_DATA.has(flag));
  const around = seasonBlocks(facts.frame).filter((weeks) => weeks.some((week) => week.kind === "taper" || week.kind === "race" || week.kind === "after_race"));
  const hasRace = around.length > 0;

  return {
    why: reasons.map((reason) => reason.text),
    today: facts.today,
    calendar: {
      weeks: "Every week runs from Monday to Sunday. The amounts you answer for a block are those of its last building week: the first one repeats the block before, and the weeks between climb evenly. Its runs a week count from its first week on." +
        (hasRace ? " After the race they start low, and climb as fast as the weekly limits allow." : ""),
      blocks: facts.blocks.map((weeks, index) => blockForPrompt(weeks, index, input, facts)),
      ...(hasRace ? { aroundTheRace: around.map(raceWeeksForPrompt) } : {})
    },
    limits: limitsForPrompt(facts, input, hasRace),
    ...(usualWeekKm ? { usualWeekKm } : {}),
    start: {
      running: { ...start.running, weeklyKm: roundDown(start.running.weeklyKm, "weekKm"), longestRunKm: roundDown(start.running.longestRunKm, "longestRunKm") },
      ...Object.fromEntries(GOAL_METRICS.map((metric) => [metric, strengthStart(start[metric], metric, request, context)]))
    },
    history: history.map(({ monday, soFar, note, ...week }) => ({ week: monday, ...(soFar ? { soFar } : {}), ...week, ...(note ? { note } : {}) })),
    runs: runsForPrompt(request, context, facts.today),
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
      readiness: NORMAL_READINESS_STATES.has(context.readiness.state) ? "normal" : context.readiness.state,
      ...(warningSigns.length > 0 ? { warningSigns } : {}),
      notes: context.profile.profileNotes
    },
    ...(research ? { research: researchText(research) } : {}),
    ...(previous && !writtenAfresh(reasons) ? { previousOutline: previousForPrompt(previous, facts.frame[0].monday, history) } : {}),
    ...(input.repair ? { repairRequest: { messages: input.repair.messages, previousAnswer: input.repair.previousAnswer } } : {})
  };
}

/** The answer format with exactly this many blocks. */
export function schemaForBlocks(schema: Record<string, unknown>, blockCount: number): Record<string, unknown> {
  const properties = schema.properties as Record<string, Record<string, unknown>>;
  return { ...schema, properties: { ...properties, blocks: { ...properties.blocks, minItems: blockCount, maxItems: blockCount } } };
}

const MAY_TAKE = (share: number) => (share >= 1 ? "all of mostAboveBlockBefore" : share > 0 ? "half of mostAboveBlockBefore" : "nothing: it repeats the block before, and only the hard run grows");

function blockForPrompt(weeks: SeasonFrameWeek[], index: number, input: SeasonInput, { leastWeekKm }: SeasonFacts): Record<string, unknown> {
  const easier = weeks.find((week) => week.kind === "easier");
  const kept = keptTopics(input.reasons);
  const stays = staysOf(weeks, input.previous, kept);
  const least = leastWeekKm[index];
  return {
    block: index + 1,
    from: weeks[0].monday,
    until: addDays(weeks.at(-1)!.monday, 6),
    loadingWeeks: weeks.filter((week) => week.kind === "loading").length,
    ...(easier ? { easierWeekFrom: easier.monday } : {}),
    runningFocus: [...new Set(weeks.filter((week) => week.kind === "loading").map((week) => week.focus))],
    tests: weeks.flatMap((week) => week.events.map((event) => seasonEventText(event, week.monday))),
    hardRunWeeks: hardRunWeeks(weeks, input),
    mayTake: MAY_TAKE(stepShare(weeks)),
    ...(least !== null && !("biggestWeekKm" in stays) ? { leastWeekKm: least } : {}),
    ...(Object.keys(stays).length > 0 ? { stays } : {})
  };
}

/** The amounts of the old outline that nothing touched. They are fixed: the coach repeats them. */
function staysOf(weeks: SeasonFrameWeek[], previous: SeasonOutline | null, kept: ReadonlySet<SeasonTopic>): Record<string, number> {
  const last = weeks.at(-1)?.monday;
  const amounts = previous?.blocks.find((block) => block.to === last)?.amounts;
  if (!amounts) return {};
  const building = weeks.filter((week) => week.kind === "loading").at(-1)?.monday;
  const runs = previous?.weeks.find((week) => week.monday === building)?.runs;
  return {
    ...(kept.has("running") ? { biggestWeekKm: amounts.weekKm, longestRunKm: amounts.longestRunKm, ...(runs !== undefined ? { runsPerWeek: runs } : {}) } : {}),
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

function limitsForPrompt({ start, blocks, limits, workPace }: SeasonFacts, { previous, reasons }: SeasonInput, hasRace: boolean): Record<string, unknown> {
  const { step, otherRunShare, leastShare, moreRunsPerBlock } = OUTLINE_LIMITS;
  const before: SeasonAmounts = {
    weekKm: start.running.weeklyKm, longestRunKm: start.running.longestRunKm,
    pullUps: start.pullUps.weekly, pushUps: start.pushUps.weekly, plankSeconds: start.plankSeconds.weekly
  };
  const most = (track: SeasonTrack) => {
    const cap = track === "weekKm" ? Number.POSITIVE_INFINITY : track === "longestRunKm" ? limits.longestRunKm : limits.strength[track].most;
    return roundDown(Math.min(cap, mostAfter(track, before[track], stepShare(blocks[0] ?? []))), track);
  };
  const stays = staysOf(blocks[0] ?? [], previous, keptTopics(reasons));
  const firstBlock = { biggestWeekKm: most("weekKm"), longestRunKm: most("longestRunKm"), pullUps: most("pullUps"), pushUps: most("pushUps"), plankSeconds: most("plankSeconds") };
  const rule = (track: SeasonTrack, unit: string) => `${Math.round(step[track].share * 100)}%, or ${step[track].fixed}${unit} when that is more`;
  const runs = Array.from({ length: limits.runsPerWeek }, (_, index) => index + 1);
  const holds = (count: number) => Math.round(weekHolds(1, count) * 100) / 100;
  return {
    mostAboveBlockBefore: {
      biggestWeekKm: rule("weekKm", " km"), longestRunKm: rule("longestRunKm", " km"),
      pullUps: rule("pullUps", ""), pushUps: rule("pushUps", ""), plankSeconds: rule("plankSeconds", " seconds"),
      note: `The edge, no advice. mayTake says how much of it a block may take. A block may also hold less than the one before it, down to ${Math.round(leastShare * 100)}%${hasRace ? ", and after the race as little as you judge right" : ""}.`
    },
    firstBlockAtMost: Object.fromEntries(Object.entries(firstBlock).filter(([name]) => !(name in stays))),
    longestRunKmAtMost: limits.longestRunKm,
    runsPerWeek: {
      atMost: limits.runsPerWeek,
      rule: `At most ${moreRunsPerBlock} more than in the block before. biggestWeekKm fits when it is at most longestRunKm times the number for its runs: the longest run and ${Math.round(otherRunShare * 100)}% of it on every other run.`,
      timesLongestRun: Object.fromEntries(runs.map((count) => [count, holds(count)]))
    },
    hardRuns: {
      atMostAWeek: Object.fromEntries(runs.map((count) => [`${count} runs`, mostHardRuns(count)])),
      rule: `The repetitions of a week together stay at or below ${Math.round(HARD_RUN_LIMITS.weekShare * 100)}% of its km; work in seconds counts at ${clock(workPace)} per km.`,
      drawnForYou: "An easier week gets the first hard run of the week before it with about half the repetitions. A week with a timed 5K has no other hard run."
    },
    strengthWeek: Object.fromEntries(GOAL_METRICS.map((metric) => {
      const { least, most: top } = limits.strength[metric];
      return [metric, top > 0 ? { least: Math.ceil(least / OUTLINE_LIMITS.unit[metric]) * OUTLINE_LIMITS.unit[metric], most: top } : "not counted yet: answer 0"];
    }))
  };
}

/** How the athlete really ran: every run of the last weeks, and what their easy running looks like. */
function runsForPrompt(request: CoachRequest, context: CoachContext, today: DayKey): Record<string, unknown> {
  const from = addDays(today, -7 * RUN_WEEKS);
  const runs = [...(context.running?.recentRuns ?? [])].sort((a, b) => Date.parse(a.completedAt) - Date.parse(b.completedAt));
  const easy = easyRunReference(runs, Date.parse(request.weekStart));
  return {
    lastSixWeeks: runs.flatMap((run) => {
      const day = dayOfInstant(run.completedAt, request.timeZone);
      return day !== null && day >= from ? [runForPrompt(run, day)] : [];
    }),
    ...(easy ? { easyRunning: { ...(easy.paceSecPerKm ? { pacePerKm: clock(easy.paceSecPerKm.median) } : {}), ...(easy.hrBpm ? { heartRate: easy.hrBpm.median } : {}) } } : {})
  };
}

const FEEL = ["very weak", "weak", "normal", "strong", "very strong"];

function runForPrompt(run: RunSummary, day: DayKey): Record<string, unknown> {
  const pace = run.distanceKm > 0 && run.movingSeconds > 0 ? run.movingSeconds / run.distanceKm : null;
  const feel = FEEL[(run.feelScore ?? 0) - 1];
  return {
    day, km: Math.round(run.distanceKm * 10) / 10, kind: run.kind ?? "unknown",
    ...(run.movingSeconds > 0 ? { time: clock(run.movingSeconds) } : {}),
    ...(pace !== null && pace <= RUNNING_LIMITS.paceSecPerKm.max ? { pacePerKm: clock(pace) } : {}),
    ...(run.averageHr ? { heartRate: Math.round(run.averageHr) } : {}),
    ...(run.elevationGainM >= 50 ? { climbM: Math.round(run.elevationGainM) } : {}),
    ...(run.rpe ? { effortOf10: run.rpe } : {}),
    ...(feel ? { felt: feel } : {}),
    ...(run.repetitions ? { repetitions: repetitionsText(run.repetitions) } : {})
  };
}

/** "6 x 400 m at 4:35 per km", or the lengths one by one when they differ. */
function repetitionsText({ meters, averagePaceSecPerKm }: RunRepetitions): string {
  const usual = median(meters);
  const even = meters.every((length) => Math.abs(length - usual) <= 0.1 * usual);
  const lengths = even ? `${meters.length} x ${Math.round(usual / 10) * 10}` : meters.map((length) => Math.round(length / 10) * 10).join(", ");
  return `${lengths} m at ${clock(averagePaceSecPerKm)} per km`;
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

function previousForPrompt(previous: SeasonOutline, thisMonday: DayKey, history: SeasonHistoryWeek[]): Record<string, unknown> {
  const done = new Map(history.map((week) => [week.monday, week]));
  const hardRuns = (week: SeasonOutlineWeek) => week.hardRuns?.map(hardRunText) ?? [];
  return {
    writtenOn: previous.writtenOn,
    summary: previous.summary,
    blocks: previous.blocks.filter((block) => block.to >= thisMonday && block.amounts).map((block) => {
      const weeks = previous.weeks.filter((week) => week.monday >= block.from && week.monday <= block.to && week.kind === "loading");
      return {
        from: block.from, until: addDays(block.to, 6),
        biggestWeekKm: block.amounts!.weekKm, longestRunKm: block.amounts!.longestRunKm, runsPerWeek: weeks.at(-1)?.runs,
        hardRuns: Object.fromEntries(weeks.map((week) => [week.monday, hardRuns(week)])),
        pullUps: block.amounts!.pullUps, pushUps: block.amounts!.pushUps, plankSeconds: block.amounts!.plankSeconds,
        ...block.choice
      };
    }),
    ...(previous.heldBackBy ? { heldBackBy: previous.heldBackBy } : {}),
    expectations: previous.expectations,
    later: previous.later,
    weeksSoFar: previous.weeks.filter((week) => week.monday < thisMonday && done.has(week.monday)).map((week) => ({
      week: week.monday, kind: week.kind, plannedKm: week.km && `${week.km.low}-${week.km.high}`, doneKm: done.get(week.monday)!.km,
      plannedHardRuns: hardRuns(week), doneHardRuns: done.get(week.monday)!.hardRuns
    }))
  };
}
