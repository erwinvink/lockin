import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { coachTransport, type CoachAccess } from "./coach-access";
import { boundedTestBody, PaidTestBlocked } from "./paid-test";
import { extractOpenAIUsage, estimateOpenAICostUSD, type OpenAIUsageMetrics } from "./openai-pricing";
export { extractOpenAIUsage, estimateOpenAICostUSD, type OpenAIUsageMetrics } from "./openai-pricing";

export type OpenAIRequestTelemetry = {
  route: string;
  phase: string;
  model: string;
  userId?: string;
  contextState?: string;
  hasRunning?: boolean;
  hasGarmin?: boolean;
  repairAttempt?: boolean;
};

type OpenAITelemetryEvent = {
  type: "openai_response_start" | "openai_response_finish" | "coach_validation_failure";
  at: string;
  id: string;
  route: string;
  phase: string;
  model: string;
  userHash?: string;
  contextState?: string;
  hasRunning?: boolean;
  hasGarmin?: boolean;
  repairAttempt?: boolean;
  mode?: CoachAccess["mode"];
  request?: OpenAIRequestSummary;
  durationMs?: number;
  httpStatus?: number;
  ok?: boolean;
  usage?: OpenAIUsageMetrics;
  cacheHitRate?: number | null;
  estimatedCostUSD?: number | null;
  estimatedCostModel?: string | null;
  validationMessages?: string[];
  error?: string;
  errorBodyChars?: number;
};

export type OpenAIResponseFetchResult =
  | { ok: true; status: number; json: unknown }
  | { ok: false; status: number; body: string };

export type OpenAIRequestSummary = {
  bodyBytes: number;
  inputMessageCount: number | null;
  systemContentChars: number;
  userContentChars: number;
  schemaName: string | null;
  schemaBytes: number | null;
};

// One Responses call may not run longer than this (OPENAI_TIMEOUT_MS): a plan
// can take a few minutes of reasoning. The auto-plan
// "stuck in generating" cutoff in coach/auto-plan.ts is derived from it.
export const DEFAULT_OPENAI_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_POLL_INTERVAL_MS = 3_000;
const RESPONSES_URL = "https://api.openai.com/v1/responses";

export type OpenAIFetchOptions = {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /**
   * Run the response in OpenAI's background mode and poll for it. Long
   * reasoning then never hangs on one open connection (Node's fetch gives up
   * after 5 minutes without response headers).
   */
  background?: boolean;
  pollIntervalMs?: number;
};

export function openAITimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const configured = Number(env.OPENAI_TIMEOUT_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_OPENAI_TIMEOUT_MS;
}

export async function fetchOpenAIResponse(
  access: CoachAccess,
  body: Record<string, unknown>,
  telemetry: OpenAIRequestTelemetry,
  options: OpenAIFetchOptions = {}
): Promise<OpenAIResponseFetchResult> {
  // A raw API key (including old direct script calls) never grants access.
  if ((access?.mode !== "hosted" && access?.mode !== "paid-test") || !access.key ||
      body.model !== telemetry.model) {
    throw new Error("OpenAI request blocked. Use the offline coach.");
  }
  const id = randomUUID();
  const startedAt = Date.now();
  const request = summarizeOpenAIRequestBody(body);
  const timeoutMs = options.timeoutMs ?? openAITimeoutMs();
  const fetchImpl = coachTransport(access, options.fetchImpl);
  await writeTelemetryEvent(baseEvent("openai_response_start", id, telemetry, { request }), access);

  const controller = new AbortController();
  const headers = { authorization: `Bearer ${access.key}`, "content-type": "application/json" };
  let responseId: string | null = null;
  let timer: NodeJS.Timeout | undefined;
  let lastResponse: unknown;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      resolve("timeout");
      controller.abort(new Error("OpenAI request timed out"));
    }, timeoutMs);
  });
  const exchange = async (): Promise<OpenAIResponseFetchResult> => {
    const reservation = access.mode === "paid-test"
      ? await boundedTestBody(access, body, telemetry.phase, fetchImpl, controller.signal)
      : null;
    const payload = reservation?.payload ?? body;
    controller.signal.throwIfAborted();
    const response = await fetchImpl(RESPONSES_URL, {
      method: "POST", redirect: "error", headers,
      body: JSON.stringify(options.background ? { ...payload, background: true } : payload),
      signal: controller.signal
    });
    if (!response.ok) return { ok: false, status: response.status, body: await response.text() };

    lastResponse = await response.json();
    if (options.background) {
      responseId = isRecord(lastResponse) && typeof lastResponse.id === "string" ? lastResponse.id : null;
      lastResponse = await pollBackgroundResponse(lastResponse, {
        fetchImpl, headers, signal: controller.signal,
        intervalMs: options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
      });
    }
    if (options.background || access.mode === "paid-test") {
      const status = isRecord(lastResponse) ? lastResponse.status : null;
      if (status !== "completed") {
        return { ok: false, status: 502, body: JSON.stringify({
          error: `OpenAI response ended as ${String(status)}.`, detail: backgroundFailureDetail(lastResponse)
        }) };
      }
    }
    if (reservation) {
      const reported = estimateOpenAICostUSD(telemetry.model, extractOpenAIUsage(lastResponse));
      if (!reported || reported.usd > reservation.ceiling / 1_000_000) {
        throw new PaidTestBlocked("Unexpected or missing usage. Paid test stopped. Check the usage log.");
      }
    }
    return { ok: true, status: response.status, json: lastResponse };
  };

  let result: OpenAIResponseFetchResult | undefined;
  let blocked: string | undefined;
  try {
    const outcome = await Promise.race([exchange(), timedOut]);
    if (outcome === "timeout") {
      if (responseId) {
        // A background response can still cost money after a local timeout.
        void fetchImpl(`${RESPONSES_URL}/${encodeURIComponent(responseId)}/cancel`, {
          method: "POST", redirect: "error", headers, signal: AbortSignal.timeout(10_000)
        }).catch(() => undefined);
      }
      const error = `OpenAI request timed out after ${Math.round(timeoutMs / 1000)}s.`;
      result = { ok: false, status: 504, body: JSON.stringify({ error }) };
    } else {
      result = outcome;
    }
    return result;
  } catch (error) {
    if (error instanceof PaidTestBlocked) blocked = error.message;
    throw error;
  } finally {
    clearTimeout(timer);
    // Write once, including billed incomplete answers. Unknown usage stays
    // unknown. A late network reply must not write a second finish event.
    const usage = extractOpenAIUsage(lastResponse);
    const cost = estimateOpenAICostUSD(telemetry.model, usage);
    await writeTelemetryEvent(baseEvent("openai_response_finish", id, telemetry, {
      request, durationMs: Date.now() - startedAt, httpStatus: result?.status,
      ok: result?.ok ?? false, usage, cacheHitRate: cacheHitRate(usage),
      estimatedCostUSD: cost?.usd ?? null, estimatedCostModel: cost?.model ?? null,
      errorBodyChars: result?.ok === false ? result.body.length : undefined,
      error: blocked ?? (!result ? "request failed" : result.status === 504 ? "timeout" : undefined)
    }), access);
  }
}

/** Polls a background response until it leaves queued/in_progress. A dropped or refused poll is tried again. */
async function pollBackgroundResponse(
  initial: unknown,
  options: { fetchImpl: typeof fetch; headers: Record<string, string>; signal: AbortSignal; intervalMs: number }
): Promise<unknown> {
  let current = initial;
  while (isRecord(current) && (current.status === "queued" || current.status === "in_progress")) {
    await new Promise((resolve) => setTimeout(resolve, options.intervalMs));
    options.signal.throwIfAborted();
    try {
      const poll = await options.fetchImpl(`${RESPONSES_URL}/${encodeURIComponent(String(current.id))}`, {
        headers: options.headers, redirect: "error",
        signal: AbortSignal.any([options.signal, AbortSignal.timeout(30_000)])
      });
      if (poll.ok) {
        current = await poll.json();
      } else if (poll.status >= 400 && poll.status < 500 && poll.status !== 408 && poll.status !== 429) {
        throw new BackgroundPollError(`OpenAI refused the poll with HTTP ${poll.status}.`);
      }
    } catch (error) {
      if (options.signal.aborted || error instanceof BackgroundPollError) throw error;
    }
  }
  return current;
}

class BackgroundPollError extends Error {}

function backgroundFailureDetail(response: unknown): unknown {
  if (!isRecord(response)) return null;
  return response.error ?? response.incomplete_details ?? null;
}

export async function recordCoachValidationFailure(
  access: CoachAccess,
  telemetry: OpenAIRequestTelemetry,
  messages: string[]
): Promise<void> {
  if (access.mode === "mock") return;
  await writeTelemetryEvent(
    baseEvent("coach_validation_failure", randomUUID(), telemetry, { validationMessages: messages }),
    access
  );
}

export function summarizeOpenAIRequestBody(body: Record<string, unknown>): OpenAIRequestSummary {
  const input = Array.isArray(body.input) ? body.input : null;
  const messages = input?.filter(isRecord) ?? [];
  const contentChars = (role: string) =>
    messages
      .filter((message) => message.role === role && typeof message.content === "string")
      .reduce((total, message) => total + String(message.content).length, 0);
  const format = isRecord(body.text) && isRecord(body.text.format) ? body.text.format : null;
  const schemaName = typeof format?.name === "string" ? format.name : null;
  const schemaBytes = format ? Buffer.byteLength(JSON.stringify(format), "utf8") : null;

  return {
    bodyBytes: Buffer.byteLength(JSON.stringify(body), "utf8"),
    inputMessageCount: input ? input.length : null,
    systemContentChars: contentChars("system") + contentChars("developer"),
    userContentChars: contentChars("user"),
    schemaName,
    schemaBytes
  };
}

function baseEvent(
  type: OpenAITelemetryEvent["type"],
  id: string,
  telemetry: OpenAIRequestTelemetry,
  extra: Partial<OpenAITelemetryEvent> = {}
): OpenAITelemetryEvent {
  return {
    type,
    at: new Date().toISOString(),
    id,
    route: telemetry.route,
    phase: telemetry.phase,
    model: telemetry.model,
    userHash: telemetry.userId ? hashUserId(telemetry.userId) : undefined,
    contextState: telemetry.contextState,
    hasRunning: telemetry.hasRunning,
    hasGarmin: telemetry.hasGarmin,
    repairAttempt: telemetry.repairAttempt,
    ...extra
  };
}

// Real requests always leave an audit trail. An unavailable log blocks a
// new request. A paid test always uses the same file as its reservations.
async function writeTelemetryEvent(event: OpenAITelemetryEvent, access: CoachAccess): Promise<void> {
  event.mode = access.mode;
  const path = access.mode === "paid-test" ? access.budget.logPath :
    resolve(process.env.OPENAI_TELEMETRY_PATH?.trim() || ".data/openai-usage.jsonl");
  try {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const flags = constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
    const file = await open(path, access.mode === "paid-test" ? flags : flags | constants.O_CREAT, 0o600);
    try {
      if (!(await file.stat()).isFile()) throw new Error("Expected a regular usage file.");
      await file.writeFile(JSON.stringify(event) + "\n");
      await file.sync();
    } finally {
      await file.close();
    }
  } catch {
    console.error("openai.telemetry_write_failed", JSON.stringify(compactConsoleEvent(event)));
    throw new Error("OpenAI usage log unavailable. Check storage before sending another request.");
  }
  if (process.env.OPENAI_TELEMETRY_STDOUT !== "0") {
    console.log(`openai.telemetry ${JSON.stringify(compactConsoleEvent(event))}`);
  }
}

function compactConsoleEvent(event: OpenAITelemetryEvent): Record<string, unknown> {
  return {
    type: event.type,
    mode: event.mode,
    id: event.id,
    route: event.route,
    phase: event.phase,
    model: event.model,
    userHash: event.userHash,
    durationMs: event.durationMs,
    ok: event.ok,
    httpStatus: event.httpStatus,
    inputTokens: event.usage?.inputTokens,
    cachedInputTokens: event.usage?.cachedInputTokens,
    cacheWriteTokens: event.usage?.cacheWriteTokens,
    cacheWrite30mTokens: event.usage?.cacheWrite30mTokens,
    cacheWrite12hTokens: event.usage?.cacheWrite12hTokens,
    outputTokens: event.usage?.outputTokens,
    reasoningTokens: event.usage?.reasoningTokens,
    totalTokens: event.usage?.totalTokens,
    webSearchCalls: event.usage?.webSearchCalls,
    estimatedCostUSD: event.estimatedCostUSD,
    validationMessageCount: event.validationMessages?.length
  };
}

function cacheHitRate(usage: OpenAIUsageMetrics): number | null {
  if (!usage.inputTokens || usage.cachedInputTokens === null) {
    return null;
  }
  return Math.round((usage.cachedInputTokens / usage.inputTokens) * 10_000) / 10_000;
}

function hashUserId(userId: string): string {
  return createHash("sha256").update(userId).digest("hex").slice(0, 16);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
