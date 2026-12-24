import assert from "node:assert/strict";
import test from "node:test";
import { estimateOpenAICostUSD, extractOpenAIUsage, fetchOpenAIResponse, summarizeOpenAIRequestBody } from "./openai-telemetry";

test("extracts Responses API usage including cached and reasoning tokens", () => {
  const usage = extractOpenAIUsage({
    usage: {
      input_tokens: 12_000,
      input_tokens_details: { cached_tokens: 9_000 },
      output_tokens: 70_000,
      output_tokens_details: { reasoning_tokens: 62_000 },
      total_tokens: 82_000
    }
  });

  assert.deepEqual(usage, {
    inputTokens: 12_000,
    cachedInputTokens: 9_000,
    outputTokens: 70_000,
    reasoningTokens: 62_000,
    totalTokens: 82_000
  });
});

test("falls back to Chat Completions-style usage fields", () => {
  const usage = extractOpenAIUsage({
    usage: {
      prompt_tokens: 500,
      prompt_tokens_details: { cached_tokens: 128 },
      completion_tokens: 250,
      completion_tokens_details: { reasoning_tokens: 100 },
      total_tokens: 750
    }
  });

  assert.deepEqual(usage, {
    inputTokens: 500,
    cachedInputTokens: 128,
    outputTokens: 250,
    reasoningTokens: 100,
    totalTokens: 750
  });
});

test("estimates model cost using cached input discount and output token price", () => {
  const estimate = estimateOpenAICostUSD("gpt-5-mini", {
    inputTokens: 100,
    cachedInputTokens: 40,
    outputTokens: 20,
    reasoningTokens: 10,
    totalTokens: 120
  });

  assert.deepEqual(estimate, { usd: 0.000056, model: "gpt-5-mini" });
});

test("summarizes request shape without logging prompt contents", () => {
  const summary = summarizeOpenAIRequestBody({
    model: "gpt-5-mini",
    input: [
      { role: "system", content: "static instructions" },
      { role: "user", content: JSON.stringify({ coachContext: { readiness: "building" } }) }
    ],
    text: {
      format: {
        type: "json_schema",
        name: "weekly_training_plan",
        strict: true,
        schema: { type: "object" }
      }
    }
  });

  assert.equal(summary.inputMessageCount, 2);
  assert.equal(summary.systemContentChars, "static instructions".length);
  assert.equal(summary.userContentChars, JSON.stringify({ coachContext: { readiness: "building" } }).length);
  assert.equal(summary.schemaName, "weekly_training_plan");
  assert.ok(summary.bodyBytes > summary.systemContentChars + summary.userContentChars);
  assert.ok((summary.schemaBytes ?? 0) > 0);
});

test("an OpenAI request that never answers times out instead of hanging", { timeout: 2000 }, async (t) => {
  const previous = process.env.OPENAI_TELEMETRY_DISABLED;
  process.env.OPENAI_TELEMETRY_DISABLED = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_TELEMETRY_DISABLED;
    else process.env.OPENAI_TELEMETRY_DISABLED = previous;
  });
  let signal: AbortSignal | null | undefined;
  const hangingFetch: typeof fetch = (_input, init) => {
    signal = init?.signal;
    return new Promise<Response>(() => {});
  };

  const result = await fetchOpenAIResponse(
    "sk-test",
    { model: "gpt-6.3-astra", input: [] },
    { route: "/test", phase: "test", model: "gpt-6.3-astra" },
    { timeoutMs: 50, fetchImpl: hangingFetch }
  );

  assert.equal(result.ok, false);
  assert.equal(result.ok ? 0 : result.status, 504);
  assert.match(result.ok ? "" : result.body, /timed out/);
  assert.equal(signal?.aborted, true);
});

test("a normal OpenAI answer within the budget is returned", async (t) => {
  const previous = process.env.OPENAI_TELEMETRY_DISABLED;
  process.env.OPENAI_TELEMETRY_DISABLED = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_TELEMETRY_DISABLED;
    else process.env.OPENAI_TELEMETRY_DISABLED = previous;
  });
  const okFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ output_text: "{}" }), { status: 200, headers: { "content-type": "application/json" } });

  const result = await fetchOpenAIResponse(
    "sk-test",
    { model: "gpt-6.3-astra", input: [] },
    { route: "/test", phase: "test", model: "gpt-6.3-astra" },
    { timeoutMs: 1000, fetchImpl: okFetch }
  );

  assert.deepEqual(result, { ok: true, status: 200, json: { output_text: "{}" } });
});

/** Answers the create call, then each poll in turn; a thrown entry is a dropped connection. */
function backgroundFetch(steps: Array<Record<string, unknown> | Error | number>) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    const step = steps.length > 1 ? steps.shift()! : steps[0];
    if (step instanceof Error) throw step;
    if (typeof step === "number") return new Response("no", { status: step });
    return new Response(JSON.stringify(step), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchImpl };
}

async function backgroundCall(fetchImpl: typeof fetch, timeoutMs = 1000) {
  const previous = process.env.OPENAI_TELEMETRY_DISABLED;
  process.env.OPENAI_TELEMETRY_DISABLED = "1";
  try {
    return await fetchOpenAIResponse(
      "sk-test",
      { model: "gpt-6.3-astra", input: [] },
      { route: "/test", phase: "test", model: "gpt-6.3-astra" },
      { background: true, pollIntervalMs: 1, timeoutMs, fetchImpl }
    );
  } finally {
    if (previous === undefined) delete process.env.OPENAI_TELEMETRY_DISABLED;
    else process.env.OPENAI_TELEMETRY_DISABLED = previous;
  }
}

test("a background response is polled until it completes, through a dropped poll and a busy server", async () => {
  const done = { id: "resp_1", status: "completed", output_text: "{}" };
  const { calls, fetchImpl } = backgroundFetch([
    { id: "resp_1", status: "queued" }, new Error("socket closed"), 503, { id: "resp_1", status: "in_progress" }, done
  ]);

  assert.deepEqual(await backgroundCall(fetchImpl), { ok: true, status: 200, json: done });
  assert.deepEqual(calls[0].body, { model: "gpt-6.3-astra", input: [], background: true });
  assert.ok(calls.slice(1).every((call) => call.method === "GET" && call.url.endsWith("/v1/responses/resp_1")));
});

test("a background response that ends without an answer is an upstream failure", async () => {
  for (const status of ["failed", "incomplete", "cancelled"]) {
    const { fetchImpl } = backgroundFetch([{ id: "resp_1", status: "queued" }, { id: "resp_1", status, error: { code: "server_error" } }]);
    const result = await backgroundCall(fetchImpl);
    assert.equal(result.ok ? 200 : result.status, 502);
    assert.match(result.ok ? "" : result.body, new RegExp(status));
  }
});

test("a background response past the budget is cancelled at OpenAI", async () => {
  const { calls, fetchImpl } = backgroundFetch([{ id: "resp_1", status: "in_progress" }]);
  const result = await backgroundCall(fetchImpl, 30);
  assert.equal(result.ok ? 200 : result.status, 504);
  assert.ok(calls.some((call) => call.method === "POST" && call.url.endsWith("/v1/responses/resp_1/cancel")));
});

test("Astra calls carry a cost estimate", () => {
  const usage = { inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 100_000, reasoningTokens: 0, totalTokens: 1_100_000 };
  assert.deepEqual(estimateOpenAICostUSD("gpt-6.3-astra", usage), { usd: 12, model: "gpt-6.3-astra" });
});
