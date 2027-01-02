import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import test, { type TestContext } from "node:test";
import { syntheticWeek } from "./paid-test";

const entry = ["--import", require.resolve("tsx"), resolve("src/server.ts")];

// Start the real proxy in a disposable workspace. No inherited keys, sidecar,
// user database, scheduler, telemetry or network access in the child process.
async function startProxy(t: TestContext, hosted: boolean, answers = "() => null") {
  const dir = mkdtempSync(join(tmpdir(), "lockin-proxy-"));
  symlinkSync(resolve("src"), join(dir, "src"), "dir");
  writeFileSync(join(dir, ".env"), [
    "PORT=0", "NODE_ENV=production", "OPENAI_API_KEY=fake", "OPENAI_TELEMETRY_DISABLED=1",
    "AUTO_PLANNER_DISABLED=1", "GARMIN_SERVICE_URL=http://127.0.0.1:1"
  ].join("\n"));
  writeFileSync(join(dir, "fake.cjs"), `
    const answers = ${answers};
    global.fetch = async (url, init) => {
      if (String(url).startsWith("http://127.0.0.1:1/")) return new Response(null, {status: 503});
      require("node:fs").appendFileSync("outbound", String(url) + "\\n");
      if (String(url).endsWith("/models")) return Response.json({data: [{id:"gpt-6.1-sol"}]});
      if (init?.body) require("node:fs").appendFileSync("asked", init.body + "\\n");
      const body = init?.body && JSON.parse(init.body);
      const answer = body && await answers(body.text.format, body);
      if (answer) return Response.json({id: "fake", status: "completed", output_text: JSON.stringify(answer)});
      return new Response("mock refusal", {status: 403});
    };`);
  const proc = spawn(process.execPath, [
    "--env-file=.env", "--require", "./fake.cjs", ...entry, ...(hosted ? ["--hosted"] : [])
  ], { cwd: dir, env: { PATH: process.env.PATH }, stdio: ["ignore", "pipe", "pipe"] });
  t.after(async () => {
    if (proc.exitCode === null && proc.signalCode === null) {
      const closed = once(proc, "close");
      proc.kill();
      await closed;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  let errors = "";
  proc.stderr.on("data", chunk => { errors += chunk; });
  const output: string[] = [];
  const lines = createInterface({ input: proc.stdout });
  const port = await new Promise<string>((resolve, reject) => {
    proc.once("exit", () => reject(new Error("Proxy stopped early. " + errors)));
    lines.on("line", line => {
      output.push(line);
      const match = /listening on port (\d+)/.exec(line);
      if (match) resolve(match[1]);
    });
  });
  async function request(path: string, body?: unknown, expected = 200, headers = {}) {
    const res = await fetch("http://127.0.0.1:" + port + path, body
      ? { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }
      : {});
    assert.equal(res.headers.get("x-lockin-coach-mode"), hosted ? "hosted" : "mock");
    const text = await res.text();
    assert.equal(res.status, expected, path + " " + text.slice(0, 800));
    return expected === 200 ? JSON.parse(text) : null;
  }
  return { dir, output, request };
}

test("a simulation with --env-file, a key and telemetry disabled never reaches OpenAI", { timeout: 15000 }, async t => {
  const { dir, request } = await startProxy(t, false);
  const health = await request("/health");
  assert.equal(health.coachMode, "mock");
  assert.equal(health.hasApiKey, false);
  assert.ok((await request("/models")).models.length);
  const week = syntheticWeek();
  const chat = await request("/coach-chat", { request: week, messages: [{ role: "user", text: "How is my training?" }] });
  assert.equal(chat.usedModel, false);
  assert.ok((await request("/coach-verdict", week)).headline);
  const strengthOnly = await request("/plan/trigger", { source: "manual", force: true, request: { ...week, running: undefined, userId: "strength-only" } });
  assert.ok(strengthOnly.generatedPlan.strengthWeek.sessions.length);
  for (let i = 0; i < 3; i++) {
    const triggered = await request("/plan/trigger", {
      source: "manual", force: true, request: { ...week, userId: "test-user" }
    });
    assert.equal(triggered.generated, true);
    const { combinedWeek, seasonOutline } = triggered.generatedPlan;
    assert.ok(combinedWeek.strengthWeek.sessions.length);
    assert.ok(combinedWeek.runningWeek.sessions.length);
    assert.match(combinedWeek.summary, /Offline preview/);
    assert.equal(seasonOutline, undefined, "an app that does not send the start of its plan has no half year");
  }

  // With the start of the plan the half-year outline comes with the week, and stays the same with the next plan.
  const planned = { source: "manual", force: true, request: { ...week, userId: "season-user", planBlockStartedAt: week.weekStart } };
  const season = (await request("/plan/trigger", planned)).generatedPlan.seasonOutline;
  assert.equal(season.weeks.length, 26);
  assert.match(season.summary, /Offline preview/);
  const again = (await request("/plan/trigger", planned)).generatedPlan;
  assert.deepEqual(again.seasonOutline, season);
  // The days after the six exact ones come as a sketch.
  const afterSixDays = new Date(Date.parse(week.weekStart) + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  assert.ok(again.sketch.length >= 6);
  assert.ok(again.sketch.every((day: { date: string }) => day.date >= afterSixDays));
  const status = await request("/plan/status?userId=season-user");
  assert.deepEqual(status.generatedPlan.seasonOutline, season);
  for (const route of ["sync-plan", "retry-sync"]) {
    await request("/garmin/" + route, { userId: "test-user" }, 403);
  }
  for (const mistake of [{ source: "later" }, { request: undefined }, { request: { ...week, userId: " " } }, { request: { ...week, goals: {}, userId: "test-user" } }]) {
    await request("/plan/trigger", { source: "manual", request: { ...week, userId: "test-user" }, ...mistake }, 400);
  }
  assert.ok(existsSync(join(dir, ".data/mock-auto-plan-state.json")));
  for (const file of ["outbound", ".data/auto-plan-state.json", ".data/openai-usage.jsonl"]) {
    assert.equal(existsSync(join(dir, file)), false, file);
  }
});

test("the deployment path still uses the upstream transport and records failure", { timeout: 15000 }, async t => {
  const { dir, request } = await startProxy(t, true);
  assert.equal((await request("/health")).hasApiKey, true);
  await request("/models");
  await request("/plan/trigger", {}, 403, { "X-Lockin-Require-Mock": "1" });
  await request("/coach-verdict", syntheticWeek(), 403);
  // A week is only made by /plan/trigger, only the sync changes the watch, and the training is stored on the phone.
  for (const route of ["/generate-week", "/generate-week-plan", "/garmin/push-workouts", "/garmin/delete-workouts", "/v1/auth/register"]) {
    await request(route, syntheticWeek(), 404);
  }
  const routes = readFileSync(join(dir, "outbound"), "utf8").trim().split("\n");
  assert.deepEqual(routes.map(url => new URL(url).pathname), ["/v1/models", "/v1/responses"]);
  const usage = () => readFileSync(join(dir, ".data/openai-usage.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.equal(usage().length, 2);
  assert.equal(usage()[1].httpStatus, 403);

  // The half year is asked before the week. A refusal there leaves the week alone: that is asked next.
  const week = syntheticWeek();
  const planned = { source: "manual", force: true, request: { ...week, userId: "season-user", planBlockStartedAt: week.weekStart } };
  await request("/plan/trigger", planned, 500);
  const asked = () => usage().slice(2).filter(event => event.type === "openai_response_start").map(event => [event.phase, event.request.schemaName]);
  assert.deepEqual(asked(), [["season_initial", "season_outline"], ["running_initial", "running_week_plan"]]);
  // The app tries the plan again: the half year waits for tomorrow, the week is asked again.
  await request("/plan/trigger", planned, 500);
  assert.deepEqual(asked().slice(2), [["running_initial", "running_week_plan"]]);
});

/** A season coach for the fake upstream, who does what the request asks; the weekly planners get no answer from it. */
const SEASON_ANSWER = `(format, body) => format.name !== "season_outline" ? null : {
  summary: "Easy distance first.", whatChanged: "", later: "Then faster.", assumptions: [], evidence: [], heldBackBy: { complaint: "none", text: "" },
  blocks: JSON.parse(body.input[1].content).calendar.blocks.map(({ block, leastWeekKm, hardRunWeeks }) => ({
    block, leads: "running_distance", strengthPurpose: "Clean sets.", readyWhen: "Three calm weeks.",
    running: {
      biggestWeekKm: leastWeekKm ?? 12, longestRunKm: 7, runsPerWeek: 3, purpose: "Easy distance.",
      hardRuns: hardRunWeeks.map((week, place) => ({week, runs: [{effort: "threshold", repeats: 2, meters: 400 + 100 * block + 10 * place, seconds: 0}]}))
    },
    pullUps: {focus: "strength", weeklyReps: 40}, pushUps: {focus: "volume", weeklyReps: 120}, plank: {focus: "hold", weeklySeconds: 300}
  })),
  expectations: Object.fromEntries(["raceSeconds", "pullUps", "pushUps", "plankSeconds"].map(key => [key, {low: null, high: null, note: "A test will tell."}]))
}`;

/** Holds the first half year back until the file "released" is there. Its text is "refuse" when no answer should come at all. */
const HELD_SEASON_ANSWER = `(() => {
  const answer = ${SEASON_ANSWER};
  const { existsSync, readFileSync } = require("node:fs");
  let seasons = 0;
  return async (format, body) => {
    if (format.name !== "season_outline" || ++seasons > 1) return answer(format, body);
    while (!existsSync("released")) await new Promise(resolve => setTimeout(resolve, 20));
    return readFileSync("released", "utf8") === "refuse" ? null : answer(format, body);
  };
})()`;

const until = async (check: () => boolean) => { while (!check()) await new Promise(resolve => setTimeout(resolve, 20)); };

/** The plan of an athlete who wants this many pull-ups, and what the model was asked so far. */
function heldSeason(dir: string) {
  const week = syntheticWeek();
  return {
    plan: (pullUps: number) => ({ source: "manual", force: true, request: { ...week, userId: "season-user", planBlockStartedAt: week.weekStart, goals: { ...week.goals, pullUps } } }),
    asked: () => existsSync(join(dir, "asked")) ? readFileSync(join(dir, "asked"), "utf8").trim().split("\n").map(line => JSON.parse(line).text.format.name) : [],
    stored: () => ({ ...JSON.parse(readFileSync(join(dir, ".data/auto-plan-state.json"), "utf8")).users["season-user"], updatedAt: "" }),
    release: (how = "") => writeFileSync(join(dir, "released"), how)
  };
}

test("a plan that waits for the same half year as an older one gets it without asking again", { timeout: 15000 }, async t => {
  const { dir, output, request } = await startProxy(t, true, HELD_SEASON_ANSWER);
  const { plan, asked, stored, release } = heldSeason(dir);
  const older = request("/plan/trigger", plan(14));
  await until(() => asked().length > 0);
  const newer = request("/plan/trigger", plan(14), 500);
  await until(() => output.some(line => /takes its answer/.test(line)));

  release();

  assert.equal((await older).generated, false);
  // The weekly planners give no answer here, so the newer plan itself fails after its half year.
  await newer;
  assert.deepEqual(asked(), ["season_outline", "running_week_plan"]);
  assert.equal(stored().season.outline.summary, "Easy distance first.");
  assert.deepEqual(stored().season.asked, []);
});

test("a plan that is overtaken while its half year fails does not go on with the week", { timeout: 15000 }, async t => {
  const { dir, request } = await startProxy(t, true, HELD_SEASON_ANSWER);
  const { plan, asked, stored, release } = heldSeason(dir);
  const older = request("/plan/trigger", plan(14));
  await until(() => asked().length > 0);
  await request("/plan/trigger", plan(20), 500);
  const newest = stored();

  release("refuse");

  assert.equal((await older).generated, false);
  assert.deepEqual(asked(), ["season_outline", "season_outline", "running_week_plan"]);
  assert.deepEqual(stored(), newest);
});

test("a plan that is overtaken by a newer one stops asking and leaves nothing behind", { timeout: 15000 }, async t => {
  // The first half year is held back until the newer plan is done.
  const { dir, request } = await startProxy(t, true, HELD_SEASON_ANSWER);
  const { plan, asked, stored, release } = heldSeason(dir);
  const older = request("/plan/trigger", plan(14));
  await until(() => asked().length > 0);
  await request("/plan/trigger", plan(20), 500);
  const newest = stored();
  assert.equal(newest.season.outline.basis.goals.pullUps, 20);

  release();
  const answer = await older;
  assert.equal(answer.generated, false);
  assert.match(answer.message, /newer plan/);
  assert.deepEqual(asked(), ["season_outline", "season_outline", "running_week_plan"]);
  assert.deepEqual(stored(), newest);
});

test("an app that sends the time zone next to its request gets its plan in that calendar", { timeout: 15000 }, async t => {
  const { dir, request } = await startProxy(t, false);
  const { timeZone: _, ...week } = syntheticWeek();
  await request("/plan/trigger", { source: "app_active", timeZone: "Europe/Amsterdam", request: { ...week, userId: "older-app" } });
  const stored = JSON.parse(readFileSync(join(dir, ".data/mock-auto-plan-state.json"), "utf8")).users["older-app"];
  assert.equal(stored.latestRequest.timeZone, "Europe/Amsterdam");
});

test("a plan says which plan block it was made for", { timeout: 15000 }, async t => {
  const { request } = await startProxy(t, false);
  const { running, ...strength } = syntheticWeek();
  for (const [userId, week] of Object.entries({ runs: { ...strength, running }, "strength-only": strength })) {
    const made = await request("/plan/trigger", { source: "manual", force: true, request: { ...week, userId, planBlockId: "block-7" } });
    assert.equal(made.generatedPlan.planBlockId, "block-7");
    assert.equal((await request(`/plan/status?userId=${userId}`)).generatedPlan.planBlockId, "block-7");
  }
});

/** How many weeks (objects with sessions) there are anywhere in an answer. */
const weeksIn = (value: unknown): number => value && typeof value === "object"
  ? Object.values(value).reduce((count, part) => count + weeksIn(part), "sessions" in value ? 1 : 0)
  : 0;

test("a plan comes back with each week once, and the status says the same", { timeout: 15000 }, async t => {
  const { request } = await startProxy(t, false);
  const { running, ...strength } = syntheticWeek();
  for (const [userId, week, weeks] of [["runs", { ...strength, running }, 2], ["strength-only", strength, 1]] as const) {
    for (const source of ["manual", "app_active"]) {
      const { action, generated, message, ...answer } = await request("/plan/trigger", { source, request: { ...week, userId } });
      const { message: statusMessage, ...status } = await request(`/plan/status?userId=${userId}`);
      assert.deepEqual([action, generated], source === "manual" ? ["generate", true] : ["queue", false]);
      assert.ok(message && statusMessage);
      assert.deepEqual(answer, status);
      assert.equal(weeksIn(answer), weeks, userId);
    }
  }
});

test("the next plan builds on the one the server made before", { timeout: 15000 }, async t => {
  const plan = { source: "manual", request: { ...syntheticWeek(), userId: "test-user" } };
  const offline = await startProxy(t, false);
  const { runningWeek, strengthWeek } = (await offline.request("/plan/trigger", plan)).generatedPlan.combinedWeek;
  const { dir, request } = await startProxy(t, true, `(format) => (${JSON.stringify({ running_week_plan: runningWeek, weekly_training_plan: strengthWeek })})[format.name]`);
  await request("/plan/trigger", plan);
  await request("/plan/trigger", plan);

  const earlierPlans = readFileSync(join(dir, "asked"), "utf8").trim().split("\n").map(line => JSON.parse(JSON.parse(line).input[1].content).coachContext.currentPlan);
  assert.equal(earlierPlans.length, 4);
  assert.deepEqual(earlierPlans.slice(0, 2), [undefined, undefined]);
  const days = (sessions: { dayOffset: number }[]) => sessions.map(session => session.dayOffset);
  for (const earlier of earlierPlans.slice(2)) {
    assert.equal(earlier.source, "auto_plan");
    assert.deepEqual(days(earlier.runs), days(runningWeek.sessions));
    assert.deepEqual(days(earlier.strengthSessions), days(strengthWeek.sessions));
  }
});

test("the half year that is written tonight gives this week's running its direction", { timeout: 15000 }, async t => {
  const { dir, request } = await startProxy(t, true, SEASON_ANSWER);
  const week = syntheticWeek();
  await request("/plan/trigger", { source: "manual", force: true, request: { ...week, userId: "season-user", planBlockStartedAt: week.weekStart, planBlockId: "block-7" } }, 500);

  assert.doesNotMatch(readFileSync(join(dir, "asked"), "utf8"), /block-7/, "the id is no coaching fact");
  const asked = readFileSync(join(dir, "asked"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(asked.map(body => body.text.format.name), ["season_outline", "running_week_plan"]);
  const [outline, running] = asked;
  assert.equal(outline.store, false);
  assert.equal(outline.text.format.strict, true);
  assert.match(outline.input[0].content, /# Season coach[\s\S]*Reference: running\.md[\s\S]*Reference: strength\.md/);
  assert.deepEqual(JSON.parse(outline.input[1].content).why, ["This is the first outline."]);
  const { seasonOutline } = JSON.parse(running.input[1].content).outputRules;
  assert.equal(seasonOutline.weeks[0].purpose, "Easy distance.");
  assert.deepEqual(seasonOutline.weeks[0].hardRuns, ["2 x 500 m at threshold effort"]);
  // Kept on the server, although the week itself failed: tonight's second try does not pay for it again.
  const stored = JSON.parse(readFileSync(join(dir, ".data/auto-plan-state.json"), "utf8")).users["season-user"].season;
  assert.equal(stored.outline.summary, "Easy distance first.");
  assert.deepEqual(stored.asked, []);

  // The coach chat knows it as well, but not for another goal.
  const planned = { ...week, userId: "season-user", planBlockStartedAt: week.weekStart };
  const facts = async (chatWeek: typeof planned) => {
    await request("/coach-chat", { request: chatWeek, messages: [{ role: "user", text: "What comes after this month?" }] });
    return readFileSync(join(dir, "asked"), "utf8").trim().split("\n").map(line => JSON.parse(line)).at(-1).input[1].content as string;
  };
  assert.match(await facts(planned), /"halfYear":\{[^}]*"summary":"Easy distance first\."/);
  assert.doesNotMatch(await facts({ ...planned, goals: { ...planned.goals, pullUps: 20 } }), /halfYear/);
});

test("the running coach reads how long the runs are that make this week the week of the half year", { timeout: 15000 }, async t => {
  const { dir, request } = await startProxy(t, true, SEASON_ANSWER);
  // Three runs a week behind them, the last one yesterday.
  const week = syntheticWeek();
  const recentRuns = Array.from({ length: 18 }, (_, index) => ({
    completedAt: new Date(Date.parse(week.weekStart) - (Math.floor((index * 7) / 3) + 0.6) * 24 * 60 * 60 * 1000).toISOString(),
    distanceKm: index % 3 === 0 ? 7 : 5, movingSeconds: 1800, elevationGainM: 0, kind: index % 3 === 0 ? "long" : "easy"
  }));
  await request("/plan/trigger", { source: "manual", force: true, request: { ...week, userId: "season-user", planBlockStartedAt: week.weekStart, running: { ...week.running, recentRuns } } }, 500);
  const running = readFileSync(join(dir, "asked"), "utf8").trim().split("\n").map(line => JSON.parse(line)).at(-1);
  assert.equal(running.text.format.name, "running_week_plan");
  const { weeks } = JSON.parse(running.input[1].content).outputRules.seasonOutline;
  assert.ok(weeks.some((entry: { runsOnTheseDays?: object }) => entry.runsOnTheseDays), JSON.stringify(weeks));
});

test("piping approval or mixing modes cannot start a paid run", () => {
  for (const args of [["--paid-test"], ["--offline", "--paid-test"]]) {
    const result = spawnSync(process.execPath, [...entry, ...args], {
      env: { PATH: process.env.PATH, OPENAI_API_KEY: "fake" },
      input: "yes\n", encoding: "utf8", timeout: 5000
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /local Mac terminal|exactly one coach runtime/);
    assert.doesNotMatch(result.stdout, /listening|Usage log|APPROVE/);
  }
});
