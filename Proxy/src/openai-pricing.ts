// Standard text prices in USD per million tokens, checked 2027-01-01.
// https://developers.openai.com/api/docs/pricing
// https://developers.openai.com/api/docs/guides/prompt-caching
type TextPrice = {
  input: number;
  cached: number;
  output: number;
  write30m?: number;
  write12h?: number;
  longContext?: boolean;
};

export const ASTRA = "gpt-6.3-astra";
export const astraPrice = { input: 8, cached: 0.4, write30m: 10, write12h: 20, output: 40, longContext: true };
const standard: Record<string, TextPrice> = {
  [ASTRA]: astraPrice,
  "gpt-6.2-sol": { input: 2, cached: 0.1, write30m: 2.5, output: 10, longContext: true },
  "gpt-6.1-sol": { input: 2, cached: 0.1, write30m: 2.5, output: 10, longContext: true },
  "gpt-5.5": { input: 5, cached: 0.5, output: 30, longContext: true },
  "gpt-5.4": { input: 2.5, cached: 0.25, output: 15, longContext: true },
  "gpt-5.4-mini": { input: 0.75, cached: 0.075, output: 4.5 },
  "gpt-5.4-nano": { input: 0.2, cached: 0.02, output: 1.25 },
  "gpt-5-mini": { input: 0.25, cached: 0.025, output: 2 }
};

/** One call of the web search tool, beside the tokens of what it finds. */
const WEB_SEARCH_MICRO_USD = 10_000;

export type OpenAIUsageMetrics = {
  inputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteTokens?: number;
  cacheWrite30mTokens?: number;
  cacheWrite12hTokens?: number;
  outputTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  webSearchCalls?: number;
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function extractOpenAIUsage(response: unknown): OpenAIUsageMetrics {
  const usage = record(record(response).usage);
  const input = record(usage.input_tokens_details ?? usage.prompt_tokens_details);
  const output = record(usage.output_tokens_details ?? usage.completion_tokens_details);
  const writes = record(input.cache_write_tokens_details);
  const total = count(input.cache_write_tokens);
  const short = count(writes.ttl_30m_tokens);
  const long = count(writes.ttl_12h_tokens);
  const items = record(response).output;
  const searches = Array.isArray(items) ? items.filter((item) => record(item).type === "web_search_call").length : 0;
  return {
    inputTokens: count(usage.input_tokens ?? usage.prompt_tokens),
    cachedInputTokens: count(input.cached_tokens),
    ...(total !== null ? { cacheWriteTokens: total } : {}),
    ...(short !== null ? { cacheWrite30mTokens: short } : {}),
    ...(long !== null ? { cacheWrite12hTokens: long } : {}),
    outputTokens: count(usage.output_tokens ?? usage.completion_tokens),
    reasoningTokens: count(output.reasoning_tokens),
    totalTokens: count(usage.total_tokens),
    ...(searches > 0 ? { webSearchCalls: searches } : {})
  };
}

export function estimateOpenAICostUSD(model: string, usage: OpenAIUsageMetrics): { usd: number; model: string } | null {
  const name = model.replace(/-\d{4}-\d{2}-\d{2}$/, "");
  const price = Object.hasOwn(standard, name) ? standard[name] : null;
  if (!price || usage.inputTokens === null || usage.outputTokens === null) return null;

  const cached = usage.cachedInputTokens ?? 0;
  const long = usage.cacheWrite12hTokens ?? 0;
  // With only an aggregate write count, our requests use the default 30-minute lifetime.
  const short = usage.cacheWrite30mTokens ?? ((usage.cacheWriteTokens ?? long) - long);
  const ordinary = usage.inputTokens - cached - short - long;
  if ([ordinary, cached, short, long, usage.outputTokens].some(n => count(n) === null) ||
      (usage.cacheWriteTokens !== undefined && usage.cacheWriteTokens !== short + long) ||
      (short && !price.write30m) || (long && !price.write12h)) return null;

  const extended = price.longContext && usage.inputTokens > 272_000;
  const inputs = ordinary * price.input + cached * price.cached +
    short * (price.write30m ?? 0) + long * (price.write12h ?? 0);
  // Reasoning is part of output_tokens. Do not charge for it twice.
  const microUSD = inputs * (extended ? 2 : 1) + usage.outputTokens * price.output * (extended ? 1.5 : 1) +
    (usage.webSearchCalls ?? 0) * WEB_SEARCH_MICRO_USD;
  return { usd: Math.round(microUSD * 1000) / 1_000_000_000, model: name };
}
