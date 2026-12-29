import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { ASTRA, astraPrice } from "./openai-pricing";
import type { CoachAccess } from "./coach-access";
import type { CoachRequest } from "./coach/planner/types";

// Only fixed messages from the spending guard may be shown by the paid CLI.
export class PaidTestBlocked extends Error {}

export const TEST_MODEL = ASTRA;
export const TEST_OUTPUT_LIMIT = 4096;
const MAX_MICRO_USD = 1_000_000;
const validityMs = 15 * 60_000;

// Simulations sometimes replace Date.now() and new Date() to replay old weeks.
// Keep the spend window on the system clock regardless of the simulated date.
function timestamp(): string {
  return new Date(performance.timeOrigin + performance.now()).toISOString();
}

export type TestBudget = {
  logPath: string;
  check: (phase: string) => void;
  reserve: (inputTokens: number, phase: string) => number;
};

// Exclusive creation, outside all worktrees. A crash, a retry, an unanswered
// call or a second process cannot get the same day's dollar a second time.
export function claimTestBudget(directory: string): TestBudget {
  const started = performance.now();
  const day = timestamp().slice(0, 10);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const logPath = join(directory, day + ".jsonl");
  const approved = { type: "paid_test_approved", at: timestamp(), maxUSD: 1, model: TEST_MODEL };
  try {
    writeFileSync(logPath, JSON.stringify(approved) + "\n", { flag: "wx", mode: 0o600, flush: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new PaidTestBlocked("Today's paid test slot has already been claimed. No model request sent.");
    }
    throw error;
  }
  let remaining = MAX_MICRO_USD;
  const phases = new Set<string>();
  function check(phase: string): void {
    if (performance.now() - started >= validityMs || timestamp().slice(0, 10) !== day) {
      throw new PaidTestBlocked("Paid test approval expired.");
    }
    if (!/^(running|strength)_(initial|repair)$/.test(phase) || phases.has(phase)) {
      throw new PaidTestBlocked("Only one synthetic week is approved.");
    }
    if (remaining <= TEST_OUTPUT_LIMIT * astraPrice.output) {
      throw new PaidTestBlocked("Paid test budget exhausted before model call.");
    }
  }
  return {
    logPath, check,
    reserve(inputTokens, phase) {
      check(phase);
      if (!Number.isSafeInteger(inputTokens) || inputTokens < 1 || inputTokens > 272_000) {
        throw new PaidTestBlocked("Missing or unsupported paid test input token count.");
      }
      // Standard Astra, integer microdollars. Even if every input token is
      // a 12-hour cache write and all output tokens are used, stay under $1.
      const ceiling = inputTokens * astraPrice.write12h + TEST_OUTPUT_LIMIT * astraPrice.output;
      if (ceiling > remaining) throw new PaidTestBlocked("Paid test budget exhausted before model call.");
      remaining -= ceiling;
      phases.add(phase);
      appendFileSync(logPath, JSON.stringify({
        type: "paid_test_reservation", at: timestamp(), phase, inputTokens,
        maxOutputTokens: TEST_OUTPUT_LIMIT, reservedMicroUSD: ceiling, remainingMicroUSD: remaining
      }) + "\n", { flush: true });
      return ceiling;
    }
  };
}

// Never forward tools, images, fast service tiers or uncontrolled response
// options. The token counter sees the same text and schema as generation.
export async function boundedTestBody(
  access: Extract<CoachAccess, { mode: "paid-test" }>,
  body: Record<string, unknown>, phase: string, fetchImpl: typeof fetch, signal: AbortSignal
): Promise<{ payload: Record<string, unknown>; ceiling: number }> {
  access.budget.check(phase);
  if (body.model !== TEST_MODEL || !Array.isArray(body.input) || body.input.length !== 2 ||
      !body.input.every((m, i) => m?.role === (i === 0 ? "developer" : "user") && typeof m.content === "string")) {
    throw new PaidTestBlocked("Paid tests only accept the standard synthetic coach requests.");
  }
  const input = body.input.map(({ role, content }) => ({ role, content }));
  const countBody = { model: TEST_MODEL, input, text: body.text };
  const counted = await fetchImpl("https://api.openai.com/v1/responses/input_tokens", {
    method: "POST", redirect: "error", signal,
    headers: { authorization: `Bearer ${access.key}`, "content-type": "application/json" },
    body: JSON.stringify(countBody)
  });
  if (!counted.ok) throw new PaidTestBlocked("Could not verify input size. Paid generation blocked.");
  const tokens = (await counted.json() as { input_tokens: number }).input_tokens;
  signal.throwIfAborted();
  const ceiling = access.budget.reserve(tokens, phase);
  const payload = {
    ...countBody, store: false, service_tier: "default", max_output_tokens: TEST_OUTPUT_LIMIT, reasoning: { effort: "medium" }
  };
  return { payload, ceiling };
}

export function syntheticWeek(now = new Date()): CoachRequest {
  const day = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset)).toISOString();
  return {
    model: TEST_MODEL, profileNotes: "", timeZone: "UTC", weekStart: day(0), targetDate: day(180),
    baseline: { pullUps: 8, pushUps: 25, plankSeconds: 60 },
    goals: { pullUps: 14, pushUps: 45, plankSeconds: 100 },
    weeklySessions: 1, equipment: ["pullUpBar"], trainingLogs: [], plannedSessions: [],
    running: {
      raceGoal: { name: "Test 5K", distanceKm: 5, elevationGainM: 0, raceDate: day(70) },
      baselineWeeklyKm: 15, longestRecentRunKm: 6, runningDays: [], runningDayOffsets: [], recentRuns: []
    }
  };
}
