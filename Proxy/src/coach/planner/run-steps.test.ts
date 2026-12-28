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
    "run 2000", "stride 20s", "recover 80s", "stride 20s", "recover 80s", "stride 20s", "recover 80s", "stride 20s", "run 500"
  ]);
  assert.equal(total(legs), 3600);
});

test("a stride covers more ground than the easy running around it", () => {
  // 25 minutes for 3.6 km is 6:57 per km; 20 seconds of that is 48 m, of a stride about 80 m.
  const legs = fitRunSteps({ ...run("Run", 1, "easy", 3.6), durationMinutes: 25, workout: [line("run", { meters: 2000 }), STRIDES, line("run", { meters: 800 })] });
  assert.deepEqual(legs.filter((leg) => leg.kind === "stride").map((leg) => leg.meters), [80, 80, 80, 80]);
  assert.deepEqual(legs.filter((leg) => leg.kind === "recover").map((leg) => leg.meters), [196, 192, 192], "a jog takes the odd metres");
});

test("every run has steps, also when the planner wrote nothing usable", () => {
  for (const kind of ["easy", "recovery", "long"] as const) {
    assert.deepEqual(steps(kind, 7), [{ kind: "run", meters: 7000 }]);
  }
  assert.deepEqual(steps("long", 21.0975, [line("run", { meters: 21098 })]), [{ kind: "run", meters: 21098 }]);
  for (const nothing of [undefined, [], [line("run", {})], [line("run", { repeats: 0, meters: 400 })]]) {
    assert.deepEqual(steps("tempo", 10, nothing), [{ kind: "warmup", meters: 3000 }, { kind: "work", meters: 5000 }, { kind: "cooldown", meters: 2000 }]);
    for (const kind of ["intervals", "hills"] as const) {
      const legs = steps(kind, 8, nothing);
      assert.equal(total(legs), 8000);
      assert.deepEqual(seen(legs).slice(1, 4), ["work 60s", "recover 90s", "work 60s"], "never one long block at repetition pace");
      assert.equal(legs.filter((leg) => leg.kind === "work").length, 8);
    }
    const test5k = fitRunSteps({ ...run("5K test", 1, "intervals", 8), workout: nothing });
    assert.deepEqual(seen(test5k), ["warmup 1500", "work 5000", "cooldown 1500"], "the app asks for the time of 5 km");
    const trial = fitRunSteps({ ...run("3K time trial", 1, "intervals", 5.5), workout: nothing });
    assert.deepEqual(seen(trial), ["warmup 1500", "work 3000", "cooldown 1000"]);
  }
  assert.deepEqual(steps("easy", 0), []);
});

test("the steps always add up to the run, whatever the planner wrote and a cap changed", () => {
  // A small generator with a fixed seed, so that a failure comes back.
  let seed = 20261228;
  const pick = <T>(values: readonly T[]): T => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return values[Math.floor((seed / 2147483648) * values.length)];
  };
  const amount = () => pick([
    { meters: pick([100, 250, 350, 400, 645, 1000, 1609, 3000, 9000]) }, { seconds: pick([15, 20, 45, 90, 480, 1200]) }
  ]);
  const jog = () => pick([{}, { jogMeters: pick([50, 100, 200, 333, 1000]) }, { jogSeconds: pick([30, 60, 75, 180]) }]);
  for (let round = 0; round < 20_000; round += 1) {
    const kind = pick(["easy", "long", "recovery", "hills", "tempo", "intervals"] as const);
    const workout = Array.from({ length: pick([1, 2, 3, 4, 5]) }, () =>
      line(pick(["warmup", "run", "run", "strides", "cooldown"] as const), { repeats: pick([1, 1, 2, 4, 10, 20]), ...amount(), ...jog() }));
    const distanceKm = pick([0.8, 1.5, 2.25, 3, 3.5, 4.2, 5, 6.4, 8, 10.55, 21.0975]);
    const legs = fitRunSteps({ ...run("Run", 1, kind, distanceKm), durationMinutes: pick([0, 20, 45]), workout });
    const what = `${kind} ${distanceKm} km ${JSON.stringify(workout)} -> ${seen(legs).join(", ")}`;
    assert.equal(total(legs), Math.round(distanceKm * 1000), what);
    assert.ok(legs.length <= 50 && legs.every((leg) => Number.isInteger(leg.meters) && leg.meters >= 1), what);
  }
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

test("a run without strides in its steps does not talk about them", () => {
  const plain = [line("run", { meters: 5000 })];
  const words = (title: string, notes: string[], workout = plain, kind: RunKind = "easy", purpose = "Build the base.") => {
    const session = withRunSteps(runningWeek([{ ...run(title, 2, kind, 5), purpose, notes, workout }]), null).sessions[0];
    return [session.title, session.purpose, ...session.notes];
  };
  assert.deepEqual(
    words("Easy run with strides", ["Keep it easy. Finish with a few relaxed strides on flat ground."], plain, "easy", "Easy volume. The strides keep your legs quick."),
    ["Easy run", "Easy volume.", "Keep it easy."]
  );
  assert.deepEqual(
    words("Easy run with strides", ["Stay relaxed in the strides."], [line("run", { meters: 3000 }), STRIDES, line("run", { meters: 1000 })]),
    ["Easy run with strides", "Build the base.", "Stay relaxed in the strides."]
  );
  assert.deepEqual(words("Intervals", ["Do four strides in the warm-up."], SIX_BY_400, "intervals"), ["Intervals", "Build the base."]);
  assert.deepEqual(words("Hills", ["Take short strides uphill."], SIX_BY_400, "hills"), ["Hills", "Build the base.", "Take short strides uphill."]);
  for (const title of ["Wednesday easy run + strides", "Wednesday easy run and relaxed strides", "Wednesday easy run (strides)", "Wednesday easy run, strides"]) {
    assert.equal(words(title, [])[0], "Wednesday easy run");
  }
  assert.equal(words("Strides and easy running", [])[0], "Easy running");
  assert.equal(words("Strides", [])[0], "Easy run");
});

test("the week's runs get their steps; strides that no longer fit leave the words too", () => {
  const workout = [line("run", { meters: 2000 }), STRIDES, line("run", { meters: 800 })];
  const week = withRunSteps(runningWeek([
    { ...run("Easy run with strides", 1, "easy", 3.6), workout },
    { ...run("Easy run with strides", 3, "easy", 2), workout },
    { ...run("Plain", 5, "easy", 5), steps: [{ kind: "work", meters: 1 }] }
  ]), null);
  assert.deepEqual(week.sessions.map((session) => session.steps?.length), [9, 1, 1]);
  assert.deepEqual(week.sessions.map((session) => session.title), ["Easy run with strides", "Easy run", "Plain"]);
});

test("race day is one block, whatever kind of run the planner calls it", () => {
  for (const kind of ["easy", "long", "recovery", "tempo", "intervals", "hills"] as const) {
    const race = { ...run("City 5K", 5, kind, 5), workout: [line("run", { repeats: 5, seconds: 60, jogSeconds: 90 })] };
    const [session] = withRunSteps(runningWeek([race]), 5).sessions;
    assert.deepEqual(session.steps, [{ kind: ["tempo", "intervals", "hills"].includes(kind) ? "work" : "run", meters: 5000 }], kind);
  }
});

test("race day is the race, without a warm-up inside its distance", () => {
  const race = { ...run("Parkrun with strides", 5, "long", 5), workout: [line("warmup", { meters: 2000 }), line("run", { meters: 5000 }), line("cooldown", { meters: 1000 })] };
  const [session] = withRunSteps(runningWeek([race]), 5).sessions;
  assert.deepEqual(session.steps, [{ kind: "run", meters: 5000 }]);
  assert.equal(session.title, "Parkrun with strides", "its name stays");
});

test("the steps read as one line for the coach", () => {
  assert.equal(
    describeSteps(steps("easy", 3.6, [line("run", { meters: 2000 }), STRIDES, line("run", { meters: 800 })])),
    "2 km run, 4 × 20 s strides with 80 s jog, 500 m run"
  );
  assert.equal(describeSteps(steps("intervals", 6.4, SIX_BY_400)), "2 km warm-up, 6 × 400 m at target with 200 m jog, 1 km cool-down");
  assert.equal(describeSteps(steps("tempo", 9, [line("warmup", { meters: 2000 }), line("run", { seconds: 1230 }), line("cooldown", { meters: 1000 })])).split(", ")[1], "20:30 min at target");
  assert.equal(describeSteps([]), "");
});
