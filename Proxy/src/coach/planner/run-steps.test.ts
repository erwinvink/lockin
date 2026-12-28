import assert from "node:assert/strict";
import test from "node:test";
import { describeSteps, fitRunSteps, withRunSteps } from "./run-steps";
import { run, runningWeek } from "./running.fixtures";
import type { RunKind, RunStep, RunWorkoutLine } from "./types";

const line = (part: RunWorkoutLine["part"], amounts: Partial<RunWorkoutLine>): RunWorkoutLine =>
  ({ part, repeats: 1, meters: 0, seconds: 0, jogMeters: 0, jogSeconds: 0, ...amounts });
const STRIDES = line("strides", { repeats: 4, seconds: 20, jogSeconds: 80 });
const SIX_BY_400 = [line("warmup", { meters: 2000 }), line("run", { repeats: 6, meters: 400, jogMeters: 200 }), line("cooldown", { meters: 1000 })];

const steps = (kind: RunKind, distanceKm: number, workout?: RunWorkoutLine[]) => fitRunSteps({ ...run("Run", 1, kind, distanceKm), workout });
const total = (legs: RunStep[]) => legs.reduce((sum, leg) => sum + leg.meters, 0);
/** "run 2000", "stride 20s": what the athlete sees of each leg. */
const seen = (legs: RunStep[]) => legs.map((leg) => `${leg.kind} ${leg.seconds ? `${leg.seconds}s` : leg.meters}`);

test("strides in an easy run are steps of their own, and the run still adds up", () => {
  const legs = steps("easy", 3.6, [line("run", { meters: 2000 }), STRIDES, line("run", { meters: 800 })]);
  assert.deepEqual(seen(legs), [
    "run 2000", "stride 20s", "recover 80s", "stride 20s", "recover 80s", "stride 20s", "recover 80s", "stride 20s", "run 700"
  ]);
  assert.equal(total(legs), 3600);
});

test("every run has steps, also when the planner wrote nothing usable", () => {
  for (const kind of ["easy", "recovery", "long"] as const) {
    assert.deepEqual(steps(kind, 7), [{ kind: "run", meters: 7000 }]);
  }
  assert.deepEqual(steps("long", 21.0975, [line("run", { meters: 21098 })]), [{ kind: "run", meters: 21098 }]);
  for (const nothing of [undefined, [], [line("run", {})], [line("run", { repeats: 0, meters: 400 })]]) {
    assert.deepEqual(steps("tempo", 10, nothing), [{ kind: "warmup", meters: 3000 }, { kind: "work", meters: 5000 }, { kind: "cooldown", meters: 2000 }]);
  }
  assert.deepEqual(steps("easy", 0), []);
});

test("the easy parts take what the caps changed; repetitions only drop when they no longer fit", () => {
  const repetitions = (km: number) => steps("intervals", km, SIX_BY_400).filter((leg) => leg.kind === "work").length;
  for (const km of [6.4, 7, 5.5, 4, 3, 2.25]) {
    const legs = steps("intervals", km, SIX_BY_400);
    assert.equal(total(legs), Math.round(km * 1000));
    assert.ok(legs[0].meters >= 1000 && legs.at(-1)!.meters >= 500, `${km} km keeps a warm-up and a cool-down`);
  }
  assert.deepEqual([6.4, 5.5, 3].map(repetitions), [6, 6, 2]);
  assert.equal(steps("intervals", 6.4, SIX_BY_400)[0].meters, 2000, "a run that adds up stays as written");
});

test("one long block gets shorter with the run instead of disappearing", () => {
  const test5k = [line("warmup", { meters: 2000 }), line("run", { meters: 5000 }), line("cooldown", { meters: 1000 })];
  assert.deepEqual(seen(steps("intervals", 8, test5k)), ["warmup 2000", "work 5000", "cooldown 1000"]);
  assert.deepEqual(seen(steps("tempo", 6, test5k)), ["warmup 1000", "work 4500", "cooldown 500"]);
});

test("a run that became too short loses its strides first", () => {
  const legs = steps("easy", 2, [line("run", { meters: 2000 }), STRIDES, line("run", { meters: 800 })]);
  assert.deepEqual(legs, [{ kind: "run", meters: 2000 }]);
});

test("repetitions by time keep their time; their metres follow the target pace", () => {
  const legs = steps("tempo", 9, [
    line("warmup", { seconds: 720 }), line("run", { repeats: 3, seconds: 480, jogSeconds: 120 }), line("cooldown", { meters: 1000 })
  ]);
  assert.deepEqual(seen(legs).slice(1, -1), ["work 480s", "recover 120s", "work 480s", "recover 120s", "work 480s"]);
  assert.equal(total(legs), 9000);
  assert.ok(Math.abs(legs[1].meters - 480 / 0.355) < 100, "480 s at 5:55 per km");
  assert.ok(!legs[0].seconds && legs[0].meters % 100 === 0, "easy parts go by distance, in round numbers");
});

test("a quality run holds only warm-up, repetitions, jogs and cool-down", () => {
  const withStrides = steps("intervals", 6.4, [SIX_BY_400[0], STRIDES, SIX_BY_400[1], SIX_BY_400[2]]);
  assert.deepEqual(new Set(withStrides.map((leg) => leg.kind)), new Set(["warmup", "work", "recover", "cooldown"]));
  assert.equal(withStrides.filter((leg) => leg.kind === "work").length, 6);
  const onlyStrides = steps("intervals", 4, [line("strides", { repeats: 6, meters: 100, jogMeters: 200 })]);
  assert.equal(onlyStrides.filter((leg) => leg.kind === "work").length, 6, "fast 100s written as strides are its repetitions");
  assert.deepEqual([onlyStrides[0].kind, onlyStrides.at(-1)!.kind], ["warmup", "cooldown"]);
});

test("two sets have a jog between them, and repetitions without one get it", () => {
  const legs = steps("intervals", 8, [
    line("warmup", { meters: 2000 }), line("run", { repeats: 2, meters: 800, jogMeters: 400 }), line("run", { repeats: 2, meters: 200 }), line("cooldown", { meters: 1000 })
  ]);
  assert.deepEqual(seen(legs).slice(1, -1), ["work 800", "recover 400", "work 800", "recover 400", "work 200", "recover 60s", "work 200"]);
});

test("the watch never gets more than 50 steps", () => {
  const sets = Array.from({ length: 3 }, () => line("run", { repeats: 20, meters: 100, jogMeters: 100 }));
  const legs = steps("intervals", 20, sets);
  assert.ok(legs.length <= 50, `${legs.length} steps`);
  assert.equal(total(legs), 20_000);
});

test("the week's runs get their steps, and a run says so when its strides are left out", () => {
  const workout = [line("run", { meters: 2000 }), STRIDES, line("run", { meters: 800 })];
  const week = withRunSteps(runningWeek([
    { ...run("With strides", 1, "easy", 3.6), workout },
    { ...run("Too short", 3, "easy", 2), workout },
    { ...run("Plain", 5, "easy", 5), steps: [{ kind: "work", meters: 1 }] }
  ]));
  assert.deepEqual(week.sessions.map((session) => session.steps?.length), [9, 1, 1]);
  assert.deepEqual(week.sessions.map((session) => session.notes.length), [1, 2, 1]);
  assert.match(week.sessions[1].notes[1], /strides/i);
});

test("the steps read as one line for the coach", () => {
  assert.equal(
    describeSteps(steps("easy", 3.6, [line("run", { meters: 2000 }), STRIDES, line("run", { meters: 800 })])),
    "2 km run, 4 × 20 s strides with 80 s jog, 700 m run"
  );
  assert.equal(describeSteps(steps("intervals", 6.4, SIX_BY_400)), "2 km warm-up, 6 × 400 m at target with 200 m jog, 1 km cool-down");
  assert.equal(describeSteps(steps("tempo", 9, [line("warmup", { meters: 2000 }), line("run", { seconds: 1230 }), line("cooldown", { meters: 1000 })])).split(", ")[1], "20:30 min at target");
  assert.equal(describeSteps([]), "");
});
