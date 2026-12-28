import { median } from "./numbers";
import type { RunSummary } from "./types";

/** Other rated runs needed before there is a "usual" to compare with. */
const MIN_RATED_RUNS = 5;

/**
 * A run that felt weak or very weak (feel 1-2), and weaker than this athlete's
 * runs usually feel. The rating comes from Garmin after every run, and some
 * athletes answer "weak" after most of them: for those only "very weak" says
 * something. Weak runs lighten the week, so an ordinary one must not count.
 */
export function feltWorseThanUsual(run: RunSummary, runs: RunSummary[]): boolean {
  const feel = ratedFeel(run);
  if (feel === null || feel > 2) return false;
  const others = runs.filter((other) => other !== run).map(ratedFeel).filter((score): score is number => score !== null);
  return others.length < MIN_RATED_RUNS || feel < median(others);
}

function ratedFeel(run: RunSummary): number | null {
  return typeof run.feelScore === "number" && run.feelScore >= 1 && run.feelScore <= 5 ? run.feelScore : null;
}
