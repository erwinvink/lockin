import { QUALITY_RUN_KINDS } from "./running-phase-limits";
import type { RunKind, RunningWeek } from "./types";

const TO = String.raw`\s*(?:[–-]|to\b|or\b)\s*`;
const orRange = (number: string) => `${number}(?:${TO}${number})?`;
const DIGITS = orRange(String.raw`\d+(?:[.,]\d+)?`);
/** Not the number of a zone, an effort or a week: "Zone 3-4 intervals", "Week 3 hill repeats". */
const NUMBER = String.raw`(?<!\b(?:zone|rpe|(?<!\b(?:this|last|next)\s)week)\s*)(?<!\d${TO})\b${DIGITS}`;
const WORD = orRange("(?:two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|fifty|sixty|ninety)");
/** "Two reps in reserve" is an effort, not an amount. */
const REPS = String.raw`(?:reps?|repetitions?)(?!\s+(?:in reserve|in the tank|left|possible))`;
const PART = `(?:strides?|repeats?|intervals?|hills?|blocks?|rounds?|sets?|efforts|accelerations?|pick-?ups?|sprints?|surges?|${REPS})`;
const LENGTH = "(?:km|kilomet(?:er|re)s?|m|met(?:er|re)s?|h|hours?|min|minutes?|s|sec|seconds?|bpm)";
const UNIT = `(?:${LENGTH}|${PART})`;
/** One word may stand between: "six relaxed strides", "10 hill repeats". Not "two more". */
const WHICH = `(?:(?!(?:more|${LENGTH})\\b)[a-z-]+\\s+)?`;
const CLOCK = String.raw`\d+:\d\d`;
/** "7 km", "6 × 400 m", "75–90 seconds", "40-minute", "7:05–7:15/km", "10 hill repeats". Not "5K", "Zone 2" or "RPE 6". */
const AMOUNT = new RegExp(
  [
    `${DIGITS}\\s*[×x]\\s*${DIGITS}(?:K\\b|\\s*${UNIT}\\b)?`,
    `${CLOCK}(?:\\s*[–-]\\s*${CLOCK})?(?:\\s*(?:min\\b|/\\s*km\\b|per km\\b))?`,
    `${NUMBER}(?:[\\s-]*|\\s+${WHICH})${UNIT}\\b`,
    `\\b${WORD}[\\s-]+${WHICH}${UNIT}\\b`
  ].join("|"),
  "gi"
);
/** What a title loses: "10 hill repeats" is still about hill repeats. */
const TITLE_AMOUNT = new RegExp(`(?:${NUMBER}\\s+|\\b${WORD}[\\s-]+)(?=${WHICH}${PART}\\b)|${AMOUNT.source}`, "gi");
/** Food, rest between sessions and when to stop go by the clock and the body, not by the steps. */
const ADVICE = new RegExp(
  [
    String.raw`\b(?:fuel\w*|eat\w*|breakfast|drink\w*|sip\w*|gels?|carb\w*|salt|water|fluids?)\b`,
    String.raw`\b(?:pain\w*|hurt\w*|ach(?:e|es|ing|y)|sore\w*|stiff\w*|injur\w*|swell\w*|swollen|numb(?:ness)?|dizz\w*|unwell|sick|ill|fever)\b`,
    String.raw`\bhours? (?:before|after|between|apart)\b`,
    String.raw`^(?=.*\bif\b).*\b(?:stop|skip|turn back|walk (?:home|back)|ease off|cut (?:it|the \w+) short|end the (?:run|session))\b`
  ].join("|"),
  "i"
);
/** The fast ones, not how someone runs: "your strides", "short strides uphill". */
const STRIDES = /(?<!\b(?:your|short|shorter|small|smaller|light|lighter)\s)\bstrides\b/i;

const TITLE: Record<RunKind, string> = {
  easy: "Easy run", long: "Long run", recovery: "Recovery run", hills: "Hill repetitions", tempo: "Tempo run", intervals: "Intervals"
};

type Session = RunningWeek["sessions"][number];

/**
 * What to run is in the steps, which the app and the watch share. The caps can
 * still change them after the planner wrote its text, so an amount in its own
 * title, purpose or notes could say something else: it goes. The caps add
 * their notes later. The race keeps its name and race plan.
 */
export function withoutAmounts(week: RunningWeek, raceDayOffset: number | null): RunningWeek {
  return {
    ...week,
    sessions: week.sessions.map((session) => (session.dayOffset === raceDayOffset ? session : {
      ...withSentences(session, saysNoAmount),
      title: titleWithoutAmounts(session.title, session.kind)
    }))
  };
}

/** The words of a run without strides in its steps. */
export function withoutStrides(session: Session): Session {
  const inTitle = /(?:(?:\bwith|\band|\bplus|\+|&|,)\s+(?:[a-z-]+\s+)?)?\bstrides\b/i;
  return {
    ...withSentences(session, (sentence) => !STRIDES.test(sentence)),
    title: inTitle.test(session.title) ? tidyTitle(session.title.replace(inTitle, " "), session.kind) : session.title
  };
}

/** The planner's summary, without the sentences that may no longer be true once a run is not the one it planned. */
export function withSummaryThatHolds(planned: RunningWeek, final: RunningWeek): RunningWeek {
  const holds = final.sessions.length === planned.sessions.length && final.sessions.every((run, index) => {
    const own = planned.sessions[index];
    return run.distanceKm === own.distanceKm && run.kind === own.kind && String(hardParts(run)) === String(plannedHardParts(own));
  });
  if (holds) return final;
  const hasStrides = final.sessions.some((run) => run.steps?.some((step) => step.kind === "stride"));
  return { ...final, summary: sentences(final.summary, (sentence) => saysNoAmount(sentence) && (hasStrides || !STRIDES.test(sentence))) };
}

/** Each repetition, block and stride of a run: its seconds, or else its metres. */
function hardParts({ steps }: Session): number[] {
  return (steps ?? []).flatMap((step) => (step.kind === "work" || step.kind === "stride" ? [step.seconds ?? step.meters] : []));
}

function plannedHardParts({ kind, workout }: Session): number[] {
  return (workout ?? [])
    .filter((line) => line.part === "strides" || (line.part === "run" && QUALITY_RUN_KINDS.has(kind)))
    .flatMap((line) => Array<number>(Math.max(1, Math.round(line.repeats))).fill(line.seconds || line.meters));
}

function withSentences(session: Session, keep: (sentence: string) => boolean): Session {
  return {
    ...session,
    purpose: sentences(session.purpose, keep),
    notes: session.notes.map((note) => sentences(note, keep)).filter((note) => note.length > 0)
  };
}

function sentences(text: string, keep: (sentence: string) => boolean): string {
  return text.split(/(?<=[.!?])\s+/).filter(keep).join(" ").trim();
}

function saysNoAmount(sentence: string): boolean {
  return sentence.search(AMOUNT) < 0 || ADVICE.test(sentence);
}

/** Again until nothing is left: "six 20-second strides" has two. */
function titleWithoutAmounts(title: string, kind: RunKind): string {
  const shorter = title.replace(TITLE_AMOUNT, " ");
  return shorter === title ? title : titleWithoutAmounts(tidyTitle(shorter, kind), kind);
}

function tidyTitle(title: string, kind: RunKind): string {
  const words = title
    .replace(/\(\s*\)/g, " ")
    .replace(/\s+/g, " ")
    // What joined the lost part to the rest: "at", "with", a colon.
    .replace(/^(?:[\s,:;+–-]|(?:at|of|with|and|in|for)\b)+/i, "")
    .replace(/(?:[\s,:;+–-]|\b(?:at|of|with|and|in|for))+$/i, "");
  return words ? words[0].toUpperCase() + words.slice(1) : TITLE[kind];
}
