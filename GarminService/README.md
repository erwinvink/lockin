# GarminService — lockin Garmin sidecar

Small internal-only FastAPI service that wraps Garmin Connect for the lockin
coach. The Node proxy (`Proxy/`) calls it over localhost; it is never exposed
publicly. All Garmin network/auth code lives in `main.py` (degraded-mode
branches covered by `test_main.py` with a fake client, no network);
`garmin_mapping.py` is pure (no network, no garminconnect import) and fully
covered by `test_garmin_mapping.py`.

## Setup

```bash
cd GarminService
python3 -m venv .venv            # Python 3.11+
. .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env             # optional: fill default/legacy Garmin credentials
```

Env vars (read from `.env` in this directory, real env wins):

| Var | Default | Meaning |
| --- | --- | --- |
| `GARMIN_EMAIL` | — | Garmin Connect account email |
| `GARMIN_PASSWORD` | — | Garmin Connect account password |
| `GARMIN_DEFAULT_USER_ID` | `default` | Legacy/default user id for routes without `userId` (token files in the root of `GARMIN_TOKENS_DIR`) |
| `GARMIN_TOKENS_DIR` | `./tokens` | Where OAuth tokens are persisted (relative paths resolve against this directory) |
| `PORT` | `8788` | Listen port (used by `python main.py`) |

`GARMIN_EMAIL` and `GARMIN_PASSWORD` are now only for the legacy/default
server account and the CLI login. The in-app beta flow posts a user's Garmin
email/password to `POST /connect` once, saves Garmin session tokens under that
Lockin `userId`, and does not persist the password.

## One-time login

Garmin may require MFA on first login, which a headless server can't answer.
Run once interactively:

```bash
python main.py login
```

This logs in (prompting for an MFA code if Garmin asks, and for credentials
if they're not in `.env`) and saves tokens to `GARMIN_TOKENS_DIR`. After
that the service resumes from tokens — login order is always: token-dir
resume first, then email/password (which writes fresh tokens).

## Run

```bash
uvicorn main:app --port 8788
# or: python main.py   (binds 0.0.0.0:$PORT, for containers)
```

## API

Every route takes an optional `userId`: empty means the default user (CLI
login, root token files); otherwise it must match `[A-Za-z0-9_-]{1,120}`
(the app sends its profile UUID) or the route answers `400`. Token files for a
user live in `GARMIN_TOKENS_DIR/users/<userId>`, and the resolved path is
checked to stay inside `users/` before anything is read, written or removed.

- `POST /connect` body `{"userId","email","password","mfaCode"?}` → status
  with `state: "connected" | "mfa_required" | "not_connected"`. If MFA is
  required, call it again with the same credentials plus `mfaCode` within 5
  minutes: the sidecar always does a fresh credential login (no stored
  tokens, so the password is really checked and a stale token can't block a
  reconnect) with `return_on_mfa=True`, keeps that login per user (without
  the password), and finishes it with `resume_login(state, code)`, so the code
  Garmin emailed for the first call is the one that is checked (a new login
  would void it). A wrong code keeps the login open for another try. A code
  with no pending login (expired, sidecar restarted) starts a new login and
  tries the code at once, which works for authenticator-app codes.
- `POST /disconnect` body `{"userId"}` → drops the cached client and removes
  that user's token directory.
- `GET /status?userId=...` → `{"ok": true, "userId": str, "loggedIn": bool,
  "state": str, "connectedEmail": str|null, "lastError": str|null}`.
  Auth problems never crash the service; they show up here. After a failed
  login the sidecar waits 60s before trying again — requests during that
  cooldown return the logged-out degraded state immediately instead of
  hammering Garmin SSO.
- `GET /wellness?userId=...&days=N` (default 7, max 30, clamped) → list of
  `{"date","sleepScore","sleepSeconds","hrvStatus","hrvMs","bodyBattery",
  "trainingReadiness","restingHr","unavailableMetrics"?}` — one per calendar
  day, **most recent first**. Metrics Garmin has no data for (204/404, e.g.
  an older watch without readiness) degrade to `0`/`""`. When a metric's
  Garmin call FAILED (5xx, timeout, auth, unexpected error) it also shows
  `0`/`""`, but its field name is listed in `unavailableMetrics` (only present
  when non-empty), so consumers must not store it as a real value.
  Returns `[]` when not logged in. **The list may be shorter than `days`**:
  when Garmin throttles (first 429) or fails 2 connection-class calls in a
  row, the response is truncated to the complete rows fetched so far —
  remaining days are omitted, never zero-filled. Consumers must treat a
  missing day as "no data" and must not fabricate zeros for it.
- `GET /activities?userId=...&days=N` (default 14, max 90, clamped) → running activities
  only (typeKey containing `running`/`ultra`), most recent first:
  `{"garminActivityId","startTime","activityType","distanceKm",
  "movingSeconds","elevationGainM","elevationLossM","averageHr",
  "averagePaceSecPerKm","name","rpe"?,"feel"?,
  "laps"?:[{"kind","meters","seconds","averageHr"}]}`.
  `rpe` (1-10) and `feel` (1 very weak to 5 very strong) are the athlete's own
  rating in Garmin. `laps` are the blocks of the run as the watch recorded
  them: the legs of a structured workout, with the step kinds of a push
  (`warmup`, `work`, `recover`, `cooldown`), or the kilometres of a steady run
  (`run`); `averageHr` 0 means none was measured. A missing key means
  Garmin has nothing or could not be asked, never 0. Garmin's activity list has
  none of this, so it takes two more calls per run: only runs of the last 42
  days get them, the answers are kept in memory, and runs of the last 7 days
  are read again because a rating is often added or corrected later. After 30
  seconds, or when Garmin throttles, the rest waits for the next sync.
- `POST /workouts/push` body `{"userId","workouts":[{"sessionId","title","date","kind",
  "distanceKm","durationMinutes","target":{"type","low","high"},"notes",
  "steps"?:[{"kind","meters","seconds"?}]}]}` →
  per item `{"sessionId","garminWorkoutId","scheduled","error","connected"}`
  (`connected` false: no Garmin login, so nothing was made). Creates a
  structured workout and schedules it on `date`. Every step ends by itself, so
  the watch goes on without a button press. The run's own `steps` are the
  workout, one to one: `kind` is `warmup`, `run`, `work`, `stride`, `recover`
  or `cooldown`, only `run` and `work` carry the target, a step with `seconds`
  ends on time (its `meters` is an estimate) and the others on distance, and
  equal repetitions become one repeat block. The app shows the same steps. A
  run without `steps` (an older plan) gets a default shape that adds up to its
  distance: warmup/main/cooldown for tempo, intervals and hills, one block for
  the rest; with only a duration, the same shape in time. Pace targets are
  sec/km in, m/s pace zones out. When a change
  to `build_workout` makes a different workout from the same run, raise
  `_BUILDER_VERSION` here and `WATCH_WORKOUT_VERSION` in the proxy and deploy
  the sidecar first; `POST /garmin/retry-sync` on the proxy then replaces the
  runs already on the watch. Repeat it until it answers `synced`: a replacement
  that fails halfway leaves runs off the watch. One failure never aborts the
  batch. Pushes are idempotent:
  each created workout's description ends with `lockin:<sessionId>:<content
  fingerprint>`; before creating, the sidecar lists the user's workouts and
  reuses one with the same tag (scheduling it only if it is not on the
  calendar for `date` yet), and deletes a same-session leftover with outdated
  content. Pushes for one user run one at a time.
- `POST /workouts/delete` body `{"userId","workoutIds":[...]}` → per id
  `{"workoutId","deleted","error"}`. Already-deleted ids count as deleted. An
  id may also be `session:<sessionId>`: every workout made for that session,
  for a push that never answered with its ids.

## Coolify deployment

- Deploy as a **second app** from this repo (build context `GarminService/`),
  alongside the Node proxy.
- Internal port **8788**, **no public domain** — the proxy reaches it over the
  internal network only.
- Mount a **persistent volume** at `GARMIN_TOKENS_DIR` so tokens survive
  redeploys (otherwise every deploy needs a fresh interactive login).
- Set `GARMIN_EMAIL`/`GARMIN_PASSWORD` as secrets. For the first login with
  MFA, run `python main.py login` inside the container (or generate the
  tokens locally and copy them to the volume).

## Pinned library surface (garminconnect==0.3.5)

Verified by inspection on install (this is the rewritten 0.3.x line: no
`garth` dependency; HTTP via `curl_cffi`/`requests` behind `client.py`).
Method names change between versions — re-inspect before upgrading:

```python
Garmin(email=None, password=None, is_cn=False, prompt_mfa=None,
       return_on_mfa=False, retry_attempts=3, ...)
Garmin.login(tokenstore=None)          # token resume -> credentials -> dumps tokens
Garmin.get_sleep_data(cdate)           # dict: dailySleepDTO.sleepTimeSeconds, .sleepScores.overall.value
Garmin.get_hrv_data(cdate)             # dict|None: hrvSummary.lastNightAvg, .status
Garmin.get_body_battery(start, end)    # list[day]: bodyBatteryValuesArray [ts, status, level, ver]
Garmin.get_training_readiness(cdate)   # list[dict]: score
Garmin.get_rhr_day(cdate)              # dict: allMetrics.metricsMap.WELLNESS_RESTING_HEART_RATE[0].value
Garmin.get_activities_by_date(start, end, activitytype=None, sortorder=None)
Garmin.upload_workout(workout_json)    # POST workout-service/workout -> {workoutId, ...}
Garmin.schedule_workout(workout_id, "YYYY-MM-DD")
Garmin.delete_workout(workout_id)
Garmin.get_workouts(start, limit)      # workout library page (tag lookup)
Garmin.get_scheduled_workouts(year, month)  # {calendarItems: [{workoutId, date, ...}]}
Garmin.login() with return_on_mfa=True # -> ("needs_mfa", state); MFA session stays on the object
Garmin.resume_login(state, code)       # finishes that login; tokens via Garmin.client.dump(dir)
# exceptions: GarminConnectAuthenticationError, GarminConnectConnectionError,
#             GarminConnectTooManyRequestsError, HTTPError
```

Structured-workout JSON constants come from Garmin's own table, `GET
/workout-service/workout/types`: sport running=1; steps warmup=1/cooldown=2/
interval=3/recovery=4/repeat=6; end conditions lap.button=1/time=2/distance=3/
iterations=7; targets no.target=1, heart.rate.zone=4, pace.zone=6
(`targetValueOne` = low bound, `targetValueTwo` = high bound — for pace the
faster sec/km bound becomes the *higher* m/s speed bound). Garmin goes by the
id and ignores a key that does not match it. Do not copy ids from
`garminconnect.workout`: in 0.3.5 it has distance as 1, which made every step
wait for the lap button. `Garmin.download_workout(id)` returns the FIT file the
watch gets; use it to check a change.

## Tests

```bash
.venv/bin/python -m pytest
```

The tests use a fake Garmin client and a per-test temporary
`GARMIN_TOKENS_DIR`; they never read or write real tokens.
