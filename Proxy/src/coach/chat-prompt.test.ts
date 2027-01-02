import assert from "node:assert/strict";
import test from "node:test";
import { NOW, POST_RACE_STRENGTH, chatRequest, context, evaluation, signals } from "./chat.fixtures";
import { buildCoachChatContextPayload, COACH_CHAT_SYSTEM_PROMPT } from "./chat-prompt";
import { buildCoachContext } from "./planner/build-coach-context";
import { writeSeason } from "./planner/season-answer";
import { diaryRequest, seasonAnswer, seasonContext } from "./planner/season-outline.fixtures";

function payloadText(overrides: { context?: ReturnType<typeof context> } = {}): string {
  return JSON.stringify(
    buildCoachChatContextPayload({
      messages: [{ role: "user", text: "What is next?" }],
      context: overrides.context ?? context(),
      signals: signals(),
      evaluation: evaluation(),
      request: chatRequest(),
      now: NOW
    })
  );
}

test("a planned run's prescription reaches the chat: kind, distance, climb, target and zone", () => {
  assert.ok(payloadText().includes("tempo run, 8 km (2 km warm-up, 5 km at target, 1 km cool-down), 60 m climb, pace 5:00-5:15 per km, Zone 3"));
});

test("the chat sees how fast each repetition was, next to what was planned", () => {
  const withRepetitions = context();
  withRepetitions.running!.recentRuns.push({
    completedAt: "2026-06-27T07:00:00Z", distanceKm: 3.4, movingSeconds: 1300, elevationGainM: 5, rpe: 8, feelScore: 3, kind: "intervals",
    repetitions: {
      meters: [100, 106, 1000], seconds: [22, 27.8, 245], paceSecPerKm: [220, 262, 245], averagePaceSecPerKm: 244,
      averageHr: 158, averageRecovery: { meters: 110, seconds: 52 }, plannedTarget: { type: "pace", low: 330, high: 350 }
    }
  });
  const payload = buildCoachChatContextPayload({
    messages: [{ role: "user", text: "How were my repetitions?" }],
    context: withRepetitions, signals: signals(), evaluation: evaluation(), request: chatRequest(), now: NOW
  }) as { running: { recentRuns: Array<Record<string, unknown>> } };

  assert.deepEqual(payload.running.recentRuns[0].repetitions, {
    each: ["100 m in 22 s, 3:40 per km", "106 m in 27.8 s, 4:22 per km", "1000 m in 4:05, 4:05 per km"],
    averagePacePerKm: "4:04",
    averageHr: 158,
    averageRecovery: "110 m in 52 s",
    planned: "pace 5:30-5:50 per km"
  });
  assert.equal("repetitions" in payload.running.recentRuns[1], false);
});

test("the chat reads what the athlete wrote with a run", () => {
  const withNote = context();
  withNote.running!.recentRuns.push({ completedAt: "2026-06-27T07:00:00Z", distanceKm: 5, movingSeconds: 1900, elevationGainM: 5, notes: "Left calf hurt from km 3." });
  assert.ok(payloadText({ context: withNote }).includes('"notes":"Left calf hurt from km 3."'));
});

test("the chat knows how every strength test went", () => {
  const withTests = context();
  withTests.history.strengthTests = { pushUps: [{ day: "2026-04-14", result: 26 }, { day: "2026-05-26", result: 28 }] };
  const { athlete } = buildCoachChatContextPayload({
    messages: [{ role: "user", text: "How did my tests go?" }],
    context: withTests, signals: signals(), evaluation: evaluation(), request: chatRequest(), now: NOW
  }) as { athlete: Record<string, unknown> };
  assert.deepEqual(athlete.strengthTests, withTests.history.strengthTests);
});

test("the chat system prompt promises running toward a race only while one is planned", () => {
  assert.ok(!COACH_CHAT_SYSTEM_PROMPT.includes("running toward that race"));
  assert.match(COACH_CHAT_SYSTEM_PROMPT, /race\.seasonNote/);
});

test("the chat reads the race through the computed season", () => {
  const racePayload = (raced: ReturnType<typeof context>, raceSignals: ReturnType<typeof signals>["race"]) => (buildCoachChatContextPayload({
    messages: [{ role: "user", text: "Am I on schedule?" }],
    context: raced,
    signals: { ...signals(), race: raceSignals },
    evaluation: evaluation(),
    request: chatRequest(),
    now: NOW
  }) as { race: Record<string, unknown> }).race;

  // 98 days to the race: base phase, counted down in days and weeks.
  const upcoming = racePayload(context(), signals().race);
  assert.deepEqual([upcoming.daysToRace, upcoming.weeksToRace, upcoming.phase], [98, 14, "base"]);
  assert.equal(upcoming.seasonNote, "Eiger Ultra 51K is in 98 days: base phase, running and strength balanced.");

  // 3 days after the race: how long ago it was, never "0 weeks out" or in taper.
  const base = context();
  const raced = { ...base, running: { ...base.running!, raceGoal: { ...base.running!.raceGoal, raceDate: "2026-06-25T00:00:00Z" }, weeksToRace: 0 } };
  const past = racePayload(raced, { daysToRace: null, daysSinceRace: 3, weeksToRace: 0, taperStatus: "post-race" });
  assert.deepEqual([past.daysSinceRace, past.daysToRace, past.weeksToRace, past.phase], [3, undefined, undefined, "transition"]);
  assert.equal(past.seasonNote, `Eiger Ultra 51K was 3 days ago: post-race transition until day 13 after the race, running recovers first while ${POST_RACE_STRENGTH}.`);

  // A blank race name is left out; the season calls it "your race".
  const unnamed = racePayload({ ...base, running: { ...base.running!, raceGoal: { ...base.running!.raceGoal, name: "  " } } }, signals().race);
  assert.equal(unnamed.name, undefined);
  assert.match(String(unnamed.seasonNote), /^Your race is in 98 days: /);
});

test("a planned recovery week reaches the chat in plain words", () => {
  const withRecovery = context();
  withRecovery.periodization = {
    cycle: "3:1",
    blockWeek: 4,
    loadingWeeksSinceRecovery: 3,
    lastUnloadingWeek: null,
    recoveryWeekDue: true,
    recoveryWeekReason: "3 loading weeks since the block start: block week 4 is a planned recovery week (3:1).",
    recoveryWeeks: [],
    recentWeeks: []
  };

  assert.ok(payloadText({ context: withRecovery }).includes(
    "\"plannedRecoveryWeek\":\"3 loading weeks since the block start: block week 4 is a planned recovery week (3:1).\""
  ));
});

test("a recovery week that is still to come is in the chat as well, once planned days fall in it", () => {
  const ahead = context();
  const reason = "3 loading weeks since the block start, this one included: block week 4, from Monday 6 July, is a planned recovery week (3:1).";
  ahead.periodization = {
    cycle: "3:1", blockWeek: 3, loadingWeeksSinceRecovery: 2, lastUnloadingWeek: null, recoveryWeekDue: false,
    recoveryWeekReason: "2 loading weeks since the block start; the recovery week follows after 3.",
    recoveryWeeks: [{
      startsAt: "2026-07-06T00:00:00.000Z", endsAt: "2026-07-13T00:00:00.000Z", reason, dayOffsets: [5, 6],
      referenceWeeklyKm: 40, weeklyKmCap: 30, targetWeeklyKm: { low: 24, high: 30 }, longRunCapKm: 12, maxQualityRuns: 1,
      referenceHardStrengthSets: 10, hardStrengthSetCap: 6, maxHardStrengthSessions: 1, maxGoalSetsPerExercise: 3
    }],
    recentWeeks: []
  };
  const inChat = (days: number[]) => {
    ahead.periodization!.recoveryWeeks[0].dayOffsets = days;
    return JSON.parse(payloadText({ context: ahead })).plannedRecoveryWeek ?? null;
  };
  assert.equal(inChat([5, 6]), reason);
  assert.equal(inChat([]), null, "no planned day is in it");
});

// Athlete report: he did 38 push-ups on an easy day that asked for 10, rated
// it hard, and the coach told him the plan was too hard. The chat sees what
// was delivered against the plan, and over-delivery is not "above plan" effort.
test("the chat sees work done beyond the plan as more than planned, not as effort above plan", () => {
  const request = {
    ...chatRequest(),
    plannedSessions: [
      ...chatRequest().plannedSessions,
      ...["2026-06-24", "2026-06-26"].map((day) => ({
        id: `easy-${day}`,
        scheduledDate: `${day}T00:00:00Z`,
        title: "Easy push",
        focus: "push" as const,
        status: "completed",
        exercises: [{ exercise: "pushUp" as const, sets: 2, targetReps: 10, targetSeconds: 0, plannedEffortLabel: "medium" as const, plannedEffortStimulus: "volume" as const }]
      }))
    ],
    trainingLogs: ["2026-06-24", "2026-06-26"].map((day, index) => ({
      sessionId: `easy-${day}`,
      completedAt: `${day}T17:00:00Z`,
      pullUps: 0,
      pushUps: 35 + index * 3,
      plankSeconds: 0,
      loggedPullUps: false,
      loggedPushUps: true,
      loggedPlankSeconds: false,
      rpe: 8,
      plannedRPE: 5,
      painLevel: 0,
      fatigueLevel: 3,
      notes: ""
    }))
  };
  const payload = buildCoachChatContextPayload({
    messages: [{ role: "user", text: "Was that too much?" }],
    context: buildCoachContext(request, NOW),
    signals: signals(),
    evaluation: evaluation(),
    request,
    now: NOW
  }) as { strength: { effortVsPlan: Record<string, unknown>; recentLogs: Array<Record<string, unknown>> } };

  assert.equal(payload.strength.effortVsPlan.sessionsWithMoreThanPlanned, 2);
  assert.equal(payload.strength.effortVsPlan.sessionsTwoOrMoreAbovePlan, 0);
  assert.equal(payload.strength.recentLogs[0].deliveredVsPlan, "more than planned: 38 push-ups against 10 planned");
});

// Final review item 9: "Do not add training beyond the plan" contradicted the
// athlete's core principle that doing more than planned counts. The chat
// never prescribes extra sessions, but extra work on a good day is fine,
// counts, and the coach plans from it; the safety half stays.
test("the chat never prescribes extra sessions, but counts extra work done on a good day", () => {
  assert.ok(!COACH_CHAT_SYSTEM_PROMPT.includes("Do not add training beyond the plan"));
  assert.match(COACH_CHAT_SYSTEM_PROMPT, /Never prescribe extra sessions beyond the plan/);
  assert.match(COACH_CHAT_SYSTEM_PROMPT, /does more than planned on a day they feel good, that is fine and it counts/);
  assert.match(COACH_CHAT_SYSTEM_PROMPT, /plans from it/);
  assert.match(COACH_CHAT_SYSTEM_PROMPT, /When readiness or pain says back off, say back off\./);
});

test("the chat knows the half year in short: the periods ahead, their tests and what may come of it", () => {
  const request = diaryRequest("2026-12-28", { "2026-11-23": 12, "2026-11-30": 15, "2026-12-07": 17, "2026-12-14": 17, "2026-12-21": 18 });
  const { outline } = writeSeason({ request, context: seasonContext(request), answer: seasonAnswer(), previous: null, reasons: [] });
  const later = context();
  later.profile = { ...later.profile, weekStart: "2027-01-20T00:00:00Z" };
  const input = { messages: [{ role: "user" as const, text: "What comes after January?" }], context: later, signals: signals(), evaluation: evaluation(), request: chatRequest(), now: NOW };

  const { halfYear } = buildCoachChatContextPayload({ ...input, outline }) as { halfYear: Record<string, unknown> & { periods: Array<Record<string, unknown>>; tests: string[] } };
  assert.equal(halfYear.summary, outline.summary);
  assert.equal(halfYear.periods.length, 4);
  assert.deepEqual(halfYear.periods[0], {
    from: "18 January", until: "14 February", kmPerWeek: "17-23", runsPerWeek: 3, hardRuns: [630, 640, 650].map((meters) => `3 x ${meters} m at threshold effort`),
    pullUpsPerWeek: "24-31", pushUpsPerWeek: "145-180", plankSecondsPerWeek: "240-290",
    running: "Running of block 2.", strength: "Strength of block 2.", readyWhen: "Ready after block 2."
  });
  assert.deepEqual(halfYear.tests.slice(0, 2), ["pull-ups, push-ups and plank in the week of 15 February", "timed 5K on 13 March"]);
  assert.deepEqual(halfYear.expected, { race: "After the timed 5K on 16 January.", pullUps: "6-9. From 5 now.", pushUps: "34-42. From 30 now.", plankSeconds: "The next test shows it." });
  assert.equal(halfYear.usualKmPerWeekForThisGoal, "45-70");
  assert.deepEqual(["heldBackBy" in halfYear, "basedOn" in halfYear], [false, false]);
  assert.ok(JSON.stringify(halfYear).length < 2_800, "a summary, not the 26 weeks");
  const leaning = { ...outline, heldBackBy: "Your calf hurts.", evidence: [{ text: "Your goal takes more distance.", sources: [{ title: "A plan", url: "https://example.org/plan" }] }] };
  const told = (buildCoachChatContextPayload({ ...input, outline: leaning }) as { halfYear: Record<string, unknown> }).halfYear;
  assert.deepEqual([told.heldBackBy, told.basedOn], ["Your calf hurts.", ["Your goal takes more distance."]]);
  assert.equal("halfYear" in buildCoachChatContextPayload(input), false);
  assert.match(COACH_CHAT_SYSTEM_PROMPT, /halfYear/);
});
