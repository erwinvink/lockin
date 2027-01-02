import { plural } from "./numbers";
import { RUNNING_FLOOR_LIMITS, todayCountsAsRun } from "./running-floors";
import { easyRunsIn, partialRecoveryWeeks, runsOnDays, weeklyBudgetAfterToday, type RunningGuardrails } from "./running-guardrails";
import { RUNNING_LIMITS } from "./running-limits";
import { rangeText, type SeasonRange } from "./season-outline";
import { TEST_KM, TEST_MIN_KM } from "./speed-goal";
import { PLANNED_OFFSETS, type DayKey } from "./training-weeks";

/**
 * How many runs tonight's plan holds and how long they are: what the half year
 * has on these days (season-week.ts), shared out under tonight's limits.
 *
 * First the number (countRuns). A week has the runs on these days that it
 * can't give to its later ones, and what tonight's rules want on top: first
 * from days without numbers, then from the last week. Where the limits don't
 * hold them, the last runs are left out before a long run is no long run any
 * more, down to the number the rules want, and always before a run gets too
 * short to run. A run that could come later joins when everything fits at its
 * own length.
 *
 * Then the length (lengthsOf). The first week takes its own and leaves the
 * least for the days after it, for the runs the rules want on days without
 * numbers and for a timed 5K. What the cap then still holds is for the longer
 * end of the ranges, the same for every run.
 *
 * Last the minimum the rules have for the seven days (reachMinimum).
 */
export const SEASON_WEEK_LIMITS = {
  /** So much longer than its share of the week a run may get, for a day before it that was planned too short. */
  catchUpShare: 0.15,
  /** At most this share of the cap of the seven days is asked, so no plan has to sit at it. */
  capShare: 0.95,
  /** Where tonight's limits hold less than the week, a run is left out before the long run gets shorter than this share of itself. */
  longRunShare: 2 / 3,
  /** A run that is too short gets longer in steps of this. */
  stepKm: 0.5,
  /** The coach is asked again when this much is still missing. Less is not worth a call. */
  askedFromKm: 1
} as const;

/** What belongs on the days of one calendar week that tonight's plan covers. */
export type SeasonWeekAsk = {
  monday: DayKey;
  dayOffsets: number[];
  /** The whole week in the outline. */
  weekKm: SeasonRange;
  weekRuns: number;
  /** How many of its runs belong on these days: as many as the week needs there and tonight's limits hold. */
  runs: SeasonRange;
  /** What the coach is told about them: how many, and how long in half kilometres. */
  onTheseDays: RunsOnTheseDays;
  /** The most tonight's limits hold on these days: what a recovery week has left, and what the cap leaves beside the runs that other days need. */
  limitKm: number;
  /** The long run while it is still to come: on one of these days or on a later one. */
  long: { km: number; on: "these" | "later"; dayOffset: number } | null;
  /** The other runs that are still to come: how long each is when they share the distance alike, how many, how many of them the week needs (fewer after a run nobody planned), and how many running days may hold one: these, and the ones after them. */
  other: { km: SeasonRange; runs: number; needed: number; days: number; laterDays: number };
  /** What the week still needs to reach its range, and the most that still fits in it. */
  needKm: number;
  roomKm: number;
  /** The hard runs beside the long run: what the outline has, how many the days up to today had, how many belong on these days, and how long those are at least, the shortest first. */
  hardRuns: { texts: string[]; soFar: number; due: number; km: number[] };
};
/** What is left of a week, before tonight's limits share it out. What a recovery week's limit leaves is a limit; the top of the range is none: a long run is not cut for a run too many. */
export type WeekLeft = Omit<SeasonWeekAsk, "runs" | "onTheseDays" | "limitKm"> & { recoveryKm: number };
/** The number has a range when some of the runs can come later. An average for the other runs: a hard run with its warm-up is longer, the easy runs beside it are shorter. */
export type RunsOnTheseDays = { runs: number | string; longRunKm?: number; otherRunsAverageKm?: string };

const { easyRunMinimumKm: shortestKm } = RUNNING_LIMITS;
const { capShare, longRunShare, stepKm } = SEASON_WEEK_LIMITS;
const NO_LIMIT = Number.POSITIVE_INFINITY;
const halfDown = (km: number) => Math.floor(km * 2 + 1e-6) / 2;
const halfUp = (km: number) => Math.ceil(km * 2 - 1e-6) / 2;

/** So many other runs together: each its share of the distance, and at least the hard runs that belong here with runs as short as they get beside them. */
export function othersKm({ other, hardRuns }: Pick<SeasonWeekAsk, "other" | "hardRuns">, count: number): number {
  const hardKm = hardRuns.km.slice(0, count).reduce((sum, km) => sum + km, 0);
  return Math.max(count * other.km.low, hardKm + Math.max(0, count - hardRuns.km.length) * shortestKm);
}

export function runsOnTheseDays(asks: WeekLeft[], guardrails: RunningGuardrails, testDue: boolean): SeasonWeekAsk[] {
  const room = roomTonight(asks, guardrails, testDue);
  const weeks = countRuns(asks, room);
  const lengths = lengthsOf(weeks, room);
  reachMinimum(lengths, room, guardrails);
  return lengths.weeks.map(({ ask: { recoveryKm: _, ...ask }, longRuns, others, average, limitKm }): SeasonWeekAsk => {
    const runs = { low: longRuns + others.low, high: longRuns + others.high };
    return {
      ...ask, limitKm, runs,
      onTheseDays: {
        runs: runs.low === runs.high ? runs.high : rangeText(runs),
        ...(longRuns > 0 ? { longRunKm: lengths.longRunKm } : {}), ...(others.high > 0 ? { otherRunsAverageKm: rangeText(average) } : {})
      }
    };
  });
}

/** What tonight's limits hold, how many runs the rules want, and what the days take of both that belong to a week without numbers. */
type Room = {
  capKm: number;
  /** The part of the cap that is asked. */
  budgetKm: number;
  maxRuns: number;
  wantedRuns: number;
  /** How many runs fit on the days without numbers, and what a timed 5K there takes more than the shortest run. */
  runsElsewhere: number;
  testExtraKm: number;
};

function roomTonight(asks: WeekLeft[], guardrails: RunningGuardrails, testDue: boolean): Room {
  const capKm = weeklyBudgetAfterToday(guardrails) ?? NO_LIMIT;
  const { minRuns = 0, maxRuns = PLANNED_OFFSETS.length } = guardrails.frequency ?? {};
  // With room for one run the rules take no empty plan, also in a recovery week.
  const wantedRuns = Math.max(guardrails.relaxations.length > 0 ? 0 : minRuns, easyRunsIn(capKm) > 0 ? 1 : 0);
  const runsElsewhere = mostRunsElsewhere(asks, guardrails);
  const testExtraKm = testDue && runsElsewhere > 0 && capKm >= TEST_MIN_KM ? TEST_KM - shortestKm : 0;
  // The margin gives way before the only run does, and before one that the rules want on days without numbers: their count stands there.
  const budgetKm = Math.max(capKm * capShare, Math.min(capKm, shortestKm * (runsElsewhere > 0 ? wantedRuns : 1) + testExtraKm));
  return { capKm, budgetKm, maxRuns, wantedRuns, runsElsewhere, testExtraKm };
}

/** How many runs the running days hold that belong to a week without numbers. */
const mostRunsElsewhere = (asks: Pick<SeasonWeekAsk, "dayOffsets">[], guardrails: RunningGuardrails) =>
  runsOnDays(guardrails.availability.offsets.filter((offset) => !asks.some(({ dayOffsets }) => dayOffsets.includes(offset))), partialRecoveryWeeks(guardrails));

/** A week with the runs it has on these days. */
type Week = { ask: WeekLeft; longRuns: number; others: number };
type KmOf = (week: Week) => number;
const total = (weeks: Week[], of: KmOf) => weeks.reduce((sum, week) => sum + of(week), 0);
const runsOf = (weeks: Week[]) => total(weeks, ({ longRuns, others }) => longRuns + others);

const longKm: KmOf = ({ ask, longRuns }) => longRuns * (ask.long?.km ?? 0);
const ownKm: KmOf = (week) => longKm(week) + othersKm(week.ask, week.others);
/** The least it takes: every other run as short as a run gets, and this share of the long run. */
const leastKm = (share: number): KmOf => (week) => week.others * shortestKm + week.longRuns * Math.max(shortestKm, share * longKm(week));
const [keepsLongRun, shortLongRun] = [leastKm(longRunShare), leastKm(0)];

/** The days without numbers get the runs the rules still want, and the timed 5K. */
const plannedElsewhere = (weeks: Week[], { runsElsewhere, testExtraKm, wantedRuns }: Room) => Math.min(runsElsewhere, Math.max(testExtraKm > 0 ? 1 : 0, wantedRuns - runsOf(weeks)));
const elsewhereKm = (weeks: Week[], room: Room) => shortestKm * plannedElsewhere(weeks, room) + room.testExtraKm;
const tooFull = (weeks: Week[], kmOf: KmOf) => weeks.filter((week) => kmOf(week) > week.ask.recoveryKm + 1e-6);
const fits = (weeks: Week[], room: Room, kmOf: KmOf) =>
  runsOf(weeks) + plannedElsewhere(weeks, room) <= room.maxRuns && tooFull(weeks, kmOf).length === 0 && total(weeks, kmOf) + elsewhereKm(weeks, room) <= room.budgetKm + 1e-6;

/** How many runs each week has here: at least (`fewOthers`), and with the ones that could come later. */
type CountedWeek = Week & { fewOthers: number };

function countRuns(asks: WeekLeft[], room: Room): CountedWeek[] {
  const weeks = asks.map((ask): Week => ({ ask, longRuns: ask.long?.on === "these" ? 1 : 0, others: Math.max(0, ask.other.needed - ask.other.laterDays) }));
  const lastFirst = [...weeks].reverse();
  const canAdd = ({ ask: { other }, others }: Week, upTo: number) => Math.max(0, Math.min(upTo, other.days) - others);
  // After a run nobody planned the rules may want one that the week has no room for any more.
  for (const week of lastFirst) week.others += Math.min(canAdd(week, week.ask.other.runs), Math.max(0, room.wantedRuns - room.runsElsewhere - runsOf(weeks)));
  const fewest = weeks.map(({ others }) => others);

  /** One run less, in a recovery week that holds too much or else in the last week. */
  const leaveOut = (kmOf: KmOf): boolean => {
    const from = [...tooFull(weeks, kmOf), ...lastFirst].find(({ others }) => others > 0);
    if (from) from.others -= 1;
    return from !== undefined;
  };
  while (!fits(weeks, room, keepsLongRun) && runsOf(weeks) + plannedElsewhere(weeks, room) > room.wantedRuns && leaveOut(keepsLongRun));
  while (!fits(weeks, room, shortLongRun) && leaveOut(shortLongRun));
  for (const week of lastFirst) if (!fits(weeks, room, shortLongRun)) week.longRuns = 0;

  for (const week of weeks) {
    while (canAdd(week, week.ask.other.needed) > 0) {
      week.others += 1;
      if (fits(weeks, room, ownKm)) continue;
      week.others -= 1;
      break;
    }
  }
  return weeks.map((week, index) => ({ ...week, fewOthers: Math.min(fewest[index], week.others) }));
}

/** What the coach is told about a week: how many runs beside the long one, and how long those are on average. */
type ToldWeek = Omit<Week, "others"> & { others: SeasonRange; average: SeasonRange; limitKm: number };
/** The other runs are no longer than `longestKm`: the rules want the long run to be the longest one. */
type Lengths = { weeks: ToldWeek[]; longRunKm: number; longestKm: number };

function lengthsOf(weeks: CountedWeek[], room: Room): Lengths {
  // These days hold one long run at most. It is the longest run of both weeks, but that of a recovery week only of its own.
  const at = weeks.findIndex(({ longRuns }) => longRuns > 0);
  const isLongestOfAll = at >= 0 && weeks[at].ask.recoveryKm === NO_LIMIT;
  const leastOf = fits(weeks, room, keepsLongRun) ? keepsLongRun : shortLongRun;
  let askedKm = 0;
  const shares = weeks.map((week, index) => {
    const later = weeks.slice(index + 1);
    const leftKm = room.budgetKm - elsewhereKm(weeks, room) - askedKm;
    // A long run that comes after these runs gets as much as each of them.
    const besideLongRunKm = isLongestOfAll && index < at ? ((leftKm - shortestKm * total(later, ({ others }) => others)) * week.others) / (week.others + 1) : NO_LIMIT;
    const limitKm = Math.max(0, Math.min(week.ask.recoveryKm, leftKm - total(later, leastOf), besideLongRunKm));
    const share = Math.min(1, limitKm / Math.max(1, ownKm(week)));
    askedKm += share * ownKm(week);
    return { limitKm, share };
  });

  const spareKm = (room.capKm - askedKm - elsewhereKm(weeks, room)) / Math.max(1, total(weeks, ({ others }) => others));
  const averageOf = (index: number, longestKm = NO_LIMIT): SeasonRange => {
    const { ask } = weeks[index];
    const { share } = shares[index];
    const others = Math.max(1, weeks[index].others);
    const ownEachKm = othersKm(ask, others) / others;
    const eachKm = Math.max(shortestKm, share * ownEachKm);
    const moreKm = share < 1 ? 0 : Math.max(0, Math.min(spareKm, (Math.min(ask.roomKm, ask.recoveryKm) - longKm(weeks[index])) / others - ownEachKm));
    return averageToTell({ leastKm: eachKm, mostKm: eachKm + moreKm, highKm: Math.min(Math.max(ask.other.km.high, ownEachKm), longestKm) });
  };
  // What the other runs lose by rounding goes to the long run.
  const longRunKm = at < 0 ? 0 : halfDown(shares[at].share < 1 ? Math.min(longKm(weeks[at]), shares[at].limitKm - weeks[at].others * averageOf(at).low) : longKm(weeks[at]));
  const longestKm = isLongestOfAll ? longRunKm : NO_LIMIT;

  return {
    longRunKm, longestKm,
    weeks: weeks.map(({ ask, longRuns, others, fewOthers }, index): ToldWeek => ({
      ask, longRuns, others: { low: fewOthers, high: others }, average: averageOf(index, index === at ? NO_LIMIT : longestKm), limitKm: shares[index].limitKm
    }))
  };
}

/**
 * In half kilometres, from what each other run has in the least of the week,
 * the most tonight's limits hold, and what it has at the top of the week.
 * Rounded up to reach the least, and down where the top or the limits don't hold that.
 */
function averageToTell({ leastKm, mostKm, highKm }: { leastKm: number; mostKm: number; highKm: number }): SeasonRange {
  const low = halfUp(leastKm) <= Math.min(mostKm, highKm) + 1e-6 ? halfUp(leastKm) : halfDown(Math.min(leastKm, highKm));
  return { low, high: Math.max(low, halfDown(Math.min(highKm, mostKm))) };
}

/**
 * The rules have a minimum for the seven days as well. After a run nobody
 * planned it can be more than the half year still has here. Then the runs that
 * could come later belong on these days, and the runs get longer: first inside
 * their own range, and then past it while the cap holds that. A recovery week
 * comes last and never goes past its range. A day without numbers can hold the
 * rest, but not when the timed 5K is on it.
 */
function reachMinimum({ weeks, longRunKm, longestKm }: Lengths, room: Room, { today, floors: { weeklyKm: { minKm } } }: RunningGuardrails): void {
  const test = room.testExtraKm > 0 ? { runs: 1, km: TEST_KM } : { runs: 0, km: 0 };
  const runs = weeks.reduce((sum, { longRuns, others }) => sum + longRuns + others.low, test.runs + (todayCountsAsRun(today) ? 1 : 0));
  if (minKm === null || room.runsElsewhere > test.runs || runs < RUNNING_FLOOR_LIMITS.minRuns) return;
  const fewestKm = (end: "low" | "high") => weeks.reduce((sum, { others, average }) => sum + others.low * average[end], (today?.distanceKm ?? 0) + longRunKm + test.km);
  const mostKm = () => weeks.reduce((sum, { others, average }) => sum + others.high * average.high, longRunKm + test.km);

  const isLight = ({ ask }: ToldWeek) => ask.recoveryKm < NO_LIMIT;
  const inTurn = [...weeks].reverse().sort((a, b) => Number(isLight(a)) - Number(isLight(b)));
  for (const { others } of inTurn) while (others.low < others.high && fewestKm("high") < minKm) others.low += 1;
  while (fewestKm("low") < minKm) {
    const shortestFirst = inTurn.filter(({ others }) => others.low > 0).sort((a, b) => Number(isLight(a)) - Number(isLight(b)) || a.average.low - b.average.low);
    const longer = shortestFirst.find(({ average }) => average.low < average.high)
      ?? shortestFirst.find((week) => !isLight(week) && week.average.low + stepKm <= longestKm && mostKm() + week.others.high * stepKm <= room.capKm);
    if (!longer) return;
    longer.average.low += stepKm;
    longer.average.high = Math.max(longer.average.low, longer.average.high);
  }
}

/** The coach reads this number and the run count of tonight's rules. So the rules never ask for more runs than the half year has on its days and other days can hold. */
export function withSeasonRunCount(guardrails: RunningGuardrails, asks: SeasonWeekAsk[]): RunningGuardrails {
  const { frequency } = guardrails;
  const most = asks.reduce((sum, { runs }) => sum + runs.high, 0);
  const elsewhere = mostRunsElsewhere(asks, guardrails);
  if (!frequency || most + elsewhere >= frequency.minRuns) return guardrails;
  const basis = `${frequency.basis}; the half year has ${plural(most, "run")} on ${elsewhere > 0 ? `its days, and ${plural(elsewhere, "other running day")} ${elsewhere > 1 ? "are" : "is"} left` : "these days"}`;
  return { ...guardrails, frequency: { ...frequency, minRuns: most + elsewhere, basis } };
}
