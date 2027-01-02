import { hasPullUpBar, lastTestOf } from "./assessment";
import { GOAL_METRICS, METRIC_PLURAL, type GoalMetric } from "./goal-metrics";
import { mayHoldBack } from "./season-distance";
import { seasonFrame, type SeasonFrameWeek } from "./season-frame";
import { OUTLINE_VERSION, SEASON_TOPICS, type SeasonBasis, type SeasonOutline, type SeasonTopic } from "./season-outline";
import type { SeasonResearch } from "./season-research";
import { seasonHistory, strengthSessionsPerWeek } from "./season-start";
import { clock } from "./speed-goal";
import { dayOfInstant, dayOfMidnight, daysFrom, dayText, mondayOf, WEEKDAYS, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest } from "./types";

/**
 * When the season outline is written again. An outline that changes every week
 * is no outline: it stays exactly as it is until a fact it was built on
 * changes. A new goal, plan or week pattern counts the same night, and so do
 * new findings about the goals. What training itself shows (a test, a missed
 * week, two weeks far from the plan, a body that no longer holds the distance
 * back) is judged once a week, on the first night of a training week, so
 * results come together in one change. A reason opens only the topics it touches.
 */
export const REVIEW_LIMITS = {
  /** The last two normal weeks were both this far from the middle of their range, on the same side. */
  offPlanShare: 0.2,
  leastWeeksAhead: 20,
  /** A distance that is held back for the body is looked at again after this long, also when the data still says so. */
  heldBackDays: 14
} as const;

export type SeasonReason = {
  kind: "first" | "new_plan" | "goal" | "days" | "version" | "research" | "test" | "calendar" | "training" | "recovered" | "horizon";
  /** For the season coach, in plain words. */
  text: string;
  opens: readonly SeasonTopic[];
};

export function seasonBasis(request: CoachRequest, context: CoachContext): SeasonBasis {
  const race = request.running?.raceGoal;
  const names = (days: string[] | undefined) => WEEKDAYS.filter((day) => (days ?? []).some((name) => name.trim().toLowerCase() === day));
  const measured = race?.currentSeconds ? dayOfInstant(race.currentMeasuredAt ?? "", request.timeZone) : null;
  return {
    timeZone: request.timeZone ?? null,
    planBlockId: request.planBlockId ?? null,
    planStartedOn: dayOfMidnight(request.planBlockStartedAt ?? "", request.timeZone),
    goals: { pullUps: request.goals.pullUps, pushUps: request.goals.pushUps, plankSeconds: request.goals.plankSeconds },
    race: {
      day: dayOfMidnight(race?.raceDate ?? "", request.timeZone),
      distanceKm: race?.distanceKm ?? 0,
      elevationGainM: race?.elevationGainM ?? 0,
      goalSeconds: race?.goalSeconds ?? null
    },
    days: {
      running: names(request.running?.runningDays),
      strength: names(request.trainingDays),
      strengthSessions: strengthSessionsPerWeek(request),
      longRun: names([request.running?.longRunDay ?? ""])[0] ?? null,
      bar: hasPullUpBar(context)
    },
    fiveK: { seconds: race?.currentSeconds || null, measuredOn: measured },
    best: Object.fromEntries(GOAL_METRICS.map((metric) => [metric, context.history.bestRecentTests[metric] ?? request.baseline[metric]])) as Record<GoalMetric, number>
  };
}

/** Why the outline must be written (again) tonight; empty when it stays. */
export function seasonReview(outline: SeasonOutline | null, request: CoachRequest, context: CoachContext, research: SeasonResearch | null = null): SeasonReason[] {
  const today = dayOfMidnight(request.weekStart, request.timeZone);
  const frame = seasonFrame(request, context);
  if (!frame || today === null) return [];
  const all = SEASON_TOPICS;
  if (!outline) return [{ kind: "first", text: "This is the first outline.", opens: all }];

  const now = seasonBasis(request, context);
  const { basis } = outline;
  const differs = (was: object, is: object) => JSON.stringify(was) !== JSON.stringify(is);
  // In another time zone a day that was chosen at home can read as the one before it or after it: the athlete travels, the goal stays.
  const isOtherDay = (was: DayKey | null, is: DayKey | null) =>
    was !== is && (basis.timeZone === now.timeZone || was === null || is === null || Math.abs(daysFrom(was, is)) > 1);
  const isOtherRace = differs({ ...basis.race, day: null }, { ...now.race, day: null }) || isOtherDay(basis.race.day, now.race.day);
  const isOtherPlan = basis.planBlockId && now.planBlockId ? basis.planBlockId !== now.planBlockId : isOtherDay(basis.planStartedOn, now.planStartedOn);
  const reasons: SeasonReason[] = [];
  if (outline.version !== OUTLINE_VERSION) reasons.push({ kind: "version", text: "The way the outline is made changed. Write it as a first outline.", opens: all });
  if (isOtherPlan) reasons.push({ kind: "new_plan", text: "The athlete started a new plan.", opens: all });
  if (differs(basis.goals, now.goals) || isOtherRace) reasons.push({ kind: "goal", text: "A goal or the race changed.", opens: all });
  if (differs(basis.days, now.days)) reasons.push({ kind: "days", text: "The training days, the number of strength sessions, the long-run day or the equipment changed.", opens: all });
  if (reasons.length > 0) return reasons;

  if (research && research.foundOn !== outline.researchedOn) reasons.push({ kind: "research", text: "The research about these goals is new.", opens: all });
  if (outline.reviewedOn >= mondayOf(today)) return reasons;
  return [
    ...reasons, ...testReasons(basis, now, request, context), ...calendarReason(outline, frame), ...trainingReason(outline, request, context),
    ...recoveredReason(outline, context, today), ...horizonReason(outline, frame)
  ];
}

/** The outline after a review without a reason: the same amounts, with the test dates as they are now. */
export function reviewedOutline(outline: SeasonOutline, request: CoachRequest, context: CoachContext): SeasonOutline {
  const frame = seasonFrame(request, context);
  if (!frame) return outline;
  const events = new Map(frame.map((week) => [week.monday, week.events]));
  return {
    ...outline,
    reviewedOn: frame[0].monday,
    basis: seasonBasis(request, context),
    weeks: outline.weeks.map((week) => ({ ...week, events: events.get(week.monday) ?? week.events }))
  };
}

function testReasons(basis: SeasonBasis, now: SeasonBasis, request: CoachRequest, context: CoachContext): SeasonReason[] {
  const reasons: SeasonReason[] = [];
  const { fiveK } = now;
  if (fiveK.seconds !== null && fiveK.measuredOn !== null && fiveK.measuredOn !== basis.fiveK.measuredOn && (fiveK.seconds !== basis.fiveK.seconds || basis.fiveK.measuredOn === null)) {
    const before = basis.fiveK.seconds === null ? "" : ` Before it the time was ${basis.fiveK.measuredOn === null ? "an estimate of " : ""}${clock(basis.fiveK.seconds)}.`;
    reasons.push({ kind: "test", text: `The timed 5K of ${dayText(fiveK.measuredOn)} took ${clock(fiveK.seconds)}.${before}`, opens: ["running"] });
  }
  for (const metric of GOAL_METRICS) {
    if (now.best[metric] === basis.best[metric]) continue;
    const last = lastTestOf(context, metric);
    const tested = last?.source === "test" ? `, tested on ${dayText(dayOfMidnight(last.date, request.timeZone)!)}` : "";
    const name = metric === "plankSeconds" ? "best plank" : `best set of ${METRIC_PLURAL[metric]}`;
    const unit = metric === "plankSeconds" ? " seconds" : "";
    reasons.push({ kind: "test", text: `The ${name} is now ${now.best[metric]}${unit}${tested}. It was ${basis.best[metric]}.`, opens: [metric] });
  }
  return reasons;
}

function calendarReason(outline: SeasonOutline, frame: SeasonFrameWeek[]): SeasonReason[] {
  const planned = new Map(outline.weeks.map((week) => [week.monday, week]));
  const known = frame.filter((week) => planned.has(week.monday));
  const has5K = (week: SeasonFrameWeek) => week.events.some((event) => event.kind === "timed_5k");
  const first = (weeks: SeasonFrameWeek[], pick: (week: SeasonFrameWeek) => boolean) => weeks.find(pick)?.monday;
  const before = known.map((week) => planned.get(week.monday)!);
  const moved = (pick: (week: SeasonFrameWeek) => boolean) => known.some((week, index) => pick(week) !== pick(before[index]));
  const shift = (what: string, pick: (week: SeasonFrameWeek) => boolean) => {
    const [was, is] = [first(before, pick), first(known, pick)];
    return was && is && was !== is ? ` ${what} is now in the week of ${dayText(is)} instead of ${dayText(was)}.` : "";
  };
  if (known.some((week, index) => week.kind !== before[index].kind)) {
    return [{ kind: "calendar", text: `The easier weeks moved:${shift("the first one", (week) => week.kind === "easier") || " what was trained changed the rhythm."}`, opens: SEASON_TOPICS }];
  }
  return moved(has5K) ? [{ kind: "calendar", text: `The timed 5K moved.${shift("It", has5K)}`, opens: ["running"] }] : [];
}

/** Two complete normal weeks in a row on the same side of the plan. Easier, sick and race weeks say nothing about the level. */
function trainingReason(outline: SeasonOutline, request: CoachRequest, context: CoachContext): SeasonReason[] {
  const planned = new Map(outline.weeks.filter((week) => week.kind === "loading" && week.km).map((week) => [week.monday, week.km!]));
  const weeks = seasonHistory(request, context)
    .filter((week) => !week.soFar && !week.note && week.monday >= mondayOf(outline.writtenOn) && planned.has(week.monday))
    .slice(-2)
    .map((week) => {
      const { low, high } = planned.get(week.monday)!;
      return { km: Math.round(week.km), middle: (low + high) / 2, share: week.km / ((low + high) / 2) - 1 };
    });
  const { offPlanShare } = REVIEW_LIMITS;
  if (weeks.length < 2 || !(weeks.every((week) => week.share > offPlanShare) || weeks.every((week) => week.share < -offPlanShare))) return [];
  const [first, second] = weeks;
  return [{
    kind: "training",
    text: `The last two normal weeks held ${first.km} and ${second.km} km, where the plan had about ${Math.round(first.middle)} and ${Math.round(second.middle)}.`,
    opens: ["running"]
  }];
}

/** A distance that was held back for the body gets its room again once nothing in the data says so any more. A note can outlive the pain, so now and then the coach looks for itself. */
function recoveredReason({ heldBackBy, writtenOn }: SeasonOutline, context: CoachContext, today: DayKey): SeasonReason[] {
  if (!heldBackBy) return [];
  const opens = ["running"] as const;
  if (!mayHoldBack(context)) return [{ kind: "recovered", text: `The distance was held back: "${heldBackBy}" Nothing in the data says so any more.`, opens }];
  return daysFrom(writtenOn, today) >= REVIEW_LIMITS.heldBackDays
    ? [{ kind: "recovered", text: `The distance is held back: "${heldBackBy}" Two weeks have passed, so see whether it still has to be.`, opens }]
    : [];
}

function horizonReason(outline: SeasonOutline, frame: SeasonFrameWeek[]): SeasonReason[] {
  const ahead = Math.floor(daysFrom(frame[0].monday, outline.weeks.at(-1)?.monday ?? frame[0].monday) / 7) + 1;
  return ahead >= REVIEW_LIMITS.leastWeeksAhead ? [] : [{ kind: "horizon", text: `Only ${ahead} weeks of the outline are left, so it gets new weeks at its end.`, opens: [] }];
}

/** Written for these goals, days and this plan, so the weekly planners can still lean on it while it waits for its rewrite. */
export function fitsTonight(reasons: SeasonReason[]): boolean {
  return !reasons.some(({ kind }) => kind === "first" || kind === "new_plan" || kind === "goal" || kind === "days");
}

/** An outline made by older rules is no example for the new one, so the season coach does not get to see it. */
export function writtenAfresh(reasons: SeasonReason[]): boolean {
  return reasons.some(({ kind }) => kind === "version");
}

/** The topics that no reason touches: their weeks stay as they are. */
export function keptTopics(reasons: SeasonReason[]): Set<SeasonTopic> {
  return new Set(SEASON_TOPICS.filter((topic) => !reasons.some((reason) => reason.opens.includes(topic))));
}
