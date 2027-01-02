import assert from "node:assert/strict";
import test from "node:test";
import { PlanOvertakenError, type Generated } from "./plan-pipeline";
import type { SeasonAnswer } from "./planner/season-answer";
import { blocksToDecide } from "./planner/season-answer";
import { diaryRequest, seasonAnswer, seasonContext, seasonRequest, localTime, RESEARCH, SORE_CALF, STEADY, TODAY, type Tops } from "./planner/season-outline.fixtures";
import type { DayKey } from "./planner/training-weeks";
import type { CoachRequest } from "./planner/types";
import { researchFor, runSeasonStep, SEASON_CALL_LIMITS, sketchAfterPlan, type SeasonCall, type SeasonState, type SeasonStepDeps } from "./season-pipeline";

// The nightly season step with a scripted season coach. No model is called.

type Reply = Generated<SeasonAnswer> | Error;
const good = (answer = seasonAnswer()): Reply => ({ ok: true, value: answer });
const refused: Reply = { ok: false, status: 504, body: "timed out" };

/** One athlete's stored season and the calls that were made for it. */
function seasonDesk(state: SeasonState = { outline: null, asked: [] }) {
  const calls: SeasonCall[] = [];
  const recorded: Array<[string, string[]]> = [];
  const night = async (request: CoachRequest, replies: Reply[], options: { deadlineMs?: number; clock?: () => number } = {}) => {
    const answers = [...replies];
    return runSeasonStep({
      request,
      context: seasonContext(request),
      update: async (change) => change(state),
      isWanted: async () => true,
      underway: new Map(),
      generate: async (call) => {
        calls.push(call);
        const reply = answers.shift();
        if (!reply) throw new Error("The season coach was asked once too often.");
        if (reply instanceof Error) throw reply;
        return reply;
      },
      record: async (phase, messages) => { recorded.push([phase, messages]); },
      log: () => {},
      deadlineMs: options.deadlineMs ?? SEASON_CALL_LIMITS.deadlineMs.nightly,
      clock: options.clock
    });
  };
  return { state, calls, recorded, night };
}

const steadyWeeks: Record<DayKey, number> = {
  "2026-12-07": 15, "2026-12-14": 17, "2026-12-21": 19, "2026-12-28": 18, "2027-01-04": 19, "2027-01-11": 14, "2027-01-18": 19
};

test("the first night asks once and stores the outline; the nights after it ask nothing", async () => {
  const desk = seasonDesk();
  const outline = await desk.night(seasonRequest(), [good()]);

  assert.ok(outline);
  assert.equal(outline.weeks.length, 26);
  assert.deepEqual([desk.state.outline, desk.state.asked], [outline, []]);
  assert.equal(desk.calls.length, 1);
  assert.equal(desk.calls[0].blockCount, blocksToDecide(seasonRequest(), seasonContext(seasonRequest())));
  assert.deepEqual(desk.calls[0].payload.why, ["This is the first outline."]);
  assert.equal(desk.calls[0].repair, false);

  assert.equal(await desk.night(diaryRequest("2026-12-31", steadyWeeks), []), desk.state.outline);
  assert.equal(await desk.night(diaryRequest("2027-01-02", steadyWeeks), []), desk.state.outline);
  assert.equal(desk.calls.length, 1);
});

test("a Monday without a reason only notes that the outline was looked at", async () => {
  const desk = seasonDesk();
  await desk.night(diaryRequest(TODAY, steadyWeeks), [good()]);
  const { weeks, blocks } = desk.state.outline!;

  const outline = await desk.night(diaryRequest("2027-01-04", steadyWeeks), []);

  assert.equal(outline!.reviewedOn, "2027-01-04");
  assert.equal(outline!.writtenOn, TODAY);
  assert.deepEqual(desk.state.outline, outline);
  assert.deepEqual(outline!.blocks, blocks);
  assert.deepEqual(outline!.weeks.map(({ km }) => km), weeks.map(({ km }) => km));
});

test("an answer with a problem gets one repair, and the messages go with it", async () => {
  const desk = seasonDesk();
  const short = seasonAnswer();
  short.blocks = short.blocks.slice(0, -1);

  const outline = await desk.night(seasonRequest(), [good(short), good()]);

  assert.ok(outline);
  assert.equal(desk.calls.length, 2);
  assert.equal(desk.calls[1].repair, true);
  const repair = desk.calls[1].payload.repairRequest as { messages: string[]; previousAnswer: SeasonAnswer };
  assert.match(repair.messages.join(" "), /blocks must hold block 1 to 7/);
  assert.deepEqual(repair.previousAnswer, short);
  assert.deepEqual(desk.recorded.map(([phase]) => phase), ["season_initial_validation"]);
});

test("a distance that stands still goes back once, and is lifted when the coach keeps it", async () => {
  const flat = () => seasonAnswer(STEADY.map(([, longest, ...strength]): Tops => [19, longest, ...strength]));
  const desk = seasonDesk();
  const outline = await desk.night(seasonRequest(), [good(flat()), good(flat())]);
  assert.match(desk.recorded[0][1].join(" "), /The distance stays too low for this goal: block 3 comes to 19 km and needs at least 21;/);
  assert.deepEqual(desk.recorded.map(([phase]) => phase), ["season_initial_validation", "season_repair_validation"]);
  assert.equal(outline?.blocks.at(-1)!.amounts!.weekKm, 28, "halfway to the usual distance, as far as three runs a week hold it");
  const listens = seasonDesk();
  const better = await listens.night(seasonRequest(), [good(flat()), good()]);
  assert.equal(better?.blocks.at(-1)!.amounts!.weekKm, STEADY.at(-1)![0]);
  assert.equal(listens.recorded.length, 1);
});

test("an outline that goes nowhere is never stored: the last one stays, and the question comes back the next day", async () => {
  const nowhere = () => {
    const answer = seasonAnswer(STEADY.map(([km, longest]): Tops => [km, longest, 27, 160, 270]));
    for (const block of answer.blocks) block.running.hardRuns = block.running.hardRuns.map(({ week }) => ({ week, runs: [] }));
    return good(answer);
  };
  const desk = seasonDesk();
  await desk.night(diaryRequest(TODAY, steadyWeeks), [good()]);
  const before = structuredClone(desk.state.outline);
  desk.state.outline!.version = 1;

  const outline = await desk.night(diaryRequest("2026-12-31", steadyWeeks), [nowhere(), nowhere()]);
  assert.deepEqual(outline, { ...before, version: 1 });
  assert.match(desk.recorded.at(-1)![1].join(" "), /has no hard run\..*pull-ups ends the half year at 27/);
  const [next] = [await desk.night(diaryRequest("2027-01-01", steadyWeeks), [nowhere(), good()])];
  assert.deepEqual([next?.version, next?.writtenOn], [before!.version, "2027-01-01"], "a repair that listens is used");
});

test("the season coach is asked a few times a day at most, whatever changes", async () => {
  const desk = seasonDesk();
  const goal = (pullUps: number, day = TODAY) => diaryRequest(day, steadyWeeks, { goals: { pullUps, pushUps: 100, plankSeconds: 300 } });
  for (let turn = 0; turn < 3; turn += 1) for (const pullUps of [31, 32]) await desk.night(goal(pullUps), desk.calls.length < SEASON_CALL_LIMITS.callsADay ? [good()] : []);
  assert.equal(desk.calls.length, SEASON_CALL_LIMITS.callsADay);
  assert.equal(desk.state.outline?.basis.goals.pullUps, 32);
  assert.equal(await desk.night(goal(31), []), null, "an outline for another goal is no guide");
  assert.ok(await desk.night(goal(31, "2026-12-31"), [good()]), "and the next day it is asked");
});

test("a day that the athlete already had is not a new day when they travel back over midnight", async () => {
  const desk = seasonDesk();
  const at = (day: DayKey, pullUps: number) => diaryRequest(day, steadyWeeks, { goals: { pullUps, pushUps: 100, plankSeconds: 300 } });
  // Just past midnight at home it is still the day before in another country.
  for (let turn = 0; turn < 4; turn += 1) for (const day of ["2026-12-31", "2026-12-30"]) await desk.night(at(day, 31 + turn), desk.calls.length < SEASON_CALL_LIMITS.callsADay ? [refused] : []);
  assert.equal(desk.calls.length, SEASON_CALL_LIMITS.callsADay);
  assert.ok(desk.calls.every((call) => call.payload.today === "2026-12-31"), "and no question is asked twice");
  assert.ok(await desk.night(at("2027-01-01", 31), [good()]));
});

test("the findings about these goals go to the coach, and new ones write the outline again the same night", async () => {
  const leaning = () => good(seasonAnswer(undefined, { evidence: [{ finding: 1, text: "Your goal takes more distance." }] }));
  const desk = seasonDesk({ outline: null, asked: [], research: { found: RESEARCH, tried: null } });
  const outline = await desk.night(diaryRequest(TODAY, steadyWeeks), [leaning()]);
  assert.equal((desk.calls[0].payload.research as { foundOn: string }).foundOn, "2026-12-29");
  assert.deepEqual([outline?.researchedOn, outline?.evidence?.length], ["2026-12-29", 1]);
  assert.equal(await desk.night(diaryRequest("2026-12-31", steadyWeeks), []), desk.state.outline);

  desk.state.research = { found: { ...RESEARCH, foundOn: "2026-12-31" }, tried: null };
  const again = await desk.night(diaryRequest("2026-12-31", steadyWeeks), [leaning()]);
  assert.deepEqual(desk.calls[1].payload.why, ["The research about these goals is new."]);
  assert.equal(again?.researchedOn, "2026-12-31");
});

test("findings about other goals stay out, and the first outline does not wait for a search", async () => {
  const other = { found: { ...RESEARCH, about: "other goals" }, tried: null };
  assert.equal(researchFor({ outline: null, asked: [], research: other }, seasonRequest()), null);
  assert.equal(researchFor({ outline: null, asked: [], research: { found: RESEARCH, tried: null } }, seasonRequest()), RESEARCH);
  assert.equal(researchFor(undefined, seasonRequest()), null);
  const desk = seasonDesk({ outline: null, asked: [], research: other });
  const outline = await desk.night(seasonRequest(), [good()]);
  assert.ok(outline);
  assert.deepEqual(["research" in desk.calls[0].payload, outline.researchedOn], [false, undefined]);
  assert.deepEqual(desk.state.research, other, "the season step leaves it alone");
});

test("a repair that fails leaves an answer that could be better", async () => {
  const wordy = seasonAnswer(undefined, { summary: "word ".repeat(120) });
  for (const second of [refused, good({ ...seasonAnswer(), blocks: [] }), new Error("no answer")]) {
    const desk = seasonDesk();
    const outline = await desk.night(seasonRequest(), [good(wordy), second]);
    assert.equal(outline?.summary, wordy.summary.trim());
    assert.deepEqual(desk.state.asked, []);
  }
});

test("without a usable answer the last outline stays, and the week can still lean on it", async () => {
  const desk = seasonDesk();
  await desk.night(diaryRequest(TODAY, steadyWeeks), [good()]);
  const before = structuredClone(desk.state.outline);
  // Two weeks far under the plan are a reason to write again on Monday 11 January.
  const under = { ...steadyWeeks, "2026-12-28": 8, "2027-01-04": 8 };
  const empty = { ...seasonAnswer(), blocks: [] };

  const outline = await desk.night(diaryRequest("2027-01-11", under), [good(empty), good(empty)]);

  assert.deepEqual(outline, before);
  assert.deepEqual(desk.state.outline, before);
  assert.deepEqual(desk.state.asked.map((question) => question.on), ["2027-01-11"]);
  assert.deepEqual(desk.recorded.map(([phase]) => phase), ["season_initial_validation", "season_repair_validation"]);
  // The next night the call itself breaks off.
  assert.deepEqual(await desk.night(diaryRequest("2027-01-12", under), [new Error("network")]), before);
});

test("an outline for another goal, plan or week pattern is no guide for tonight's week", async () => {
  const desk = seasonDesk();
  await desk.night(seasonRequest(), [good()]);
  const before = desk.state.outline;

  const outline = await desk.night(seasonRequest({ goals: { pullUps: 30, pushUps: 100, plankSeconds: 300 } }), [refused]);

  assert.equal(outline, null);
  assert.equal(desk.state.outline, before);
});

test("a question is asked once a day, then once a week, and at once when the goal changed", async () => {
  const desk = seasonDesk();
  const on = (day: DayKey, overrides: Partial<CoachRequest> = {}) => diaryRequest(day, steadyWeeks, overrides);
  await desk.night(on("2026-12-30"), [refused]);
  // The weekly plan failed as well and is tried again a few minutes later.
  await desk.night(on("2026-12-30"), []);
  assert.equal(desk.calls.length, 1);
  await desk.night(on("2026-12-31"), [refused]);
  await desk.night(on("2027-01-01"), [refused]);
  assert.deepEqual(desk.state.asked.map((question) => question.times), [SEASON_CALL_LIMITS.dailyTries]);

  await desk.night(on("2027-01-02"), []);
  await desk.night(on("2027-01-03"), []);
  assert.equal(desk.calls.length, 3);
  await desk.night(on("2027-01-04"), [refused]);
  await desk.night(on("2027-01-05"), []);
  assert.equal(desk.calls.length, 4);

  const outline = await desk.night(on("2027-01-05", { goals: { pullUps: 30, pushUps: 100, plankSeconds: 300 } }), [good()]);
  assert.ok(outline);
  assert.ok(!desk.state.asked.some((question) => question.on === "2027-01-05"));
});

/**
 * Plans for one athlete that overlap: only the one that started last may store something, like on the server. The
 * season coach answers when the test says so.
 */
function overlappingPlans() {
  const state: SeasonState = { outline: null, asked: [] };
  const underway: SeasonStepDeps["underway"] = new Map();
  const answers: Array<(reply: Generated<SeasonAnswer>) => void> = [];
  const calls: SeasonCall[] = [];
  /** While it is full, nothing of a change is kept. */
  const disk = { full: false };
  let newest = 0;
  /** A newer plan is asked for; what it does before the season step takes a moment. */
  const claim = () => ++newest;
  const start = (request = seasonRequest(), mine = claim()) => {
    const plan = runSeasonStep({
      request, context: seasonContext(request), underway,
      update: async (change) => {
        if (mine !== newest) throw new PlanOvertakenError();
        const next = structuredClone(state);
        const result = change(next);
        if (disk.full) throw new Error("disk full");
        Object.assign(state, next);
        return result;
      },
      isWanted: async () => mine === newest,
      generate: (call) => { calls.push(call); return new Promise((resolve) => { answers.push(resolve); }); },
      record: async () => {}, log: () => {}, deadlineMs: SEASON_CALL_LIMITS.deadlineMs.nightly
    });
    plan.catch(() => {});
    return plan;
  };
  /** Lets everything run that does not wait for the season coach. */
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const answer = async (value: SeasonAnswer) => { answers.shift()!({ ok: true, value }); await settle(); };
  return { state, underway, disk, calls, claim, start, settle, answer };
}

test("a plan made at the same time waits for the answer that is already on its way, and stores it", async () => {
  const plans = overlappingPlans();
  const first = plans.start();
  await plans.settle();
  const second = plans.start();
  await plans.settle();
  assert.equal(plans.calls.length, 1);

  await plans.answer(seasonAnswer());

  const outline = await second;
  assert.ok(outline);
  assert.deepEqual([plans.state.outline, plans.state.asked], [outline, []]);
  await assert.rejects(first, PlanOvertakenError);
  assert.equal(plans.calls.length, 1);
  assert.equal(plans.underway.size, 0);
});

test("an answer that was asked without the findings does not pass for one that knows them", async () => {
  const plans = overlappingPlans();
  const first = plans.start();
  await plans.settle();
  plans.state.research = { found: RESEARCH, tried: null };
  const second = plans.start();
  await plans.settle();
  assert.deepEqual(plans.calls.map((call) => "research" in call.payload), [false, true]);

  await plans.answer(seasonAnswer());
  await assert.rejects(first, PlanOvertakenError);
  await plans.answer(seasonAnswer(undefined, { evidence: [{ finding: 1, text: "Your goal takes more distance." }] }));
  const outline = await second;
  assert.deepEqual([outline?.researchedOn, outline?.evidence?.length], [RESEARCH.foundOn, 1]);
});

test("an answer that leaned on a sore calf is no good for a newer plan that knows of none", async () => {
  const plans = overlappingPlans();
  const resting = seasonAnswer(undefined, { heldBackBy: SORE_CALF });
  for (const block of resting.blocks.slice(0, 2)) block.running.hardRuns = block.running.hardRuns.map(({ week }) => ({ week, runs: [] }));
  const first = plans.start(seasonRequest({ profileNotes: "My left calf hurts since last week." }));
  await plans.settle();
  const second = plans.start();
  await plans.settle();
  await plans.answer(resting);
  await assert.rejects(first, PlanOvertakenError);
  assert.equal(await second, null);
  assert.deepEqual([plans.state.outline, plans.state.asked.length], [null, 1], "the question comes back the next day");
});

test("an answer that comes in before the newer plan gets to its half year waits for that plan", async () => {
  const plans = overlappingPlans();
  const first = plans.start();
  await plans.settle();
  const newer = plans.claim();
  await plans.answer(seasonAnswer());
  await assert.rejects(first, PlanOvertakenError);

  const outline = await plans.start(seasonRequest(), newer);
  assert.ok(outline);
  assert.deepEqual([plans.state.outline, plans.state.asked], [outline, []]);
  assert.equal(plans.calls.length, 1);
  assert.equal(plans.underway.size, 0);
});

test("an answer whose outline could not be stored is there for the next plan of that day", async () => {
  const plans = overlappingPlans();
  const first = plans.start();
  await plans.settle();
  plans.disk.full = true;
  await plans.answer(seasonAnswer());
  assert.equal(await first, null);

  plans.disk.full = false;
  const outline = await plans.start();
  assert.ok(outline);
  assert.deepEqual([plans.state.outline, plans.state.asked], [outline, []]);
  assert.equal(plans.calls.length, 1);
  assert.equal(plans.underway.size, 0);
});

test("an answer that no plan came for goes when another day has a question", async () => {
  const plans = overlappingPlans();
  plans.start();
  await plans.settle();
  plans.claim();
  await plans.answer(seasonAnswer());
  assert.equal(plans.underway.size, 1);

  const nextDay = plans.start(diaryRequest("2027-01-05", steadyWeeks));
  await plans.settle();
  assert.equal(plans.underway.size, 1);
  await plans.answer(seasonAnswer());
  assert.equal((await nextDay)?.writtenOn, "2027-01-05");
  assert.equal(plans.calls.length, 2);
  assert.equal(plans.underway.size, 0);
});

test("a repair is only paid for while a plan waits for the answer", async () => {
  const noBlocks = seasonAnswer(undefined, { blocks: [] });
  // The newer plan has another goal, so it asks its own question.
  const alone = overlappingPlans();
  const overtaken = alone.start();
  await alone.settle();
  alone.start(seasonRequest({ goals: { pullUps: 30, pushUps: 100, plankSeconds: 300 } }));
  await alone.settle();
  assert.equal(alone.calls.length, 2);
  await alone.answer(noBlocks);
  assert.equal(await overtaken, null);
  assert.equal(alone.calls.length, 2);

  // The newer plan waits for the same answer.
  const together = overlappingPlans();
  together.start();
  await together.settle();
  const newer = together.start();
  await together.settle();
  await together.answer(noBlocks);
  assert.deepEqual(together.calls.map((call) => call.repair), [false, true]);
  await together.answer(seasonAnswer());
  assert.ok(await newer);
});

test("a plan that waited for an answer that was no good goes on without it", async () => {
  const plans = overlappingPlans();
  plans.start();
  await plans.settle();
  const second = plans.start();
  await plans.settle();
  await plans.answer(seasonAnswer(undefined, { blocks: [] }));
  await plans.answer(seasonAnswer(undefined, { blocks: [] }));
  assert.equal(await second, null);
  assert.equal(plans.state.outline, null);
  // The question stays noted: a third plan on this day does not ask it again.
  assert.equal(await plans.start(), null);
  assert.equal(plans.calls.length, 2);
});

test("both calls share one deadline, and a repair that no longer fits is left out", async () => {
  let time = 0;
  const deadlineMs = 10 * 60_000;
  const slow = seasonDesk();
  const wordy = seasonAnswer(undefined, { summary: "word ".repeat(120) });
  const clock = () => time;
  const outline = await slow.night(seasonRequest(), [good(wordy), good()], { deadlineMs, clock: () => (slow.calls.length === 0 ? 0 : 4 * 60_000) });
  assert.ok(outline);
  assert.deepEqual(slow.calls.map((call) => call.timeoutMs), [deadlineMs, 6 * 60_000]);

  const late = seasonDesk();
  assert.ok(await late.night(seasonRequest(), [good(wordy)], { deadlineMs, clock: () => (late.calls.length === 0 ? clock() : deadlineMs - 1000) }));
  assert.equal(late.calls.length, 1);
});

test("a plan that was overtaken by a newer one stops: its outline is not stored and no week is asked", async () => {
  const state: SeasonState = { outline: null, asked: [] };
  let changes = 0;
  const request = seasonRequest();
  await assert.rejects(runSeasonStep({
    request,
    context: seasonContext(request),
    update: async (change) => {
      changes += 1;
      if (changes > 1) throw new PlanOvertakenError();
      return change(state);
    },
    isWanted: async () => true,
    underway: new Map(),
    generate: async () => ({ ok: true, value: seasonAnswer() }),
    record: async () => {},
    log: () => {},
    deadlineMs: SEASON_CALL_LIMITS.deadlineMs.nightly
  }), PlanOvertakenError);
  assert.equal(state.outline, null);
});

test("trying another goal for a moment does not pay for a failed question twice on one day", async () => {
  const desk = seasonDesk();
  const other = seasonRequest({ goals: { pullUps: 30, pushUps: 100, plankSeconds: 300 } });
  await desk.night(seasonRequest(), [good()]);
  await desk.night(other, [refused]);
  // Back to the goal of the stored outline, and then to the other one again.
  assert.ok(await desk.night(seasonRequest(), []));
  assert.equal(await desk.night(other, []), null);
  assert.equal(desk.calls.length, 2);
  // The next day the stored outline fits, so the question is gone.
  await desk.night(diaryRequest("2026-12-31", steadyWeeks), []);
  assert.deepEqual(desk.state.asked, []);
});

test("goals that go back and forth on one day ask each failed question once", async () => {
  const desk = seasonDesk();
  const goal = (pushUps: number, day = TODAY) => diaryRequest(day, steadyWeeks, { goals: { pullUps: 50, pushUps, plankSeconds: 300 } });
  await desk.night(goal(60), [refused]);
  await desk.night(goal(70), [refused]);
  await desk.night(goal(60), []);
  await desk.night(goal(70), []);
  assert.equal(desk.calls.length, 2);

  // An answer closes its own question only.
  await desk.night(goal(80), [good()]);
  assert.equal(desk.state.asked.length, 2);

  // The next day only the question of that day is left.
  await desk.night(goal(60, "2026-12-31"), [refused]);
  assert.deepEqual(desk.state.asked.map((question) => question.on), ["2026-12-31"]);
});

test("a sketch that cannot be drawn costs no plan", () => {
  const request = seasonRequest();
  const context = seasonContext(request);
  const lines: string[] = [];
  const log = (line: string) => { lines.push(line); };
  assert.ok(sketchAfterPlan({ request, context }, log).length > 0);
  assert.deepEqual(lines, []);
  assert.deepEqual(sketchAfterPlan({ request: { ...request, trainingDays: [null as unknown as string] }, context }, log), []);
  assert.match(lines.join(), /sketch: left out/);
});

test("an error in the season never reaches the weekly plan", async () => {
  const desk = seasonDesk();
  assert.equal(await desk.night(seasonRequest(), [new Error("network")]), null);
  const request = seasonRequest();
  const broken = await runSeasonStep({
    request, context: seasonContext(request), update: async () => { throw new Error("disk full"); }, isWanted: async () => true, underway: new Map(),
    generate: async () => { throw new Error("not reached"); }, record: async () => {}, log: () => {}, deadlineMs: 1000
  });
  assert.equal(broken, null);
});

test("without a running goal there is no season, and an old outline goes", async () => {
  const desk = seasonDesk();
  await desk.night(seasonRequest(), [good()]);
  assert.equal(await desk.night({ ...seasonRequest(), running: undefined }, []), null);
  assert.deepEqual([desk.state.outline, desk.state.asked], [null, []]);
  // The same for an app that does not send when the plan started.
  assert.equal(await desk.night(seasonRequest({ planBlockStartedAt: undefined }), []), null);
  assert.equal(desk.calls.length, 1);
});

test("a new plan writes a new outline the same night", async () => {
  const desk = seasonDesk();
  await desk.night(seasonRequest(), [good()]);
  const outline = await desk.night(diaryRequest("2027-01-05", steadyWeeks, { planBlockStartedAt: localTime("2027-01-05") }), [good(seasonAnswer(undefined, { whatChanged: "You started again." }))]);
  assert.equal(outline?.writtenOn, "2027-01-05");
  assert.equal(outline?.whatChanged, "You started again.");
  assert.deepEqual(desk.calls[1].payload.why, ["The athlete started a new plan."]);

  // Again on the same day, for the same goals.
  const again = await desk.night(diaryRequest("2027-01-05", steadyWeeks, { planBlockStartedAt: localTime("2027-01-05"), planBlockId: "1799103600" }), []);
  assert.deepEqual(again, outline, "an outline without an id belongs to the plan of that day");
  await desk.night(diaryRequest("2027-01-11", steadyWeeks, { planBlockStartedAt: localTime("2027-01-05"), planBlockId: "1799103600" }), []);
  await desk.night(diaryRequest("2027-01-11", steadyWeeks, { planBlockStartedAt: localTime("2027-01-05"), planBlockId: "1799140000" }), [good()]);
  assert.deepEqual(desk.calls[2].payload.why, ["The athlete started a new plan."]);
  assert.doesNotMatch(JSON.stringify(desk.calls[2].payload), /1799103600|1799140000/, "the id is no coaching fact");
});
