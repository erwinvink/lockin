import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import test, { type TestContext } from "node:test";
import { syntheticWeek } from "./paid-test";

const entry = ["--experimental-sqlite", "--import", require.resolve("tsx"), resolve("src/server.ts")];

// Start the real proxy in a disposable workspace. No inherited keys, sidecar,
// user database, scheduler, telemetry or network access in the child process.
async function startProxy(t: TestContext, hosted: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "lockin-proxy-"));
  symlinkSync(resolve("src"), join(dir, "src"), "dir");
  writeFileSync(join(dir, ".env"), [
    "PORT=0", "NODE_ENV=production", "OPENAI_API_KEY=fake", "OPENAI_TELEMETRY_DISABLED=1",
    "AUTO_PLANNER_DISABLED=1", "GARMIN_SERVICE_URL=http://127.0.0.1:1"
  ].join("\n"));
  writeFileSync(join(dir, "fake.cjs"), `
    global.fetch = async (url) => {
      if (String(url).startsWith("http://127.0.0.1:1/")) return new Response(null, {status: 503});
      require("node:fs").appendFileSync("outbound", String(url) + "\\n");
      if (String(url).endsWith("/models")) return Response.json({data: [{id:"gpt-6.1-sol"}]});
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
  const lines = createInterface({ input: proc.stdout });
  const port = await new Promise<string>((resolve, reject) => {
    proc.once("exit", () => reject(new Error("Proxy stopped early. " + errors)));
    lines.on("line", line => {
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
  return { dir, request };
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
  assert.ok((await request("/generate-week-plan", { ...week, running: undefined })).sessions.length);
  for (let i = 0; i < 3; i++) {
    const plan = await request("/generate-week", week);
    assert.ok(plan.strengthWeek.sessions.length);
    assert.ok(plan.runningWeek.sessions.length);
    assert.match(plan.summary, /Offline preview/);
  }
  const triggered = await request("/plan/trigger", {
    source: "manual", force: true, request: { ...week, userId: "test-user" }
  });
  assert.equal(triggered.generated, true);
  for (const route of ["sync-plan", "retry-sync", "push-workouts", "delete-workouts"]) {
    await request("/garmin/" + route, { userId: "test-user" }, 403);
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
  const routes = readFileSync(join(dir, "outbound"), "utf8").trim().split("\n");
  assert.deepEqual(routes.map(url => new URL(url).pathname), ["/v1/models", "/v1/responses"]);
  const usage = readFileSync(join(dir, ".data/openai-usage.jsonl"), "utf8").trim().split("\n");
  assert.equal(usage.length, 2);
  assert.equal(JSON.parse(usage[1]).httpStatus, 403);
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
