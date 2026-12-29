# Lockin development

## API spending

These rules cover every agent, worktree, script, replay, simulation, simulator and test.

- The development budget is **$0**. Use `./scripts/dev.sh` or `cd Proxy && npm run dev`. Confirm that `GET /health` reports `coachMode: "mock"` before a local run. Run checks with `cd Proxy && npm run typecheck && npm test`.
- Mock model traffic, including repairs, comparisons and repeated weeks. Keep app tests on the mock proxy. Never target the hosted coach, call a provider directly, start the deployment runtime, load real API credentials, or reuse production data or keys to test.
- A request to build, test, investigate, or continue gives no permission to spend credits. Explain the specific need and maximum cost first. Only the user may approve and run one paid synthetic week with `cd Proxy && npm run test:paid` in a local Mac terminal. Each run requires fresh approval. The ceiling is **US$1 per UTC day** across local worktrees for this Mac account.
- Never type the confirmation, approve Keychain access, automate the prompt, add a key to a file, clear a budget, disable usage logging, or work around a refusal. If the check fails, continue offline. Report the limitation.
- Keep the proxy's spending controls and mock defaults in place when changing the coach. Treat a missing token count or cost as unknown. Report verified offline results separately from paid tests and deployments.
