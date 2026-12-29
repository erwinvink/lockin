import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { userInfo } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { claimTestBudget, TEST_MODEL, type TestBudget } from "./paid-test";

export type CoachAccess =
  | { mode: "mock" }
  | { mode: "hosted"; key: string }
  | { mode: "paid-test"; key: string; budget: TestBudget };

const granted = new WeakSet<CoachAccess>();

// Read the deployment flags BEFORE dotenv. Neither an inherited key nor a
// production build by itself is permission to spend on a developer machine.
export function serverAccess(env: NodeJS.ProcessEnv, hosted = false): CoachAccess {
  if (!hosted || env.NODE_TEST_CONTEXT || env.CI) {
    return { mode: "mock" };
  }
  if (env.NODE_ENV !== "production" || !env.OPENAI_API_KEY?.trim()) {
    throw new Error("Hosted coaching requires NODE_ENV=production and a server OPENAI_API_KEY.");
  }
  const access = Object.freeze({ mode: "hosted", key: env.OPENAI_API_KEY.trim() } as const);
  if (env === process.env && process.argv[2] === "--hosted") granted.add(access);
  return access;
}

// Check the actual launch mode again at the network boundary. A script that
// imports the low-level helper cannot turn a hand-built access object into a
// live request. Unit tests must supply their own transport.
export function coachTransport(access: CoachAccess, injected?: typeof fetch): typeof fetch {
  if (process.env.NODE_TEST_CONTEXT && injected && injected !== fetch) return injected;
  if (!process.env.NODE_TEST_CONTEXT && !process.env.CI && !injected && granted.has(access)) return fetch;
  throw new Error("OpenAI transport blocked outside an approved coach runtime.");
}

// This entry point never starts a listener or scheduler. Approval is for the
// example below only. No project key, request file, URL or model from the caller.
export async function paidTestAccess(): Promise<Extract<CoachAccess, { mode: "paid-test" }>> {
  if (process.argv[2] !== "--paid-test" || process.platform !== "darwin" || !process.stdin.isTTY || !process.stdout.isTTY ||
      process.env.CI || process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === "production") {
    throw new Error("Paid tests require a person at a local Mac terminal.");
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const challenge = "APPROVE " + randomInt(100000, 1000000);
  try {
    const answer = await terminal.question(
      `Send one synthetic training week to OpenAI (${TEST_MODEL}, up to $1 today UTC)?\nType ${challenge} to approve, or press Return to cancel. `,
      { signal: AbortSignal.timeout(60_000) }
    );
    if (answer !== challenge) throw new Error("Paid test cancelled.");
  } finally {
    terminal.close();
  }
  const budget = claimTestBudget(join(userInfo().homedir, ".lockin", "paid-tests"));
  // Keychain requires the user to allow access. Do not copy the password into
  // argv, the environment, a file, or logs. Never fall back to a hosted key.
  let key: string;
  try {
    key = execFileSync("/usr/bin/security", [
      "find-generic-password", "-s", "Lockin - development OpenAI", "-a", "lockin-offline", "-w"
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 }).trim();
  } catch {
    throw new Error("Keychain did not release a test key. No model request sent.");
  }
  if (!key) throw new Error("No test credential. No model request sent.");
  const access = Object.freeze({ mode: "paid-test", key, budget: Object.freeze(budget) } as const);
  granted.add(access);
  return access;
}
