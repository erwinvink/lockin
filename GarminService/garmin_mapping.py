"""Pure mapping layer between Garmin Connect JSON and the lockin sidecar API.

No network calls and no garminconnect import — every function takes plain
dicts/lists (as returned by garminconnect==0.3.5) and returns plain dicts with
the camelCase keys the Node proxy expects. Every input may be None, partial,
or outright garbage; mapping never raises and degrades to 0/"" defaults.
"""

import hashlib
import json
import math
import re
from typing import Any

# Garmin Connect structured-workout constants, from Garmin's own table (GET
# /workout-service/workout/types). Garmin goes by the id and ignores a key that
# does not match it. Do not copy them from garminconnect.workout: its 0.3.5 table
# has distance as 1, which is Garmin's lap button, so every step waited for a press.
_SPORT_RUNNING = {"sportTypeId": 1, "sportTypeKey": "running", "displayOrder": 1}
_STEP_WARMUP = {"stepTypeId": 1, "stepTypeKey": "warmup", "displayOrder": 1}
_STEP_COOLDOWN = {"stepTypeId": 2, "stepTypeKey": "cooldown", "displayOrder": 2}
_STEP_RECOVERY = {"stepTypeId": 4, "stepTypeKey": "recovery", "displayOrder": 4}
_STEP_INTERVAL = {"stepTypeId": 3, "stepTypeKey": "interval", "displayOrder": 3}
_STEP_REPEAT = {"stepTypeId": 6, "stepTypeKey": "repeat", "displayOrder": 6}
_COND_DISTANCE = {
    "conditionTypeId": 3,
    "conditionTypeKey": "distance",
    "displayOrder": 3,
    "displayable": True,
}
_COND_TIME = {
    "conditionTypeId": 2,
    "conditionTypeKey": "time",
    "displayOrder": 2,
    "displayable": True,
}
_COND_ITERATIONS = {
    "conditionTypeId": 7,
    "conditionTypeKey": "iterations",
    "displayOrder": 7,
    "displayable": False,
}
_TARGET_NONE = {"workoutTargetTypeId": 1, "workoutTargetTypeKey": "no.target", "displayOrder": 1}
_TARGET_HR = {"workoutTargetTypeId": 4, "workoutTargetTypeKey": "heart.rate.zone", "displayOrder": 4}
_TARGET_PACE = {"workoutTargetTypeId": 6, "workoutTargetTypeKey": "pace.zone", "displayOrder": 6}

# The coach's leg kinds (Proxy run-steps.ts) as Garmin steps. "interval" is the
# step a runner sees as "Run".
_LEG_STEPS = {
    "warmup": _STEP_WARMUP,
    "run": _STEP_INTERVAL,
    "work": _STEP_INTERVAL,
    "stride": _STEP_INTERVAL,
    "recover": _STEP_RECOVERY,
    "cooldown": _STEP_COOLDOWN,
}
# Legs at the run's target. Strides go by feel.
_TARGET_LEGS = {"run", "work"}

# Session kinds that get warmup + main + cooldown when they come without legs.
_HARD_KINDS = {"tempo", "intervals", "hills"}

# The easy part around a hard run without legs of its own.
_EASY_METERS = 2500
_WARMUP_SHARE = 0.6
# The same for a run planned by time only.
_WARMUP_SECONDS = 600.0
_COOLDOWN_SECONDS = 300.0
_DEFAULT_SEC_PER_KM = 360.0  # 6:00/km duration estimate fallback

# One leg: kind, metres and seconds. With seconds the watch ends it on time and
# the metres are an estimate; without, it ends on the metres.
_Leg = tuple[str, int, int]


# ---------------------------------------------------------------------------
# Defensive accessors
# ---------------------------------------------------------------------------


def _dig(obj: Any, *path: Any) -> Any:
    """Walk dict keys / list indices, returning None on any miss."""
    cur = obj
    for key in path:
        if isinstance(cur, dict):
            cur = cur.get(key)
        elif isinstance(cur, (list, tuple)) and isinstance(key, int):
            cur = cur[key] if -len(cur) <= key < len(cur) else None
        else:
            return None
    return cur


def _num(value: Any) -> float | None:
    """Numeric value or None. Bools, non-numeric strings and numbers that are
    not finite are rejected: JSON has no NaN, so one would break the answer."""
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        number = float(value)
    except (ValueError, OverflowError):
        return None
    return number if math.isfinite(number) else None


def _int(value: Any, default: int = 0) -> int:
    n = _num(value)
    return default if n is None else int(round(n))


def _str(value: Any, default: str = "") -> str:
    return value if isinstance(value, str) else default


# ---------------------------------------------------------------------------
# Wellness
# ---------------------------------------------------------------------------


def _body_battery_for_date(body_battery_json: Any, date_iso: str) -> int:
    """Latest body battery level for the given day (0 when unknown).

    The production API (verified live) returns per-day dicts whose
    bodyBatteryValuesArray holds [timestamp, level] pairs, self-described by
    bodyBatteryValueDescriptorDTOList. Older library docs showed
    [timestamp, status, level, version] readings without descriptors; both
    shapes are understood. The latest sample is what the Garmin app shows as
    the current level, so that is what we report.
    """
    if isinstance(body_battery_json, dict):
        entries: list[Any] = [body_battery_json]
    elif isinstance(body_battery_json, list):
        entries = body_battery_json
    else:
        return 0

    latest: tuple[float, int] | None = None
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        entry_date = entry.get("date")
        if isinstance(entry_date, str) and entry_date != date_iso:
            continue

        ts_idx, level_idx = 0, None
        descriptors = entry.get("bodyBatteryValueDescriptorDTOList")
        if isinstance(descriptors, list):
            for descriptor in descriptors:
                if not isinstance(descriptor, dict):
                    continue
                key = descriptor.get("bodyBatteryValueDescriptorKey")
                idx = descriptor.get("bodyBatteryValueDescriptorIndex")
                if not isinstance(idx, int):
                    continue
                if key == "timestamp":
                    ts_idx = idx
                elif key == "bodyBatteryLevel":
                    level_idx = idx

        readings = entry.get("bodyBatteryValuesArray")
        if not isinstance(readings, list):
            continue
        for reading in readings:
            if not isinstance(reading, (list, tuple)) or len(reading) < 2:
                continue
            # Undescribed fallback: legacy 4-element readings carry the level
            # at index 2, plain pairs at index 1.
            idx = level_idx if level_idx is not None else (2 if len(reading) >= 3 else 1)
            if idx >= len(reading) or ts_idx >= len(reading):
                continue
            level = _num(reading[idx])
            timestamp = _num(reading[ts_idx])
            if level is None or timestamp is None:
                continue
            if latest is None or timestamp >= latest[0]:
                latest = (timestamp, int(round(level)))
    return latest[1] if latest else 0


def _readiness_score(readiness_json: Any) -> int:
    """Score from get_training_readiness (list) or the morning variant (dict)."""
    if isinstance(readiness_json, dict):
        return _int(readiness_json.get("score"))
    if isinstance(readiness_json, list):
        for entry in readiness_json:
            if isinstance(entry, dict):
                score = _num(entry.get("score"))
                if score is not None:
                    return int(round(score))
    return 0


def _resting_hr(rhr_json: Any, sleep_json: Any) -> int:
    """RHR from userstats metricsMap, falling back to the sleep payload."""
    value = _dig(
        rhr_json, "allMetrics", "metricsMap", "WELLNESS_RESTING_HEART_RATE", 0, "value"
    )
    rhr = _int(value)
    if rhr:
        return rhr
    return _int(_dig(sleep_json, "restingHeartRate"))


def wellness_day(
    date_iso: str,
    sleep_json: Any,
    hrv_json: Any,
    body_battery_json: Any,
    readiness_json: Any,
    rhr_json: Any,
) -> dict[str, Any]:
    """Collapse one day of Garmin wellness responses into a flat snapshot.

    Every input may be None or partial (older watches lack readiness/HRV);
    missing pieces become 0 / "" and this function never raises.
    """
    return {
        "date": date_iso,
        "sleepScore": _int(_dig(sleep_json, "dailySleepDTO", "sleepScores", "overall", "value")),
        "sleepSeconds": _int(_dig(sleep_json, "dailySleepDTO", "sleepTimeSeconds")),
        "hrvStatus": _str(_dig(hrv_json, "hrvSummary", "status")),
        "hrvMs": _int(_dig(hrv_json, "hrvSummary", "lastNightAvg")),
        "bodyBattery": _body_battery_for_date(body_battery_json, date_iso),
        "trainingReadiness": _readiness_score(readiness_json),
        "restingHr": _resting_hr(rhr_json, sleep_json),
    }


# Which wellness_day fields each Garmin call feeds, in the order the proxy and
# app list them. restingHr is handled separately: it falls back to the sleep
# payload, so it is only unavailable when it ended up empty AND one of its two
# sources failed.
_METRICS_BY_SOURCE = (
    ("sleep", ("sleepScore", "sleepSeconds")),
    ("hrv", ("hrvStatus", "hrvMs")),
    ("body_battery", ("bodyBattery",)),
    ("readiness", ("trainingReadiness",)),
)


def unavailable_metrics(row: dict[str, Any], failed_sources: set[str]) -> list[str]:
    """Field names whose value in `row` is a placeholder because the Garmin
    call behind it FAILED (as opposed to Garmin having no data for that day).

    `failed_sources` holds any of: sleep, hrv, body_battery, readiness, rhr.
    The placeholders stay 0/"" in the row so old decoders keep working; this
    list tells consumers not to treat them as real values."""
    out: list[str] = []
    for source, fields in _METRICS_BY_SOURCE:
        if source in failed_sources:
            out.extend(fields)
    if not row.get("restingHr") and ({"rhr", "sleep"} & failed_sources):
        out.append("restingHr")
    return out


# ---------------------------------------------------------------------------
# Activities
# ---------------------------------------------------------------------------

_RUN_TYPE_MARKERS = ("running", "ultra")


def running_activity(activity_json: Any) -> dict[str, Any] | None:
    """Map one activitylist-service item; None for non-running activities.

    Accepts any typeKey containing "running" or "ultra" (running,
    trail_running, ultra_run, treadmill_running, ...).
    """
    if not isinstance(activity_json, dict):
        return None
    activity_id = activity_json.get("activityId")
    if activity_id is None:
        return None
    type_key = _str(_dig(activity_json, "activityType", "typeKey")).lower()
    if not any(marker in type_key for marker in _RUN_TYPE_MARKERS):
        return None

    distance_m = _num(activity_json.get("distance")) or 0.0
    distance_km = round(distance_m / 1000.0, 2)
    moving = _num(activity_json.get("movingDuration"))
    if moving is None:
        moving = _num(activity_json.get("duration")) or 0.0
    moving_seconds = int(round(moving))

    avg_speed = _num(activity_json.get("averageSpeed")) or 0.0  # m/s
    if avg_speed > 0:
        pace = int(round(1000.0 / avg_speed))
    elif distance_km > 0 and moving_seconds > 0:
        pace = int(round(moving_seconds / distance_km))
    else:
        pace = 0

    start_time = _str(activity_json.get("startTimeLocal")) or _str(
        activity_json.get("startTimeGMT")
    )

    return {
        "garminActivityId": str(activity_id),
        "startTime": start_time,
        "activityType": type_key,
        "distanceKm": distance_km,
        "movingSeconds": moving_seconds,
        "elevationGainM": _int(activity_json.get("elevationGain")),
        "elevationLossM": _int(activity_json.get("elevationLoss")),
        "averageHr": _int(activity_json.get("averageHR")),
        "averagePaceSecPerKm": pace,
        "name": _str(activity_json.get("activityName")),
    }


def run_rating(activity_detail_json: Any) -> dict[str, int]:
    """How the athlete rated the run in Garmin: `rpe` 1-10 and `feel` 1 (very
    weak) to 5 (very strong). Only get_activity has it, the activity list does
    not. Garmin stores effort x 10 and feel as 0/25/50/75/100. What the athlete
    did not rate is left out: feel 0 is a real answer (very weak), so a missing
    value must never become one."""
    rpe = _num(_dig(activity_detail_json, "summaryDTO", "directWorkoutRpe"))
    feel = _num(_dig(activity_detail_json, "summaryDTO", "directWorkoutFeel"))
    rating: dict[str, int] = {}
    if rpe is not None and 1 <= round(rpe / 10) <= 10:
        rating["rpe"] = round(rpe / 10)
    if feel is not None and 0 <= feel <= 100:
        rating["feel"] = round(feel / 25) + 1
    return rating


# Garmin's intensityType -> the step kinds Lockin uses (the proxy's RunStep).
_LAP_KINDS = {
    "WARMUP": "warmup",
    "ACTIVE": "work",
    "INTERVAL": "work",
    "RECOVERY": "recover",
    "REST": "recover",
    "COOLDOWN": "cooldown",
}


def _lap_kind(lap: Any) -> str | None:
    return _LAP_KINDS.get(_str(_dig(lap, "intensityType")).upper())


def run_laps(splits_json: Any) -> list[dict[str, Any]]:
    """The blocks of a run as the watch recorded them, in order
    (get_activity_splits). A structured workout has one for every leg: Auto Lap
    cuts a long leg every kilometre, so laps that follow each other with the
    same workout step are joined. A steady run, without a workout or with a
    workout of one step, has one of kind "run" for every lap."""
    laps = _dig(splits_json, "lapDTOs")
    laps = laps if isinstance(laps, list) else []
    # The only step of a workout is a running one with index 0. Any other step is
    # part of a longer workout, also when the run has no lap of the rest of it.
    is_structured = any(
        step is not None and (step > 0 or _lap_kind(lap) != "work")
        for lap in laps
        for step in [_num(_dig(lap, "wktStepIndex"))]
    )
    laps = [lap for lap in laps if (_num(_dig(lap, "duration")) or 0.0) > 0]
    blocks: list[dict[str, Any]] = []
    previous_step = None
    for index, lap in enumerate(laps):
        step = _num(_dig(lap, "wktStepIndex"))
        # Whoever runs on after the last step has laps without a step.
        is_leg = is_structured and step is not None
        kind = _lap_kind(lap) if is_leg else "run"
        if kind is None:
            continue
        seconds = _num(_dig(lap, "duration")) or 0.0
        meters = _num(_dig(lap, "distance")) or 0.0
        hr = _num(_dig(lap, "averageHR")) or 0.0
        # The last metres of a steady run belong to its last kilometre: over so
        # few a pace is only GPS noise.
        is_same_block = step == previous_step if is_structured else index == len(laps) - 1 and meters < 100
        if blocks and is_same_block:
            block = blocks[-1]
            block["averageHr"] = (block["averageHr"] * block["seconds"] + hr * seconds) / (block["seconds"] + seconds)
            block["meters"] += meters
            block["seconds"] += seconds
        else:
            blocks.append({"kind": kind, "meters": meters, "seconds": seconds, "averageHr": hr})
        previous_step = step
    return [
        {**block, "meters": round(block["meters"]), "seconds": round(block["seconds"], 1), "averageHr": round(block["averageHr"])}
        for block in blocks
    ]


# ---------------------------------------------------------------------------
# Workout builder
# ---------------------------------------------------------------------------


def _step(order: int, step_type: dict, end_condition: dict, end_value: float,
          target: dict | None = None) -> dict[str, Any]:
    step: dict[str, Any] = {
        "type": "ExecutableStepDTO",
        "stepOrder": order,
        "stepType": dict(step_type),
        "endCondition": dict(end_condition),
        "endConditionValue": float(end_value),
        "targetType": dict(_TARGET_NONE),
    }
    if target:
        target_type = target.get("type")
        low = _num(target.get("low"))
        high = _num(target.get("high"))
        if target_type == "pace" and low and high and low > 0 and high > 0:
            # Inputs are sec-per-km with low = FASTER pace. Garmin pace.zone
            # wants m/s where targetValueOne = LOW speed, targetValueTwo =
            # HIGH speed; the faster pace bound becomes the higher speed bound.
            fast_sec, slow_sec = min(low, high), max(low, high)
            step["targetType"] = dict(_TARGET_PACE)
            step["targetValueOne"] = round(1000.0 / slow_sec, 4)
            step["targetValueTwo"] = round(1000.0 / fast_sec, 4)
        elif target_type == "hr" and low and high and low > 0 and high > 0:
            # A 0-0 band would tell the watch to alarm on every heartbeat;
            # anything without two positive bounds goes as no target.
            step["targetType"] = dict(_TARGET_HR)
            step["targetValueOne"] = float(min(low, high))
            step["targetValueTwo"] = float(max(low, high))
    return step


def _planned_legs(raw: Any, distance_km: float) -> list[_Leg]:
    """The coach's own legs, or [] when they are malformed or do not add up to
    the run."""
    if not isinstance(raw, list) or not 1 <= len(raw) <= 50:
        return []
    legs = []
    for part in raw:
        if not isinstance(part, dict):
            return []
        kind, meters, seconds = part.get("kind"), part.get("meters"), part.get("seconds")
        if not isinstance(kind, str) or kind not in _LEG_STEPS or type(meters) is not int or not 1 <= meters <= 100000:
            return []
        if seconds is not None and (type(seconds) is not int or not 1 <= seconds <= 36000):
            return []
        legs.append((kind, meters, seconds or 0))
    return legs if abs(sum(meters for _, meters, _ in legs) - distance_km * 1000) < 0.5 else []


def _default_legs(hard: bool, distance_km: float) -> list[_Leg]:
    """One block, with an easy warm-up and cool-down around it for hard kinds.
    The legs add up to the planned distance, because the watch ends the run
    after the last one."""
    total = round(distance_km * 1000)
    if not hard:
        return [("run", total, 0)]
    main = max(total - _EASY_METERS, total // 2, min(total, 1000))
    warmup = round((total - main) * _WARMUP_SHARE)
    legs = [("warmup", warmup, 0), ("work", main, 0), ("cooldown", total - main - warmup, 0)]
    return [leg for leg in legs if leg[1] > 0]


def _leg_steps(legs: list[_Leg], target: dict | None) -> list[dict]:
    """One step per leg, the target on the run or its work only. Equal
    repetitions become one repeat block; the coach plans no jog after the last
    repetition, so the block skips that recovery."""

    def leg_step(order: int, leg: _Leg) -> dict:
        kind, meters, seconds = leg
        condition, value = (_COND_TIME, seconds) if seconds else (_COND_DISTANCE, meters)
        return _step(order, _LEG_STEPS[kind], condition, value, target if kind in _TARGET_LEGS else None)

    # The estimated metres of a timed leg do not make a repetition different.
    legs = [(kind, 0 if seconds else meters, seconds) for kind, meters, seconds in legs]
    steps: list[dict] = []
    order, at = 1, 0
    while at < len(legs):
        pair = legs[at:at + 2]
        repeats = 1
        if len(pair) == 2 and pair[0][0] in ("run", "work", "stride") and pair[1][0] == "recover":
            while legs[at + 2 * repeats - 1:at + 2 * repeats + 1] == pair[::-1]:
                repeats += 1
        if repeats > 1:
            steps.append({
                "type": "RepeatGroupDTO",
                "stepOrder": order,
                "stepType": dict(_STEP_REPEAT),
                "numberOfIterations": repeats,
                "endCondition": dict(_COND_ITERATIONS),
                "endConditionValue": float(repeats),
                "smartRepeat": False,
                "skipLastRestStep": True,
                "workoutSteps": [leg_step(order + 1, pair[0]), leg_step(order + 2, pair[1])],
            })
            order += 3
        else:
            steps.append(leg_step(order, legs[at]))
            order += 1
        at += 2 * repeats - 1
    return steps


def _work_pace(target: dict | None) -> float:
    """Seconds per km to expect at the target: the middle of a pace target."""
    if target and _str(target.get("type")) == "pace":
        low = _num(target.get("low"))
        high = _num(target.get("high"))
        if low and high and low > 0 and high > 0:
            return (low + high) / 2.0
    return _DEFAULT_SEC_PER_KM


def build_workout(payload: Any) -> dict[str, Any]:
    """Build Garmin structured-workout JSON from a coach session payload.

    Payload: {"sessionId","title","date","kind","distanceKm","durationMinutes",
    "target":{"type","low","high"},"notes","steps"?}. A run with a distance
    becomes the coach's own `steps` (legs that add up to it, a leg with
    `seconds` ending on time), or without them one block, with an easy warm-up
    and cool-down around it for hard kinds (tempo/intervals/hills). A run with
    only a duration gets the same shape in time. Every step ends by itself;
    none waits for the lap button. The schedule date is NOT part of the workout
    JSON — scheduling is a separate Garmin call.
    """
    payload = payload if isinstance(payload, dict) else {}
    kind = _str(payload.get("kind")).lower()
    hard = kind in _HARD_KINDS
    distance_km = _num(payload.get("distanceKm")) or 0.0
    duration_minutes = _num(payload.get("durationMinutes")) or 0.0
    target = payload.get("target") if isinstance(payload.get("target"), dict) else None

    legs: list[_Leg] = []
    if distance_km > 0:
        legs = _planned_legs(payload.get("steps"), distance_km) or _default_legs(hard, distance_km)
        steps = _leg_steps(legs, target)
    else:
        total = duration_minutes * 60.0 if duration_minutes > 0 else 1800.0
        if hard:
            main_seconds = max(total - _WARMUP_SECONDS - _COOLDOWN_SECONDS, 600.0)
            steps = [
                _step(1, _STEP_WARMUP, _COND_TIME, _WARMUP_SECONDS),
                _step(2, _STEP_INTERVAL, _COND_TIME, main_seconds, target),
                _step(3, _STEP_COOLDOWN, _COND_TIME, _COOLDOWN_SECONDS),
            ]
        else:
            steps = [_step(1, _STEP_INTERVAL, _COND_TIME, total, target)]

    if duration_minutes > 0:
        estimated = duration_minutes * 60.0
    elif legs:
        estimated = sum(
            seconds or meters / 1000.0 * (_work_pace(target) if leg in _TARGET_LEGS else _DEFAULT_SEC_PER_KM)
            for leg, meters, seconds in legs
        )
    else:
        estimated = sum(step["endConditionValue"] for step in steps)

    title = _str(payload.get("title"))
    workout: dict[str, Any] = {
        "workoutName": title or (f"{kind} run" if kind else "Run"),
        "sportType": dict(_SPORT_RUNNING),
        "estimatedDurationInSecs": int(round(estimated)),
        "workoutSegments": [
            {
                "segmentOrder": 1,
                "sportType": dict(_SPORT_RUNNING),
                "workoutSteps": steps,
            }
        ],
    }
    notes = _str(payload.get("notes"))
    if notes:
        workout["description"] = notes
    return workout


# ---------------------------------------------------------------------------
# Workout tags (idempotent pushes)
# ---------------------------------------------------------------------------

# Every workout the sidecar creates carries "lockin:<sessionId>:<fingerprint>"
# in its description. A push that timed out on the proxy side may still have
# created the workout, so before creating, the sidecar looks for this tag and
# reuses the workout instead of making a duplicate. The fingerprint covers the
# content, the date AND the builder, so an outdated orphan is never reused.
_TAG_PREFIX = "lockin:"
# Raise this when build_workout turns the same run into a different workout,
# together with WATCH_WORKOUT_VERSION in Proxy/src/garmin/garmin-sync.ts, which
# replaces the runs that are already on the watch. 2: steps end by themselves.
# 3: strides and other timed legs; a long run without legs is one block.
_BUILDER_VERSION = 3
_FINGERPRINT_FIELDS = ("title", "date", "kind", "distanceKm", "durationMinutes", "target", "notes")


def workout_fingerprint(payload: Any) -> str:
    payload = payload if isinstance(payload, dict) else {}
    content = {field: payload.get(field) for field in _FINGERPRINT_FIELDS}
    content["builder"] = _BUILDER_VERSION
    if payload.get("steps"):
        content["steps"] = payload["steps"]
    raw = json.dumps(content, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:12]


def workout_tag(session_id: str, fingerprint: str) -> str:
    return f"{_TAG_PREFIX}{session_id}:{fingerprint}"


def tag_workout(workout: dict[str, Any], session_id: str, fingerprint: str) -> dict[str, Any]:
    """Copy of `workout` with the session tag appended to its description."""
    tagged = dict(workout)
    tag = workout_tag(session_id, fingerprint)
    description = _str(tagged.get("description")).strip()
    tagged["description"] = f"{description}\n\n{tag}" if description else tag
    return tagged


def tagged_session_fingerprints(workouts: Any, session_id: str) -> list[tuple[str, str]]:
    """(workoutId, fingerprint) for every listed workout tagged with this
    session, in list order. Looks at the description and, defensively, the
    name; anything malformed is skipped."""
    if not isinstance(workouts, list) or not session_id:
        return []
    pattern = re.compile(re.escape(f"{_TAG_PREFIX}{session_id}:") + r"([0-9a-f]{12})(?![0-9a-f])")
    out: list[tuple[str, str]] = []
    for workout in workouts:
        if not isinstance(workout, dict) or workout.get("workoutId") is None:
            continue
        text = f"{_str(workout.get('description'))}\n{_str(workout.get('workoutName'))}"
        match = pattern.search(text)
        if match:
            out.append((str(workout["workoutId"]), match.group(1)))
    return out
