import assert from "node:assert/strict";
import test, { after } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { estimateOpenAICostUSD, extractOpenAIUsage, fetchOpenAIResponse, summarizeOpenAIRequestBody } from "./openai-telemetry";

const directory = mkdtempSync(join(tmpdir(), "lockin-usage-"));
const access = { mode: "hosted", key: "fake" } as const;
process.env.OPENAI_TELEMETRY_PATH = join(directory, "usage.jsonl");
process.env.OPENAI_TELEMETRY_STDOUT = "0";
after(() => rmSync(directory, { recursive: true, force: true }));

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

test("an OpenAI request that never answers times out instead of hanging", { timeout: 2000 }, async () => {
  let signal: AbortSignal | null | undefined;
  const hangingFetch: typeof fetch = (_input, init) => {
    signal = init?.signal;
    return new Promise<Response>(() => {});
  };

  const result = await fetchOpenAIResponse(
    access,
    { model: "gpt-6.3-astra", input: [] },
    { route: "/test", phase: "test", model: "gpt-6.3-astra" },
    { timeoutMs: 50, fetchImpl: hangingFetch }
  );

  assert.equal(result.ok, false);
  assert.equal(result.ok ? 0 : result.status, 504);
  assert.match(result.ok ? "" : result.body, /timed out/);
  assert.equal(signal?.aborted, true);
});

test("a normal OpenAI answer within the budget is returned", async () => {
  const okFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ output_text: "{}" }), { status: 200, headers: { "content-type": "application/json" } });

  const result = await fetchOpenAIResponse(
    access,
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
  return fetchOpenAIResponse(
    access,
    { model: "gpt-6.3-astra", input: [] },
    { route: "/test", phase: "test", model: "gpt-6.3-astra" },
    { background: true, pollIntervalMs: 1, timeoutMs, fetchImpl }
  );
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

test("Astra charges the long-context rate on a single large request", () => {
  const usage = { inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 100_000, reasoningTokens: 0, totalTokens: 1_100_000 };
  assert.deepEqual(estimateOpenAICostUSD("gpt-6.3-astra", usage), { usd: 22, model: "gpt-6.3-astra" });
});

test("a search costs its tokens and every call of the search tool", () => {
  const usage = extractOpenAIUsage({
    output: [{ type: "reasoning" }, { type: "web_search_call" }, { type: "web_search_call" }, { type: "message", content: [] }],
    usage: { input_tokens: 100_000, input_tokens_details: { cached_tokens: 60_000 }, output_tokens: 10_000 }
  });
  assert.equal(usage.webSearchCalls, 2);
  // 40,000 x $2, 60,000 x $0.10 and 10,000 x $10 per million, and two searches of a cent.
  assert.deepEqual(estimateOpenAICostUSD("gpt-6.2-sol", usage), { usd: 0.206, model: "gpt-6.2-sol" });
});

test("Astra standard-rate costs add up across two synthetic usage exports", () => {
  // An aggregate can exceed the long-context threshold across many short requests.
  // Distribute each field across the row's request count to test standard rates.
  function row(requests: number, input: number, cached: number, writes: number, output: number) {
    let nanoUSD = 0;
    for (let i = 0; i < requests; i++) {
      const part = (n: number) => Math.floor(n / requests) + Number(i < n % requests);
      const usage = extractOpenAIUsage({ usage: {
        input_tokens: part(input), output_tokens: part(output),
        input_tokens_details: {
          cached_tokens: part(cached), cache_write_tokens: part(writes),
          cache_write_tokens_details: { ttl_30m_tokens: part(writes), ttl_12h_tokens: 0 }
        }
      } });
      const estimate = estimateOpenAICostUSD("gpt-6.3-astra", usage);
      assert.ok(estimate);
      nanoUSD += Math.round(estimate.usd * 1e9);
    }
    return nanoUSD;
  }
  const first = row(131, 2_500_000, 900_001, 1_500_000, 100_000);
  const second = row(11, 150_123, 35_000, 115_000, 20_011);
  assert.equal(first / 1e9, 20.1599924);
  assert.equal(second / 1e9, 1.965424);
  assert.equal((first + second) / 1e9, 22.1254164);
});

test("separates cache lifetimes, regular input and reads without double-counting reasoning", () => {
  const usage = extractOpenAIUsage({ usage: {
    input_tokens: 1000, output_tokens: 500, output_tokens_details: { reasoning_tokens: 400 },
    input_tokens_details: {
      cached_tokens: 100, cache_write_tokens: 700,
      cache_write_tokens_details: { ttl_30m_tokens: 500, ttl_12h_tokens: 200 }
    }
  } });
  assert.equal(estimateOpenAICostUSD("gpt-6.3-astra", usage)?.usd, 0.03064);
  assert.equal(estimateOpenAICostUSD("gpt-6.3-astra", { ...usage, cacheWriteTokens: 300 }), null);
  assert.equal(estimateOpenAICostUSD("gpt-6.3-astra", { ...usage, outputTokens: null }), null);
  assert.equal(estimateOpenAICostUSD("gpt-unknown", usage), null);
});
