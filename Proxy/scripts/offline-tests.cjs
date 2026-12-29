// Load before the test runner and each test file. External calls must have
// an injected fake transport, even on a laptop with real environment secrets.
delete process.env.OPENAI_API_KEY;
const localFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)) {
    throw new Error("External fetch blocked during offline tests");
  }
  return localFetch(input, { ...init, redirect: "error" });
};
