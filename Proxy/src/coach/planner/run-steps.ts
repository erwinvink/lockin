import { withoutStrides } from "./run-text";
import { QUALITY_RUN_KINDS } from "./running-phase-limits";
import { isTestRun, isTimedRun } from "./speed-goal";
import type { RunningWeek, RunStep, RunWorkoutLine } from "./types";

type Run = Pick<RunningWeek["sessions"][number], "title" | "kind" | "distanceKm" | "durationMinutes" | "target" | "workout">;

/** Repetitions of one leg, with the jog after each. */
type Line = { kind: RunStep["kind"]; repeats: number; leg: Length; jog: Length | null };
type Length = Pick<RunStep, "meters" | "seconds">;

/** The least easy running around the hard part, the shortest main block, and the most a watch workout holds. */
export const RUN_STEP_LIMITS = { firstEasyMeters: 1000, lastEasyMeters: 500, minBlockMeters: 500, maxRepeats: 20, maxSteps: 50 } as const;

/** For a quality run written without them. */
const MISSING_WARMUP_METERS = 1500;
const MISSING_COOLDOWN_METERS = 1000;
/** For repetitions written without a jog. */
const MISSING_JOG_SECONDS = 60;
const DEFAULT_SEC_PER_KM = 360;
/** A stride's time per km as a share of the run's own: 20 seconds is 80 to 100 m. */
const STRIDE_PACE_RATIO = 0.6;

/**
 * The run as the athlete does it: one list of legs for the app, the watch and
 * the coach's own memory. The caps can change a run's distance after the
 * planner wrote its workout, so the easy parts take the difference; a run that
 * became too short loses its strides first, then repetitions.
 */
export function fitRunSteps(run: Run): RunStep[] {
  const total = metersOf(run);
  if (!(total > 0)) return [];
  const lines = linesThatFit(run);
  if (lines) return legsThatAddUp(lines, total);
  if (!QUALITY_RUN_KINDS.has(run.kind)) return oneBlock(run);
  const warmup = roundTo100(total * 0.3);
  const cooldown = roundTo100(total * 0.2);
  const steps: RunStep[] = [
    { kind: "warmup", meters: warmup }, { kind: "work", meters: total - warmup - cooldown }, { kind: "cooldown", meters: cooldown }
  ];
  return steps.filter((step) => step.meters > 0);
}

const metersOf = (run: Run) => Math.round(run.distanceKm * 1000);

/** What the planner wrote, or what such a run has otherwise, as far as it fits in the run's distance. Null when one block is all there is. */
function linesThatFit(run: Run): Line[] | null {
  const total = metersOf(run);
  let lines = linesOf(run) ?? linesOf({ ...run, workout: defaultWorkout(run) });
  while (lines && !fits(lines, total)) lines = shortened(lines, total);
  return lines;
}

/** The whole run in one go. */
function oneBlock(run: Run): RunStep[] {
  const meters = metersOf(run);
  return meters > 0 ? [{ kind: QUALITY_RUN_KINDS.has(run.kind) ? "work" : "run", meters }] : [];
}

/** The workout of a run before it gets longer: a hard run keeps the hard part that fits in the length it has now, so only easy running is added. */
export function workoutToKeep(run: Run): Run["workout"] {
  if (!QUALITY_RUN_KINDS.has(run.kind)) return run.workout;
  const oneWorkBlock = (): Line[] => fitRunSteps(run).filter((step) => step.kind === "work").map(({ meters }) => ({ kind: "work", repeats: 1, leg: { meters }, jog: null }));
  return (linesThatFit(run) ?? oneWorkBlock()).map(({ kind, repeats, leg, jog }) => ({
    part: kind === "warmup" || kind === "cooldown" ? kind : "run", repeats, meters: leg.meters, seconds: leg.seconds ?? 0, jogMeters: jog?.meters ?? 0, jogSeconds: jog?.seconds ?? 0
  }));
}

/** The week with each run's legs, and no talk of strides in a run without them. Race day is the race in one block. */
export function withRunSteps(week: RunningWeek, raceDayOffset: number | null): RunningWeek {
  return {
    ...week,
    sessions: week.sessions.map((session) => {
      if (session.dayOffset === raceDayOffset) return { ...session, steps: oneBlock(session) };
      const steps = fitRunSteps(session);
      return { ...(steps.some((step) => step.kind === "stride") ? session : withoutStrides(session)), steps };
    })
  };
}

const LEG_NAME: Record<RunStep["kind"], string> = {
  warmup: "warm-up", run: "run", work: "at target", stride: "strides", recover: "jog", cooldown: "cool-down"
};

/** "2 km warm-up, 6 × 400 m at target with 200 m jog, 1 km cool-down". */
export function describeSteps(steps: RunStep[]): string {
  const same = (a: RunStep | undefined, b: RunStep) => a !== undefined && a.kind === b.kind && lengthText(a) === lengthText(b);
  const parts: string[] = [];
  for (let at = 0; at < steps.length;) {
    const leg = steps[at];
    const jog = steps[at + 1];
    let repeats = 1;
    if (jog?.kind === "recover") {
      while (same(steps[at + 2 * repeats], leg) && same(steps[at + 2 * repeats - 1], jog)) repeats += 1;
    }
    const text = `${lengthText(leg)} ${LEG_NAME[leg.kind]}`;
    parts.push(repeats > 1 ? `${repeats} × ${text} with ${lengthText(jog)} jog` : text);
    at += 2 * repeats - 1;
  }
  return parts.join(", ");
}

function lengthText({ meters, seconds }: Length): string {
  if (!seconds) return meters >= 1000 ? `${Math.round(meters / 10) / 100} km` : `${meters} m`;
  if (seconds < 120) return `${seconds} s`;
  const rest = seconds % 60;
  return `${Math.floor(seconds / 60)}${rest > 0 ? `:${String(rest).padStart(2, "0")}` : ""} min`;
}

/** The planner's usable lines; null when a run has none, or a quality run has nothing to do at its target. */
function linesOf(run: Run): Line[] | null {
  const quality = QUALITY_RUN_KINDS.has(run.kind);
  const written = (run.workout ?? []).filter((line) => line.repeats >= 1 && (line.meters > 0 || line.seconds > 0));
  // Strides belong to easy runs. In a quality run they are the fast work itself, or they are left out.
  const dropStrides = quality && written.some((line) => line.part === "run");
  const kindOf = (part: RunWorkoutLine["part"]): Line["kind"] => {
    if (part === "warmup" || part === "cooldown") return part;
    if (quality) return "work";
    return part === "run" ? "run" : "stride";
  };
  const lines = written
    .filter((line) => !(dropStrides && line.part === "strides"))
    .map((line): Line => {
      const kind = kindOf(line.part);
      const repeats = Math.min(Math.round(line.repeats), RUN_STEP_LIMITS.maxRepeats);
      const leg = length(line.meters, line.seconds, secPerKm(run, kind));
      const jogSeconds = line.jogSeconds > 0 || line.jogMeters > 0 || repeats === 1 ? line.jogSeconds : MISSING_JOG_SECONDS;
      const jog = line.jogMeters > 0 || jogSeconds > 0 ? length(line.jogMeters, jogSeconds, secPerKm(run, "recover")) : null;
      return { kind, repeats, leg, jog };
    });
  if (lines.length === 0 || (quality && !lines.some((line) => line.kind === "work"))) return null;

  const easyLine = (kind: Line["kind"], meters: number): Line => ({ kind, repeats: 1, leg: { meters }, jog: null });
  if (quality) {
    if (!isEasy(lines[0])) lines.unshift(easyLine("warmup", MISSING_WARMUP_METERS));
    if (!isEasy(lines[lines.length - 1])) lines.push(easyLine("cooldown", MISSING_COOLDOWN_METERS));
  } else if (!lines.some(isEasy)) {
    lines.unshift(easyLine("run", 0));
  }
  return joined(lines);
}

/** A hard run written without usable lines: the timed 5 or 3 km of a test, otherwise a minute hard per km. Empty when one block will do. */
function defaultWorkout(run: Run): RunWorkoutLine[] {
  const line = { part: "run" as const, repeats: 1, meters: 0, seconds: 0, jogMeters: 0, jogSeconds: 0 };
  if (isTimedRun(run)) return [{ ...line, meters: isTestRun(run) ? 5000 : 3000 }];
  if (run.kind !== "intervals" && run.kind !== "hills") return [];
  return [{ ...line, repeats: Math.max(1, Math.round(run.distanceKm)), seconds: 60, jogSeconds: 90 }];
}

function length(meters: number, seconds: number, pace: number): Length {
  const byDistance = meters > 0 ? meters : Math.max(1, Math.round((seconds / pace) * 1000));
  return seconds > 0 ? { meters: byDistance, seconds } : { meters: byDistance };
}

/** What a timed leg covers: the middle of the pace target when the leg has one, otherwise the run's own average, and faster for a stride. */
function secPerKm(run: Run, kind: Line["kind"]): number {
  const { type, low, high } = run.target;
  if ((kind === "work" || kind === "run") && type === "pace" && low > 0 && high > 0) return (low + high) / 2;
  const average = run.durationMinutes > 0 && run.distanceKm > 0 ? (run.durationMinutes * 60) / run.distanceKm : DEFAULT_SEC_PER_KM;
  return kind === "stride" ? average * STRIDE_PACE_RATIO : average;
}

/** Easy running that can be longer or shorter; not repetitions with a walk between them. */
function isEasy(line: Line): boolean {
  return line.repeats === 1 && line.kind !== "work" && line.kind !== "stride";
}

/** Two easy parts in a row are one, and they go by distance, so that the run ends where it was planned. */
function joined(lines: Line[]): Line[] {
  const result: Line[] = [];
  for (const each of lines) {
    const line = isEasy(each) && each.leg.seconds ? { ...each, leg: { meters: Math.max(100, roundTo100(each.leg.meters)) } } : each;
    const before = result[result.length - 1];
    if (before && before.kind === line.kind && isEasy(before) && isEasy(line)) {
      result[result.length - 1] = { ...before, leg: { meters: before.leg.meters + line.leg.meters } };
    } else {
      result.push(line);
    }
  }
  return result;
}

/** Written out: the jog comes after each repetition, also before the next set, but not before easy running or the end. */
function legsOf(lines: Line[]): RunStep[] {
  return lines.flatMap((line, index) => {
    const next = lines[index + 1];
    return Array.from({ length: line.repeats }, (_, repetition): RunStep[] => {
      const leg = { kind: line.kind, ...line.leg };
      const more = repetition < line.repeats - 1 || (next !== undefined && !isEasy(line) && !isEasy(next));
      return more && line.jog ? [leg, { kind: "recover", ...line.jog }] : [leg];
    }).flat();
  });
}

function fits(lines: Line[], total: number): boolean {
  return hardMeters(lines) + leastEasyMeters(lines) <= total && legsOf(lines).length <= RUN_STEP_LIMITS.maxSteps;
}

function hardMeters(lines: Line[]): number {
  return sum(legsOf(lines)) - sum(lines.filter(isEasy).map((line) => line.leg));
}

/** The least each easy part keeps: never more than the planner wrote. */
function leastMeters(lines: Line[]): number[] {
  const { firstEasyMeters, lastEasyMeters } = RUN_STEP_LIMITS;
  return lines.filter(isEasy).map((line, index) => Math.min(line.leg.meters, index === 0 ? firstEasyMeters : lastEasyMeters));
}

function leastEasyMeters(lines: Line[]): number {
  return leastMeters(lines).reduce((total, meters) => total + meters, 0);
}

/** One step shorter: without strides, then a repetition less, then a shorter main block. Null when nothing is left to give up. */
function shortened(lines: Line[], total: number): Line[] | null {
  if (lines.some((line) => line.kind === "stride")) return joined(lines.filter((line) => line.kind !== "stride"));
  const last = lines.map((line) => line.repeats > 1).lastIndexOf(true);
  if (last >= 0) return joined(lines.map((line, index) => (index === last ? { ...line, repeats: line.repeats - 1 } : line)));
  const block = lines.map((line) => line.kind).lastIndexOf("work");
  if (block < 0) return null;
  const others = lines.filter((_, index) => index !== block);
  if (others.some((line) => line.kind === "work")) return others;
  const meters = Math.floor((total - leastEasyMeters(lines)) / 100) * 100;
  if (meters < RUN_STEP_LIMITS.minBlockMeters) return null;
  return lines.map((line, index) => (index === block ? { ...line, leg: { meters } } : line));
}

/** The legs, with the difference to the run's distance taken by the easy parts, the last one first. */
function legsThatAddUp(lines: Line[], total: number): RunStep[] {
  const easy = lines.filter(isEasy);
  const least = leastMeters(lines);
  const room = total - hardMeters(lines);
  const timed = legsOf(lines).some((leg) => leg.seconds);
  // A timed leg's metres are an estimate: it takes the odd ones, a jog if there is one, so that the easy parts are round numbers when there is room.
  const odd = timed ? room % 100 : 0;
  let difference = room - odd - sum(easy.map((line) => line.leg));
  const meters = easy.map((line) => line.leg.meters);
  for (let index = easy.length - 1; index >= 0; index -= 1) {
    const next = Math.max(least[index], meters[index] + difference);
    difference -= next - meters[index];
    meters[index] = next;
  }
  const legs = legsOf(lines.map((line) => (isEasy(line) ? { ...line, leg: { meters: meters[easy.indexOf(line)] } } : line)));
  const firstTimed = legs.find((leg) => leg.seconds && leg.kind === "recover") ?? legs.find((leg) => leg.seconds);
  if (firstTimed) firstTimed.meters += odd + difference;
  return legs.filter((leg) => leg.meters > 0);
}

function sum(lengths: Length[]): number {
  return lengths.reduce((total, { meters }) => total + meters, 0);
}

function roundTo100(meters: number): number {
  return Math.round(meters / 100) * 100;
}
