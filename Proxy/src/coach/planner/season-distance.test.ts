import assert from "node:assert/strict";
import test from "node:test";
import { heldBack, leastLine, leastLineWith, mayHoldBack, usualWeekKm, USUAL_WEEK_KM } from "./season-distance";
import { seasonBlocks, seasonFrame } from "./season-frame";
import { localTime, seasonContext, seasonRequest } from "./season-outline.fixtures";
import type { CoachContext, CoachRequest } from "./types";

const race = (distanceKm: number, goalSeconds?: number) => ({ ...seasonRequest().running!.raceGoal, distanceKm, goalSeconds });

test("the usual week of a goal follows its time, and a 10 km goal reads as the 5 km time it equals", () => {
  assert.deepEqual(usualWeekKm(race(5, 17 * 60 + 30)), { low: 45, high: 70 });
  assert.deepEqual(usualWeekKm(race(5, 25 * 60)), { low: 22, high: 38 });
  assert.deepEqual(usualWeekKm(race(5, 18 * 60 + 45)), { low: 40, high: 63 }, "halfway between two rows");
  assert.deepEqual(usualWeekKm(race(10, 36 * 60 + 29)), { low: 45, high: 70 }, "36:29 over 10 km is 17:30 over 5 km");
  assert.deepEqual([usualWeekKm(race(5, 13 * 60)), usualWeekKm(race(5, 40 * 60))], [{ low: 60, high: 100 }, { low: 15, high: 28 }], "outside the table the nearest row counts");
});

test("without a time, or for a longer race, nobody can say what is usual", () => {
  assert.equal(usualWeekKm(race(5)), null);
  assert.equal(usualWeekKm(race(42.2, 3 * 3600)), null);
  assert.equal(usualWeekKm(undefined), null);
});

test("a faster goal never asks for less distance", () => {
  for (const [index, row] of USUAL_WEEK_KM.slice(1).entries()) {
    const faster = USUAL_WEEK_KM[index];
    assert.ok(faster.fiveKSeconds < row.fiveKSeconds && faster.low > row.low && faster.high > row.high && row.low < row.high);
  }
});

const blocksOf = (request: CoachRequest) => seasonBlocks(seasonFrame(request, seasonContext(request))!).filter((weeks) => weeks.some((week) => week.kind === "loading"));

test("the least line climbs halfway to what is usual, a little with every normal week", () => {
  const blocks = blocksOf(seasonRequest());
  assert.deepEqual(blocks.map((weeks) => weeks.filter((week) => week.kind === "loading").length), [2, 3, 3, 3, 3, 3, 3]);
  // From 17 km to halfway 45 km is 31 km, over 20 normal weeks.
  assert.deepEqual(leastLine({ blocks, startKm: 17, usualLowKm: 45, daysHoldKm: 60 }), [18, 20, 22, 24, 26, 28, 31]);
  assert.deepEqual(leastLine({ blocks, startKm: 17, usualLowKm: 45, daysHoldKm: 28 }), [17, 18, 19, 20, 20, 21, 22], "two running days hold less, so the line ends lower");
  assert.deepEqual(leastLine({ blocks, startKm: 52, usualLowKm: 45, daysHoldKm: 60 }), Array(7).fill(45), "who runs more already keeps at least that");
  assert.deepEqual(leastLine({ blocks, startKm: 30, usualLowKm: 45, daysHoldKm: 28 }), Array(7).fill(28), "also when fewer days hold less than before");
  assert.deepEqual(leastLine({ blocks, startKm: 35, usualLowKm: 15, daysHoldKm: 60 }), Array(7).fill(28), "and who runs far more than that keeps most of it");
});

test("a complaint frees two blocks at most, then the line climbs on from where the first one left it", () => {
  const line = [18, 20, 22, 24, 26, 28, 31];
  assert.deepEqual(leastLineWith("pain_or_injury", line, 12), [null, null, 16, 18, 20, 22, 25]);
  assert.deepEqual(leastLineWith("illness", line, 20), [null, null, 22, 24, 26, 28, 31], "never above the normal line");
  assert.deepEqual(leastLineWith("poor_recovery", [18, 20, 22, null, null], 18), [null, null, 22, null, null], "nothing from a race on");
  assert.deepEqual(leastLineWith("lasting_limit", line, 12), Array(7).fill(null));
});

test("there is no least line from a race on", () => {
  const request = seasonRequest({}, { raceGoal: { ...race(10, 45 * 60), raceDate: localTime("2027-05-01") } });
  const blocks = blocksOf(request);
  const line = leastLine({ blocks, startKm: 17, usualLowKm: 30, daysHoldKm: 60, raceDay: "2027-05-01" });
  const before = blocks.filter((weeks) => weeks[0].monday < "2027-05-01").length;
  assert.ok(before > 0 && before < blocks.length);
  assert.deepEqual(line.map((km) => km !== null), blocks.map((_, index) => index < before));
});

const context = (notes: string, readiness: Partial<CoachContext["readiness"]> = {}): CoachContext => {
  const base = seasonContext(seasonRequest({ profileNotes: notes }));
  return { ...base, readiness: { ...base.readiness, state: "building", riskFlags: [], ...readiness } };
};

test("a reason counts when the coach names a complaint and tonight's data can hold one", () => {
  const sore = context("Linkerkuit doet pijn.");
  assert.equal(heldBack({ complaint: "pain_or_injury", text: " Your left calf is sore. " }, sore), "Your left calf is sore.", "in whatever language the note is");
  assert.equal(heldBack({ complaint: "pain_or_injury", text: "Fewer runs, to avoid aggravating your calf." }, sore), "Fewer runs, to avoid aggravating your calf.", "in whatever words");
  assert.equal(heldBack({ complaint: "none", text: "Build slowly to avoid injury." }, context("I prefer trails.")), undefined, "caution is no complaint");
  assert.equal(heldBack({ complaint: "pain_or_injury", text: "Your left calf is sore." }, context("")), undefined, "nothing in the data says so");
  assert.equal(heldBack({ complaint: "poor_recovery", text: "You sleep badly." }, context("", { state: "recovery_needed" })), "You sleep badly.");
  const lasting = { complaint: "lasting_limit", text: "Your doctor keeps you at this distance." } as const;
  assert.equal(heldBack(lasting, context("Never more than 20 km a week, says my doctor.")), lasting.text);
  assert.equal(heldBack(lasting, context("", { state: "recovery_needed" })), undefined, "only the athlete's own note can say that it lasts");
  for (const nothing of [undefined, null, "Your calf hurts.", { complaint: "pain_or_injury", text: "  " }, { complaint: "caution", text: "Slowly." }]) assert.equal(heldBack(nothing as never, sore), undefined);
});

test("only the body can hold the distance back, never caution alone", () => {
  assert.equal(mayHoldBack(context("")), false);
  assert.equal(mayHoldBack(context("Keep each strength session within 45 minutes.")), false, "the app's own sentence");
  assert.equal(mayHoldBack(context("Left calf is tight. Keep each strength session within 45 minutes.")), true);
  assert.equal(mayHoldBack(context("", { state: "recovery_needed" })), true);
  assert.equal(mayHoldBack(context("", { riskFlags: ["last_full_month_pain_flag"] })), true);
  assert.equal(mayHoldBack(context("", { riskFlags: ["low_last_full_month_training_count", "insufficient_training_history"] })), false, "few sessions are no sign of the body");
});
