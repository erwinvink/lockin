import assert from "node:assert/strict";
import test from "node:test";
import { seasonProblems, writeSeason, type SeasonAnswer } from "./season-answer";
import type { SeasonInput } from "./season-facts";
import type { HardRun } from "./season-hard-runs";
import { diaryRequest, everyWeek, localTime, RESEARCH, seasonAnswer, seasonContext, seasonRequest, SORE_CALF, STEADY, THREE_600, type Tops } from "./season-outline.fixtures";
import type { SeasonOutline } from "./season-outline";
import type { SeasonReason } from "./season-review";
import { daysFrom, type DayKey } from "./training-weeks";
import type { CoachRequest } from "./types";

const BEFORE: Record<DayKey, number> = { "2026-11-23": 12, "2026-11-30": 15, "2026-12-07": 17, "2026-12-14": 17, "2026-12-21": 18 };
const ALL: SeasonReason["opens"] = ["running", "pullUps", "pushUps", "plankSeconds"];
const reason = (opens: SeasonReason["opens"], kind: SeasonReason["kind"] = "test"): SeasonReason[] => [{ kind, text: "", opens }];

const inputOf = (extra: Partial<SeasonInput> = {}): SeasonInput => {
  const request = extra.request ?? seasonRequest();
  return { request, context: seasonContext(request), previous: null, reasons: [], ...extra };
};
const problems = (answer: unknown, extra: Partial<SeasonInput> = {}) => seasonProblems(answer as SeasonAnswer, inputOf(extra));
/** The steady answer with something else in some of its blocks. */
const answerWith = (change: (block: SeasonAnswer["blocks"][number]) => void, overrides: Partial<SeasonAnswer> = {}): SeasonAnswer => {
  const answer = seasonAnswer(STEADY, overrides);
  answer.blocks.forEach(change);
  return answer;
};

function write(request: CoachRequest, answer: SeasonAnswer, previous: SeasonOutline | null = null, reasons: SeasonReason[] = []) {
  return writeSeason({ request, context: seasonContext(request), answer, previous, reasons }).outline;
}

test("a complete answer has no problems; missing, doubled and unreadable blocks have", () => {
  assert.deepEqual(problems(seasonAnswer()), { wrong: [], weak: [] });
  assert.match(problems(seasonAnswer(STEADY.slice(0, 6))).wrong[0], /blocks must hold block 1 to 7 once each, in order; it holds 1, 2, 3, 4, 5, 6\./);
  const doubled = seasonAnswer();
  doubled.blocks[2].block = 2;
  assert.equal(problems(doubled).wrong.length, 1);
  const noNumber = seasonAnswer();
  noNumber.blocks[1].running.biggestWeekKm = Number.NaN;
  assert.match(problems(noNumber).wrong[0], /^Block 2: biggestWeekKm must be a number\./);
  assert.deepEqual(problems(answerWith((block) => { if (block.block === 4) block.running.hardRuns = undefined as never; })).wrong, ["Block 4: hardRuns must be a list."]);
  assert.equal(problems(null).wrong.length, 1);
  assert.equal(problems({ summary: "x" }).wrong.length, 1);
});

test("a distance that hardly grows goes back with the numbers it needs", () => {
  const flat = answerWith((block) => { block.running.biggestWeekKm = 20; });
  assert.deepEqual(problems(flat).weak, [
    "The distance stays too low for this goal: block 3 comes to 20 km and needs at least 21; block 4 comes to 20 km and needs at least 23; block 5 comes to 20 km and needs at least 25; " +
    "block 6 comes to 20 km and needs at least 26; block 7 comes to 20 km and needs at least 28. Raise it, with the longest run and the runs a week to match. Nothing in the athlete's data holds it back."
  ]);
  const excuse: SeasonAnswer = { ...flat, heldBackBy: { complaint: "pain_or_injury", text: "First the legs must get used to running." } };
  assert.match(problems(excuse).weak[0], /Nothing in the athlete's data holds it back, so the complaint in heldBackBy is none\.$/, "the data knows of no complaint");
  const written = writeSeason({ ...inputOf(), answer: excuse });
  assert.deepEqual(written.outline.blocks.map((block) => block.amounts!.weekKm), [19, 20, 21, 23, 25, 26, 28], "and the outline is lifted anyway");
  assert.equal(written.outline.heldBackBy, undefined);
});

test("the distance is judged as it will be drawn: runs that are too few or too short hold less than the answer says", () => {
  const oneRun = answerWith((block) => { block.running.runsPerWeek = 1; });
  const [line] = problems(oneRun).weak;
  assert.match(line, /^The distance stays too low for this goal: block 1 comes to 8 km \(1 run a week with a longest run of 8 km holds no more\) and needs at least 18; block 2 comes to/);
  const { outline } = writeSeason({ ...inputOf(), answer: oneRun });
  assert.deepEqual(outline.blocks.map((block) => block.amounts!.weekKm), STEADY.map(([km]) => km), "the outline gets the runs it takes");
  assert.ok(outline.weeks.filter((week) => week.kind === "loading").every((week) => week.runs === 3 && week.hardRuns!.length === 1));
  const shortRuns = answerWith((block) => { block.running.longestRunKm = 5; });
  assert.match(problems(shortRuns).weak[0], /block 7 comes to 12 km \(3 runs a week with a longest run of 5 km hold no more\) and needs at least 28\./);
});

test("who already runs what the goal takes does not fall back to one short run a week", () => {
  const request = seasonRequest({}, { raceGoal: { ...seasonRequest().running!.raceGoal, goalSeconds: 30 * 60 } });
  const less = answerWith((block) => { Object.assign(block.running, { biggestWeekKm: 7, longestRunKm: 7, runsPerWeek: 1 }); });
  assert.match(problems(less, { request }).weak[0], /^The distance stays too low for this goal: block 1 comes to 7 km .*and needs at least 15;/);
  assert.ok(writeSeason({ ...inputOf({ request }), answer: less }).outline.blocks.every((block) => block.amounts!.weekKm >= 15));
  // One run a week has no room for a hard one, so it is no way around them either.
  const oneRun = problems(answerWith((block) => { Object.assign(block.running, { biggestWeekKm: 15, longestRunKm: 15, runsPerWeek: 1, hardRuns: everyWeek() }); }), { request });
  assert.equal(oneRun.wrong.length, 6);
  assert.match(oneRun.wrong[0], /^Block 2: the week of .* has no hard run\./);
});

test("only the athlete's own data can hold the distance back, and then the outline says by what", () => {
  const sore = seasonRequest({ profileNotes: "My left calf hurts since last week." });
  const flat = answerWith((block) => { block.running.biggestWeekKm = 18; });
  const open = /, or name in heldBackBy the complaint in the athlete's data that holds it back\.$/;
  assert.match(problems(flat, { request: sore }).weak[0], open);
  const careful: SeasonAnswer = { ...flat, heldBackBy: { complaint: "none", text: "Build gradually first, to avoid an injury." } };
  assert.match(problems(careful, { request: seasonRequest({ profileNotes: "I prefer trails." }) }).weak[0], open, "a note about something else is no reason");
  const waits = answerWith((block) => { if (block.block < 3) block.running.biggestWeekKm = 18; }, { heldBackBy: { complaint: "pain_or_injury", text: " Your calf hurts, so the distance waits. " } });
  assert.deepEqual(problems(waits, { request: sore }), { wrong: [], weak: [] });
  const { outline } = writeSeason({ ...inputOf({ request: sore }), answer: waits });
  assert.equal(outline.heldBackBy, "Your calf hurts, so the distance waits.");
  assert.deepEqual(outline.blocks.map((block) => block.amounts!.weekKm), [18, 18, 22, 24, 26, 27, 30]);
  const enough = writeSeason({ ...inputOf({ request: sore }), answer: seasonAnswer(STEADY, { heldBackBy: SORE_CALF }) });
  assert.equal(enough.outline.heldBackBy, undefined, "a line that grows enough is not held back");
});

test("a complaint holds back the cycle it is in and not the half year: the line climbs on from there", () => {
  const request = seasonRequest({ profileNotes: "My left calf hurts since last week." });
  const flatAt = (km: number, heldBackBy = SORE_CALF) => answerWith((block) => { block.running.biggestWeekKm = km; }, { heldBackBy });
  assert.deepEqual(problems(flatAt(14), { request }).weak, [
    "The distance stays too low for this goal: block 3 comes to 14 km and needs at least 17; block 4 comes to 14 km and needs at least 19; block 5 comes to 14 km and needs at least 21; " +
    "block 6 comes to 14 km and needs at least 22; block 7 comes to 14 km and needs at least 24. Raise it, with the longest run and the runs a week to match. " +
    "A complaint holds back the cycle it is in. After that the line climbs on from there."
  ]);
  const { outline } = writeSeason({ ...inputOf({ request }), answer: flatAt(14) });
  assert.deepEqual(outline.blocks.map((block) => block.amounts!.weekKm), [14, 14, 17, 19, 21, 22, 24], "and the outline climbs anyway");
  assert.equal(outline.heldBackBy, "Your calf hurts.");

  // What the athlete's own note says will last is theirs to decide.
  const lasting: SeasonAnswer["heldBackBy"] = { complaint: "lasting_limit", text: "Your doctor keeps you at this distance." };
  const limited = seasonRequest({ profileNotes: "My doctor says: never more than 18 km a week." });
  assert.deepEqual(problems(flatAt(18, lasting), { request: limited }).weak, []);
  assert.ok(writeSeason({ ...inputOf({ request: limited }), answer: flatAt(18, lasting) }).outline.blocks.every((block) => block.amounts!.weekKm === 18));
});

test("every normal week needs its hard runs, also the ones in the middle of a block", () => {
  const without = (week: DayKey, runs?: HardRun[]) => answerWith((block) => {
    block.running.hardRuns = block.running.hardRuns.flatMap((entry) => (entry.week !== week ? [entry] : runs ? [{ week, runs }] : []));
  });
  assert.deepEqual(problems(without("2027-01-25")).weak, ["Block 2: hardRuns has no entry for the week of 2027-01-25."]);
  assert.deepEqual(problems(without("2027-01-25", [])).weak, ["Block 2: the week of 2027-01-25 has no hard run. Every normal week after the first block has one."]);
  assert.deepEqual(problems(without("2027-01-04", [])).weak, [], "the first weeks back may go without");
  assert.deepEqual(problems(without("2027-02-08")).weak, [], "an easier week is drawn by the rules");
  const broken = without("2027-01-25", [{ ...THREE_600, seconds: 90 }]);
  const line = "Block 2, the week of 2027-01-25: a hard run has whole repeats and either whole meters or whole seconds, the other 0.";
  assert.deepEqual(problems(broken).weak, [line]);
  const sore = { request: seasonRequest({ profileNotes: "My left calf hurts since last week." }) };
  assert.deepEqual(problems({ ...broken, heldBackBy: SORE_CALF }, sore).weak, [line], "also when the body holds something back");
  const onceAWeek = seasonRequest({}, { runningDays: ["saturday"] });
  const { wrong, weak } = problems(answerWith((block) => { block.running.runsPerWeek = 1; block.running.hardRuns = everyWeek(); }), { request: onceAWeek });
  assert.ok([...wrong, ...weak].every((line) => !line.includes("hard run")), "one run a week leaves no room for a hard one");
});

test("an outline that goes nowhere is no outline: a cycle without hard running, hard running that never grows, strength that never grows", () => {
  const noHardRuns = (...blocks: number[]) => answerWith((block) => { if (blocks.includes(block.block)) block.running.hardRuns = everyWeek(); });
  assert.deepEqual(problems(noHardRuns(3)), { wrong: ["Block 3: the week of 2027-02-15, 2027-02-22, 2027-03-01 has no hard run. Every normal week after the first block has one."], weak: [] });
  assert.equal(problems(noHardRuns(1)).wrong.length, 0, "the first weeks back may go without");
  assert.equal(problems(noHardRuns(1, 2, 3, 4, 5, 6, 7)).wrong.length, 6);

  const everyWeekTheSame = problems(answerWith((block) => { block.running.hardRuns = everyWeek(THREE_600); }));
  assert.equal(everyWeekTheSame.wrong.length, 6, "no cycle grows");
  assert.equal(everyWeekTheSame.weak.length, 4, "and the ones that return end no higher");

  const unreadable = problems(answerWith((block) => { block.running.hardRuns = block.running.hardRuns.map(({ week, runs }) => ({ week, runs: runs.map((run) => ({ ...run, seconds: 90 })) })); }));
  assert.equal(unreadable.wrong.length, 6, "hard runs that nobody can read are none");
  assert.match(unreadable.wrong[0], /^Block 2, the week of 2027-01-18, 2027-01-25, 2027-02-01: a hard run has whole repeats and either whole meters or whole seconds, the other 0\.$/);

  // Every cycle opens with another kind than it ends with.
  const relabelled = (run: HardRun, week: DayKey): HardRun => ({ ...run, effort: daysFrom("2027-01-18", week) % 28 === 0 ? "five_k" : "threshold" });
  const otherLabels = problems(answerWith((block) => { block.running.hardRuns = block.running.hardRuns.map(({ week }) => ({ week, runs: [relabelled(THREE_600, week)] })); }));
  assert.equal(otherLabels.wrong.length, 6, "another name for the same work is no growth");
  assert.match(otherLabels.wrong[0], /^Block 2: the hard runs change from 3 x 600 m at 5K effort to 3 x 600 m at threshold effort, so nothing shows that they grow\. Keep one kind within the cycle/);
  const oneGrows = answerWith((block) => { if (block.block !== 3) block.running.hardRuns = block.running.hardRuns.map(({ week, runs }) => ({ week, runs: runs.map((run) => relabelled(run, week)) })); });
  assert.deepEqual(problems(oneGrows).wrong, [], "a cycle may change its kind, as long as some hard running leads somewhere");

  // One hard run in a cycle shows no growth, wherever it stands.
  const building = ["2027-01-18", "2027-02-15", "2027-03-15", "2027-04-12", "2027-05-10", "2027-06-07"];
  for (const place of [0, 2]) {
    const once = problems(answerWith((block) => { block.running.hardRuns = block.running.hardRuns.map(({ week, runs }) => ({ week, runs: building.some((monday) => daysFrom(monday, week) === 7 * place) ? runs : [] })); }));
    assert.equal(once.wrong.length, 6, `only in building week ${place + 1}`);
    assert.match(once.wrong[0], new RegExp(`^Block 2: only the week of ${["2027-01-18", "", "2027-02-01"][place]} has a hard run, so nothing shows that they grow\\.`));
  }
  const twice = answerWith((block) => { block.running.hardRuns = block.running.hardRuns.map(({ week, runs }) => ({ week, runs: building.some((monday) => daysFrom(monday, week) === 14) ? [] : runs })); });
  assert.deepEqual(problems(twice).wrong, [], "two weeks that grow are enough to tell; the empty one is named apart");

  const sameStrength = problems(answerWith((block) => { block.pullUps.weeklyReps = 27; block.pushUps.weeklyReps = 160; block.plank.weeklySeconds = 270; }));
  assert.deepEqual([sameStrength.wrong.length, sameStrength.weak.length], [3, 0]);

  const sore = { request: seasonRequest({ profileNotes: "My left calf hurts since last week." }) };
  const resting = { ...noHardRuns(1, 2), heldBackBy: SORE_CALF };
  assert.deepEqual(problems(resting, sore), { wrong: [], weak: [] }, "a sore calf may rest");
  assert.equal(writeSeason({ ...inputOf(sore), answer: resting }).outline.heldBackBy, "Your calf hurts.", "and the reason is kept, to look at it again");
  assert.equal(problems(resting).wrong.length, 1);
  assert.match(problems({ ...noHardRuns(1, 2, 3), heldBackBy: SORE_CALF }, sore).wrong.join(), /^Block 3: the week of [^B]* has no hard run\.[^B]*$/, "but not for half a year");
  const lasting = { ...noHardRuns(1, 2, 3, 4, 5, 6, 7), heldBackBy: { complaint: "lasting_limit", text: "Your doctor allows easy running only." } };
  assert.deepEqual(problems(lasting, { request: seasonRequest({ profileNotes: "Easy running only, says my doctor." }) }), { wrong: [], weak: [] });
});

test("hard running is judged as it will be drawn, after the limits", () => {
  // A fifth of the 21 to 22 km of block 3 is four kilometres, whatever the answer says.
  const tooMuch = answerWith(({ block, running }) => {
    if (block === 3) running.hardRuns = ["2027-02-15", "2027-02-22", "2027-03-01"].map((week, index) => ({ week, runs: [{ effort: "five_k", repeats: 6 + index, meters: 1000, seconds: 0 }] }));
  });
  assert.deepEqual(problems(tooMuch).weak, [
    "Block 3: the hard run in the week of 2027-03-01 (4 x 1000 m at 5K effort, all that fits of 8 x 1000 m at 5K effort) is no more than the one in the week of 2027-02-15 (4 x 1000 m at 5K effort, all that fits of 6 x 1000 m at 5K effort). " +
    "Let it grow within the cycle: a smaller start, more repetitions, or longer ones."
  ]);
});

test("hard running that stands still goes back, inside a cycle and when the same kind of cycle returns", () => {
  const withRuns = (change: (block: number, run: HardRun) => HardRun, overrides: Partial<SeasonAnswer> = {}) => answerWith(({ block, running }) => {
    running.hardRuns = running.hardRuns.map(({ week, runs }) => ({ week, runs: runs.map((run) => change(block, run)) }));
  }, overrides);
  const only = (number: number, run: HardRun) => (block: number, usual: HardRun) => (block === number ? run : usual);
  assert.deepEqual(problems(withRuns(only(3, THREE_600))).weak, [
    "Block 3: the hard run in the week of 2027-03-01 (3 x 600 m at threshold effort) is no more than the one in the week of 2027-02-15 (3 x 600 m at threshold effort). Let it grow within the cycle: a smaller start, more repetitions, or longer ones."
  ]);
  const lower = withRuns((block, run) => (block === 5 ? { ...run, meters: run.meters - 120 } : run));
  assert.deepEqual(problems(lower).weak, [
    "Block 5: the last hard run (3 x 650 m at threshold effort) is no more than the one of block 2 (3 x 650 m at threshold effort), the cycle of this kind before it. Let it end higher, with more repetitions or longer ones, or let the one before it end lower."
  ]);
  const longer = withRuns((block, run) => (block === 5 ? { ...run, repeats: 1, meters: 2 * run.meters } : run));
  assert.deepEqual(problems(longer).weak, [], "less in all, in longer pieces, is a step as well");
  const uphill = withRuns((block, run) => (block === 5 ? { effort: "hills", repeats: 6, meters: 0, seconds: Math.round(run.meters / 10) } : run));
  assert.deepEqual(problems(uphill).weak, [], "another kind of hard running does not compare");

  const sore = seasonRequest({ profileNotes: "My left calf hurts since last week." });
  const careful = withRuns((block, run) => (block < 3 ? THREE_600 : run), { heldBackBy: SORE_CALF });
  assert.deepEqual(problems(careful, { request: sore }), { wrong: [], weak: [] });
  assert.equal(problems(withRuns(() => THREE_600, { heldBackBy: SORE_CALF }), { request: sore }).wrong.length, 5, "after the sore cycles it grows like any other");
});

test("strength work that ends where it began goes back, unless the goal is reached", () => {
  const standsStill = answerWith((block) => { block.pullUps.weeklyReps = 27; block.plank.weeklySeconds = 270; });
  assert.deepEqual(problems(standsStill).weak, [
    "The weekly work of pull-ups ends the half year at 27, no more than now. The goal is higher, so let it grow.",
    "The weekly work of plank ends the half year at 270, no more than now. The goal is higher, so let it grow."
  ]);
  const full = seasonRequest({ plannedSessions: [], weeklySessions: 1, baseline: { pullUps: 4, pushUps: 30, plankSeconds: 60 } });
  assert.ok(problems(answerWith((block) => { block.pullUps.weeklyReps = 12; }), { request: full }).weak.every((line) => !line.includes("pull-ups")), "where the sessions hold no more, nothing has to grow");
  const reached = seasonRequest({ goals: { pullUps: 5, pushUps: 100, plankSeconds: 60 } });
  assert.deepEqual(problems(standsStill, { request: reached }).weak, []);
});

test("the evidence names findings that exist, and its pages come from the research", () => {
  const leaning = (...evidence: SeasonAnswer["evidence"]) => seasonAnswer(STEADY, { evidence });
  const research = { research: RESEARCH };
  assert.deepEqual(problems(leaning(), research).weak, ["evidence is empty: name the findings this outline leans on."]);
  assert.deepEqual(problems(leaning({ finding: 7, text: "You need more distance." }), research).weak, ["evidence names finding 7, which is not in research. Use the ids that are."]);
  assert.deepEqual(problems(leaning({ finding: 1, text: "Runners at your goal run 45 to 70 km a week, so your distance keeps growing." }), research).weak, [], "what others do is no amount of this outline");
  assert.deepEqual(problems(leaning({ finding: 1, text: "From memory." })).weak, ["evidence names finding 1, which is not in research. Use the ids that are."], "without research nothing was found");
  const { outline } = writeSeason({ ...inputOf(research), answer: leaning({ finding: 1, text: " You need more distance. " }, { finding: 7, text: "Made up." }) });
  assert.deepEqual(outline.evidence, [{ text: "You need more distance.", sources: [{ title: "Training of 5 km runners", url: "https://example.org/runners" }] }]);
  assert.deepEqual([outline.researchedOn, outline.usualWeekKm], ["2026-12-29", { low: 45, high: 70 }]);
  const without = writeSeason({ ...inputOf(), answer: seasonAnswer() }).outline;
  assert.deepEqual([without.evidence, without.researchedOn], [undefined, undefined]);
});

test("texts that are empty, far too long or name an amount go back", () => {
  const answer = seasonAnswer();
  answer.summary = Array(90).fill("word").join(" ");
  answer.blocks[0].running.purpose = "Build up to 26 km a week.";
  answer.blocks[1].strengthPurpose = "Do 180 push-ups a week.";
  answer.blocks[2].readyWhen = "";
  answer.blocks[3].running.purpose = "Hold the effort in 4 x 1000 m.";
  answer.later = "Go on toward the 5 km race in 2028.";
  const { wrong, weak } = problems(answer);
  assert.deepEqual(wrong, []);
  assert.deepEqual(weak, [
    "summary has 90 words: write at most 60.",
    "Block 1, running purpose names an amount. The app shows the amounts; leave them out of the text.",
    "Block 2, strengthPurpose names an amount. The app shows the amounts; leave them out of the text.",
    "Block 3, readyWhen is empty.",
    "Block 4, running purpose names an amount. The app shows the amounts; leave them out of the text."
  ]);
});

test("the outline holds the texts, the choices per block and what it was written for", () => {
  const request = seasonRequest();
  const outline = write(request, seasonAnswer());
  assert.equal(outline.writtenOn, "2026-12-30");
  assert.equal(outline.reviewedOn, "2026-12-28");
  assert.equal(outline.summary, "Running leads until spring, then pull-ups.");
  assert.equal(outline.weeks.length, 26);
  assert.deepEqual(outline.blocks[1], {
    from: "2027-01-18", to: "2027-02-08", focus: ["threshold"],
    amounts: { weekKm: 21, longestRunKm: 8.5, pullUps: 28, pushUps: 165, plankSeconds: 270 },
    choice: {
      leads: "running_distance", runningPurpose: "Running of block 2.", strengthPurpose: "Strength of block 2.", readyWhen: "Ready after block 2.",
      strengthFocus: { pullUps: "strength", pushUps: "volume", plankSeconds: "hold" }
    }
  });
  assert.deepEqual(outline.basis.best, { pullUps: 5, pushUps: 30, plankSeconds: 60 });
  assert.deepEqual(outline.basis.days, { running: ["tuesday", "thursday", "saturday"], strength: ["monday", "wednesday", "friday"], strengthSessions: 3, longRun: "saturday", bar: true });
});

test("a sentence with a weekly amount never reaches the athlete", () => {
  const answer = seasonAnswer(STEADY, { summary: "Running leads. You go to 26 km a week. Then pull-ups lead.", later: "Reach 40 km a week." });
  const outline = write(seasonRequest(), answer);
  assert.equal(outline.summary, "Running leads. Then pull-ups lead.");
  assert.equal(outline.later, "");
});

test("an expected 5K needs a measured time, and a range that cannot be true is left out", () => {
  const expected = (change: Partial<SeasonAnswer["expectations"]>, request = seasonRequest()) => write(request, seasonAnswer(STEADY, { expectations: { ...seasonAnswer().expectations, ...change } })).expectations;
  const race = { low: 1420, high: 1500, note: "From 25:00 now." };
  assert.deepEqual(expected({ raceSeconds: race }).raceSeconds, { low: null, high: null, note: "Your next timed 5K will tell." });
  const { raceGoal } = seasonRequest().running!;
  const measured = seasonRequest({}, { raceGoal: { ...raceGoal, currentSeconds: 1500, currentMeasuredAt: localTime("2026-12-20", 10) } });
  assert.deepEqual(expected({ raceSeconds: race }, measured).raceSeconds, race);
  assert.equal(expected({ raceSeconds: { low: 900, high: 1000, note: "" } }, measured).raceSeconds.low, null, "from 25:00 to 15:00 in half a year");
  assert.deepEqual(expected({ pullUps: { low: 9, high: 6, note: "" } }).pullUps, { low: null, high: null, note: "Your next test will tell." });
  assert.equal(expected({ pushUps: { low: 34, high: null, note: "" } }).pushUps.low, null, "half a range is none");
  assert.deepEqual(expected({ pullUps: { low: 5, high: 8, note: "From 5 now." } }).pullUps, { low: 5, high: 8, note: "From 5 now." });
});

test("a rewrite leaves the weeks alone that no reason touched, and keeps the weeks that are over", () => {
  const first = write(diaryRequest("2026-12-28", BEFORE), seasonAnswer());
  const later = diaryRequest("2027-01-18", { ...BEFORE, "2026-12-28": 17, "2027-01-04": 19, "2027-01-11": 15, "2027-01-18": 18 }, {}, {}, ["2027-01-16"]);
  const other = STEADY.slice(1).map(([km, longest, pull, push, plank]): Tops => [km + 2, longest + 1, pull + 4, push + 20, plank + 20]);

  const runningOnly = write(later, seasonAnswer(other), first, reason(["running"]));
  assert.deepEqual(runningOnly.weeks.slice(0, 3).map((week) => week.monday), ["2026-12-28", "2027-01-04", "2027-01-11"], "three weeks are over");
  assert.deepEqual(runningOnly.weeks.slice(0, 3), first.weeks.slice(0, 3));
  assert.equal(runningOnly.weeks.length, 29);
  const same = (key: "km" | "pullUps" | "pushUps" | "plankSeconds") => runningOnly.weeks.slice(3, 26).every((week, index) => JSON.stringify(week[key]) === JSON.stringify(first.weeks[index + 3][key]));
  assert.deepEqual([same("km"), same("pullUps"), same("pushUps"), same("plankSeconds")], [false, true, true, true]);
  assert.deepEqual([runningOnly.blocks[0].amounts!.weekKm, runningOnly.blocks[0].amounts!.pullUps], [22, 28], "4 km above the 18 km of the last normal weeks");

  const pullUpsOnly = write(later, seasonAnswer(other), first, reason(["pullUps"]));
  assert.deepEqual(pullUpsOnly.weeks.slice(3, 26).map((week) => [week.km, week.longestRunKm, week.pushUps]), first.weeks.slice(3, 26).map((week) => [week.km, week.longestRunKm, week.pushUps]));
  assert.notDeepEqual(pullUpsOnly.weeks[5].pullUps, first.weeks[5].pullUps);

  const longer = write(later, seasonAnswer(other), first, reason([], "horizon"));
  assert.deepEqual(longer.weeks.slice(3, 26).map(({ monday, km, pullUps }) => [monday, km, pullUps]), first.weeks.slice(3).map(({ monday, km, pullUps }) => [monday, km, pullUps]));
  assert.ok(longer.weeks.slice(26).every((week) => week.km !== null), "and three new weeks at the end");
});

test("a rewrite of the strength keeps the runs, the hard runs and what held the distance back", () => {
  const first = { ...write(diaryRequest("2026-12-28", BEFORE), seasonAnswer()), heldBackBy: "Your calf hurts." };
  const later = diaryRequest("2027-01-18", { ...BEFORE, "2026-12-28": 17, "2027-01-04": 19, "2027-01-11": 15, "2027-01-18": 18 }, {}, {}, ["2027-01-16"]);
  const other = (block: SeasonAnswer["blocks"][number]) => { block.running.runsPerWeek = 2; block.running.hardRuns = everyWeek({ ...THREE_600, repeats: 2 }); };
  const answer = seasonAnswer(STEADY.slice(1));
  answer.blocks.forEach(other);
  const running = (outline: SeasonOutline) => outline.weeks.slice(3, 26).map((week) => [week.runs, week.hardRuns]);

  const pullUpsOnly = write(later, answer, first, reason(["pullUps"]));
  assert.deepEqual(running(pullUpsOnly), running(first));
  assert.equal(pullUpsOnly.heldBackBy, "Your calf hurts.");
  const all = write(later, answer, first, reason(ALL));
  assert.deepEqual(all.weeks[3].hardRuns, [{ ...THREE_600, repeats: 2 }]);
  assert.equal(all.heldBackBy, undefined);
  // The weeks that stay are not asked for again.
  const nothingAsked = answerOf(answer, (block) => { block.running.hardRuns = []; });
  assert.deepEqual(problems(nothingAsked, { request: later, previous: first, reasons: reason(["pullUps"]) }).weak, []);
});

function answerOf(answer: SeasonAnswer, change: (block: SeasonAnswer["blocks"][number]) => void): SeasonAnswer {
  const copy = structuredClone(answer);
  copy.blocks.forEach(change);
  return copy;
}
