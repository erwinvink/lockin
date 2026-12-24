"""Pure mapping layer between Garmin Connect JSON and the lockin sidecar API.

No network calls and no garminconnect import — every function takes plain
dicts/lists (as returned by garminconnect==0.3.5) and returns plain dicts with
the camelCase keys the Node proxy expects. Every input may be None, partial,
or outright garbage; mapping never raises and degrades to 0/"" defaults.
"""

import hashlib
import json
import re
from typing import Any

# Garmin Connect structured-workout constants (see garminconnect.workout).
_SPORT_RUNNING = {"sportTypeId": 1, "sportTypeKey": "running", "displayOrder": 1}
_STEP_WARMUP = {"stepTypeId": 1, "stepTypeKey": "warmup", "displayOrder": 1}
_STEP_COOLDOWN = {"stepTypeId": 2, "stepTypeKey": "cooldown", "displayOrder": 2}
_STEP_RECOVERY = {"stepTypeId": 4, "stepTypeKey": "recovery", "displayOrder": 4}
_STEP_INTERVAL = {"stepTypeId": 3, "stepTypeKey": "interval", "displayOrder": 3}
_COND_DISTANCE = {
    "conditionTypeId": 1,
    "conditionTypeKey": "distance",
    "displayOrder": 1,
    "displayable": True,
}
_COND_TIME = {
    "conditionTypeId": 2,
    "conditionTypeKey": "time",
    "displayOrder": 2,
    "displayable": True,
}
_TARGET_NONE = {"workoutTargetTypeId": 1, "workoutTargetTypeKey": "no.target", "displayOrder": 1}
_TARGET_HR = {"workoutTargetTypeId": 4, "workoutTargetTypeKey": "heart.rate.zone", "displayOrder": 4}
_TARGET_SPEED = {"workoutTargetTypeId": 5, "workoutTargetTypeKey": "speed.zone", "displayOrder": 5}

# Session kinds that get a warmup + main + cooldown structure on the watch.
_HARD_KINDS = {"long", "tempo", "intervals", "hills"}

_WARMUP_SECONDS = 600.0
_COOLDOWN_SECONDS = 300.0
_DEFAULT_SEC_PER_KM = 360.0  # 6:00/km duration estimate fallback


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
    """Numeric value or None. Bools and non-numeric strings are rejected."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value)
        except ValueError:
            return None
    return None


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
            # Inputs are sec-per-km with low = FASTER pace. Garmin speed.zone
            # wants m/s where targetValueOne = LOW speed, targetValueTwo =
            # HIGH speed; the faster pace bound becomes the higher speed bound.
            fast_sec, slow_sec = min(low, high), max(low, high)
            step["targetType"] = dict(_TARGET_SPEED)
            step["targetValueOne"] = round(1000.0 / slow_sec, 4)
            step["targetValueTwo"] = round(1000.0 / fast_sec, 4)
        elif target_type == "hr" and low and high and low > 0 and high > 0:
            # A 0-0 band would tell the watch to alarm on every heartbeat;
            # anything without two positive bounds goes as no target.
            step["targetType"] = dict(_TARGET_HR)
            step["targetValueOne"] = float(min(low, high))
            step["targetValueTwo"] = float(max(low, high))
    return step


def _distance_steps(raw: Any, distance_km: float, target: dict | None) -> list[dict]:
    types = {"warmup": _STEP_WARMUP, "work": _STEP_INTERVAL, "recover": _STEP_RECOVERY,
             "cooldown": _STEP_COOLDOWN}
    if not isinstance(raw, list) or not 1 <= len(raw) <= 50:
        return []
    steps = []
    total = 0
    for order, part in enumerate(raw, 1):
        if not isinstance(part, dict):
            return []
        kind, meters = part.get("kind"), part.get("meters")
        if not isinstance(kind, str) or kind not in types or type(meters) is not int or not 1 <= meters <= 100000:
            return []
        total += meters
        steps.append(_step(order, types[kind], _COND_DISTANCE, meters, target if kind == "work" else None))
    return steps if abs(total - distance_km * 1000) < 0.5 else []


def build_workout(payload: Any) -> dict[str, Any]:
    """Build Garmin structured-workout JSON from a coach session payload.

    Payload: {"sessionId","title","date","kind","distanceKm","durationMinutes",
    "target":{"type","low","high"},"notes"}. Hard kinds (long/tempo/intervals/
    hills) get a 10 min easy warmup + main step + 5 min easy cooldown (taken
    out of the planned distance/duration, which is the whole session); easy/
    recovery become a single steady step. The schedule date is NOT part of the
    workout JSON — scheduling is a separate Garmin call.
    """
    payload = payload if isinstance(payload, dict) else {}
    kind = _str(payload.get("kind")).lower()
    hard = kind in _HARD_KINDS
    distance_km = _num(payload.get("distanceKm")) or 0.0
    duration_minutes = _num(payload.get("durationMinutes")) or 0.0
    target = payload.get("target") if isinstance(payload.get("target"), dict) else None

    # Main-step end condition: distance when known, otherwise time. Both treat
    # the planned distance/duration as the WHOLE session: for hard kinds the
    # warmup/cooldown come out of the main step (distance: their estimated
    # easy-jog distance, floor half the session; time: floor 10 min) so the
    # full workout lands near what the coach planned.
    main_km = distance_km
    if distance_km > 0:
        if hard:
            jog_km = (_WARMUP_SECONDS + _COOLDOWN_SECONDS) / _DEFAULT_SEC_PER_KM
            main_km = max(distance_km - jog_km, distance_km * 0.5, min(distance_km, 1.0))
        main_condition, main_value = _COND_DISTANCE, round(main_km * 1000.0, 1)
    else:
        total = duration_minutes * 60.0 if duration_minutes > 0 else 1800.0
        if hard:
            main_value = max(total - _WARMUP_SECONDS - _COOLDOWN_SECONDS, 600.0)
        else:
            main_value = total
        main_condition = _COND_TIME

    explicit = _distance_steps(payload.get("steps"), distance_km, target)
    if explicit:
        steps = explicit
    elif hard:
        steps = [
            _step(1, _STEP_WARMUP, _COND_TIME, _WARMUP_SECONDS),
            _step(2, _STEP_INTERVAL, main_condition, main_value, target),
            _step(3, _STEP_COOLDOWN, _COND_TIME, _COOLDOWN_SECONDS),
        ]
    else:
        steps = [_step(1, _STEP_INTERVAL, main_condition, main_value, target)]

    if explicit and duration_minutes <= 0:
        estimated = round(distance_km * _DEFAULT_SEC_PER_KM)
    elif duration_minutes > 0:
        estimated = int(round(duration_minutes * 60.0))
    elif distance_km > 0:
        sec_per_km = _DEFAULT_SEC_PER_KM
        if target and _str(target.get("type")) == "pace":
            low = _num(target.get("low"))
            high = _num(target.get("high"))
            if low and high and low > 0 and high > 0:
                sec_per_km = (low + high) / 2.0
        estimated = int(round(main_km * sec_per_km))
        if hard:
            estimated += int(_WARMUP_SECONDS + _COOLDOWN_SECONDS)
    else:
        estimated = int(sum(s["endConditionValue"] for s in steps if s["endCondition"].get("conditionTypeKey") == "time"))

    title = _str(payload.get("title"))
    workout: dict[str, Any] = {
        "workoutName": title or (f"{kind} run" if kind else "Run"),
        "sportType": dict(_SPORT_RUNNING),
        "estimatedDurationInSecs": estimated,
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
# content AND the date, so an orphan with outdated content is never reused.
_TAG_PREFIX = "lockin:"
_FINGERPRINT_FIELDS = ("title", "date", "kind", "distanceKm", "durationMinutes", "target", "notes")


def workout_fingerprint(payload: Any) -> str:
    payload = payload if isinstance(payload, dict) else {}
    content = {field: payload.get(field) for field in _FINGERPRINT_FIELDS}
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
