import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import test, { type TestContext } from "node:test";
import { promisify } from "node:util";
import { serverAccess, type CoachAccess } from "./coach-access";
import { claimTestBudget, TEST_MODEL } from "./paid-test";
import { fetchOpenAIResponse } from "./openai-telemetry";

const body = {
  model: TEST_MODEL,
  input: [{ role: "developer", content: "private instructions" }, { role: "user", content: "private user" }],
  text: { format: { type: "json_schema", name: "test", schema: {} } }
};
const request = { route: "/plan/trigger", phase: "running_initial", model: TEST_MODEL };
const directory = mkdtempSync(join(tmpdir(), "lockin-guard-test-"));
process.env.OPENAI_TELEMETRY_DISABLED = "1";
process.env.OPENAI_TELEMETRY_STDOUT = "0";
process.env.OPENAI_TELEMETRY_PATH = "/dev/null";
test.after(() => rmSync(directory, { recursive: true, force: true }));

function fixture(t: TestContext) {
  const budget = claimTestBudget(join(directory, t.name));
  const access = { mode: "paid-test", key: "secret-test-key", budget } as const;
  const events = () => readFileSync(budget.logPath, "utf8").trim().split("\n").map(line => JSON.parse(line));
  return { access, budget, events };
}

test("a key, production build, CI, or a test runner cannot alone enable spending", () => {
  const env = { NODE_ENV: "production", OPENAI_API_KEY: "fake" };
  assert.deepEqual(serverAccess(env), { mode: "mock" });
  assert.deepEqual(serverAccess({ ...env, CI: "1" }, true), { mode: "mock" });
  assert.deepEqual(serverAccess({ ...env, NODE_TEST_CONTEXT: "child-v8" }, true), { mode: "mock" });
  assert.throws(() => serverAccess({ OPENAI_API_KEY: "fake" }, true), /Hosted coaching/);
  assert.throws(() => serverAccess({ NODE_ENV: "production" }, true), /Hosted coaching/);
  assert.equal(serverAccess(env, true).mode, "hosted");
});

test("old script signatures, offline credentials and missing logs deny access before fetch", async t => {
  const { access, budget } = fixture(t);
  await assert.rejects(fetchOpenAIResponse(access, body, request), /transport blocked/);
  await assert.rejects(fetchOpenAIResponse({ mode: "hosted", key: "fake" }, body, request), /transport blocked/);
  let attempts = 0;
  const fetchImpl = async () => { attempts++; return Response.json({}); };
  for (const denied of [{ mode: "mock" } as const, "fake" as unknown as CoachAccess]) {
    await assert.rejects(fetchOpenAIResponse(denied, body, request, { fetchImpl }), /blocked/);
  }
  await assert.rejects(fetchOpenAIResponse({ mode: "hosted", key: "fake" }, body, request, { fetchImpl }), /log unavailable/);
  unlinkSync(budget.logPath);
  await assert.rejects(fetchOpenAIResponse(access, body, request, { fetchImpl }), /log unavailable/);
  assert.equal(attempts, 0);
});

test("two processes cannot spend the same daily budget", async t => {
  const path = join(directory, t.name);
  const script = `
    const { claimTestBudget } = require("./src/paid-test.ts");
    try { claimTestBudget(process.argv[1]); console.log("claimed"); }
    catch (error) {
      if (!error.message.includes("already been claimed")) throw error;
      console.log("refused");
    }`;
  const claim = () => promisify(execFile)(process.execPath, ["--import", "tsx", "-e", script, path],
    { env: { PATH: process.env.PATH } }).then(result => result.stdout.trim());
  assert.deepEqual((await Promise.all([claim(), claim()])).sort(), ["claimed", "refused"]);
  assert.throws(() => claimTestBudget(path), /already been claimed/);
});

test("one dollar exactly, no duplicate generation, new phase or extra token", t => {
  const { budget, events } = fixture(t);
  for (const bad of [0, -1, NaN, 0.1, 272001]) {
    assert.throws(() => budget.reserve(bad, "running_initial"), /input token count/);
  }
  assert.throws(() => budget.reserve(1, "coach_chat"), /one synthetic week/);
  assert.equal(budget.reserve(16808, "running_initial"), 500000);
  assert.throws(() => budget.reserve(1, "running_initial"), /one synthetic week/);
  assert.throws(() => budget.reserve(16809, "strength_initial"), /budget exhausted/);
  assert.equal(budget.reserve(16808, "strength_initial"), 500000);
  assert.throws(() => budget.reserve(1, "strength_repair"), /budget exhausted/);
  assert.equal(events().at(-1).remainingMicroUSD, 0);
});

test("approval expires even within the same day", t => {
  const { budget } = fixture(t);
  const later = performance.now() + 15 * 60_000;
  t.mock.method(performance, "now", () => later);
  assert.throws(() => budget.reserve(1, "running_initial"), /expired/);
});

test("one generation uses counted text, standard service and bounded output, even on incomplete replies", async t => {
  const { access, events, budget } = fixture(t);
  const calls: Array<{ url: string; data: Record<string, unknown> }> = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), data: JSON.parse(String(init?.body)) });
    if (String(url).endsWith("/input_tokens")) return Response.json({ input_tokens: 12000 });
    assert.equal(events().at(-1).reservedMicroUSD, 403840);
    return Response.json({
      status: "incomplete",
      usage: { input_tokens: 12000, input_tokens_details: { cached_tokens: 2000, cache_write_tokens: 10000 },
        output_tokens: 4096, total_tokens: 16096 }
    });
  };
  const result = await fetchOpenAIResponse(access,
    { ...body, tools: ["web_search"], max_output_tokens: 1000000, service_tier: "priority" }, request, { fetchImpl });
  assert.equal(result.ok, false);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.endsWith("/input_tokens"));
  assert.deepEqual(calls[0].data, body);
  assert.deepEqual(calls[1].data, {
    ...body, store: false, max_output_tokens: 4096, service_tier: "default", reasoning: { effort: "medium" }
  });
  const finish = events().at(-1);
  assert.equal(finish.mode, "paid-test");
  assert.equal(finish.usage.cacheWriteTokens, 10000);
  assert.equal(finish.estimatedCostUSD, 0.26464);
  assert.doesNotMatch(readFileSync(budget.logPath, "utf8"), /private|secret-test-key/);
});

test("unavailable counts and overbudget calls never reach generation", async t => {
  const { access } = fixture(t);
  const seen: string[] = [];
  for (const response of [new Response(null, { status: 500 }), Response.json({}), Response.json({ input_tokens: 41809 })]) {
    const fetchImpl: typeof fetch = async url => { seen.push(String(url)); return response; };
    await assert.rejects(fetchOpenAIResponse(access, body, request, { fetchImpl }),
      /Could not verify|input token count|budget exhausted/);
  }
  assert.equal(seen.length, 3);
  assert.ok(seen.every(url => url.endsWith("/input_tokens")));
});

test("a timeout consumes the reservation and is never priced at zero", async t => {
  const { access, budget, events } = fixture(t);
  const fetchImpl: typeof fetch = async url => String(url).endsWith("/input_tokens")
    ? Response.json({ input_tokens: 41808 }) : new Promise<Response>(() => {});
  const result = await fetchOpenAIResponse(access, body, request, { fetchImpl, timeoutMs: 100 });
  assert.equal(result.status, 504);
  assert.throws(() => budget.reserve(1, "strength_initial"), /budget exhausted/);
  assert.equal(events().at(-1).estimatedCostUSD, null);
  assert.equal(events().filter(event => event.type === "openai_response_finish").length, 1);
});

test("a successful paid fixture records actual usage and refuses any repeat of that phase", async t => {
  const { access, events } = fixture(t);
  let attempts = 0;
  const fetchImpl: typeof fetch = async url => {
    attempts++;
    return String(url).endsWith("/input_tokens")
      ? Response.json({ input_tokens: 1000 })
      : Response.json({ status: "completed", usage: {
          input_tokens: 1000, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 1000 },
          output_tokens: 200, total_tokens: 1200
        } });
  };
  const result = await fetchOpenAIResponse(access, body, request, { fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(events().at(-1).usage.totalTokens, 1200);
  assert.equal(events().at(-1).estimatedCostUSD, 0.018);
  await assert.rejects(fetchOpenAIResponse(access, body, request, { fetchImpl }), /one synthetic week/);
  assert.equal(attempts, 2);
});

test("a reported cost above the reservation stops further planning and stays in the log", async t => {
  const { access, events } = fixture(t);
  const fetchImpl: typeof fetch = async url => String(url).endsWith("/input_tokens")
    ? Response.json({ input_tokens: 1000 })
    : Response.json({ status: "completed", usage: { input_tokens: 30000, output_tokens: 200 } });
  await assert.rejects(fetchOpenAIResponse(access, body, request, { fetchImpl }), /Unexpected/);
  assert.equal(events().at(-1).estimatedCostUSD, 0.248);
  assert.equal(events().at(-1).ok, false);
});

test("a completed response without usage stops the pipeline", async t => {
  const { access, events } = fixture(t);
  const fetchImpl: typeof fetch = async url => String(url).endsWith("/input_tokens")
    ? Response.json({ input_tokens: 1000 }) : Response.json({ status: "completed" });
  await assert.rejects(fetchOpenAIResponse(access, body, request, { fetchImpl }), /missing usage/);
  const finish = events().at(-1);
  assert.equal(finish.ok, false);
  assert.equal(finish.estimatedCostUSD, null);
  assert.match(finish.error, /missing usage/);
});
