"""Tests for the pure Garmin mapping layer.

Fixtures mirror real Garmin Connect API response shapes as returned by
garminconnect==0.3.5 (cyberjunky/python-garminconnect):

- get_sleep_data       -> wellness-service dailySleep dict
- get_hrv_data         -> hrv-service dict (hrvSummary)
- get_body_battery     -> list of per-day dicts with bodyBatteryValuesArray
- get_training_readiness -> list of per-device dicts with "score"
- get_rhr_day          -> userstats-service dict (allMetrics.metricsMap)
- get_activities_by_date -> activitylist-service dicts

No network and no garminconnect import here or in garmin_mapping.
"""

import pytest

from garmin_mapping import (
    build_workout,
    run_laps,
    run_rating,
    running_activity,
    tag_workout,
    tagged_session_fingerprints,
    unavailable_metrics,
    wellness_day,
    workout_fingerprint,
    workout_tag,
)

# ---------------------------------------------------------------------------
# Wellness fixtures
# ---------------------------------------------------------------------------

SLEEP_JSON = {
    "dailySleepDTO": {
        "id": 1765244700000,
        "userProfilePK": 12345678,
        "calendarDate": "2026-06-09",
        "sleepTimeSeconds": 27360,
        "napTimeSeconds": 0,
        "sleepScores": {
            "totalDuration": {"qualifierKey": "GOOD"},
            "overall": {"value": 82, "qualifierKey": "GOOD"},
        },
    },
    "restingHeartRate": 49,
}

HRV_JSON = {
    "userProfilePk": 12345678,
    "hrvSummary": {
        "calendarDate": "2026-06-09",
        "weeklyAvg": 58,
        "lastNightAvg": 62,
        "lastNight5MinHigh": 71,
        "status": "BALANCED",
        "feedbackPhrase": "HRV_BALANCED_2",
    },
    "hrvReadings": [],
}

# Real production shape (verified live 2026-06-11): readings are
# [timestamp, level] PAIRS, self-described by bodyBatteryValueDescriptorDTOList.
BODY_BATTERY_JSON = [
    {
        "date": "2026-06-08",
        "charged": 41,
        "drained": 70,
        "bodyBatteryValuesArray": [
            [1765157100000, 55],
            [1765178700000, 30],
        ],
        "bodyBatteryValueDescriptorDTOList": [
            {"bodyBatteryValueDescriptorIndex": 0, "bodyBatteryValueDescriptorKey": "timestamp"},
            {"bodyBatteryValueDescriptorIndex": 1, "bodyBatteryValueDescriptorKey": "bodyBatteryLevel"},
        ],
    },
    {
        "date": "2026-06-09",
        "charged": 55,
        "drained": 12,
        "bodyBatteryValuesArray": [
            [1765243500000, 64],
            [1765250700000, 71],
            [1765247100000, 75],
        ],
        "bodyBatteryValueDescriptorDTOList": [
            {"bodyBatteryValueDescriptorIndex": 0, "bodyBatteryValueDescriptorKey": "timestamp"},
            {"bodyBatteryValueDescriptorIndex": 1, "bodyBatteryValueDescriptorKey": "bodyBatteryLevel"},
        ],
    },
]

# Older library docs showed 4-element readings with the level at index 2 and
# no descriptor list; the mapping must still understand that legacy shape.
BODY_BATTERY_LEGACY_JSON = [
    {
        "date": "2026-06-09",
        "bodyBatteryValuesArray": [
            [1765243500000, "MEASURED", 64, 1.0],
            [1765250700000, "MEASURED", 42, 1.0],
        ],
    },
]

READINESS_JSON = [
    {
        "userProfilePK": 12345678,
        "calendarDate": "2026-06-09",
        "timestamp": "2026-06-09T05:31:00.0",
        "deviceId": 3999999999,
        "level": "HIGH",
        "score": 78,
        "sleepScore": 82,
        "recoveryTime": 14,
    }
]

RHR_JSON = {
    "userProfileId": 12345678,
    "statisticsStartDate": "2026-06-09",
    "statisticsEndDate": "2026-06-09",
    "allMetrics": {
        "metricsMap": {
            "WELLNESS_RESTING_HEART_RATE": [
                {"value": 47.0, "calendarDate": "2026-06-09"}
            ]
        }
    },
    "groupedMetrics": None,
}

EXPECTED_KEYS = {
    "date",
    "sleepScore",
    "sleepSeconds",
    "hrvStatus",
    "hrvMs",
    "bodyBattery",
    "trainingReadiness",
    "restingHr",
}


class TestWellnessDay:
    def test_full_inputs(self):
        out = wellness_day(
            "2026-06-09",
            SLEEP_JSON,
            HRV_JSON,
            BODY_BATTERY_JSON,
            READINESS_JSON,
            RHR_JSON,
        )
        assert set(out.keys()) == EXPECTED_KEYS
        assert out["date"] == "2026-06-09"
        assert out["sleepScore"] == 82
        assert out["sleepSeconds"] == 27360
        assert out["hrvStatus"] == "BALANCED"
        assert out["hrvMs"] == 62
        # latest sample by timestamp for the matching date only (matches the
        # current level the Garmin app shows; not the 2026-06-08 entry, and not
        # the day's peak of 75)
        assert out["bodyBattery"] == 71
        assert out["trainingReadiness"] == 78
        assert out["restingHr"] == 47

    def test_body_battery_understands_legacy_four_element_readings(self):
        out = wellness_day("2026-06-09", None, None, BODY_BATTERY_LEGACY_JSON, None, None)
        # No descriptor list: 4-element readings carry the level at index 2,
        # and the latest timestamp wins (42, not 64).
        assert out["bodyBattery"] == 42

    def test_all_none_inputs_never_raise(self):
        out = wellness_day("2026-06-09", None, None, None, None, None)
        assert out == {
            "date": "2026-06-09",
            "sleepScore": 0,
            "sleepSeconds": 0,
            "hrvStatus": "",
            "hrvMs": 0,
            "bodyBattery": 0,
            "trainingReadiness": 0,
            "restingHr": 0,
        }

    def test_partial_and_malformed_inputs_never_raise(self):
        out = wellness_day(
            "2026-06-09",
            {"dailySleepDTO": {"sleepTimeSeconds": None, "sleepScores": None}},
            {"hrvSummary": None},
            [{"date": "2026-06-09"}],  # no values array
            [],  # readiness list empty
            {"allMetrics": {"metricsMap": {}}},
        )
        assert out["sleepScore"] == 0
        assert out["sleepSeconds"] == 0
        assert out["hrvStatus"] == ""
        assert out["hrvMs"] == 0
        assert out["bodyBattery"] == 0
        assert out["trainingReadiness"] == 0
        assert out["restingHr"] == 0

    def test_garbage_types_never_raise(self):
        out = wellness_day("2026-06-09", "oops", 42, {"not": "a list"}, "x", [1, 2])
        assert set(out.keys()) == EXPECTED_KEYS
        assert out["date"] == "2026-06-09"
        assert out["sleepScore"] == 0
        assert out["restingHr"] == 0

    def test_morning_readiness_dict_form(self):
        # get_morning_training_readiness returns a single dict, not a list
        out = wellness_day(
            "2026-06-09", None, None, None, {"score": 64, "level": "MODERATE"}, None
        )
        assert out["trainingReadiness"] == 64

    def test_resting_hr_falls_back_to_sleep_payload(self):
        out = wellness_day("2026-06-09", SLEEP_JSON, None, None, None, None)
        assert out["restingHr"] == 49

    def test_values_coerced_to_int(self):
        rhr = {
            "allMetrics": {
                "metricsMap": {
                    "WELLNESS_RESTING_HEART_RATE": [{"value": 46.6}]
                }
            }
        }
        out = wellness_day("2026-06-09", None, None, None, None, rhr)
        assert out["restingHr"] == 47
        assert isinstance(out["restingHr"], int)


class TestUnavailableMetrics:
    def test_failed_sources_map_to_proxy_field_names_in_order(self):
        row = wellness_day("2026-06-09", None, None, None, None, None)
        failed = {"rhr", "readiness", "body_battery", "hrv", "sleep"}
        assert unavailable_metrics(row, failed) == [
            "sleepScore",
            "sleepSeconds",
            "hrvStatus",
            "hrvMs",
            "bodyBattery",
            "trainingReadiness",
            "restingHr",
        ]

    def test_nothing_failed_means_nothing_unavailable(self):
        row = wellness_day("2026-06-09", None, None, None, None, None)
        assert unavailable_metrics(row, set()) == []

    def test_resting_hr_recovered_from_sleep_is_available(self):
        row = wellness_day("2026-06-09", SLEEP_JSON, None, None, None, None)
        assert unavailable_metrics(row, {"rhr"}) == []

    def test_resting_hr_unavailable_when_its_fallback_failed(self):
        row = wellness_day("2026-06-09", None, None, None, None, None)
        assert unavailable_metrics(row, {"sleep"}) == ["sleepScore", "sleepSeconds", "restingHr"]


# ---------------------------------------------------------------------------
# Activity fixtures
# ---------------------------------------------------------------------------


def make_activity(**overrides):
    base = {
        "activityId": 19519498613,
        "activityName": "Utrecht Hardlopen",
        "startTimeLocal": "2026-06-08 07:01:33",
        "startTimeGMT": "2026-06-08 05:01:33",
        "activityType": {
            "typeId": 1,
            "typeKey": "running",
            "parentTypeId": 17,
            "sortOrder": 3,
        },
        "eventType": {"typeId": 9, "typeKey": "uncategorized"},
        "distance": 12030.0,
        "duration": 4500.0,
        "elapsedDuration": 4620.0,
        "movingDuration": 4480.0,
        "elevationGain": 156.0,
        "elevationLoss": 150.0,
        "averageSpeed": 2.672,
        "averageHR": 148.0,
        "maxHR": 167.0,
    }
    base.update(overrides)
    return base


class TestRunningActivity:
    def test_full_running_activity(self):
        out = running_activity(make_activity())
        assert out == {
            "garminActivityId": "19519498613",
            "startTime": "2026-06-08 07:01:33",
            "activityType": "running",
            "distanceKm": 12.03,
            "movingSeconds": 4480,
            "elevationGainM": 156,
            "elevationLossM": 150,
            "averageHr": 148,
            "averagePaceSecPerKm": 374,  # 1000 / 2.672 m/s
            "name": "Utrecht Hardlopen",
        }

    @pytest.mark.parametrize(
        "type_key", ["trail_running", "ultra_run", "treadmill_running", "track_running"]
    )
    def test_running_variants_accepted(self, type_key):
        out = running_activity(
            make_activity(activityType={"typeId": 6, "typeKey": type_key})
        )
        assert out is not None
        assert out["activityType"] == type_key

    @pytest.mark.parametrize(
        "type_key", ["cycling", "walking", "lap_swimming", "strength_training", "hiking"]
    )
    def test_non_running_returns_none(self, type_key):
        assert (
            running_activity(
                make_activity(activityType={"typeId": 2, "typeKey": type_key})
            )
            is None
        )

    def test_pace_computed_from_distance_and_moving_time(self):
        out = running_activity(make_activity(averageSpeed=None))
        # 4480 s / 12.03 km = 372.4 -> 372
        assert out["averagePaceSecPerKm"] == 372

    def test_zero_distance_no_division_error(self):
        out = running_activity(
            make_activity(distance=0, averageSpeed=0, movingDuration=600)
        )
        assert out["distanceKm"] == 0
        assert out["averagePaceSecPerKm"] == 0

    def test_duration_fallback_when_moving_missing(self):
        out = running_activity(make_activity(movingDuration=None))
        assert out["movingSeconds"] == 4500

    def test_missing_fields_default(self):
        out = running_activity(
            {
                "activityId": 7,
                "activityType": {"typeKey": "running"},
            }
        )
        assert out == {
            "garminActivityId": "7",
            "startTime": "",
            "activityType": "running",
            "distanceKm": 0,
            "movingSeconds": 0,
            "elevationGainM": 0,
            "elevationLossM": 0,
            "averageHr": 0,
            "averagePaceSecPerKm": 0,
            "name": "",
        }

    def test_none_and_malformed_return_none(self):
        assert running_activity(None) is None
        assert running_activity({}) is None
        assert running_activity({"activityType": "running"}) is None  # no id
        assert running_activity("garbage") is None


# ---------------------------------------------------------------------------
# How the athlete rated the run in Garmin
# ---------------------------------------------------------------------------


def make_rated_activity(**summary):
    """get_activity -> activity-service dict; the rating is in summaryDTO only
    (the activity list does not have it)."""
    return {"activityId": 1000000001, "summaryDTO": {"distance": 3480.0, **summary}}


class TestRunRating:
    def test_effort_and_feel_become_the_app_scales(self):
        # Garmin stores effort x 10 and feel in steps of 25.
        assert run_rating(make_rated_activity(directWorkoutRpe=80, directWorkoutFeel=50)) == {"rpe": 8, "feel": 3}

    @pytest.mark.parametrize(
        ("garmin_feel", "feel"),
        [(0, 1), (25, 2), (50, 3), (75, 4), (100, 5)],
        ids=["very weak", "weak", "normal", "strong", "very strong"],
    )
    def test_every_feel_step(self, garmin_feel, feel):
        assert run_rating(make_rated_activity(directWorkoutFeel=garmin_feel)) == {"feel": feel}

    @pytest.mark.parametrize(("garmin_rpe", "rpe"), [(10, 1), (70, 7), (100, 10)])
    def test_every_effort_step(self, garmin_rpe, rpe):
        assert run_rating(make_rated_activity(directWorkoutRpe=garmin_rpe)) == {"rpe": rpe}

    def test_an_unrated_run_has_no_rating_instead_of_a_made_up_one(self):
        assert run_rating(make_rated_activity()) == {}
        assert run_rating(make_rated_activity(directWorkoutRpe=None, directWorkoutFeel=None)) == {}

    def test_values_outside_the_scales_are_left_out(self):
        assert run_rating(make_rated_activity(directWorkoutRpe=0, directWorkoutFeel=-1)) == {}
        assert run_rating(make_rated_activity(directWorkoutRpe=110, directWorkoutFeel=125)) == {}

    @pytest.mark.parametrize("garbage", [None, {}, [], "x", {"summaryDTO": None}, {"summaryDTO": []}])
    def test_garbage_is_unrated(self, garbage):
        assert run_rating(garbage) == {}


# ---------------------------------------------------------------------------
# The legs of a structured run, as the watch recorded them
# ---------------------------------------------------------------------------


def make_lap(intensity, step_index, distance, duration, hr=140.0):
    return {
        "intensityType": intensity,
        "wktStepIndex": step_index,
        "distance": distance,
        "duration": duration,
        "movingDuration": duration,
        "averageHR": hr,
    }


def make_splits(*laps):
    return {"activityId": 1000000001, "lapDTOs": list(laps)}


class TestRunLaps:
    def test_a_repetition_run_keeps_the_time_of_every_leg(self):
        out = run_laps(
            make_splits(
                make_lap("WARMUP", 0, 1200.4, 480.0, 130.0),
                make_lap("ACTIVE", 1, 100.6, 22.04, 150.0),
                make_lap("RECOVERY", 2, 104.0, 55.5, 148.0),
                make_lap("ACTIVE", 3, 112.8, 26.96, 156.4),
                make_lap("COOLDOWN", 4, 900.0, 400.0, 141.0),
            )
        )
        assert out == [
            {"kind": "warmup", "meters": 1200, "seconds": 480.0, "averageHr": 130},
            {"kind": "work", "meters": 101, "seconds": 22.0, "averageHr": 150},
            {"kind": "recover", "meters": 104, "seconds": 55.5, "averageHr": 148},
            {"kind": "work", "meters": 113, "seconds": 27.0, "averageHr": 156},
            {"kind": "cooldown", "meters": 900, "seconds": 400.0, "averageHr": 141},
        ]

    def test_auto_laps_inside_one_leg_are_joined(self):
        # Auto Lap cuts a long step every kilometre; the step index stays.
        out = run_laps(
            make_splits(
                make_lap("WARMUP", 0, 1000.0, 400.0, 130.0),
                make_lap("WARMUP", 0, 150.0, 50.0, 148.0),
                make_lap("ACTIVE", 1, 100.0, 20.0, 160.0),
            )
        )
        assert out == [
            {"kind": "warmup", "meters": 1150, "seconds": 450.0, "averageHr": 132},
            {"kind": "work", "meters": 100, "seconds": 20.0, "averageHr": 160},
        ]

    def test_a_repeat_block_reuses_its_step_indexes_without_joining_repetitions(self):
        out = run_laps(
            make_splits(
                make_lap("ACTIVE", 2, 400.0, 100.0),
                make_lap("RECOVERY", 3, 200.0, 90.0),
                make_lap("ACTIVE", 2, 400.0, 98.0),
                make_lap("REST", 3, 0.0, 60.0),
                make_lap("INTERVAL", 2, 400.0, 97.0),
            )
        )
        assert [(lap["kind"], lap["seconds"]) for lap in out] == [
            ("work", 100.0), ("recover", 90.0), ("work", 98.0), ("recover", 60.0), ("work", 97.0),
        ]

    def test_numbers_that_are_not_finite_count_as_missing(self):
        # JSON has no NaN: one would break the answer with every run in it.
        out = run_laps(make_splits(make_lap("ACTIVE", 1, 100.0, float("nan")), make_lap("RECOVERY", 2, "NaN", 40.0, float("inf"))))
        assert out == [{"kind": "recover", "meters": 0, "seconds": 40.0, "averageHr": 0}]
        assert run_rating({"summaryDTO": {"directWorkoutRpe": "NaN", "directWorkoutFeel": float("nan")}}) == {}

    @pytest.mark.parametrize("kind, step", [("INTERVAL", None), ("ACTIVE", 0)], ids=["without a workout", "a workout of one step"])
    def test_a_steady_run_has_a_block_for_every_kilometre(self, kind, step):
        # Auto Lap cuts both every kilometre; there is nothing to join them for.
        out = run_laps(
            make_splits(
                make_lap(kind, step, 1000.0, 360.04, 141.0),
                make_lap(kind, step, 1000.0, 355.0, 144.6),
                make_lap(kind, step, 420.0, 150.0, 146.0),
            )
        )
        assert out == [
            {"kind": "run", "meters": 1000, "seconds": 360.0, "averageHr": 141},
            {"kind": "run", "meters": 1000, "seconds": 355.0, "averageHr": 145},
            {"kind": "run", "meters": 420, "seconds": 150.0, "averageHr": 146},
        ]

    @pytest.mark.parametrize("kind, step, leg", [("WARMUP", 0, "warmup"), ("ACTIVE", 1, "work")], ids=["stopped in the warm-up", "a 5K test without its warm-up"])
    def test_one_leg_of_a_longer_workout_is_no_steady_run(self, kind, step, leg):
        out = run_laps(make_splits(make_lap(kind, step, 1000.0, 300.0), make_lap(kind, step, 1000.0, 302.0)))
        assert [(lap["kind"], lap["meters"], lap["seconds"]) for lap in out] == [(leg, 2000, 602.0)]

    def test_the_last_metres_of_a_steady_run_belong_to_its_last_kilometre(self):
        # Over 40 m a pace is only GPS noise.
        out = run_laps(
            make_splits(
                make_lap("INTERVAL", None, 1000.0, 360.0, 140.0),
                make_lap("INTERVAL", None, 1000.0, 350.0, 150.0),
                make_lap("INTERVAL", None, 40.0, 10.0, 114.0),
            )
        )
        assert out == [
            {"kind": "run", "meters": 1000, "seconds": 360.0, "averageHr": 140},
            {"kind": "run", "meters": 1040, "seconds": 360.0, "averageHr": 149},
        ]
        assert run_laps(make_splits(make_lap("INTERVAL", None, 40.0, 10.0))) == [
            {"kind": "run", "meters": 40, "seconds": 10.0, "averageHr": 140}
        ]

    def test_running_on_after_the_last_step_is_one_more_block(self):
        # The workout is over, the watch keeps recording: laps without a step index.
        out = run_laps(
            make_splits(
                make_lap("WARMUP", 0, 1000.0, 400.0),
                make_lap("ACTIVE", 1, 400.0, 100.0),
                make_lap("COOLDOWN", 2, 500.0, 220.0),
                make_lap("INTERVAL", None, 1000.0, 420.0),
                make_lap("INTERVAL", None, 300.0, 130.0),
            )
        )
        assert [(lap["kind"], lap["meters"], lap["seconds"]) for lap in out] == [
            ("warmup", 1000, 400.0), ("work", 400, 100.0), ("cooldown", 500, 220.0), ("run", 1300, 550.0),
        ]

    def test_a_leg_without_a_time_is_dropped_and_a_missing_heart_rate_is_zero(self):
        out = run_laps(
            make_splits(
                make_lap("ACTIVE", 1, 100.0, 21.0, None),
                make_lap("RECOVERY", 2, 100.0, None),
                make_lap("ACTIVE", 3, 100.0, 22.0, 0),
            )
        )
        assert out == [
            {"kind": "work", "meters": 100, "seconds": 21.0, "averageHr": 0},
            {"kind": "work", "meters": 100, "seconds": 22.0, "averageHr": 0},
        ]

    @pytest.mark.parametrize("garbage", [None, {}, [], "x", {"lapDTOs": None}, {"lapDTOs": "x"}, {"lapDTOs": [None, 1, {}]}])
    def test_garbage_has_no_legs(self, garbage):
        assert run_laps(garbage) == []


# ---------------------------------------------------------------------------
# Workout builder
# ---------------------------------------------------------------------------


def make_payload(**overrides):
    base = {
        "sessionId": "sess-123",
        "title": "Tempo wedstrijdtempo",
        "date": "2026-06-12",
        "kind": "tempo",
        "distanceKm": 10.0,
        "durationMinutes": 60,
        "target": {"type": "pace", "low": 330, "high": 360},
        "notes": "Rustig insturen, laatste 2k vlot",
    }
    base.update(overrides)
    return base


def steps_of(workout):
    return workout["workoutSegments"][0]["workoutSteps"]


def all_steps(steps):
    """Every step, including the ones inside repeat blocks."""
    for step in steps:
        yield step
        yield from all_steps(step.get("workoutSteps", []))


def legs_of(steps):
    """The legs in the order the watch runs them: repeat blocks written out,
    without the last recovery when the block skips it."""
    out = []
    for step in steps:
        if step["type"] == "RepeatGroupDTO":
            out += legs_of(step["workoutSteps"]) * step["numberOfIterations"]
            if step["skipLastRestStep"]:
                out.pop()
        else:
            out.append((step["stepType"]["stepTypeKey"], step["endConditionValue"]))
    return out


def ends_of(steps):
    return [step["endCondition"]["conditionTypeKey"] for step in steps]


def legs(*parts):
    return [{"kind": kind, "meters": meters} for kind, meters in parts]


SIX_TIMES_100 = legs(("warmup", 1200), *[("work", 100), ("recover", 200)] * 5, ("work", 100), ("cooldown", 1000))

# 4 x 20 s in an easy run of 3.6 km. A timed leg ends on its seconds; its metres are an estimate.
EASY_WITH_STRIDES = [
    {"kind": "run", "meters": 2000},
    {"kind": "stride", "meters": 51, "seconds": 20}, {"kind": "recover", "meters": 190, "seconds": 80},
    {"kind": "stride", "meters": 50, "seconds": 20}, {"kind": "recover", "meters": 189, "seconds": 80},
    {"kind": "stride", "meters": 50, "seconds": 20}, {"kind": "recover", "meters": 190, "seconds": 80},
    {"kind": "stride", "meters": 80, "seconds": 20},
    {"kind": "run", "meters": 800},
]

# Garmin's own ids, read from GET /workout-service/workout/types on 2026-12-28.
# Garmin goes by the id and ignores the key next to it: id 1 with key "distance"
# is stored as lap.button, and the watch then waits for a button press.
GARMIN_STEP_TYPES = {1: "warmup", 2: "cooldown", 3: "interval", 4: "recovery", 6: "repeat"}
GARMIN_CONDITIONS = {1: "lap.button", 2: "time", 3: "distance", 7: "iterations"}
GARMIN_TARGETS = {1: "no.target", 4: "heart.rate.zone", 5: "speed.zone", 6: "pace.zone"}


class TestStepsEndByThemselves:
    @pytest.mark.parametrize("payload", [
        pytest.param({"kind": "easy", "distanceKm": 3.6}, id="easy by distance"),
        pytest.param({"kind": "easy", "distanceKm": 0, "durationMinutes": 40}, id="easy by time"),
        pytest.param({"kind": "long", "distanceKm": 7}, id="long by distance"),
        pytest.param({"kind": "tempo", "distanceKm": 0, "durationMinutes": 45}, id="tempo by time"),
        pytest.param({"kind": "tempo", "distanceKm": 8, "target": {"type": "hr", "low": 150, "high": 162}}, id="tempo on heart rate"),
        pytest.param({"kind": "intervals", "distanceKm": 3.8, "steps": SIX_TIMES_100}, id="repetitions"),
        pytest.param({"kind": "easy", "distanceKm": 3.6, "steps": EASY_WITH_STRIDES}, id="strides"),
    ])
    def test_no_step_waits_for_the_lap_button(self, payload):
        for step in all_steps(steps_of(build_workout(make_payload(**payload)))):
            condition, step_type = step["endCondition"], step["stepType"]
            assert GARMIN_CONDITIONS[condition["conditionTypeId"]] == condition["conditionTypeKey"]
            assert condition["conditionTypeKey"] != "lap.button"
            assert step["endConditionValue"] > 0
            assert GARMIN_STEP_TYPES[step_type["stepTypeId"]] == step_type["stepTypeKey"]
            if target := step.get("targetType"):
                assert GARMIN_TARGETS[target["workoutTargetTypeId"]] == target["workoutTargetTypeKey"]


class TestBuildWorkout:
    def test_top_level_structure(self):
        w = build_workout(make_payload())
        assert w["workoutName"] == "Tempo wedstrijdtempo"
        assert w["description"] == "Rustig insturen, laatste 2k vlot"
        assert w["sportType"] == {
            "sportTypeId": 1,
            "sportTypeKey": "running",
            "displayOrder": 1,
        }
        assert w["estimatedDurationInSecs"] == 3600
        seg = w["workoutSegments"][0]
        assert seg["segmentOrder"] == 1
        assert seg["sportType"]["sportTypeKey"] == "running"

    @pytest.mark.parametrize("kind", ["tempo", "intervals", "hills"])
    def test_hard_kinds_get_warmup_main_cooldown(self, kind):
        w = build_workout(make_payload(kind=kind))
        steps = steps_of(w)
        assert legs_of(steps) == [("warmup", 1500.0), ("interval", 7500.0), ("cooldown", 1000.0)]
        warmup, _, cooldown = steps
        assert warmup["targetType"]["workoutTargetTypeKey"] == "no.target"
        assert cooldown["targetType"]["workoutTargetTypeKey"] == "no.target"
        assert [s["stepOrder"] for s in steps] == [1, 2, 3]
        assert all(s["type"] == "ExecutableStepDTO" for s in steps)

    @pytest.mark.parametrize("kind", ["easy", "recovery", "long"])
    def test_easy_kinds_get_single_steady_step(self, kind):
        w = build_workout(make_payload(kind=kind, target=None))
        steps = steps_of(w)
        assert len(steps) == 1
        (step,) = steps
        assert step["stepType"]["stepTypeKey"] == "interval"
        assert step["endCondition"]["conditionTypeKey"] == "distance"
        assert step["endConditionValue"] == 10000.0
        assert step["targetType"]["workoutTargetTypeKey"] == "no.target"

    def test_main_step_distance_end_condition_in_meters(self):
        w = build_workout(make_payload(distanceKm=21.1))
        main = steps_of(w)[1]
        assert main["endCondition"] == {
            "conditionTypeId": 3,
            "conditionTypeKey": "distance",
            "displayOrder": 3,
            "displayable": True,
        }
        # distanceKm is the whole session: 1.5 km warm-up and 1 km cool-down
        # come out of the main step.
        assert main["endConditionValue"] == 18600.0

    @pytest.mark.parametrize("km", [0.8, 1.5, 3.0, 4.2, 7.0, 21.1, 42.195])
    def test_hard_distance_session_ends_at_the_planned_distance(self, km):
        # The watch ends the run after the last leg, so the legs must add up.
        steps = steps_of(build_workout(make_payload(kind="tempo", distanceKm=km)))
        assert all(s["endCondition"]["conditionTypeKey"] == "distance" for s in steps)
        assert all(s["endConditionValue"] > 0 for s in steps)
        assert sum(s["endConditionValue"] for s in steps) == pytest.approx(km * 1000, abs=0.5)

    def test_short_hard_distance_session_keeps_a_real_main_step(self):
        w = build_workout(make_payload(kind="intervals", distanceKm=3.0))
        assert steps_of(w)[1]["endConditionValue"] == 1500.0

    def test_easy_distance_session_keeps_full_distance(self):
        w = build_workout(make_payload(kind="easy", distanceKm=8.0, target=None))
        assert steps_of(w)[0]["endConditionValue"] == 8000.0

    def test_hard_estimated_duration_from_distance_counts_distance_once(self):
        # 7.5 km main at the 345 s/km pace midpoint + 15 min warm-up/cool-down
        w = build_workout(make_payload(kind="tempo", distanceKm=10.0, durationMinutes=None))
        assert w["estimatedDurationInSecs"] == 3488

    def test_pace_target_converted_to_speed_bounds(self):
        """PINNED: pace low/high are sec-per-km with low = FASTER.

        Garmin pace.zone wants m/s with targetValueOne = LOW speed and
        targetValueTwo = HIGH speed. The faster pace bound (330 s/km) becomes
        the HIGHER speed bound (1000/330 ~= 3.0303 m/s); the slower pace bound
        (360 s/km) becomes the LOWER speed bound (1000/360 ~= 2.7778 m/s).
        """
        w = build_workout(
            make_payload(target={"type": "pace", "low": 330, "high": 360})
        )
        main = steps_of(w)[1]
        assert main["targetType"] == {
            "workoutTargetTypeId": 6,
            "workoutTargetTypeKey": "pace.zone",
            "displayOrder": 6,
        }
        assert main["targetValueOne"] == pytest.approx(1000 / 360, abs=1e-4)
        assert main["targetValueTwo"] == pytest.approx(1000 / 330, abs=1e-4)
        assert main["targetValueOne"] < main["targetValueTwo"]

    def test_pace_target_single_value_makes_band(self):
        # low == high still yields a valid (low <= high) speed band
        w = build_workout(make_payload(target={"type": "pace", "low": 345, "high": 345}))
        main = steps_of(w)[1]
        assert main["targetValueOne"] == pytest.approx(1000 / 345, abs=1e-4)
        assert main["targetValueTwo"] == pytest.approx(1000 / 345, abs=1e-4)

    def test_hr_target_passed_through_as_bpm(self):
        w = build_workout(make_payload(target={"type": "hr", "low": 138, "high": 152}))
        main = steps_of(w)[1]
        assert main["targetType"] == {
            "workoutTargetTypeId": 4,
            "workoutTargetTypeKey": "heart.rate.zone",
            "displayOrder": 4,
        }
        assert main["targetValueOne"] == 138.0
        assert main["targetValueTwo"] == 152.0

    @pytest.mark.parametrize("target", [
        {"type": "hr", "low": 0, "high": 0},
        {"type": "hr", "low": 0, "high": 150},
        {"type": "hr", "low": None, "high": 150},
        {"type": "pace", "low": 0, "high": 0},
        {"type": "none", "low": 0, "high": 0},
    ])
    def test_empty_or_zero_targets_go_as_no_target(self, target):
        w = build_workout(make_payload(target=target))
        main = steps_of(w)[1]
        assert main["targetType"]["workoutTargetTypeKey"] == "no.target"
        assert "targetValueOne" not in main
        assert "targetValueTwo" not in main

    def test_no_target(self):
        w = build_workout(make_payload(target=None))
        main = steps_of(w)[1]
        assert main["targetType"]["workoutTargetTypeKey"] == "no.target"
        assert "targetValueOne" not in main
        assert "targetValueTwo" not in main

    def test_time_fallback_when_no_distance(self):
        w = build_workout(make_payload(distanceKm=None, durationMinutes=60))
        main = steps_of(w)[1]
        assert main["endCondition"]["conditionTypeKey"] == "time"
        # 60 min minus 10 warmup minus 5 cooldown
        assert main["endConditionValue"] == 2700.0

    def test_estimated_duration_from_distance_when_no_duration(self):
        # easy 10 km without duration or target -> 6:00/km default estimate
        w = build_workout(
            make_payload(kind="easy", durationMinutes=None, target=None)
        )
        assert w["estimatedDurationInSecs"] == 3600

    def test_defaults_for_missing_title_and_notes(self):
        w = build_workout(make_payload(title=None, notes=None))
        assert w["workoutName"] == "tempo run"
        assert "description" not in w or w["description"] in (None, "")


# ---------------------------------------------------------------------------
# Workout tags (idempotent pushes)
# ---------------------------------------------------------------------------


class TestWorkoutTags:
    def test_fingerprint_changes_with_content_and_date(self):
        base = make_payload()
        assert workout_fingerprint(base) == workout_fingerprint(dict(base))
        assert workout_fingerprint(base) != workout_fingerprint(make_payload(distanceKm=12))
        assert workout_fingerprint(base) != workout_fingerprint(make_payload(date="2026-06-13"))
        # The app's existing id is bookkeeping, not content.
        assert workout_fingerprint(base) == workout_fingerprint(make_payload(existingGarminWorkoutId="5"))

    def test_a_workout_from_an_older_builder_is_not_reused(self):
        # What the builder that waited for the lap button (1) and the one without timed legs (2) tagged this run with.
        assert workout_fingerprint(make_payload()) not in ("eb3e3df23261", "9a389abf9b5e")

    def test_tag_is_appended_to_the_description(self):
        w = tag_workout(build_workout(make_payload()), "sess-123", "abc123abc123")
        assert w["description"] == "Rustig insturen, laatste 2k vlot\n\nlockin:sess-123:abc123abc123"
        bare = tag_workout(build_workout(make_payload(notes=None)), "sess-123", "abc123abc123")
        assert bare["description"] == "lockin:sess-123:abc123abc123"

    def test_finds_tagged_workouts_for_one_session_only(self):
        workouts = [
            {"workoutId": 1, "description": "notes\n\n" + workout_tag("sess-1", "aaaaaaaaaaaa")},
            {"workoutId": 2, "description": workout_tag("sess-10", "bbbbbbbbbbbb")},
            {"workoutId": 3, "workoutName": "x", "description": None},
            "garbage",
            {"workoutId": 4, "workoutName": workout_tag("sess-1", "cccccccccccc")},
        ]
        assert tagged_session_fingerprints(workouts, "sess-1") == [
            ("1", "aaaaaaaaaaaa"),
            ("4", "cccccccccccc"),
        ]


class TestRepetitions:
    @staticmethod
    def steps_for(parts, **overrides):
        km = sum(part["meters"] for part in parts) / 1000
        return steps_of(build_workout(make_payload(kind="intervals", distanceKm=km, steps=parts, **overrides)))

    def test_equal_repetitions_become_one_repeat_block(self):
        warmup, block, cooldown = self.steps_for(SIX_TIMES_100)
        assert legs_of([warmup, cooldown]) == [("warmup", 1200.0), ("cooldown", 1000.0)]
        assert block["type"] == "RepeatGroupDTO"
        assert block["numberOfIterations"] == 6
        assert block["endConditionValue"] == 6.0
        assert legs_of(block["workoutSteps"]) == [("interval", 100.0), ("recovery", 200.0)]
        # The plan has no jog after the last repetition: straight to the cool-down.
        assert block["skipLastRestStep"] is True

    def test_steps_are_numbered_through_the_block(self):
        steps = self.steps_for(SIX_TIMES_100)
        assert [s["stepOrder"] for s in all_steps(steps)] == [1, 2, 3, 4, 5]

    def test_only_the_repetitions_have_the_target(self):
        steps = self.steps_for(SIX_TIMES_100, target={"type": "pace", "low": 230, "high": 240})
        assert [s["stepType"]["stepTypeKey"] for s in all_steps(steps) if "targetValueOne" in s] == ["interval"]

    @pytest.mark.parametrize("parts", [
        pytest.param(SIX_TIMES_100, id="equal repetitions"),
        pytest.param(legs(("warmup", 1500), ("work", 5000), ("cooldown", 1000)), id="one block"),
        pytest.param(legs(("warmup", 1500), ("work", 400), ("recover", 200), ("work", 800), ("recover", 200),
                          ("work", 400), ("cooldown", 1000)), id="a ladder"),
        pytest.param(legs(("warmup", 1500), ("work", 400), ("recover", 200), ("work", 400), ("recover", 300),
                          ("work", 400), ("cooldown", 1000)), id="different recoveries"),
        pytest.param(legs(("warmup", 1500), ("work", 400), ("recover", 200), ("work", 400), ("recover", 200),
                          ("cooldown", 1000)), id="a jog after the last one"),
        pytest.param(legs(("work", 400), ("recover", 200), ("work", 400)), id="no warm-up or cool-down"),
    ])
    def test_the_watch_runs_exactly_the_planned_legs(self, parts):
        names = {"warmup": "warmup", "work": "interval", "recover": "recovery", "cooldown": "cooldown"}
        assert legs_of(self.steps_for(parts)) == [(names[p["kind"]], float(p["meters"])) for p in parts]

    @pytest.mark.parametrize("malformed", [
        [], [{}], [{"kind": [], "meters": -1}], SIX_TIMES_100[:-1],
    ])
    def test_legs_that_do_not_add_up_fall_back_to_warmup_main_cooldown(self, malformed):
        steps = steps_of(build_workout(make_payload(kind="intervals", distanceKm=3.8, steps=malformed)))
        assert [name for name, _ in legs_of(steps)] == ["warmup", "interval", "cooldown"]

    def test_repetitions_by_time_end_on_time(self):
        parts = [
            {"kind": "warmup", "meters": 1500},
            {"kind": "work", "meters": 1000, "seconds": 300}, {"kind": "recover", "meters": 200, "seconds": 90},
            {"kind": "work", "meters": 1000, "seconds": 300},
            {"kind": "cooldown", "meters": 1000},
        ]
        _, block, _ = self.steps_for(parts)
        assert legs_of([block]) == [("interval", 300.0), ("recovery", 90.0), ("interval", 300.0)]
        assert ends_of(block["workoutSteps"]) == ["time", "time"]

    def test_fingerprint_covers_the_legs(self):
        payload = make_payload(kind="intervals", distanceKm=3.8, steps=SIX_TIMES_100)
        assert workout_fingerprint(payload) != workout_fingerprint(dict(payload, steps=SIX_TIMES_100[::-1]))


class TestEasyRunsWithStrides:
    @staticmethod
    def steps_for(parts, **overrides):
        return steps_of(build_workout(make_payload(kind="easy", distanceKm=3.6, steps=parts, **overrides)))

    def test_strides_are_steps_of_their_own_that_end_on_time(self):
        before, strides, after = self.steps_for(EASY_WITH_STRIDES)
        assert legs_of([before, after]) == [("interval", 2000.0), ("interval", 800.0)]
        assert ends_of([before, after]) == ["distance", "distance"]
        assert (strides["numberOfIterations"], strides["skipLastRestStep"]) == (4, True)
        assert legs_of(strides["workoutSteps"]) == [("interval", 20.0), ("recovery", 80.0)]
        assert ends_of(strides["workoutSteps"]) == ["time", "time"]

    def test_the_easy_running_has_the_target_and_the_strides_have_none(self):
        steps = self.steps_for(EASY_WITH_STRIDES, target={"type": "pace", "low": 390, "high": 430})
        assert ["targetValueOne" in step for step in all_steps(steps)] == [True, False, False, False, True]

    def test_running_and_walking_in_turns_becomes_one_repeat_block(self):
        parts = [{"kind": "run", "meters": 750, "seconds": 300}, {"kind": "recover", "meters": 100, "seconds": 60}] * 4
        steps = self.steps_for([*parts, {"kind": "run", "meters": 200}])
        assert steps[0]["numberOfIterations"] == 4
        assert legs_of(steps) == [("interval", 300.0), ("recovery", 60.0)] * 4 + [("interval", 200.0)]

    @pytest.mark.parametrize("seconds", [0, -20, 20.5, "20", True, 100000])
    def test_an_unreadable_time_falls_back_to_one_block(self, seconds):
        parts = [dict(EASY_WITH_STRIDES[0]), {"kind": "stride", "meters": 1600, "seconds": seconds}]
        assert legs_of(self.steps_for(parts)) == [("interval", 3600.0)]

    def test_estimated_duration_counts_timed_legs_by_their_time(self):
        workout = build_workout(make_payload(
            kind="easy", distanceKm=3.6, durationMinutes=None, steps=EASY_WITH_STRIDES, target={"type": "pace", "low": 290, "high": 310},
        ))
        assert workout["estimatedDurationInSecs"] == 2.8 * 300 + 4 * 20 + 3 * 80
