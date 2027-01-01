# Groove

Groove (called lockin until December 2026; the code, the server and this repository keep that name) is a native iOS training app for strict calisthenics goals. It starts from the athlete's current numbers, builds an exact weekly plan, tracks completed and missed sessions, and uses a hosted AI coach proxy to generate future workouts without putting an OpenAI API key in the mobile app. Alongside the strength goals it can coach toward a running goal, from a fast 5K to an ultra, with two-way Garmin sync through a small server-side sidecar.

The app is currently iOS only. This repository should be treated as the reference implementation for an Android client: copy the product behavior and API contract, not the SwiftUI code.

## What the app does

lockin is built around measurable bodyweight goals:

- Pull-ups
- Push-ups
- Plank

The default goal profile is 50 pull-ups, 100 push-ups, and a 5 minute plank, but the user can change their targets during onboarding.

Core app flow:

- Onboard with name, current maxes, target maxes, target date, available equipment, training days, strict-form agreement, and pain/injury notes.
- Generate an AI week from the hosted coach proxy.
- Show today's due workout with sets, reps, holds, rest, planned effort, RPE target, and estimated duration.
- Let the athlete check off work, log actual performance, RPE, pain, fatigue, and notes. The actual-RPE slider starts at the planned RPE.
- Let the athlete log a session the morning after: yesterday's unlogged sessions stay on Today, and logging one that was already marked missed refunds the miss.
- Track streak, best streak, missed trainings, and latest measured progress against goals.
- Keep every strength test and every timed 5K, however long ago. What the athlete can do now is the last test, or a better set since then. That number never expires: only a newer test can lower it.
- After a pain or "very weak" log, ask the coach for a new plan; if no new plan arrives, deload the next planned strength session on the device.
- Keep a Calendar screen with what was done and what is planned: a month with the workouts of the chosen day under it, or one list that runs forward from the first training to the end of the plan and opens at today. An icon says what it is, green is done, red is missed, grey is still to come. Every month has its own landscape, with what the month adds up to and the days to the next timed 5K. The weeks after the exact plan are a sketch: probable days, and what the week will hold about.
- Show the half year in Calendar: what may come of it, 26 weeks of running, push-ups, pull-ups and plank with a from-to range, the runs and the hard runs of every week, the easier weeks and tests, what each part of it is for, and the pages it is based on.
- Score every day with training from 1 to 5: minutes times effort of everything on it, compared with the training days of the six weeks before it. Days to come use the coach's time and effort, finished ones the athlete's own rating and time.
- Keep a Coach screen for generating a week, refreshing a coach verdict, checking proxy health, and choosing the model. The default coach model is `gpt-6.3-astra` at medium reasoning effort.
- Keep a Profile screen for training-day changes, reminders, and full local reset. Changing training days, running days, the long-run day or the race goal triggers one forced replan when the athlete leaves Profile.

### Running goal

lockin also coaches running alongside the strength work. The athlete can set a race goal — name, race date, distance in km, and elevation gain in meters — plus preferred running days and a long-run day. With a race goal set, the Coach screen plans the week as one coordinated whole: the runs are planned first (long run, quality work, easy volume), then the strength sessions are scheduled around them so hard days do not collide.

Above the weekly plan stands a half-year outline, the way a triathlon coach plans a season: 26 weeks in cycles of three building weeks and an easier one, each with one thing that leads, and only the next six days worked out exactly. First a web search finds out what goals like these take: how far, how often and how hard people train who reached them. Then a separate skill, `season-coach-planner`, decides how far the athlete runs in each cycle, which hard runs they do (`4 × 1 km tempo`) and what the strength work is for. The proxy computes the calendar, the limits and the weeks between, sends back an outline that stands still while the goal asks for more, and asks for a new one only with a reason: new findings, a test result, another goal, other training days, two weeks far from the plan. The outline gives the weekly plan its direction. It is never a limit, and missed work is never added on top.

A race of 10 km or shorter also has a time now and a goal time. Running then leads the season in 12-week blocks (aerobic base, threshold, speed, timed 5K), repetitions go to the watch one by one, and the result of each "5K test" sets the next paces. While the time now is an estimate, week 4 has a timed 5K as well. The rules live in `Proxy/src/coach/planner/speed-goal.ts` and the running skill's `references/5k-speed.md`.

With a Garmin account connected on the server, the sync is two-way:

- Pull: daily wellness (sleep, HRV, body battery, training readiness, resting HR) and completed running activities. An activity on the same day as a planned run completes it (80% of the planned distance or more) or marks it partial (30% or more). A run brings the athlete's own Garmin rating (effort and feel) and its laps: the time and pace of each repetition of a structured workout, or of each kilometre of a steady run. The coach plans from the rating and the repetitions. Tapping a run in Calendar shows them. A rating added or corrected in Garmin follows on the next sync, until the athlete changes it in the app: then theirs counts.
- Push: planned runs go to the watch as structured Garmin workouts scheduled on their calendar date, with pace or heart-rate targets when the plan sets them. Every step ends by itself at its planned distance, so the watch moves on without a button press.

Without Garmin (or when the watch wasn't worn), the athlete logs a run by hand from Today with distance, moving time, RPE and feel. A later Garmin activity on the same day replaces the manual row and keeps the athlete's RPE and feel, unless the run was rated in Garmin. The app pulls Garmin in the background every 30 minutes on its own; it no longer waits for the Profile screen to be opened.

## Current platforms

- `FitnessApp/` is the iOS app, written in SwiftUI and SwiftData.
- `FitnessAppTests/` and `FitnessAppUITests/` cover the current iOS behavior.
- `Proxy/` is a small Node/TypeScript server used by the mobile app for AI coach calls.
- `GarminService/` is an internal-only Python/FastAPI sidecar the proxy uses for Garmin Connect.
- There is no Android app in this repo yet.

## Architecture

```text
iOS app
  SwiftUI screens
  SwiftData local storage
  optional private CloudKit container
  no OpenAI API key
        |
        | HTTPS JSON
        v
Hosted coach proxy
  Node + TypeScript
  OPENAI_API_KEY in server env only
  validates AI output before returning it
        |                    |
        v                    | internal network only
OpenAI Responses API         v
                    Garmin sidecar (GarminService/)
                      Python + FastAPI
                      python-garminconnect 0.3.5
                      Garmin session tokens on a
                      persistent volume
                             |
                             v
                      Garmin Connect
```

Important boundaries:

- Training data is stored locally on the device with SwiftData. The hosted proxy is not a user-data database.
- CloudKit is configured as a private iCloud option/fallback path for iOS storage, not as a shared backend for Android.
- The OpenAI API key must only exist in the proxy environment.
- The mobile app should call the hosted proxy over HTTPS.
- The Garmin sidecar is never exposed publicly; only the proxy reaches it. Server-side state lives on two persistent volumes: the proxy keeps each athlete's last request, plan, half year and watch-sync state, and the sidecar keeps the Garmin session tokens.
- The current app does not have account login or multi-device server sync.

## Android handoff

For Android, build a native client that mirrors the iOS product contract:

- Use local persistence for profile, sessions, prescriptions, logs, rank state, coach plans, and coach verdicts.
- Send the same coach request shape to the proxy when generating a week or verdict.
- Never store an OpenAI API key in the Android app.
- Keep today locked during week refreshes: new AI sessions should be future sessions only, and a refresh never removes today's sessions or today's watch workout, even after a session today is done. Send `lockedThroughDate` (today, `yyyy-MM-dd`) with every `/garmin/sync-plan` call.
- Preserve selected training days; the AI plan should schedule only on those selected future days.
- Keep planned effort separate from logged effort:
  - planned effort comes from the generated session or exercise plan
  - actual RPE comes from the athlete's completed log

The most useful iOS source files for the Android builder:

- `FitnessApp/AppModels.swift` - local data model names and fields
- `FitnessApp/CoachClient.swift` - coach request/response structs, and how a plan is asked for and taken in
- `FitnessApp/LocalCoachClient.swift` - every call to the proxy, and which addresses are allowed
- `FitnessApp/TrainingPlanStore.swift` - persistence behavior for generated plans
- `FitnessApp/StrengthLevel.swift` - what the athlete can do now: the last test, and any better set since
- `FitnessApp/SessionScore.swift` - what a finished or missed session does to the streak, and when the next one has to be lighter
- `FitnessApp/TodayView.swift` - today's workout and logging flow
- `FitnessApp/TrainingCalendar.swift` - which sessions and runs belong to which day, week and month, and how heavy a day is
- `FitnessApp/CalendarView.swift` - the month and the list of what was done and what is planned
- `FitnessApp/SeasonPlan.swift` - the half year as the proxy sends it, and what each of its weeks holds
- `FitnessApp/SeasonView.swift` - the half year on screen
- `FitnessApp/MonthLandscape.swift` - the drawn landscape of each month
- `FitnessApp/ProgressView.swift` - progress/streak display
- `FitnessApp/CoachView.swift` - proxy/model/AI generation flow
- `Proxy/src/server.ts` - HTTP routes exposed by the coach proxy
- `Proxy/src/coach/skills/fitness-coach-planner/references/weekly-plan.schema.json` - generated weekly-plan schema

## Coach proxy API

Current hosted base:

```text
https://lockin.elevenfactor.com
```

Routes:

- `GET /health` reports `coachMode` and whether the proxy is using a hosted key.
- `GET /models` returns available text model IDs plus the default model.
- `POST /plan/trigger` plans when there is a reason to, and answers with the plan: `generatedPlan.combinedWeek` (runs and strength) with a race goal, `generatedPlan.strengthWeek` without one. The coach also sees the last days of Garmin wellness when the sidecar is reachable.
- `GET /plan/status?userId=...` returns the last plan, so the app can fetch the one made at night.
- `POST /coach-verdict` returns a short coach read on the athlete's current state.
- `POST /coach-chat` answers a question of the athlete.
- `GET /garmin/status` reports sidecar reachability and Garmin login state.
- `GET /garmin/snapshot?sinceDays=N` returns Garmin status, wellness days, and running activities in one response (default 7 days).
- `POST /garmin/connect` and `POST /garmin/disconnect` manage the athlete's Garmin session.
- `POST /garmin/sync-plan` makes the watch match the planned runs; `GET /garmin/sync-status` and `POST /garmin/retry-sync` follow it up.

`Proxy/README.md` describes each route.

The client request includes:

- selected model ID
- baseline pull-ups, push-ups, and plank
- goal pull-ups, push-ups, and plank
- profile notes
- week start
- selected training days and day offsets
- equipment
- target date
- recent performance logs
- every strength test and every timed 5K there has been, however long ago, and the best set of each exercise since
- planned/completed/missed sessions
- the athlete's time zone (IANA id), used for "today" and "due"

## Run the iOS app

Open `FitnessApp.xcodeproj` in Xcode and run the `FitnessApp` scheme on an iPhone simulator or physical iPhone.

Command-line build:

```bash
xcodebuild \
  -project FitnessApp.xcodeproj \
  -scheme FitnessApp \
  -destination 'platform=iOS Simulator,name=iPhone 17' \
  build
```

Command-line tests:

```bash
xcodebuild test \
  -project FitnessApp.xcodeproj \
  -scheme FitnessApp \
  -destination 'platform=iOS Simulator,name=iPhone 17'
```

## Run the backend locally

One command starts the full local backend — the coach proxy and the Garmin sidecar, always together:

```bash
./scripts/dev.sh
```

If port 8787 is occupied, choose a free port with `PORT=18787 ./scripts/dev.sh` and set `COACH_PROXY_ENDPOINT=http://127.0.0.1:18787` in the Simulator scheme. The launcher refuses to reuse a server that does not report mock coaching.

The script installs missing dependencies on first run, reports whether the local Garmin login is connected (one-time fix: `cd GarminService && .venv/bin/python main.py login`), and stops both servers on Ctrl-C.

The proxy endpoint is configuration, not app state: it is never stored on the device and never shown or editable in the app. Debug Simulator builds talk to `http://127.0.0.1:8787`; Debug builds on a physical iPhone default to `https://lockin.elevenfactor.com` because `127.0.0.1` would mean the phone itself. Release/TestFlight builds compile the local path out and stay pinned to `https://lockin.elevenfactor.com`. The only local-device override is the `COACH_PROXY_ENDPOINT` environment variable in the Xcode scheme (Product → Scheme → Edit Scheme → Run → Arguments → Environment Variables) — set it to the Mac's LAN IP (for example `http://192.168.1.20:8787`) when deliberately running a physical iPhone against your Mac.

Local coach requests use offline previews, including chat, feedback, plan repairs and automatic planning. Keep API keys out of `Proxy/.env`. Check that `/health` reports `"coachMode":"mock"` before a replay. Simulator and automated test runs check for an offline proxy before sending any model request. The mock proxy blocks Garmin workout changes. A physical phone outside automated tests still uses the paid hosted coach by default. For local testing, point it at the Mac as described above.

See [the proxy spending controls](Proxy/README.md#development-spending) for the one manually approved synthetic week and the US$1 daily test limit.

Run the proxy checks from the repository root.

```bash
cd Proxy
npm run typecheck
npm test
curl http://localhost:8787/health
```

## Deploy

There are three deployable pieces: the iOS app, the coach proxy, and the Garmin sidecar.

### iOS

1. Open `FitnessApp.xcodeproj` in Xcode.
2. Select the `FitnessApp` scheme.
3. Configure the signing team, bundle identifier, and iCloud capability as needed for the Apple Developer account.
4. Test on a simulator and a real device.
5. Use Xcode's Archive flow to distribute through TestFlight or the App Store.

When the proxy is locked with `LOCKIN_APP_TOKEN`, build the app with the same value in the `COACH_PROXY_APP_TOKEN` build setting (for example `xcodebuild ... COACH_PROXY_APP_TOKEN=<token>`, or an untracked `.xcconfig`). It reaches the app through the `CoachProxyAppToken` Info.plist key, and every proxy call sends it as `X-Lockin-App-Token`. Debug builds also read a `COACH_PROXY_APP_TOKEN` scheme environment variable. Roll out in this order: ship the app with the token first, then set `LOCKIN_APP_TOKEN` on the proxy. The other order makes every app call fail with 401.

The iOS app should point at the hosted proxy:

```text
https://lockin.elevenfactor.com
```

### Coach proxy

The proxy is a Node/TypeScript app in `Proxy/`.

Server requirements:

- Node.js `22.13.0` or newer
- `npm install`
- `npm start -- --hosted` for a deployment outside Docker
- `NODE_ENV=production` and `OPENAI_API_KEY` injected into the server environment
- optional `PORT`, defaulting to `8787`
- HTTPS domain pointing at the running app

Coolify-style setup:

- App/root directory: `Proxy`
- Runtime: Node `22.13.0` or newer, as in `Proxy/Dockerfile`
- Install command: `npm install`
- Start command: use the default `Proxy/Dockerfile` command, or `npm start -- --hosted` for a custom start command
- Environment variables:
  - `NODE_ENV=production` and `OPENAI_API_KEY`
  - `PORT=8787` if the host does not inject its own port
  - `LOCKIN_APP_TOKEN` (recommended): requires `X-Lockin-App-Token` on every route except `GET /health`. See the iOS section for the rollout order.
  - `COACH_ALLOWED_MODELS` (optional): comma-separated models the app may ask for; anything else falls back to the default `gpt-6.3-astra`.
  - See `Proxy/README.md` for the full list.
- Health check: `GET /health`
- Public domain: `https://lockin.elevenfactor.com`

After deployment, verify:

```bash
curl https://lockin.elevenfactor.com/health
```

Expected result is JSON with `ok: true`, `coachMode: "hosted"` and `hasApiKey: true`. Also check that `GET /models` lists `gpt-6.3-astra`; when the API key can't use the default model, every coach call fails.

### Garmin sidecar (GarminService)

The sidecar is a Python/FastAPI app in `GarminService/`. Deploy it as a second Coolify app from this repo, next to the proxy:

- App/root directory: `GarminService`
- Internal port `8788`, and NO public domain — only the proxy reaches it over the internal network.
- Mount a persistent volume at `GARMIN_TOKENS_DIR` so Garmin session tokens survive redeploys.
- Environment variables:
  - `GARMIN_EMAIL` and `GARMIN_PASSWORD` as secrets
  - `GARMIN_TOKENS_DIR` pointing at the mounted volume
  - `TZ=Europe/Amsterdam` so the sidecar's calendar-day math matches the athlete's day
- One-time login: Garmin may ask for MFA, which a headless service cannot answer. Run `python main.py login` once inside the container (or generate tokens locally and copy them to the volume).
- Then set `GARMIN_SERVICE_URL` on the proxy app (the sidecar's internal URL) and redeploy the proxy.

Verify through the proxy:

```bash
curl https://lockin.elevenfactor.com/garmin/status
```

Expected result is JSON with `ok: true` and `loggedIn: true`.

### Garmin sync notes

Accepted contracts and residual risks of the Garmin integration:

- A missing wellness day means "no data", never zeros. The sidecar omits days it could not fetch completely, and consumers must not fabricate zero-filled days.
- Within a day, a metric the sidecar failed to fetch is listed in `unavailableMetrics` (its value is a 0 placeholder). The app never overwrites a stored reading with such a value or with a 0.
- When Garmin throttles or repeatedly fails mid-fetch, the wellness window is truncated to the complete days fetched so far; the remaining days are simply absent.
- Pushing runs to the watch is recorded locally after the push succeeds. If that local save fails AND the app terminates before any later save, the watch can hold a scheduled workout the app does not know about; the next push can then schedule a duplicate, which has to be removed in Garmin Connect manually.
- Garmin workout ids that must be deleted after a replan are queued on the device (`garminPendingStaleWorkoutIds`) until a sync has sent them, so an overlapping sync can't drop them.
- A manual "Sync now" from Settings records the sync timestamp and therefore resets the 30-minute background sync throttle.

## Repo map

```text
FitnessApp/          iOS SwiftUI app
FitnessAppTests/     iOS unit tests
FitnessAppUITests/   iOS UI tests
Proxy/               hosted OpenAI coach proxy
GarminService/       internal-only Garmin Connect sidecar (Python/FastAPI)
docs/plans/          design and implementation plans
Design/              design handoff and reference material, when present locally
```

## Notes for contributors

- Keep secrets out of the mobile clients and out of git.
- Treat the proxy JSON contract as shared mobile infrastructure.
- Keep iOS-specific persistence details out of the Android architecture unless they map cleanly to Android local storage.
- If server-side sync is added later, it should be a separate authenticated API. A first version (`Proxy/src/storage`, never used by the app) was removed on 31 December 2026 and is still in git.
