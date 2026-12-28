import type { RunKind, RunningWeek } from "./types";

const NUMBER = String.raw`\d+(?:[.,]\d+)?(?:\s*[–-]\s*\d+(?:[.,]\d+)?)?`;
const UNIT = "(?:km|kilomet(?:er|re)s?|m|met(?:er|re)s?|h|hours?|min|minutes?|s|sec|seconds?|bpm|reps?|repetitions?|strides?)";
const CLOCK = String.raw`\d+:\d\d`;
/** "7 km", "6 × 400 m", "75–90 seconds", "40-minute", "7:05–7:15/km". Not "5K", "Zone 2" or "RPE 6". */
const AMOUNT = new RegExp(
  [`\\d+\\s*[×x]\\s*${NUMBER}(?:\\s*${UNIT}\\b)?`, `${CLOCK}(?:\\s*[–-]\\s*${CLOCK})?(?:\\s*(?:min\\b|/\\s*km\\b|per km\\b))?`, `${NUMBER}[\\s-]*${UNIT}\\b`].join("|"),
  "gi"
);

const TITLE: Record<RunKind, string> = {
  easy: "Easy run", long: "Long run", recovery: "Recovery run", hills: "Hill repetitions", tempo: "Tempo run", intervals: "Intervals"
};

/**
 * What to run is in the steps, which the app and the watch share. The caps can
 * still change them after the planner wrote its text, so an amount in its own
 * title or notes could say something else: it goes. The caps add their notes
 * later, with the amounts that count. The race keeps its name and race plan.
 */
export function withoutAmounts(week: RunningWeek, raceDayOffset: number | null): RunningWeek {
  return {
    ...week,
    sessions: week.sessions.map((session) => (session.dayOffset === raceDayOffset ? session : {
      ...session,
      title: titleWithoutAmounts(session.title, session.kind),
      notes: session.notes.map(noteWithoutAmounts).filter((note) => note.length > 0)
    }))
  };
}

function noteWithoutAmounts(note: string): string {
  return note.split(/(?<=[.!?])\s+/).filter((sentence) => sentence.search(AMOUNT) < 0).join(" ").trim();
}

function titleWithoutAmounts(title: string, kind: RunKind): string {
  if (title.search(AMOUNT) < 0) return title;
  const words = title
    .replace(AMOUNT, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\s+/g, " ")
    // What joined the amount to the rest: "at", "with", a colon.
    .replace(/^(?:[\s,:;+–-]|(?:at|of|with|and|in|for)\b)+/i, "")
    .replace(/(?:[\s,:;+–-]|\b(?:at|of|with|and|in|for))+$/i, "");
  return words ? words[0].toUpperCase() + words.slice(1) : TITLE[kind];
}
