import type { RunKind, RunningWeek } from "./types";

const NUMBER = String.raw`\d+(?:[.,]\d+)?(?:\s*[–-]\s*\d+(?:[.,]\d+)?)?`;
const WORD = "(?:two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|fifty|sixty|ninety)";
/** "Two reps in reserve" is an effort, not an amount. */
const REPS = String.raw`(?:reps?|repetitions?)(?!\s+(?:in reserve|left|possible))`;
const UNIT = `(?:km|kilomet(?:er|re)s?|m|met(?:er|re)s?|h|hours?|min|minutes?|s|sec|seconds?|bpm|strides?|${REPS})`;
const CLOCK = String.raw`\d+:\d\d`;
/** "7 km", "6 × 400 m", "75–90 seconds", "40-minute", "7:05–7:15/km", "six relaxed strides". Not "5K", "Zone 2" or "RPE 6". */
const AMOUNT = new RegExp(
  [
    `\\d+\\s*[×x]\\s*${NUMBER}(?:\\s*${UNIT}\\b)?`,
    `${CLOCK}(?:\\s*[–-]\\s*${CLOCK})?(?:\\s*(?:min\\b|/\\s*km\\b|per km\\b))?`,
    `${NUMBER}[\\s-]*${UNIT}\\b`,
    `\\b${WORD}[\\s-]+(?:(?!more\\b)[a-z-]+\\s+)?${UNIT}\\b`
  ].join("|"),
  "gi"
);
/** When to eat and drink goes by the clock, not by the steps. */
const FOOD = /\b(?:fuel\w*|eat\w*|drink\w*|sip\w*|gels?|carb\w*|water|fluids?)\b/i;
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
      title: session.title.search(AMOUNT) < 0 ? session.title : tidyTitle(session.title.replace(AMOUNT, " "), session.kind)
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

/** The planner's summary, without the sentences that may no longer be true once a limit changed a run. */
export function withSummaryThatHolds(planned: RunningWeek, final: RunningWeek): RunningWeek {
  const changed = final.sessions.some(({ distanceKm, kind }, index) =>
    distanceKm !== planned.sessions[index]?.distanceKm || kind !== planned.sessions[index]?.kind);
  return changed ? { ...final, summary: sentences(final.summary, saysNoAmount) } : final;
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
  return sentence.search(AMOUNT) < 0 || FOOD.test(sentence);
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
