import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { GarminSyncStore } from "./garmin-sync-store";
import { getGarminSyncStatus, retryGarminSync, submitGarminSyncPlan } from "./garmin-sync";

const workout = {
  sessionId: "session-1",
  title: "Tempo run",
  date: "2026-06-16",
  kind: "tempo",
  distanceKm: 8,
  durationMinutes: 45,
  target: { type: "hr", low: 150, high: 162 },
  notes: "Z3"
};

test("Garmin sync deletes stale workouts before creating replacements", async (t) => {
  const store = await tempStore(t);
  const calls: string[] = [];

  const response = await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-1",
    staleWorkoutIds: ["old-1"],
    workouts: [workout]
  }, {
    deleteWorkouts: async (ids, _fetch, options) => {
      calls.push(`delete:${options?.userId}:${ids.join(",")}`);
      return { results: ids.map((workoutId) => ({ workoutId: String(workoutId), deleted: true, error: null })) };
    },
    pushWorkouts: async (workouts, _fetch, options) => {
      calls.push(`push:${options?.userId}:${workouts.length}`);
      return { results: [{ sessionId: "session-1", garminWorkoutId: "new-1", scheduled: true, error: null }] };
    }
  });

  assert.deepEqual(calls, ["delete:user-1:old-1", "push:user-1:1"]);
  assert.equal(response.status, "synced");
  assert.equal(response.workouts[0]?.garminWorkoutId, "new-1");

  const persisted = await getGarminSyncStatus(store, "user-1");
  assert.equal(persisted.status, "synced");
  assert.equal(persisted.workouts[0]?.status, "synced");
});

test("Garmin sync blocks replacement creation when stale delete fails", async (t) => {
  const store = await tempStore(t);
  let pushCalls = 0;

  const response = await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-1",
    staleWorkoutIds: ["old-1"],
    workouts: [workout]
  }, {
    deleteWorkouts: async (ids) => ({
      results: ids.map((workoutId) => ({ workoutId: String(workoutId), deleted: false, error: "Garmin service timed out." }))
    }),
    pushWorkouts: async () => {
      pushCalls += 1;
      return { results: [] };
    }
  });

  assert.equal(pushCalls, 0);
  assert.equal(response.status, "blocked_on_delete");
  assert.equal(response.pendingDeleteCount, 1);
  assert.equal(response.workouts[0]?.status, "blocked_on_delete");
});

test("Garmin sync is idempotent for an already synced unchanged session", async (t) => {
  const store = await tempStore(t);
  let pushCalls = 0;

  await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-1",
    workouts: [workout]
  }, {
    deleteWorkouts: async () => ({ results: [] }),
    pushWorkouts: async () => {
      pushCalls += 1;
      return { results: [{ sessionId: "session-1", garminWorkoutId: "new-1", scheduled: true, error: null }] };
    }
  });

  const response = await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-1",
    workouts: [workout]
  }, {
    deleteWorkouts: async () => ({ results: [] }),
    pushWorkouts: async () => {
      pushCalls += 1;
      return { results: [] };
    }
  });

  assert.equal(pushCalls, 1);
  assert.equal(response.status, "synced");
  assert.equal(response.workouts[0]?.garminWorkoutId, "new-1");
});

test("Garmin sync retry replays failed pending workouts", async (t) => {
  const store = await tempStore(t);

  await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-1",
    workouts: [workout]
  }, {
    deleteWorkouts: async () => ({ results: [] }),
    pushWorkouts: async () => ({ results: [], error: "Garmin service is not reachable." })
  });

  const retry = await retryGarminSync(store, "user-1", {
    deleteWorkouts: async () => ({ results: [] }),
    pushWorkouts: async () => ({
      results: [{ sessionId: "session-1", garminWorkoutId: "new-1", scheduled: true, error: null }]
    })
  });

  assert.equal(retry.status, "synced");
  assert.equal(retry.workouts[0]?.garminWorkoutId, "new-1");
});

test("replan on a run day keeps today's watch workout (D0)", async (t) => {
  const store = await tempStore(t);
  const deleted: string[] = [];
  const deps = recordingDeps(deleted, { "run-sat": "100", "run-mon": "101", "run-wed": "102" });

  // Friday evening: Saturday's and Monday's runs are pushed to the watch.
  await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-fri",
    lockedThroughDate: "2026-06-12",
    workouts: [runOn("run-sat", "2026-06-13"), runOn("run-mon", "2026-06-15")]
  }, { ...deps, now: () => new Date("2026-06-12T18:00:00Z") });

  // Saturday morning: the new plan is applied. The app only sends runs from
  // tomorrow on, because today is locked.
  const response = await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-sat",
    lockedThroughDate: "2026-06-13",
    workouts: [runOn("run-mon", "2026-06-15"), runOn("run-wed", "2026-06-17")]
  }, { ...deps, now: () => new Date("2026-06-13T06:00:00Z") });

  assert.deepEqual(deleted, []);
  const today = response.workouts.find((workout) => workout.sessionId === "run-sat");
  assert.equal(today?.status, "synced");
  assert.equal(today?.garminWorkoutId, "100");
});

test("without lockedThroughDate, today in Amsterdam stays protected (D0, old clients)", async (t) => {
  const store = await tempStore(t);
  const deleted: string[] = [];
  const deps = recordingDeps(deleted, { "run-sat": "100", "run-mon": "101" });

  await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-fri",
    workouts: [runOn("run-sat", "2026-06-13"), runOn("run-mon", "2026-06-15")]
  }, { ...deps, now: () => new Date("2026-06-12T18:00:00Z") });

  // 00:30 on Saturday in Amsterdam is still Friday in UTC.
  await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-sat",
    workouts: [runOn("run-mon", "2026-06-15")]
  }, { ...deps, now: () => new Date("2026-06-12T22:30:00Z") });

  assert.deepEqual(deleted, []);
});

test("explicit stale ids and dropped future runs are still deleted (D0)", async (t) => {
  const store = await tempStore(t);
  const deleted: string[] = [];
  const deps = recordingDeps(deleted, { "run-sat": "100", "run-mon": "101", "run-tue": "103" });

  await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-fri",
    lockedThroughDate: "2026-06-12",
    workouts: [runOn("run-sat", "2026-06-13"), runOn("run-mon", "2026-06-15")]
  }, { ...deps, now: () => new Date("2026-06-12T18:00:00Z") });

  const response = await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-sat",
    lockedThroughDate: "2026-06-13",
    staleWorkoutIds: ["100"],
    workouts: [runOn("run-tue", "2026-06-16")]
  }, { ...deps, now: () => new Date("2026-06-13T06:00:00Z") });

  assert.deepEqual(deleted.sort(), ["100", "101"]);
  // The record whose workout was explicitly deleted no longer claims to be on the watch.
  assert.deepEqual(response.workouts.map((workout) => workout.sessionId), ["run-tue"]);
});

test("past runs leave the sync state without being deleted from Garmin; today's stays (D0)", async (t) => {
  const store = await tempStore(t);
  const deleted: string[] = [];
  const pushed: string[] = [];
  const deps = {
    deleteWorkouts: async (ids: unknown[]) => {
      deleted.push(...ids.map(String));
      return { results: ids.map((workoutId) => ({ workoutId: String(workoutId), deleted: true, error: null })) };
    },
    pushWorkouts: async (workouts: unknown[]) => ({
      results: workouts.map((item) => {
        const sessionId = String((item as { sessionId: string }).sessionId);
        pushed.push(sessionId);
        // Friday's push fails, so it stays pending with no Garmin id.
        return sessionId === "run-fri"
          ? { sessionId, garminWorkoutId: null, scheduled: false, error: "Garmin hiccup" }
          : { sessionId, garminWorkoutId: `id-${sessionId}`, scheduled: true, error: null };
      })
    })
  };

  await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-wed",
    lockedThroughDate: "2026-06-10",
    workouts: [runOn("run-thu", "2026-06-11"), runOn("run-fri", "2026-06-12"), runOn("run-sat", "2026-06-13")]
  }, { ...deps, now: () => new Date("2026-06-10T18:00:00Z") });
  pushed.length = 0;

  const response = await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-sat",
    lockedThroughDate: "2026-06-13",
    workouts: [runOn("run-mon", "2026-06-15")]
  }, { ...deps, now: () => new Date("2026-06-13T06:00:00Z") });

  assert.deepEqual(deleted, []);
  assert.deepEqual(pushed, ["run-mon"]);
  assert.deepEqual(response.workouts.map((workout) => workout.sessionId), ["run-sat", "run-mon"]);
  assert.equal(response.status, "synced");
  assert.equal(response.message, "2 runs are on your watch.");
  const persisted = await getGarminSyncStatus(store, "user-1");
  assert.deepEqual(persisted.workouts.map((workout) => workout.sessionId), ["run-sat", "run-mon"]);
});

test("a changed run never adopts the id it is deleting (S3)", async (t) => {
  const store = await tempStore(t);
  const deleted: string[] = [];
  let nextId = 1;
  const deps = {
    deleteWorkouts: async (ids: unknown[]) => {
      deleted.push(...ids.map(String));
      return { results: ids.map((workoutId) => ({ workoutId: String(workoutId), deleted: true, error: null })) };
    },
    pushWorkouts: async (workouts: unknown[]) => ({
      results: workouts.map((item) => ({
        sessionId: String((item as { sessionId: string }).sessionId),
        garminWorkoutId: `new-${nextId++}`,
        scheduled: true,
        error: null
      }))
    }),
    now: () => new Date("2026-06-12T18:00:00Z")
  };

  await submitGarminSyncPlan(store, { userId: "user-1", planRevisionId: "plan-1", workouts: [workout] }, deps);
  const response = await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-2",
    workouts: [{ ...workout, distanceKm: 10, existingGarminWorkoutId: "new-1" }]
  }, deps);

  assert.deepEqual(deleted, ["new-1"]);
  assert.equal(response.workouts[0]?.status, "synced");
  assert.equal(response.workouts[0]?.garminWorkoutId, "new-2");
});

test("an unknown session still adopts the app's existing Garmin id", async (t) => {
  const store = await tempStore(t);
  let pushCalls = 0;

  const response = await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-1",
    workouts: [{ ...workout, existingGarminWorkoutId: "legacy-9" }]
  }, {
    deleteWorkouts: async () => ({ results: [] }),
    pushWorkouts: async () => {
      pushCalls += 1;
      return { results: [] };
    },
    now: () => new Date("2026-06-12T18:00:00Z")
  });

  assert.equal(pushCalls, 0);
  assert.equal(response.workouts[0]?.garminWorkoutId, "legacy-9");
});

function runOn(sessionId: string, date: string) {
  return { ...workout, sessionId, title: `Run ${sessionId}`, date };
}

function recordingDeps(deleted: string[], idsBySession: Record<string, string>) {
  return {
    deleteWorkouts: async (ids: unknown[]) => {
      deleted.push(...ids.map(String));
      return { results: ids.map((workoutId) => ({ workoutId: String(workoutId), deleted: true, error: null })) };
    },
    pushWorkouts: async (workouts: unknown[]) => ({
      results: workouts.map((item) => {
        const sessionId = String((item as { sessionId: string }).sessionId);
        return { sessionId, garminWorkoutId: idsBySession[sessionId] ?? null, scheduled: true, error: null };
      })
    })
  };
}

async function tempStore(t: test.TestContext): Promise<GarminSyncStore> {
  const dir = await mkdtemp(join(tmpdir(), "lockin-garmin-sync-"));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return new GarminSyncStore(join(dir, "state.json"));
}

test("interval legs reach the watch, and legs that do not add up fall back to one block", async (t) => {
  const store = await tempStore(t);
  const good = [{ kind: "warmup", meters: 1500 }, { kind: "work", meters: 5000 }, { kind: "cooldown", meters: 1500 }];
  const seen: unknown[] = [];
  const deps = {
    pushWorkouts: async (items: unknown[]) => {
      seen.push((items[0] as { steps?: unknown }).steps);
      return { results: [{ sessionId: workout.sessionId, garminWorkoutId: "123", scheduled: true, error: null }] };
    }
  };
  await submitGarminSyncPlan(store, { userId: "user-1", planRevisionId: "a", workouts: [{ ...workout, steps: good }] }, deps);
  await submitGarminSyncPlan(store, { userId: "user-2", planRevisionId: "b", workouts: [{ ...workout, steps: good.slice(1) }] }, deps);
  assert.deepEqual(seen, [good, undefined]);
});

test("strides reach the watch with their time, and an unreadable time falls back to one block", async (t) => {
  const store = await tempStore(t);
  const strides = [
    { kind: "run", meters: 2000 },
    { kind: "stride", meters: 80, seconds: 20 }, { kind: "recover", meters: 170, seconds: 80 }, { kind: "stride", meters: 80, seconds: 20 },
    { kind: "run", meters: 5670 }
  ];
  const seen: unknown[] = [];
  const push = async (sessionId: string, steps: object[]) => submitGarminSyncPlan(store, {
    userId: sessionId, planRevisionId: "a", workouts: [{ ...workout, sessionId, kind: "easy", steps }]
  }, {
    pushWorkouts: async (items) => {
      seen.push((items[0] as { steps?: unknown }).steps);
      return { results: [{ sessionId, garminWorkoutId: "123", scheduled: true, error: null }] };
    }
  });
  await push("good", strides);
  for (const seconds of [0, -20, 1.5, "20"]) await push(`bad ${seconds}`, strides.map((step) => (step.kind === "stride" ? { ...step, seconds } : step)));
  assert.deepEqual(seen, [strides, undefined, undefined, undefined, undefined]);
});

test("a retry replaces the runs an older workout builder put on the watch, but not today's", async (t) => {
  const store = await tempStore(t);
  await seedFromOlderBuilder(store, [runOn("run-mon", "2026-12-28"), runOn("run-wed", "2026-12-30"), runOn("run-fri", "2027-01-01")]);
  await seedFromOlderBuilder(store, [runOn("run-dropped-by-a-later-plan", "2027-01-03")], "deleted");
  const calls: string[] = [];
  const deps = { ...replacingDeps(calls), now: () => new Date("2026-12-28T15:00:00Z") };

  const response = await retryGarminSync(store, "user-1", deps);

  assert.deepEqual(calls, ["delete old-run-wed,old-run-fri", "push run-wed,run-fri"]);
  assert.equal(response.status, "synced");
  assert.deepEqual(response.workouts.map((workout) => workout.garminWorkoutId), ["old-run-mon", "new-run-wed", "new-run-fri"]);

  await retryGarminSync(store, "user-1", deps);
  assert.equal(calls.length, 2, "up-to-date runs stay on the watch");
});

test("a second retry finishes a replacement that failed halfway, with every run on the watch once", async (t) => {
  const store = await tempStore(t);
  await seedFromOlderBuilder(store, [runOn("run-wed", "2026-12-30"), runOn("run-fri", "2027-01-01")]);
  const calls: string[] = [];
  const deps = { ...replacingDeps(calls), now: () => new Date("2026-12-28T15:00:00Z") };
  const fridayFails = async (ids: unknown[]) => {
    const { results } = await deps.deleteWorkouts(ids);
    return { results: results.map((result) => (result.workoutId === "old-run-fri" ? { ...result, deleted: false } : result)) };
  };

  const first = await retryGarminSync(store, "user-1", { ...deps, deleteWorkouts: fridayFails });
  assert.equal(first.status, "blocked_on_delete");

  const second = await retryGarminSync(store, "user-1", deps);
  assert.equal(second.status, "synced");
  assert.deepEqual(calls, ["delete old-run-wed,old-run-fri", "delete old-run-fri", "push run-wed,run-fri"]);
});

test("after a night without an answer from Garmin the next plan leaves one run per day", async (t) => {
  const store = await tempStore(t);
  const calls: string[] = [];
  const submit = (today: string, sessionIds: string[], overrides: object = {}) => submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: `plan-${today}`,
    lockedThroughDate: today,
    workouts: sessionIds.map((sessionId, index) => runOn(sessionId, ["2026-12-30", "2027-01-01"][index]))
  }, { ...replacingDeps(calls), now: () => new Date(`${today}T07:00:00Z`), ...overrides });

  // The push may have made the workouts: the proxy never got their ids.
  await submit("2026-12-28", ["mon-wed", "mon-fri"], { pushWorkouts: async () => ({ results: [], error: "Garmin service timed out." }) });
  const response = await submit("2026-12-29", ["tue-wed", "tue-fri"]);

  assert.deepEqual(calls, ["delete session:mon-wed,session:mon-fri", "push tue-wed,tue-fri"]);
  assert.deepEqual(response.workouts.map((workout) => workout.sessionId), ["tue-wed", "tue-fri"]);
  assert.equal(response.status, "synced");

  await submit("2026-12-29", ["tue-wed", "tue-fri"]);
  assert.equal(calls.length, 2, "nothing is left to clean up");
});

test("a push that never finished leaves one run per day: the proxy stopped, or an older one did not write it down", async (t) => {
  const replan = (store: GarminSyncStore, calls: string[], sessionId: string, overrides: object = {}) => submitGarminSyncPlan(store, {
    userId: "user-1", planRevisionId: "plan", lockedThroughDate: "2026-12-28", workouts: [runOn(sessionId, "2026-12-30")]
  }, { ...replacingDeps(calls), now: () => new Date("2026-12-28T20:00:00Z"), ...overrides });

  const stopped = await tempStore(t);
  const afterStop: string[] = [];
  await assert.rejects(replan(stopped, [], "mon-wed", { pushWorkouts: async () => { throw new Error("the process ends here"); } }));
  await replan(stopped, afterStop, "tue-wed");
  assert.deepEqual(afterStop, ["delete session:mon-wed", "push tue-wed"]);

  for (const retried of [false, true]) {
    const older = await tempStore(t);
    const calls: string[] = [];
    await seedFromOlderBuilder(older, [runOn("mon-wed", "2026-12-30")]);
    await older.updateUser("user-1", (user) => {
      Object.assign(user.workouts["mon-wed"], { status: "retrying", garminWorkoutId: null, attempts: 1 });
    });
    if (retried) await replan(older, [], "mon-wed");
    await replan(older, calls, "tue-wed");
    assert.deepEqual(calls, [`delete ${retried ? "new-mon-wed," : ""}session:mon-wed`, "push tue-wed"]);
  }
});

test("a run that comes back and is dropped again is removed again", async (t) => {
  const store = await tempStore(t);
  const calls: string[] = [];
  const failing = { ...replacingDeps(calls), now: () => new Date("2026-12-28T22:00:00Z"), pushWorkouts: async () => ({ results: [], error: "Garmin service timed out." }) };
  const submit = (workouts: object[]) => submitGarminSyncPlan(store, { userId: "user-1", planRevisionId: "plan", lockedThroughDate: "2026-12-28", workouts }, failing);

  for (let round = 0; round < 2; round += 1) {
    await submit([runOn("run-wed", "2026-12-30")]);
    await submit([]);
  }

  assert.deepEqual(calls, ["delete session:run-wed", "delete session:run-wed"]);
});

test("a dropped run is only looked up on Garmin when a push may have made it", async (t) => {
  const notMade = { garminWorkoutId: null, scheduled: false };
  const cases = [
    { pushes: [{ ...notMade, error: "not logged in", connected: false }], cleanUp: [] },
    { pushes: [{ ...notMade, error: "ReadTimeout", connected: true }], cleanUp: ["delete session:mon-wed"] },
    { pushes: [{ ...notMade, error: "ReadTimeout", connected: true }, { ...notMade, error: "not logged in", connected: false }], cleanUp: ["delete session:mon-wed"] }
  ];
  for (const { pushes, cleanUp } of cases) {
    const store = await tempStore(t);
    const calls: string[] = [];
    const submit = (hour: number, sessionId: string, push: (typeof pushes)[number]) => submitGarminSyncPlan(store, {
      userId: "user-1", planRevisionId: "plan", lockedThroughDate: "2026-12-28", workouts: [runOn(sessionId, "2026-12-30")]
    }, {
      ...replacingDeps(calls),
      now: () => new Date(`2026-12-28T${hour}:00:00Z`),
      pushWorkouts: async () => ({ results: [{ sessionId, ...push }] })
    });

    for (const [index, push] of pushes.entries()) await submit(10 + index, "mon-wed", push);
    const last = pushes[pushes.length - 1];
    const response = await submit(20, "tue-wed", last);

    assert.deepEqual(calls, cleanUp, last.error);
    assert.equal(response.lastError, last.error, "the real reason stays visible");
    assert.equal(response.pendingDeleteCount, 0);
  }
});

test("a plan sync replaces an unchanged run that an older workout builder pushed", async (t) => {
  const store = await tempStore(t);
  await seedFromOlderBuilder(store, [runOn("run-wed", "2026-12-30")]);
  const calls: string[] = [];

  const response = await submitGarminSyncPlan(store, {
    userId: "user-1",
    planRevisionId: "plan-1",
    lockedThroughDate: "2026-12-28",
    workouts: [{ ...runOn("run-wed", "2026-12-30"), existingGarminWorkoutId: "old-run-wed" }]
  }, { ...replacingDeps(calls), now: () => new Date("2026-12-28T15:00:00Z") });

  assert.deepEqual(calls, ["delete old-run-wed", "push run-wed"]);
  assert.equal(response.workouts[0]?.garminWorkoutId, "new-run-wed");
});

/** The sync state as the proxy stored it before workouts had a builder version. */
async function seedFromOlderBuilder(
  store: GarminSyncStore,
  runs: ReturnType<typeof runOn>[],
  status: "synced" | "deleted" = "synced"
): Promise<void> {
  const pushedAt = "2026-12-28T11:14:02.934Z";
  await store.updateUser("user-1", (user) => {
    for (const run of runs) {
      user.workouts[run.sessionId] = {
        sessionId: run.sessionId,
        contentHash: createHash("sha256").update(JSON.stringify(run)).digest("hex"),
        payload: { ...run, existingGarminWorkoutId: null },
        status,
        garminWorkoutId: `old-${run.sessionId}`,
        attempts: 0,
        lastError: null,
        nextRetryAt: null,
        pushedAt,
        updatedAt: pushedAt
      };
    }
  });
}

function replacingDeps(calls: string[]) {
  return {
    deleteWorkouts: async (ids: unknown[]) => {
      calls.push(`delete ${ids.join(",")}`);
      return { results: ids.map((workoutId) => ({ workoutId: String(workoutId), deleted: true, error: null })) };
    },
    pushWorkouts: async (workouts: unknown[]) => {
      const sessionIds = workouts.map((item) => (item as { sessionId: string }).sessionId);
      calls.push(`push ${sessionIds.join(",")}`);
      return { results: sessionIds.map((sessionId) => ({ sessionId, garminWorkoutId: `new-${sessionId}`, scheduled: true, error: null })) };
    }
  };
}
