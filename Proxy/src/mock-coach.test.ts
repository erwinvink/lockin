import assert from "node:assert/strict";
import test from "node:test";
import { seasonProblems, writeSeason } from "./coach/planner/season-answer";
import { diaryRequest, localTime, seasonContext, seasonRequest } from "./coach/planner/season-outline.fixtures";
import { SEASON_TOPICS } from "./coach/planner/season-outline";
import type { CoachRequest } from "./coach/planner/types";
import { mockSeason } from "./mock-coach";

const race = (raceDate: string, distanceKm: number) => ({ raceGoal: { name: "Race", raceDate: localTime(raceDate), distanceKm, elevationGainM: 500 } });
const athletes: Record<string, CoachRequest> = {
  "a far 5K": seasonRequest(),
  "a race in spring": seasonRequest({}, race("2027-04-10", 50)),
  "no bar and little running": seasonRequest({ equipment: [] }, { recentRuns: [] }),
  "a month in": diaryRequest("2027-02-01", { "2027-01-04": 17, "2027-01-11": 13, "2027-01-18": 18, "2027-01-25": 19, "2027-02-01": 19 })
};

test("the sample season passes the same checks as a real one, for different athletes", () => {
  for (const [name, request] of Object.entries(athletes)) {
    const context = seasonContext(request);
    const answer = mockSeason(request, context);
    const input = { request, context, previous: null, reasons: [{ kind: "first" as const, text: "", opens: SEASON_TOPICS }] };
    assert.deepEqual(seasonProblems(answer, input), { wrong: [], weak: [] }, name);

    const { outline, notes } = writeSeason({ ...input, answer });
    // After a race the weekly limits decide how fast the distance comes back, so a block there may hold less than asked.
    if (name !== "a race in spring") assert.deepEqual(notes, [], name);
    assert.equal(outline.weeks.length, 26, name);
    assert.match(outline.summary, /Offline preview/);
  }
});
