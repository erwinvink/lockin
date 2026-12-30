import { PlanOvertakenError, type Generated } from "./plan-pipeline";
import { blocksToDecide, seasonProblems, writeSeason, type SeasonAnswer } from "./planner/season-answer";
import type { SeasonOutline } from "./planner/season-outline";
import { seasonRequestPayload } from "./planner/season-request";
import { seasonSketch, type Sketch, type SketchDay } from "./planner/season-sketch";
import { fitsTonight, reviewedOutline, seasonBasis, seasonReview, type SeasonReason } from "./planner/season-review";
import { dayOfMidnight, mondayOf, weekdayOf, type DayKey } from "./planner/training-weeks";
import type { CoachContext, CoachRequest } from "./planner/types";

/**
 * The season step of a plan, before the running and strength week: does the
 * half-year outline still hold? Most nights it does and nobody is asked. With
 * a reason the season coach is called once, with one repair. Whatever goes
 * wrong here, the last good outline stays and the weekly plan goes on. Only a
 * plan that was overtaken by a newer one stops here.
 */
export type SeasonState = {
  outline: SeasonOutline | null;
  /**
   * The questions to the season coach that have no answer yet: the ones of
   * today, and the one that comes back every day. A question is noted before
   * the call, so a retry of the weekly plan, a restart or a goal that goes
   * back and forth does not ask (and pay) again on the same day.
   */
  asked: SeasonQuestion[];
};

export type SeasonQuestion = { on: DayKey; about: string; times: number };

/**
 * An answer that is on its way, or that came in and is not stored yet. A newer
 * plan with the same question takes it and does not ask again; from then on
 * `isWanted` is that plan's.
 */
type AnswerUnderway = { answer: Promise<Answer>; isWanted: () => Promise<boolean> };

export const SEASON_CALL_LIMITS = {
  /** After this many days without a usable answer, the same question is asked on Mondays only. */
  dailyTries: 3,
  /** For the call and its repair together. Nobody waits for the plan of the night; the app waits for the others. */
  deadlineMs: { nightly: 10 * 60_000, waiting: 5 * 60_000 },
  /** Less time than this is not enough for a repair. */
  repairNeedsMs: 60_000
} as const;

export type SeasonCall = { payload: Record<string, unknown>; blockCount: number; repair: boolean; timeoutMs: number };

export type SeasonStepDeps = {
  request: CoachRequest;
  context: CoachContext;
  /** Changes the stored season of this athlete. Changes run one after the other; an overtaken plan may change nothing (PlanOvertakenError). */
  update: <T>(change: (state: SeasonState) => T) => Promise<T>;
  /** False when a newer plan was asked for in the meantime. */
  isWanted: () => Promise<boolean>;
  /** The answers that no plan of this athlete has stored yet, by day and question. Every plan of the athlete gets the same map. */
  underway: Map<string, AnswerUnderway>;
  generate: (call: SeasonCall) => Promise<Generated<SeasonAnswer>>;
  record: (phase: string, messages: string[], repairAttempt: boolean) => Promise<void>;
  log: (line: string) => void;
  deadlineMs: number;
  clock?: () => number;
};

/** The outline that tonight's week can lean on, or null when there is none for these goals, days and plan. */
export async function runSeasonStep(deps: SeasonStepDeps): Promise<SeasonOutline | null> {
  const { request, context } = deps;
  try {
    const { usable, previous, question } = await deps.update((state) => reviewSeason(state, request, context));
    if (!question) return usable;
    const { reasons, about, key } = question;
    const answer = await answerTo(deps, previous, question);
    if (!answer) return usable;
    if (!answer.ok) {
      deps.log(`season outline: no usable answer (${kindsOf(reasons)}): ${answer.message}`);
      return usable;
    }
    const { outline, notes } = await deps.update((state) => {
      const written = writeSeason({ request, context, answer: answer.value, previous, reasons });
      state.outline = written.outline;
      state.asked = state.asked.filter((other) => other.about !== about);
      return written;
    });
    // Only now the answer is used up: a plan that was overtaken, or a write that failed, leaves it to the next plan.
    deps.underway.delete(key);
    deps.log(`season outline: written (${kindsOf(reasons)}), ${answer.repairs} repair attempt(s), ${notes.length} amount(s) changed.`);
    for (const note of notes) deps.log(`  - ${note}`);
    return outline;
  } catch (error) {
    if (error instanceof PlanOvertakenError) throw error;
    deps.log(`season outline: skipped: ${messageOf(error)}`);
    return null;
  }
}

/** The stored outline, when it was written for these goals, days and this plan. */
export function outlineFor(state: SeasonState | undefined, request: CoachRequest, context: CoachContext): SeasonOutline | null {
  const outline = state?.outline ?? null;
  return outline && fitsTonight(seasonReview(outline, request, context)) ? outline : null;
}

/** The weeks after a plan. They are a preview, so a plan never fails on them. */
export function sketchAfterPlan(input: Sketch, log: (line: string) => void): SketchDay[] {
  try {
    return seasonSketch(input);
  } catch (error) {
    log(`season sketch: left out: ${messageOf(error)}`);
    return [];
  }
}

type Question = {
  reasons: SeasonReason[];
  about: string;
  /** The day and the question, for the answers that are on their way. */
  key: string;
  /** False when it was asked before and waits for another day. */
  mayAsk: boolean;
};
type Review = { usable: SeasonOutline | null; previous: SeasonOutline | null; question: Question | null };

/** Looks at the stored outline and notes the question when there is one to ask. */
function reviewSeason(state: SeasonState, request: CoachRequest, context: CoachContext): Review {
  const today = dayOfMidnight(request.weekStart, request.timeZone);
  if (today === null || blocksToDecide(request, context) === 0) {
    state.outline = null;
    state.asked = [];
    return { usable: null, previous: null, question: null };
  }
  const ofToday = state.asked.filter((question) => question.on === today);
  const reasons = seasonReview(state.outline, request, context);
  const previous = state.outline;
  if (reasons.length === 0) {
    if (previous && previous.reviewedOn < mondayOf(today)) state.outline = reviewedOutline(previous, request, context);
    state.asked = ofToday;
    return { usable: state.outline, previous: state.outline, question: null };
  }
  const usable = fitsTonight(reasons) ? previous : null;
  // Another goal, week or plan makes it another question, which counts from the start.
  const { planBlockId, planStartedOn, goals, race, days } = seasonBasis(request, context);
  const about = JSON.stringify({ why: reasons.map((reason) => reason.kind), planBlockId, planStartedOn, goals, race, days });
  const before = state.asked.find((question) => question.about === about);
  const mayAsk = !before || (before.on !== today && (before.times < SEASON_CALL_LIMITS.dailyTries || weekdayOf(today) === 0));
  state.asked = [
    ...ofToday.filter((question) => question.about !== about),
    mayAsk ? { on: today, about, times: (before?.times ?? 0) + 1 } : before!
  ];
  return { usable, previous, question: { reasons, about, key: `${today} ${about}`, mayAsk } };
}

type Answer = { ok: true; value: SeasonAnswer; repairs: number } | { ok: false; message: string };

/** The answer to this question: asked now, or the one an earlier plan asked for. Null when it was asked before and is not coming. */
async function answerTo(deps: SeasonStepDeps, previous: SeasonOutline | null, { reasons, key, mayAsk }: Question): Promise<Answer | null> {
  const underway = deps.underway.get(key);
  if (underway) {
    deps.log("season outline: an earlier plan asked this question already, so this one takes its answer.");
    underway.isWanted = deps.isWanted;
    return underway.answer;
  }
  if (!mayAsk) return null;
  // What nobody came for on an earlier day is of no use any more.
  for (const other of deps.underway.keys()) if (other.slice(0, 10) !== key.slice(0, 10)) deps.underway.delete(other);
  const isWanted = () => deps.underway.get(key)?.isWanted() ?? deps.isWanted();
  const answer = askSeasonCoach({ ...deps, isWanted }, previous, reasons).catch((error: unknown): Answer => ({ ok: false, message: messageOf(error) }));
  deps.underway.set(key, { answer, isWanted: deps.isWanted });
  const { ok } = await answer;
  if (!ok) deps.underway.delete(key);
  return answer;
}

async function askSeasonCoach(deps: SeasonStepDeps, previous: SeasonOutline | null, reasons: SeasonReason[]): Promise<Answer> {
  const { request, context } = deps;
  const clock = deps.clock ?? Date.now;
  const until = clock() + deps.deadlineMs;
  const blockCount = blocksToDecide(request, context);
  const ask = async (timeoutMs: number, repair?: { messages: string[]; previousAnswer: SeasonAnswer }) => {
    const reply = await deps.generate({ payload: seasonRequestPayload({ request, context, previous, reasons, repair }), blockCount, repair: Boolean(repair), timeoutMs });
    return reply.ok ? { ...reply, problems: seasonProblems(reply.value, blockCount, request.running?.raceGoal.distanceKm ?? 0) } : reply;
  };

  const first = await ask(deps.deadlineMs);
  if (!first.ok) return { ok: false, message: `HTTP ${first.status} ${first.body.slice(0, 300)}` };
  const messages = [...first.problems.wrong, ...first.problems.untidy];
  if (messages.length === 0) return { ok: true, value: first.value, repairs: 0 };

  await deps.record("season_initial_validation", messages, false);
  if (!(await deps.isWanted())) return { ok: false, message: "a newer plan was asked for, so there was no repair." };
  const left = until - clock();
  // The first answer is good enough to draw when only its texts need work, so a repair that fails is no loss.
  const second = left < SEASON_CALL_LIMITS.repairNeedsMs ? null : await ask(left, { messages, previousAnswer: first.value }).catch(() => null);
  if (second?.ok) {
    const { wrong, untidy } = second.problems;
    if (wrong.length + untidy.length > 0) await deps.record("season_repair_validation", [...wrong, ...untidy], true);
    if (wrong.length === 0) return { ok: true, value: second.value, repairs: 1 };
  }
  return first.problems.wrong.length === 0
    ? { ok: true, value: first.value, repairs: second ? 1 : 0 }
    : { ok: false, message: first.problems.wrong.join(" ") };
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const kindsOf = (reasons: SeasonReason[]) => reasons.map((reason) => reason.kind).join(", ");
