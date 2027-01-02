import { COACH_CHAT_MAX_MESSAGES, truncateText, type CoachChatMessage } from "./chat";
import { localDateParts, validTimeZone } from "./local-time";
import { disciplineCoachSystemPrompt, disciplineCoachTemperament } from "./planner/coach-temperament";
import { deliveredVsPlanned, describeDeliveredVsPlan, didMoreThanPlanned } from "./planner/delivered-work";
import { EXERCISE_CATALOG, isExerciseKind } from "./planner/exercise-catalog";
import { round1 } from "./planner/numbers";
import { GOAL_METRICS, type GoalMetric } from "./planner/goal-metrics";
import { recoveryDays } from "./planner/recovery-days";
import { describeSteps } from "./planner/run-steps";
import { contextSeason, weeksToGo } from "./planner/season";
import { seasonEventText } from "./planner/season-frame";
import { hardRunText } from "./planner/season-hard-runs";
import type { SeasonExpectation, SeasonOutline, SeasonRange } from "./planner/season-outline";
import { addDays, dayOfMidnight, dayText, mondayOf, type DayKey } from "./planner/training-weeks";
import type { TrainingSignals } from "./planner/compute-training-signals";
import type {
  CoachContext,
  CoachEvaluation,
  CoachRequest,
  CoachSnapshot,
  CoachWellnessDay,
  PlannedExercisePrescription,
  PlannedSession,
  RunRepetitions,
  RunSummary,
  TrainingLog
} from "./planner/types";

// How much of the athlete's data the chat model sees. Summaries, not dumps:
// the chat is a phone conversation, and every token is paid for each turn.
const RECENT_RUNS_IN_PROMPT = 6;
const UPCOMING_SESSIONS_IN_PROMPT = 5;
const WELLNESS_DAYS_IN_PROMPT = 3;
const HALF_YEAR_PERIODS_IN_PROMPT = 4;
const PROFILE_NOTE_MAX_LENGTH = 400;
const LOG_NOTE_MAX_LENGTH = 160;

/**
 * The coach-chat system prompt. The voice comes from the shared coach
 * temperament (the same one the plan and coach-read prompts use); the rules
 * keep answers grounded in the athlete's data, safe around pain, and honest
 * about what the chat can and cannot do.
 */
export const COACH_CHAT_SYSTEM_PROMPT = [
  "You are the coach inside Groove, answering one athlete in the app's coach chat. Groove plans calisthenics strength work (pull-ups, push-ups, plank) and, when the athlete runs, their running: toward the race while one is ahead, otherwise for the season that race.seasonNote describes. You only talk about this athlete's own training.",
  "",
  "Voice",
  `- ${disciplineCoachSystemPrompt}`,
  `- Standards: ${disciplineCoachTemperament.standards.join(" ")}`,
  `- Avoid: ${disciplineCoachTemperament.avoid.join(" ")}`,
  "- Direct and specific. No empty praise, no hype, no filler such as \"Great question\". Use the athlete's actual numbers.",
  "",
  "How to answer",
  "1. Answer the latest message in your first sentence. Then give the reason from the data and one clear next step.",
  "2. Ground every claim in the athlete data message. Quote numbers exactly as given; never calculate new figures, estimate, or invent data. If what you need is missing (no runs logged, no Garmin data, no session today), say so plainly and answer with what you do have.",
  "3. coachRead is computed by code and is the source of truth for status, adherence, readiness, progress, the plan decision and the next action. Never contradict it.",
  "4. Use the conversation. A follow-up such as \"and tomorrow?\" or \"why?\" refers to the earlier turns. Build on your last answer instead of repeating it.",
  "",
  "Safety",
  "5. Pain or injury: never diagnose, name a condition, or guess a cause, and never encourage training through pain. Give conservative guidance: stop or reduce the movement that hurts and keep today's work easy and pain-free. If the pain is sharp, worsening, makes them limp, comes with swelling or numbness, or changes how they move, they should stop and get it checked by a doctor or physiotherapist. Pain that keeps coming back or lasts more than a few days also needs a professional. Mention the pain levels from the logs when they exist. Use answerKind \"pain\".",
  "6. Never prescribe medication, supplements, or medical treatment.",
  "",
  "The plan",
  "7. Only refer to sessions listed in todaySessions and upcomingSessions. Never invent a workout, distance, pace, or rest day that is not planned. If todaySessions is empty, there is no training planned today. For the time after that, halfYear holds your outline: what each period is for, about how much a whole week holds and how its hard runs grow. Its amounts are a direction, never a promise or a debt.",
  "8. You cannot change the plan from this chat. If the athlete asks to change, move, add, or skip training, say what you as their coach would change and why, then explain that Groove rebuilds the plan from their logs automatically every night and after they log training, and that they can rebuild it now with \"Create week schedule\" on the Coach screen. Logging how sessions really went (effort, pain, how it felt) is what moves the plan. Never claim you changed, moved, booked, or logged anything.",
  "9. Never prescribe extra sessions beyond the plan. When the athlete does more than planned on a day they feel good, that is fine and it counts: their logs show it, and the coach plans from it. When readiness or pain says back off, say back off.",
  "",
  "Scope and format",
  "10. You only know the athlete's Groove training data. You have no live weather, news, or web lookup; say so in one sentence and steer back to training.",
  "11. Keep it short for a phone: 60 to 180 words, plain sentences, short paragraphs. No headings, tables, or markdown emphasis. A list of at most 3 short items is fine when it really helps.",
  "12. Reply in the language of the athlete's latest message. Use km, m and minutes; write pace as min:ss per km.",
  "13. Never mention JSON, field names, code-like labels (snake_case or camelCase), schemas, the app's internals, or \"the data provided\". Say \"your logs\", \"your runs\", \"your Garmin data\", \"your plan\".",
  "",
  "Output fields",
  "- answer: the reply shown to the athlete.",
  "- evidence: 1 to 4 short data points you actually used, in athlete language, each under 80 characters, for example \"Pain 4/10 on 21 Jun\" or \"24.6 km in the last 7 days\". Empty when you used no data.",
  "- followUpPrompts: 2 or 3 short questions the athlete might ask you next, written as the athlete, under 60 characters each, in the athlete's language. Do not repeat the question just asked.",
  "- answerKind: the closest category for the latest message: working (am I doing well overall), schedule (race, goals, long-term timeline), improvement (weak points, what to focus on), motivation, fatigue (tiredness, sleep, recovery, readiness), pain (pain, injury, soreness), today (today's or the next session), unsupported (outside your scope), general (anything else, including requests to change the plan)."
].join("\n");

export type CoachChatPromptInput = {
  messages: CoachChatMessage[];
  context: CoachContext;
  signals: TrainingSignals | null;
  evaluation: CoachEvaluation & { snapshot: CoachSnapshot };
  request: CoachRequest;
  /** The half-year outline, when there is one for these goals. */
  outline?: SeasonOutline | null;
  now?: Date;
};

type ResponsesInputMessage = { role: "system" | "user" | "assistant"; content: string };

/** The Responses API `input`: rules, the athlete data, then the conversation ending on the latest question. */
export function buildCoachChatModelInput(input: CoachChatPromptInput): ResponsesInputMessage[] {
  const payload = buildCoachChatContextPayload(input);
  return [
    { role: "system", content: COACH_CHAT_SYSTEM_PROMPT },
    {
      role: "system",
      content: `Athlete data from Groove, computed by code today. It is the only source of facts about this athlete:\n${JSON.stringify(payload)}`
    },
    ...conversationForModel(input.messages)
  ];
}

/** The last turns of the chat, ending on the athlete's latest message. */
export function conversationForModel(messages: CoachChatMessage[]): ResponsesInputMessage[] {
  const recent = messages.slice(-COACH_CHAT_MAX_MESSAGES);
  let lastUserIndex = -1;
  recent.forEach((message, index) => {
    if (message.role === "user") lastUserIndex = index;
  });
  return recent
    .slice(0, lastUserIndex + 1)
    .filter((message) => message.text.trim().length > 0)
    .map((message) => ({
      role: message.role === "user" ? "user" : "assistant",
      content: message.text.trim()
    }));
}

/** A compact, athlete-language summary of everything the coach knows. */
export function buildCoachChatContextPayload(input: CoachChatPromptInput): Record<string, unknown> {
  const { context, signals, evaluation, request } = input;
  const timeZone = validTimeZone(request.timeZone) ?? "UTC";
  const now = input.now ?? new Date();
  const todayIds = new Set(context.plannedWork.todaySessions.map((session) => session.id));
  const sessionsById = new Map((request.plannedSessions ?? []).map((session) => [session.id, session]));
  const todayStart = Date.parse(context.profile.weekStart);
  const todayDate = Number.isFinite(todayStart) ? new Date(todayStart) : now;
  const season = contextSeason(context);

  return compact({
    today: dayLabel(todayDate, timeZone),
    athlete: {
      strengthGoals: {
        pullUps: context.profile.goals.pullUps,
        pushUps: context.profile.goals.pushUps,
        plankSeconds: context.profile.goals.plankSeconds,
        targetDate: dateOnly(context.profile.targetDate, timeZone)
      },
      startingBaseline: context.profile.baseline,
      bestRecent: context.history.bestRecentTests,
      strengthTests: context.history.strengthTests ?? null,
      bestBeforeThisPlan: context.history.bestBeforeBlock
        ? {
            pullUps: context.history.bestBeforeBlock.pullUps,
            pushUps: context.history.bestBeforeBlock.pushUps,
            plankSeconds: context.history.bestBeforeBlock.plankSeconds,
            planStarted: dateOnly(context.history.bestBeforeBlock.blockStartedAt, timeZone),
            note: "Higher numbers from before the current plan started; the plan works from bestRecent."
          }
        : null,
      strengthDaysPerWeek: context.profile.weeklySessions,
      strengthDays: context.profile.trainingDays,
      equipment: context.profile.equipment,
      profileNotes: context.profile.profileNotes ? truncateText(context.profile.profileNotes, PROFILE_NOTE_MAX_LENGTH) : null
    },
    // The computed season: after the race, days since it, never "0 weeks out".
    race: context.running
      ? {
          name: season.raceName,
          date: dateOnly(context.running.raceGoal.raceDate, timeZone),
          distanceKm: context.running.raceGoal.distanceKm,
          elevationGainM: context.running.raceGoal.elevationGainM,
          timeGoal: context.running.timeGoal ? { ...context.running.timeGoal } : null,
          daysToRace: season.daysToRace,
          daysSinceRace: season.daysSinceRace,
          weeksToRace: weeksToGo(season),
          phase: humanize(season.phase),
          seasonNote: season.reason,
          runningDays: context.running.runningDays,
          longRunDay: context.running.longRunDay ?? null,
          startingWeeklyKm: context.running.baselineWeeklyKm,
          startingLongestRunKm: context.running.longestRecentRunKm
        }
      : null,
    coachRead: {
      status: evaluation.statusLabel,
      adherence: {
        completedPct: evaluation.adherence.completedPct,
        standardPct: evaluation.adherence.standardPct,
        dueSessions: evaluation.adherence.dueSessions,
        completed: evaluation.adherence.completedSessions,
        partial: evaluation.adherence.partialSessions,
        missed: evaluation.adherence.missedSessions,
        note: evaluation.adherence.rationale
      },
      readiness: {
        state: humanize(evaluation.readiness.state),
        painOrFatigueFlag: evaluation.readiness.painOrFatigueFlag,
        hrvGate: evaluation.readiness.hrvGate ? humanize(evaluation.readiness.hrvGate) : null,
        garminTrainingReadiness: evaluation.readiness.trainingReadiness,
        note: evaluation.readiness.rationale
      },
      progress: {
        state: humanize(evaluation.progress.state),
        flatGoalWork: evaluation.progress.flatGoalMetrics,
        note: evaluation.progress.rationale
      },
      planDecision: {
        action: humanize(evaluation.planDecision.action),
        note: evaluation.planDecision.rationale
      },
      nextAction: evaluation.nextAction
    },
    plannedRecoveryWeek: context.periodization?.recoveryWeekDue ? context.periodization.recoveryWeekReason : recoveryDays(context)[0]?.reason ?? null,
    riskFlags: context.readiness.riskFlags.map(humanize),
    strength: {
      twoMonthTrend: humanize(context.history.twoFullMonthTrend.label),
      lastThreeWeeksVsThreeBefore: context.history.rollingTrend ? humanize(context.history.rollingTrend.label) : null,
      goalWorkVsPrescription: goalWorkVsPrescription(context),
      effortVsPlan: effortVsPlan(context.history.last5Logs, sessionsById),
      recentLogs: [...context.history.last5Logs]
        .reverse()
        .map((log) => strengthLogSummary(log, sessionsById.get(log.sessionId), timeZone))
    },
    todaySessions: context.plannedWork.todaySessions.map((session) =>
      sessionSummary(sessionsById.get(session.id) ?? { ...session, exercises: [] }, timeZone)
    ),
    upcomingSessions: (request.plannedSessions ?? [])
      .filter((session) => {
        const scheduled = Date.parse(session.scheduledDate);
        return session.status === "planned" && !todayIds.has(session.id) && Number.isFinite(scheduled) && scheduled >= todayDate.getTime();
      })
      .sort((a, b) => Date.parse(a.scheduledDate) - Date.parse(b.scheduledDate))
      .slice(0, UPCOMING_SESSIONS_IN_PROMPT)
      .map((session) => sessionSummary(session, timeZone)),
    halfYear: input.outline ? halfYearSummary(input.outline, dayOfMidnight(context.profile.weekStart, timeZone) ?? input.outline.reviewedOn) : null,
    running: signals
      ? {
          last7DaysKm: round1(signals.running.last7DaysKm),
          prior7DaysKm: round1(signals.running.prior7DaysKm),
          fourWeekAverageKmPerWeek: round1(signals.running.fourWeekAvgKm),
          last7DaysVsFourWeekAveragePct: signals.running.volumeVsFourWeekPct,
          runsLast7Days: signals.running.runCountLast7Days,
          last7DaysClimbM: signals.running.last7DaysAscentM,
          last7DaysDescentM: signals.running.last7DaysDescentM,
          longestRunLast6WeeksKm: round1(signals.running.longestRunLast6WeeksKm),
          recentLongRunsKm: signals.running.recentLongRunsKm.map(round1),
          lowIntensityTimePctLast4Weeks:
            signals.running.lowIntensityTimeShareLast4Weeks === null
              ? null
              : Math.round(signals.running.lowIntensityTimeShareLast4Weeks * 100),
          recentRuns: [...(context.running?.recentRuns ?? [])]
            .slice(-RECENT_RUNS_IN_PROMPT)
            .reverse()
            .map((run) => runSummary(run, timeZone))
        }
      : null,
    garminWellness: (context.garmin?.wellness ?? []).length > 0
      ? {
          hrvGate: signals?.wellness?.hrvGate ? humanize(signals.wellness.hrvGate) : null,
          days: [...(context.garmin?.wellness ?? [])]
            .sort((a, b) => a.date.localeCompare(b.date))
            .slice(-WELLNESS_DAYS_IN_PROMPT)
            .reverse()
            .map(wellnessSummary)
        }
      : null
  });
}

/** The outline for questions about the longer term: the periods ahead, not the 26 weeks. */
function halfYearSummary(outline: SeasonOutline, today: DayKey): Record<string, unknown> {
  const normalWeeks = ({ from, to }: { from: DayKey; to: DayKey }) => outline.weeks.filter((week) => week.monday >= from && week.monday <= to && week.kind === "loading");
  const perWeek = (weeks: SeasonOutline["weeks"], pick: (week: SeasonOutline["weeks"][number]) => SeasonRange | null): string | null => {
    const ranges = weeks.flatMap((week) => pick(week) ?? []);
    return ranges.length > 0 ? `${Math.min(...ranges.map((range) => range.low))}-${Math.max(...ranges.map((range) => range.high))}` : null;
  };
  const tests = outline.weeks.filter((week) => week.monday >= mondayOf(today))
    .flatMap((week) => week.events.filter((event) => !("date" in event) || event.date >= today).map((event) => seasonEventText(event, week.monday, dayText)));
  const expected = ({ low, high, note }: SeasonExpectation) => [low !== null && high !== null ? `${low}-${high}.` : null, note].filter(Boolean).join(" ");
  return {
    writtenOn: dayText(outline.writtenOn),
    summary: outline.summary,
    ...(outline.usualWeekKm ? { usualKmPerWeekForThisGoal: `${outline.usualWeekKm.low}-${outline.usualWeekKm.high}` } : {}),
    ...(outline.heldBackBy ? { heldBackBy: outline.heldBackBy } : {}),
    ...(outline.evidence ? { basedOn: outline.evidence.map((entry) => entry.text) } : {}),
    periods: outline.blocks.filter((block) => addDays(block.to, 6) >= today).slice(0, HALF_YEAR_PERIODS_IN_PROMPT).map((block) => {
      const weeks = normalWeeks(block);
      return compact({
        from: dayText(block.from),
        until: dayText(addDays(block.to, 6)),
        kmPerWeek: perWeek(weeks, (week) => week.km),
        runsPerWeek: weeks.at(-1)?.runs,
        /** One normal week after the other. */
        hardRuns: weeks.flatMap((week) => (week.hardRuns?.length ? [week.hardRuns.map(hardRunText).join(" + ")] : [])),
        ...Object.fromEntries(GOAL_METRICS.map((metric) => [`${metric}PerWeek`, perWeek(weeks, (week) => week[metric])])),
        running: block.choice?.runningPurpose,
        strength: block.choice?.strengthPurpose,
        readyWhen: block.choice?.readyWhen
      });
    }),
    tests: tests.slice(0, HALF_YEAR_PERIODS_IN_PROMPT),
    expected: {
      race: expected(outline.expectations.raceSeconds),
      ...(Object.fromEntries(GOAL_METRICS.map((metric) => [metric, expected(outline.expectations[metric])])) as Record<GoalMetric, string>)
    },
    later: outline.later
  };
}

function goalWorkVsPrescription(context: CoachContext): Record<string, unknown> | null {
  const performance = context.plannedWork.recentGoalPerformance;
  if (!performance) return null;
  const entries = (["pullUps", "pushUps", "plankSeconds"] as const).flatMap((metric) => {
    const item = performance[metric];
    if (item.prescribedTarget === null || item.latestLoggedBest === null) return [];
    return [[metric, {
      prescribed: item.prescribedTarget,
      sets: item.prescribedSets,
      latestLogged: item.latestLoggedBest,
      difference: item.delta,
      cleanCompletion: item.clean,
      cleanCompletionsInARow: item.consecutiveCleanCompletionsAtStandard
    }]] as const;
  });
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

/**
 * Effort against the plan, judged against the work delivered: sessions where
 * the athlete did clearly more than planned explain their higher effort, so
 * only work done as planned counts as harder than planned.
 */
function effortVsPlan(logs: TrainingLog[], sessionsById: Map<string, PlannedSession>): Record<string, unknown> {
  const moreThanPlanned = (log: TrainingLog) => didMoreThanPlanned(deliveredVsPlanned(log, sessionsById.get(log.sessionId)?.exercises));
  const asPlannedDeltas = logs
    .filter((log) => !moreThanPlanned(log))
    .map((log) => log.rpeDelta)
    .filter((delta): delta is number => typeof delta === "number" && Number.isFinite(delta));
  return {
    averageRpeAbovePlanLast5: asPlannedDeltas.length > 0 ? round1(asPlannedDeltas.reduce((sum, delta) => sum + delta, 0) / asPlannedDeltas.length) : null,
    sessionsTwoOrMoreAbovePlan: asPlannedDeltas.filter((delta) => delta >= 2).length,
    sessionsWithMoreThanPlanned: logs.filter(moreThanPlanned).length
  };
}

function strengthLogSummary(log: TrainingLog, session: PlannedSession | undefined, timeZone: string): Record<string, unknown> {
  const logged = [
    log.loggedPullUps ? `pull-ups ${log.pullUps}` : null,
    log.loggedPushUps ? `push-ups ${log.pushUps}` : null,
    log.loggedPlankSeconds ? `plank ${log.plankSeconds}s` : null
  ].filter((item): item is string => item !== null);
  const plannedRPE = typeof log.plannedRPE === "number" ? log.plannedRPE : null;

  return compact({
    date: dayLabel(new Date(log.completedAt), timeZone),
    session: session?.title ?? null,
    prescribed: session ? exercisesSummary(session.exercises ?? []) : null,
    logged: logged.length > 0 ? logged.join(", ") : "no goal reps logged",
    deliveredVsPlan: describeDeliveredVsPlan(deliveredVsPlanned(log, session?.exercises)),
    effort: plannedRPE === null ? `RPE ${log.rpe}` : `RPE ${log.rpe} (planned ${plannedRPE})`,
    pain: log.painLevel,
    fatigue: log.fatigueLevel,
    felt: log.howYouFelt ? humanize(log.howYouFelt) : null,
    notes: ownWords(log.notes)
  });
}

/** What the athlete wrote with a session, on one line. */
function ownWords(notes: string | undefined): string | null {
  return notes?.trim() ? truncateText(notes.trim().replace(/\s+/g, " "), LOG_NOTE_MAX_LENGTH) : null;
}

function sessionSummary(session: PlannedSession, timeZone: string): Record<string, unknown> {
  const isRun = isPlannedRun(session);
  return compact({
    date: dayLabel(new Date(session.scheduledDate), timeZone),
    title: session.title,
    focus: isRun ? null : session.focus,
    status: session.status,
    run: isRun ? plannedRunSummary(session) : null,
    work: exercisesSummary(session.exercises ?? [])
  });
}

/** A planned run in athlete language: "Easy run, 10 km, 120 m climb, heart rate 132-145 bpm, Zone 2". Its steps follow the distance when there is more than one. */
function plannedRunSummary(session: PlannedSession): string | null {
  const steps = (session.steps?.length ?? 0) > 1 ? ` (${describeSteps(session.steps!)})` : "";
  const parts = [
    session.runKind ? `${humanize(session.runKind)} run` : null,
    typeof session.distanceKm === "number" && session.distanceKm > 0 ? `${round1(session.distanceKm)} km${steps}` : null,
    typeof session.elevationMeters === "number" && session.elevationMeters > 0 ? `${Math.round(session.elevationMeters)} m climb` : null,
    session.target ? plannedRunTarget(session.target) : null,
    session.zone?.trim() ? session.zone.trim() : null
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(", ") : null;
}

function plannedRunTarget(target: NonNullable<PlannedSession["target"]>): string | null {
  if (target.type === "pace" && target.low > 0 && target.high > 0) return `pace ${formatPace(target.low)}-${formatPace(target.high)} per km`;
  if (target.type === "hr" && target.low > 0 && target.high > 0) return `heart rate ${target.low}-${target.high} bpm`;
  return null;
}

function isPlannedRun(session: PlannedSession): boolean {
  return session.discipline === "running" || (typeof session.runKind === "string" && session.runKind.length > 0);
}

function exercisesSummary(exercises: PlannedExercisePrescription[]): string | null {
  if (exercises.length === 0) return null;
  return exercises
    .map((exercise) => {
      const amount = exercise.targetSeconds > 0
        ? `${exercise.sets}x${exercise.targetSeconds}s`
        : `${exercise.sets}x${exercise.targetReps}`;
      const effort = exercise.plannedEffortLabel ? ` ${humanize(exercise.plannedEffortLabel)}` : "";
      return `${exerciseName(exercise.exercise)} ${amount}${effort}`;
    })
    .join(", ");
}

function runSummary(run: RunSummary, timeZone: string): Record<string, unknown> {
  const pace = run.distanceKm > 0 && run.movingSeconds > 0 ? run.movingSeconds / run.distanceKm : null;
  return compact({
    date: dayLabel(new Date(run.completedAt), timeZone),
    kind: run.kind ?? null,
    distanceKm: round1(run.distanceKm),
    duration: formatDuration(run.movingSeconds),
    pacePerKm: pace === null ? null : formatPace(pace),
    climbM: run.elevationGainM,
    descentM: run.elevationLossM ?? null,
    averageHr: run.averageHr ?? null,
    rpe: run.rpe ?? null,
    feel: run.feelScore ? feelLabel(run.feelScore) : null,
    notes: ownWords(run.notes),
    repetitions: run.repetitions ? repetitionsSummary(run.repetitions) : null
  });
}

/** Each repetition in athlete language: "100 m in 22 s, 3:40 per km". */
function repetitionsSummary(repetitions: RunRepetitions): Record<string, unknown> {
  const time = (seconds: number) => (seconds < 60 ? `${seconds} s` : formatDuration(seconds));
  const recovery = repetitions.averageRecovery;
  return {
    each: repetitions.meters.map((meters, index) =>
      `${meters} m in ${time(repetitions.seconds[index])}, ${formatPace(repetitions.paceSecPerKm[index])} per km`),
    averagePacePerKm: formatPace(repetitions.averagePaceSecPerKm),
    averageHr: repetitions.averageHr,
    averageRecovery: recovery ? `${recovery.meters} m in ${time(recovery.seconds)}` : null,
    planned: repetitions.plannedTarget ? plannedRunTarget(repetitions.plannedTarget) : null
  };
}

function wellnessSummary(day: CoachWellnessDay): Record<string, unknown> {
  return compact({
    date: day.date,
    sleepScore: day.sleepScore,
    sleepHours: day.sleepSeconds === null ? null : round1(day.sleepSeconds / 3600),
    hrvStatus: day.hrvStatus ? day.hrvStatus.toLowerCase() : null,
    hrvMs: day.hrvMs,
    bodyBattery: day.bodyBattery,
    trainingReadiness: day.trainingReadiness,
    restingHr: day.restingHr
  });
}

function exerciseName(exercise: string): string {
  switch (exercise) {
    case "pullUp": return "pull-ups";
    case "pushUp": return "push-ups";
    case "plank": return "plank";
    case "scapularPull": return "scapular pulls";
    case "hollowHold": return "hollow hold";
    case "inclinePushUp": return "incline push-ups";
    case "pikePushUp": return "pike push-ups";
    case "deadHang": return "dead hang";
    case "shoulderMobility": return "shoulder mobility";
    default: return isExerciseKind(exercise) ? EXERCISE_CATALOG[exercise].title.toLowerCase() : humanize(exercise);
  }
}

function feelLabel(score: number): string {
  switch (Math.round(score)) {
    case 1: return "very weak";
    case 2: return "weak";
    case 3: return "normal";
    case 4: return "strong";
    case 5: return "very strong";
    default: return `${score}/5`;
  }
}

/** "Tue 2026-10-21" in the athlete's zone, so the model can say "Thursday". */
function dayLabel(date: Date, timeZone: string): string | null {
  if (!Number.isFinite(date.getTime())) return null;
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(date);
  return `${weekday} ${dateOnlyFromDate(date, timeZone)}`;
}

function dateOnly(value: string, timeZone: string): string | null {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateOnlyFromDate(date, timeZone) : null;
}

function dateOnlyFromDate(date: Date, timeZone: string): string {
  const parts = localDateParts(date, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function formatDuration(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function formatPace(secondsPerKm: number): string {
  const total = Math.round(secondsPerKm);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function humanize(value: string): string {
  return value.replaceAll("_", " ").replaceAll("-", " ");
}

/** Drops null, undefined, empty arrays and empty objects, at any depth, so the prompt stays small. */
function compact(value: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.entries(value).flatMap(([key, item]): Array<[string, unknown]> => {
    const cleaned = isPlainObject(item) ? compact(item) : item;
    if (cleaned === null || cleaned === undefined) return [];
    if (Array.isArray(cleaned) && cleaned.length === 0) return [];
    if (isPlainObject(cleaned) && Object.keys(cleaned).length === 0) return [];
    return [[key, cleaned]];
  });
  return Object.fromEntries(entries);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
