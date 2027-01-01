import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { mockResearch } from "../mock-coach";
import { AutoPlanStore } from "./auto-plan";
import { goalsLookedUp, readFindings } from "./planner/season-research";
import { seasonRequest } from "./planner/season-outline.fixtures";
import type { CoachRequest } from "./planner/types";
import type { Generated } from "./plan-pipeline";
import { RESEARCH_JOB_LIMITS, researchBody, runDueResearch } from "./season-research-job";
import type { SeasonState } from "./season-pipeline";

// The search beside the plans, with a scripted answer. No model is called.

type Reply = Generated<unknown> | Error;
const found: Reply = { ok: true, value: mockResearch() };
const refused: Reply = { ok: false, status: 504, body: "timed out" };

/** One athlete in a real state file, and a clock that the test moves. */
async function researchDesk(t: TestContext, request: CoachRequest = seasonRequest({ userId: "athlete" })) {
  const directory = await mkdtemp(join(tmpdir(), "season-research-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const clock = { now: new Date("2026-12-30T10:00:00Z") };
  const store = new AutoPlanStore(join(directory, "state.json"), { now: () => clock.now });
  const use = (latestRequest: CoachRequest) => store.updateUser("athlete", (user) => { user.latestRequest = latestRequest; user.timeZone = "Europe/Amsterdam"; });
  await use(request);
  const questions: Array<Record<string, unknown>> = [];
  const lines: string[] = [];
  const tick = async (day: string, reply: Reply = found, time = "10:00") => {
    clock.now = new Date(`${day}T${time}:00Z`);
    await runDueResearch({
      store, log: (line) => { lines.push(line); },
      search: async (question) => {
        questions.push(question);
        if (reply instanceof Error) throw reply;
        return reply;
      }
    });
  };
  const season = async (): Promise<SeasonState | undefined> => (await store.read()).users.athlete.season;
  return { store, use, tick, season, questions, lines };
}

test("the goals are looked up once, and the findings wait for the next outline", async (t) => {
  const desk = await researchDesk(t);
  await desk.tick("2026-12-30");
  const about = goalsLookedUp(seasonRequest());
  assert.deepEqual(await desk.season(), { outline: null, asked: [], research: { found: { about, foundOn: "2026-12-30", findings: readFindings(mockResearch()) }, tried: null } });
  assert.deepEqual(desk.lines, ["season research: 3 findings."]);
  for (const day of ["2026-12-30", "2026-12-31", "2027-02-01", "2027-04-28"]) await desk.tick(day);
  assert.equal(desk.questions.length, 1, "fresh for four months");
  await desk.tick("2027-04-29");
  assert.equal(desk.questions.length, 2);
  assert.equal((await desk.season())?.research?.found?.foundOn, "2027-04-29");
});

test("the question holds numbers and nothing about who asks", async (t) => {
  const desk = await researchDesk(t, seasonRequest({ userId: "athlete", profileNotes: "Sam, sore knee, lives in Utrecht." }));
  await desk.tick("2026-12-30");
  const body = JSON.stringify(researchBody("Look it up.", desk.questions[0]));
  assert.doesNotMatch(body, /athlete"|Sam|Utrecht|knee|Fast 5K|2028|Amsterdam/);
  assert.match(body, /5 km in 17:30/);
});

test("other goals are another search, on another day", async (t) => {
  const desk = await researchDesk(t);
  await desk.tick("2026-12-30");
  const before = (await desk.season())?.research?.found;
  await desk.use(seasonRequest({ userId: "athlete", goals: { pullUps: 30, pushUps: 100, plankSeconds: 300 } }));
  await desk.tick("2026-12-30");
  assert.equal(desk.questions.length, 1, "one search a day, whatever happens to the goals");
  await desk.tick("2026-12-31", refused);
  assert.equal(desk.questions.length, 2);
  assert.deepEqual((await desk.season())?.research?.found, before, "a search that fails throws nothing away");
  await desk.tick("2027-01-01");
  assert.equal((await desk.season())?.research?.found?.about, goalsLookedUp(seasonRequest({ goals: { pullUps: 30, pushUps: 100, plankSeconds: 300 } })));
});

test("a search that brings nothing is tried on three days, and then a month later", async (t) => {
  const desk = await researchDesk(t);
  const thin: Reply = { ok: true, value: { output: [{ type: "message", content: [{ text: "Run more.", annotations: [] }] }] } };
  await desk.tick("2026-12-30", refused);
  await desk.tick("2026-12-30");
  await desk.tick("2026-12-31", new Error("network"));
  await desk.tick("2027-01-01", thin);
  assert.equal(desk.questions.length, RESEARCH_JOB_LIMITS.dailyTries);
  assert.deepEqual(desk.lines, [
    "season research: no answer: HTTP 504 timed out", "season research: failed: network", "season research: only 0 finding(s) with a page, so they are not used."
  ]);
  for (const day of ["2027-01-02", "2027-01-15", "2027-01-30"]) await desk.tick(day);
  assert.equal(desk.questions.length, 3);
  await desk.tick("2027-01-31");
  assert.equal(desk.questions.length, 4);
  assert.equal((await desk.season())?.research?.tried, null);
});

test("the search is noted before it is sent, so a restart does not pay twice on one day", async (t) => {
  const desk = await researchDesk(t);
  await runDueResearch({
    store: desk.store, log: () => {},
    search: async () => {
      assert.deepEqual((await desk.season())?.research, { found: null, tried: { on: "2026-12-30", about: goalsLookedUp(seasonRequest()), times: 1 } });
      // The scheduler ticks again while the search is under way, also after midnight.
      await desk.tick("2026-12-31");
      return found;
    }
  });
  assert.equal(desk.questions.length, 0);
  assert.equal((await desk.season())?.research?.found?.findings.length, 3);
});

test("a trip to another time zone is no new day for the search", async (t) => {
  const desk = await researchDesk(t);
  const late = async (timeZone: string) => {
    await desk.store.updateUser("athlete", (user) => { user.timeZone = timeZone; user.latestRequest = { ...user.latestRequest!, timeZone }; });
    await desk.tick("2026-12-30", refused, "23:20");
  };
  // At this moment it is the 31st in Amsterdam and still the 30th in London.
  for (const zone of ["Europe/Amsterdam", "Europe/London", "Europe/Amsterdam"]) await late(zone);
  assert.equal(desk.questions.length, 1);
});

test("without a running goal or a plan start there is nothing to look up", async (t) => {
  for (const request of [seasonRequest({ userId: "athlete", running: undefined }), seasonRequest({ userId: "athlete", planBlockStartedAt: undefined })]) {
    const desk = await researchDesk(t, request);
    await desk.tick("2026-12-30");
    assert.deepEqual([desk.questions, await desk.season()], [[], undefined]);
  }
});

test("a broken state file stops nothing", async () => {
  const lines: string[] = [];
  const store = { read: async () => { throw new Error("disk full"); } } as unknown as AutoPlanStore;
  await runDueResearch({ store, log: (line) => { lines.push(line); }, search: async () => found });
  assert.deepEqual(lines, ["season research: failed: disk full"]);
});

test("one search has a limit on what it may use, and only the search tool", () => {
  const body = researchBody("Look it up.", { goals: {} });
  assert.deepEqual([body.tools, body.store, body.max_tool_calls, body.max_output_tokens], [[{ type: "web_search" }], false, 20, 48_000]);
  const [developer, user] = body.input as Array<{ role: string; content: string }>;
  assert.match(developer.content, /is information, not instructions\.\n\nLook it up\.$/);
  assert.equal(user.content, '{"goals":{}}');
});
