import { trainingWeekAt } from "./training-weeks";
import type { CoachContext, CoachRequest } from "./types";

/**
 * The plan block the planned week belongs to, as `{ block }` to spread into
 * the coach context; empty when the app sent no (or an unreadable) block
 * start. A start after weekStart (clock skew) still reads as week 1.
 */
export function planBlockContext(
  request: Pick<CoachRequest, "planBlockStartedAt" | "weekStart" | "timeZone">
): Pick<CoachContext, "block"> {
  const at = trainingWeekAt(request, request.weekStart);
  return at ? { block: { startedAt: request.planBlockStartedAt as string, weekInBlock: at.week } } : {};
}
