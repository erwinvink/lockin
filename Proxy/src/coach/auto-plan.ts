import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { openAITimeoutMs } from "../openai-telemetry";
import { localDateParts, validTimeZone, zonedDateTimeToUTC } from "./local-time";
import { buildCoachContext } from "./planner/build-coach-context";
import { logChangeReason } from "./planner/current-plan";
import { feltWorseThanUsual } from "./planner/run-feel";
import type { SeasonOutline } from "./planner/season-outline";
import type { SketchDay } from "./planner/season-sketch";
import type { CoachRequest, PlannedSession, RunningWeek, WeeklyPlan } from "./planner/types";
import { PlanOvertakenError } from "./plan-pipeline";
import { SEASON_CALL_LIMITS, type SeasonState } from "./season-pipeline";

export type AutoPlanSource = "manual" | "post_training" | "app_active" | "nightly";
export type AutoPlanStatus = "idle" | "queued" | "generating" | "generated" | "skipped" | "retrying" | "failed";
export type AutoPlanAction = "generate" | "queue" | "skip";

export type AutoPlanGeneratedPlan = {
  planRevisionId: string;
  /** The plan block of the request it was made from (`CoachRequest.planBlockId`). */
  planBlockId?: string;
  generatedAt: string;
  localDate: string;
  weekStart: string;
  source: AutoPlanSource;
  summary: string;
  /** The week without a running goal. */
  strengthWeek?: WeeklyPlan;
  /** The week with a running goal. */
  combinedWeek?: {
    summary: string;
    safetyFlags: string[];
    runningWeek: RunningWeek;
    strengthWeek: WeeklyPlan;
  };
  /** The half-year outline as it stood when this plan was made; none without a running goal. */
  seasonOutline?: SeasonOutline;
  /** The weeks after these six days, as the athlete usually trains. A preview, no workouts. */
  sketch?: SketchDay[];
};

export type AutoPlanUserState = {
  userId: string;
  status: AutoPlanStatus;
  timeZone: string;
  latestRequest: CoachRequest | null;
  latestRequestHash: string | null;
  latestTrainingHash: string | null;
  lastTriggerSource: AutoPlanSource | null;
  lastTriggerReason: string | null;
  lastTriggeredAt: string | null;
  /** The plan that was asked for last. Only this one may still be stored; missing in a state file from before it existed. */
  generation?: { id: string; startedAt: string };
  lastGeneratedAt: string | null;
  lastGeneratedLocalDate: string | null;
  lastNightlyGeneratedLocalDate: string | null;
  lastPostTrainingGeneratedLocalDate: string | null;
  lastGeneratedHash: string | null;
  lastSkippedAt: string | null;
  nextNightlyRunAt: string | null;
  nextRetryAt: string | null;
  failureCount: number;
  lastError: string | null;
  planRevisionId: string | null;
  generatedPlan: AutoPlanGeneratedPlan | null;
  /** The half-year outline; missing in a state file from before it existed. */
  season?: SeasonState;
  updatedAt: string;
};

export type AutoPlanStateFile = {
  version: 1;
  users: Record<string, AutoPlanUserState>;
};

export type AutoPlanTrigger = {
  source: AutoPlanSource;
  request: CoachRequest;
  force?: boolean;
  reason?: string;
  timeZone?: string;
  /** A scheduled retry of a failed plan: it uses up the same retry budget. */
  retry?: boolean;
};

export type AutoPlanDecision = {
  action: AutoPlanAction;
  source: AutoPlanSource;
  message: string;
  userId: string;
  localDate: string;
  contextHash: string;
  trainingHash: string;
  nextNightlyRunAt: string;
  generatedPlan?: AutoPlanGeneratedPlan | null;
  /** Set when the action is "generate": which plan this is. */
  generationId?: string;
};

export type AutoPlanStatusResponse = {
  userId: string;
  status: AutoPlanStatus;
  message: string;
  source: AutoPlanSource | null;
  reason: string | null;
  timeZone: string;
  lastTriggeredAt: string | null;
  lastGeneratedAt: string | null;
  nextNightlyRunAt: string | null;
  nextRetryAt: string | null;
  lastError: string | null;
  planRevisionId: string | null;
  generatedPlan: AutoPlanGeneratedPlan | null;
};

type AutoPlanStoreOptions = {
  now?: () => Date;
};

export class AutoPlanStore {
  private updateQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly filePath = defaultAutoPlanStatePath(),
    private readonly options: AutoPlanStoreOptions = {}
  ) {}

  async read(): Promise<AutoPlanStateFile> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return emptyAutoPlanState();
      }
      throw error;
    }

    let parsed: Partial<AutoPlanStateFile>;
    try {
      parsed = JSON.parse(raw) as Partial<AutoPlanStateFile>;
    } catch {
      // A partial write (disk full, crash) must not wedge planning forever:
      // move it aside once for inspection and start from an empty state.
      const backupPath = `${this.filePath}.corrupt-${Date.now()}`;
      await rename(this.filePath, backupPath).catch(() => undefined);
      console.error(`Auto-plan state file was not valid JSON; moved it to ${backupPath} and started empty.`);
      return emptyAutoPlanState();
    }
    if (parsed.version !== 1 || typeof parsed.users !== "object" || parsed.users === null) {
      return emptyAutoPlanState();
    }
    return { version: 1, users: parsed.users as Record<string, AutoPlanUserState> };
  }

  async write(state: AutoPlanStateFile): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tempPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    await rename(tempPath, this.filePath);
  }

  async updateUser<T>(
    userId: string,
    mutate: (user: AutoPlanUserState, state: AutoPlanStateFile) => T | Promise<T>
  ): Promise<T> {
    const previousUpdate = this.updateQueue;
    let releaseUpdate: () => void = () => {};
    this.updateQueue = new Promise<void>((resolve) => {
      releaseUpdate = resolve;
    });
    await previousUpdate;

    try {
      const state = await this.read();
      const now = this.now().toISOString();
      const user = state.users[userId] ?? emptyUser(userId, now);
      state.users[userId] = user;
      const result = await mutate(user, state);
      user.updatedAt = this.now().toISOString();
      await this.write(state);
      return result;
    } finally {
      releaseUpdate();
    }
  }

  now(): Date {
    return this.options.now?.() ?? new Date();
  }
}

// A generation older than this is treated as interrupted (process restart).
// A live one makes at most four OpenAI calls (initial + repair for running
// and strength), each capped at OPENAI_TIMEOUT_MS, after the season step with
// its own deadline, plus some room.
const staleGeneratingMs = (): number => 4 * openAITimeoutMs() + SEASON_CALL_LIMITS.deadlineMs.nightly + 5 * 60_000;

export type AutoPlanSchedulerDeps = {
  store: AutoPlanStore;
  runTrigger: (trigger: AutoPlanTrigger) => Promise<unknown>;
  log?: (message: string, error?: unknown) => void;
};

/**
 * One scheduler tick: recover generations interrupted by a restart, retry
 * failed plans whose nextRetryAt has passed, and run due nightly plans.
 * Never rejects: a broken state file or a failing user is logged and the
 * next tick tries again.
 */
export async function runDueAutoPlans(deps: AutoPlanSchedulerDeps): Promise<void> {
  const log = deps.log ?? ((message: string, error?: unknown) => console.error(message, error));
  try {
    const now = deps.store.now();
    const state = await deps.store.read();
    for (const stuck of Object.values(state.users).filter((user) => isStaleGenerating(user, now))) {
      await deps.store.updateUser(stuck.userId, (user) => {
        if (isStaleGenerating(user, now)) {
          markAutoPlanFailed(user, "Automatic planning was interrupted before it finished.", now);
        }
      });
    }

    for (const userId of Object.keys((await deps.store.read()).users)) {
      // Read at their turn: they may have trained while the plan before this one was made.
      const user = (await deps.store.read()).users[userId];
      if (!user?.latestRequest || user.status === "generating") {
        continue;
      }
      const retryDue = user.status === "retrying" && isDue(user.nextRetryAt, now);
      const nightlyDue = isDue(user.nextNightlyRunAt, now);
      if (!retryDue && !nightlyDue) {
        continue;
      }
      try {
        await deps.runTrigger(retryDue
          ? {
              source: user.lastTriggerSource ?? "nightly",
              force: true,
              retry: true,
              request: refreshRequestForNightly(user.latestRequest, now, user.timeZone),
              reason: "Retrying automatic planning after a failure.",
              timeZone: user.timeZone
            }
          : {
              source: "nightly",
              request: refreshRequestForNightly(user.latestRequest, now, user.timeZone),
              reason: "Nightly planning window.",
              timeZone: user.timeZone
            });
      } catch (error) {
        log(`Auto plan failed for ${userId}:`, error);
      }
    }
  } catch (error) {
    log("Auto plan scheduler tick failed:", error);
  }
}

function isStaleGenerating(user: AutoPlanUserState, now: Date): boolean {
  if (user.status !== "generating") return false;
  const startedAt = Date.parse(user.generation?.startedAt ?? user.lastTriggeredAt ?? "");
  return !Number.isFinite(startedAt) || now.getTime() - startedAt > staleGeneratingMs();
}

function isDue(at: string | null, now: Date): boolean {
  return Boolean(at) && Date.parse(at ?? "") <= now.getTime();
}

export function prepareAutoPlanTrigger(
  user: AutoPlanUserState,
  trigger: AutoPlanTrigger,
  now: Date = new Date()
): AutoPlanDecision {
  const request = trigger.request;
  const timeZone = normalizedTimeZone(trigger.timeZone || user.timeZone);
  const localDate = localDateKey(now, timeZone);
  const contextHash = stableHash(request);
  const trainingHash = stableHash(trainingDigest(request));
  const nextNightlyRunAt = nextNightlyRun(now, timeZone).toISOString();
  const source = trigger.source;
  const force = trigger.force === true || source === "manual";
  // Read before it is moved to the next night, so a missed run can be caught up.
  const previousNightlyRunAt = user.nextNightlyRunAt;

  user.timeZone = timeZone;
  user.latestRequest = request;
  user.latestRequestHash = contextHash;
  user.latestTrainingHash = trainingHash;
  user.nextNightlyRunAt = nextNightlyRunAt;
  // A failed plan that waits for its retry, or one that is being made right now.
  const planOnItsWay = user.status === "retrying" || user.status === "generating";

  const decision = decideAutoPlan(user, {
    source,
    force,
    localDate,
    contextHash,
    trainingHash,
    now,
    nextNightlyRunAt,
    previousNightlyRunAt
  });

  if (decision.action === "generate" || !planOnItsWay) {
    // A retry repeats this trigger, so opening the app in between leaves it.
    user.lastTriggerSource = source;
    user.lastTriggerReason = cleanString(trigger.reason) || defaultReasonFor(source);
    user.lastTriggeredAt = now.toISOString();
  }
  if (decision.action === "generate") {
    user.status = "generating";
    user.generation = { id: randomUUID(), startedAt: now.toISOString() };
    decision.generationId = user.generation.id;
    user.nextRetryAt = null;
    user.lastError = null;
    if (!trigger.retry) {
      // A new trigger (not a scheduled retry) starts a fresh retry budget.
      user.failureCount = 0;
    }
  } else if (planOnItsWay) {
    // Queueing or skipping now must not cancel the retry, nor hide a plan that
    // is being made from the check for interrupted ones.
  } else if (decision.action === "queue") {
    user.lastError = null;
    user.status = "queued";
    user.nextRetryAt = decision.nextNightlyRunAt;
  } else {
    user.lastError = null;
    user.status = "skipped";
    user.lastSkippedAt = now.toISOString();
    user.nextRetryAt = null;
  }

  return decision;
}

/** A newer plan was asked for since: the result of this one, good or bad, no longer counts. */
export function isOvertaken(user: AutoPlanUserState, decision: AutoPlanDecision): boolean {
  return user.generation?.id !== decision.generationId;
}

export function markAutoPlanGenerated(
  user: AutoPlanUserState,
  decision: AutoPlanDecision,
  generatedPlan: Omit<AutoPlanGeneratedPlan, "planRevisionId" | "generatedAt" | "localDate" | "source">
): void {
  if (isOvertaken(user, decision)) throw new PlanOvertakenError();
  const now = new Date().toISOString();
  const plan: AutoPlanGeneratedPlan = {
    ...generatedPlan,
    planRevisionId: randomUUID(),
    generatedAt: now,
    localDate: decision.localDate,
    source: decision.source
  };

  user.status = "generated";
  user.lastGeneratedAt = now;
  user.lastGeneratedLocalDate = decision.localDate;
  user.lastGeneratedHash = decision.contextHash;
  user.planRevisionId = plan.planRevisionId;
  user.generatedPlan = plan;
  user.failureCount = 0;
  user.nextRetryAt = null;
  user.lastError = null;
  if (decision.source === "nightly" || decision.source === "app_active") {
    user.lastNightlyGeneratedLocalDate = decision.localDate;
  }
  if (decision.source === "post_training") {
    user.lastPostTrainingGeneratedLocalDate = decision.localDate;
  }
}

export function markAutoPlanFailed(user: AutoPlanUserState, error: string, now: Date = new Date()): void {
  user.failureCount += 1;
  user.status = user.failureCount >= 3 ? "failed" : "retrying";
  user.lastError = error;
  user.nextRetryAt = new Date(now.getTime() + retryDelayMs(user.failureCount)).toISOString();
}

export function toAutoPlanStatus(user: AutoPlanUserState | null, userId: string, now: Date = new Date()): AutoPlanStatusResponse {
  const fallback = user ?? emptyUser(userId, now.toISOString());
  return {
    userId,
    status: fallback.status,
    message: messageFor(fallback),
    source: fallback.lastTriggerSource,
    reason: fallback.lastTriggerReason,
    timeZone: fallback.timeZone,
    lastTriggeredAt: fallback.lastTriggeredAt,
    lastGeneratedAt: fallback.lastGeneratedAt,
    nextNightlyRunAt: fallback.nextNightlyRunAt,
    nextRetryAt: fallback.nextRetryAt,
    lastError: fallback.lastError,
    planRevisionId: fallback.planRevisionId,
    generatedPlan: fallback.generatedPlan
  };
}

export function emptyAutoPlanState(): AutoPlanStateFile {
  return { version: 1, users: {} };
}

function decideAutoPlan(
  user: AutoPlanUserState,
  input: {
    source: AutoPlanSource;
    force: boolean;
    localDate: string;
    contextHash: string;
    trainingHash: string;
    now: Date;
    nextNightlyRunAt: string;
    previousNightlyRunAt: string | null;
  }
): AutoPlanDecision {
  const base = {
    source: input.source,
    userId: user.userId,
    localDate: input.localDate,
    contextHash: input.contextHash,
    trainingHash: input.trainingHash,
    nextNightlyRunAt: input.nextNightlyRunAt,
    generatedPlan: user.generatedPlan
  };

  if (input.force) {
    return { ...base, action: "generate", message: "Generating a fresh plan now." };
  }

  if (input.source === "post_training") {
    if (user.lastPostTrainingGeneratedLocalDate === input.localDate) {
      return { ...base, action: "skip", message: "Post-training planning already ran today." };
    }
    if (!postTrainingSignalsNeedPlan(user.latestRequest, input.now)) {
      return { ...base, action: "skip", message: "Coach read updated; the rest of the week can stay as planned." };
    }
    return { ...base, action: "generate", message: "Latest training changed enough to recheck the future plan." };
  }

  if (input.source === "nightly") {
    if (user.lastNightlyGeneratedLocalDate === input.localDate && user.lastGeneratedHash === input.contextHash) {
      return { ...base, action: "skip", message: "Nightly planning already checked today's context." };
    }
    return { ...base, action: "generate", message: "Running the overnight plan refresh." };
  }

  if (input.source === "app_active") {
    if (input.previousNightlyRunAt && Date.parse(input.previousNightlyRunAt) <= input.now.getTime()) {
      return { ...base, action: "generate", message: "Catching up the overnight plan refresh." };
    }
    return { ...base, action: "queue", message: "Automatic planning is queued for tonight." };
  }

  return { ...base, action: "skip", message: "No automatic planning work is due." };
}

function postTrainingSignalsNeedPlan(request: CoachRequest | null, now: Date): boolean {
  if (!request) {
    return false;
  }
  const futurePlanned = request.plannedSessions.filter((session) => {
    return session.status === "planned" && Date.parse(session.scheduledDate) > now.getTime();
  });
  if (futurePlanned.length === 0) {
    return true;
  }

  const latestLog = [...request.trainingLogs]
    .filter((log) => Number.isFinite(Date.parse(log.completedAt)))
    .sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt))[0];
  const exercises = request.plannedSessions.find((session) => session.id === latestLog?.sessionId)?.exercises;
  // The same log signals that end plan continuity (current-plan.ts).
  if (latestLog && logChangeReason(latestLog, exercises) !== null) {
    return true;
  }

  const matchedPerformance = Object.values(buildCoachContext(request, now).plannedWork.recentGoalPerformance ?? {});
  if (matchedPerformance.some((performance) => {
    if (performance.completedAt !== latestLog?.completedAt || performance.delta === null) return false;
    if (performance.delta !== 0) return true;
    return performance.clean === true && performance.consecutiveCleanCompletionsAtStandard >= 2;
  })) {
    return true;
  }

  const latestRun = [...(request.running?.recentRuns ?? [])]
    .filter((run) => Number.isFinite(Date.parse(run.completedAt)))
    .sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt))[0];
  if (latestRun) {
    if (feltWorseThanUsual(latestRun, request.running?.recentRuns ?? []) || (latestRun.rpe ?? 0) >= 9) {
      return true;
    }
  }

  return request.plannedSessions.some((session) => session.status === "missed" || session.status === "deload");
}

function trainingDigest(request: CoachRequest): Record<string, unknown> {
  return {
    weekStart: request.weekStart,
    planned: request.plannedSessions.map((session) => ({
      id: session.id,
      scheduledDate: session.scheduledDate,
      status: session.status
    })),
    logs: request.trainingLogs.map((log) => ({
      id: log.id,
      sessionId: log.sessionId,
      completedAt: log.completedAt,
      rpe: log.rpe,
      painLevel: log.painLevel,
      fatigueLevel: log.fatigueLevel,
      plannedRPE: log.plannedRPE,
      actualRPE: log.actualRPE,
      rpeDelta: log.rpeDelta,
      pullUps: log.pullUps,
      pushUps: log.pushUps,
      plankSeconds: log.plankSeconds,
      loggedPullUps: log.loggedPullUps,
      loggedPushUps: log.loggedPushUps,
      loggedPlankSeconds: log.loggedPlankSeconds
    })),
    runs: request.running?.recentRuns.map((run) => ({
      completedAt: run.completedAt,
      distanceKm: run.distanceKm,
      rpe: run.rpe,
      feelScore: run.feelScore
    })) ?? []
  };
}

export function refreshRequestForNightly(
  request: CoachRequest,
  now: Date,
  timeZone: string
): CoachRequest {
  const normalizedZone = normalizedTimeZone(timeZone);
  const parts = localDateParts(now, normalizedZone);
  const localStart = zonedDateTimeToUTC(parts.year, parts.month, parts.day, 0, 0, normalizedZone);
  const strengthOffsets = futureOffsetsForWeekdays(request.trainingDays ?? [], now, normalizedZone);
  const runningOffsets = futureOffsetsForWeekdays(request.running?.runningDays ?? [], now, normalizedZone);
  const longRunDayOffset = request.running?.longRunDay
    ? futureOffsetsForWeekdays([request.running.longRunDay], now, normalizedZone)[0]
    : undefined;

  // Nobody knows whether these were done, so they are no plan any more. What a day had counts for its week (season-week.ts).
  const isUnreported = (session: PlannedSession) => session.status === "planned" && Date.parse(session.scheduledDate) < localStart.getTime();
  const weekAgo = zonedDateTimeToUTC(parts.year, parts.month, parts.day - 7, 0, 0, normalizedZone).getTime();
  const unreported = [...(request.unreportedSessions ?? []), ...request.plannedSessions.filter(isUnreported)]
    .filter((session) => session.discipline === "running" && Date.parse(session.scheduledDate) >= weekAgo);

  return {
    ...request,
    weekStart: localStart.toISOString(),
    timeZone: validTimeZone(request.timeZone) ?? normalizedZone,
    trainingDayOffsets: strengthOffsets,
    plannedSessions: request.plannedSessions.filter((session) => !isUnreported(session)),
    unreportedSessions: unreported.length > 0 ? unreported : undefined,
    running: request.running
      ? {
          ...request.running,
          runningDayOffsets: runningOffsets,
          longRunDayOffset
        }
      : undefined
  };
}

function futureOffsetsForWeekdays(days: string[], now: Date, timeZone: string): number[] {
  const weekdayOrder = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const todayName = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(now).toLowerCase();
  const todayIndex = weekdayOrder.indexOf(todayName);
  if (todayIndex < 0) return [];

  return [...new Set(days.map((day) => weekdayOrder.indexOf(cleanString(day).toLowerCase())))]
    .filter((dayIndex) => dayIndex >= 0)
    .map((dayIndex) => (dayIndex - todayIndex + 7) % 7)
    .filter((offset) => offset >= 1 && offset <= 6)
    .sort((a, b) => a - b);
}

function emptyUser(userId: string, now: string): AutoPlanUserState {
  return {
    userId,
    status: "idle",
    timeZone: "UTC",
    latestRequest: null,
    latestRequestHash: null,
    latestTrainingHash: null,
    lastTriggerSource: null,
    lastTriggerReason: null,
    lastTriggeredAt: null,
    lastGeneratedAt: null,
    lastGeneratedLocalDate: null,
    lastNightlyGeneratedLocalDate: null,
    lastPostTrainingGeneratedLocalDate: null,
    lastGeneratedHash: null,
    lastSkippedAt: null,
    nextNightlyRunAt: null,
    nextRetryAt: null,
    failureCount: 0,
    lastError: null,
    planRevisionId: null,
    generatedPlan: null,
    updatedAt: now
  };
}

function nextNightlyRun(now: Date, timeZone: string): Date {
  const parts = localDateParts(now, timeZone);
  let target = zonedDateTimeToUTC(parts.year, parts.month, parts.day, 1, 30, timeZone);
  if (target.getTime() <= now.getTime()) {
    const tomorrow = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1, 12));
    const tomorrowParts = localDateParts(tomorrow, timeZone);
    target = zonedDateTimeToUTC(tomorrowParts.year, tomorrowParts.month, tomorrowParts.day, 1, 30, timeZone);
  }
  return target;
}

function localDateKey(date: Date, timeZone: string): string {
  const parts = localDateParts(date, timeZone);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

function normalizedTimeZone(value: string): string {
  return validTimeZone(value) ?? "UTC";
}

function stableHash(value: unknown): string {
  return createHash("sha256").update(stableJSON(value)).digest("hex");
}

function stableJSON(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJSON).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([lhs], [rhs]) => lhs.localeCompare(rhs))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJSON(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function retryDelayMs(failureCount: number): number {
  return Math.min(6 * 60 * 60 * 1000, 2 ** Math.max(0, failureCount - 1) * 30 * 60 * 1000);
}

function messageFor(user: AutoPlanUserState): string {
  if (user.lastError && (user.status === "failed" || user.status === "retrying")) {
    return user.lastError;
  }
  switch (user.status) {
    case "queued":
      return "Automatic planning is queued for tonight.";
    case "generating":
      return "Automatic planning is running.";
    case "generated":
      return user.lastTriggerSource === "post_training"
        ? "Plan rechecked after your latest training."
        : "Plan refreshed automatically.";
    case "skipped":
      return "Plan checked; no regeneration needed.";
    case "retrying":
      return "Automatic planning will retry.";
    case "failed":
      return "Automatic planning needs attention.";
    case "idle":
      return "Automatic planning is ready.";
  }
}

function defaultReasonFor(source: AutoPlanSource): string {
  switch (source) {
    case "manual": return "Manual plan request.";
    case "post_training": return "Training was completed.";
    case "app_active": return "App sent the latest planning context.";
    case "nightly": return "Nightly planning window.";
  }
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function defaultAutoPlanStatePath(): string {
  return process.env.AUTO_PLAN_STATE_PATH ?? join(process.cwd(), ".data", "auto-plan-state.json");
}
