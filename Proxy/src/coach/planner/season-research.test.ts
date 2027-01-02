import assert from "node:assert/strict";
import test from "node:test";
import { goalsLookedUp, readFindings, RESEARCH_LIMITS, researchQuestion, researchText } from "./season-research";
import { seasonContext, seasonRequest } from "./season-outline.fixtures";

const SOURCE = "https://example.org/runners";

/** An answer of the search as the API sends it: text with the places of its links, counted in characters. */
function response(...lines: Array<[before: string, link: string | null, after?: string, url?: string, title?: string]>) {
  let text = "";
  const annotations: Array<Record<string, unknown>> = [];
  for (const [before, link, after = "", url = `${SOURCE}?utm_source=openai`, title = "Runners in numbers"] of lines) {
    text += before;
    if (link !== null) {
      const start = [...text].length;
      annotations.push({ type: "url_citation", start_index: start, end_index: start + [...link].length, url, title });
      text += link;
    }
    text += `${after}\n`;
  }
  return { output: [{ type: "web_search_call", status: "completed" }, { type: "message", content: [{ type: "output_text", text, annotations }] }] };
}

test("every finding keeps the page it comes from, and its link leaves the text", () => {
  const findings = readFindings(response(
    ["Here is what I found.", null],
    ["- Runners near 17:30 usually run 45 to 70 km a week ", "([example.org](https://example.org/runners))", "."],
    ["* **Two** hard runs a week are common from five runs up. ", "[1]", "", "http://plans.example/5k"]
  ));
  assert.deepEqual(findings, [
    { id: 1, text: "Runners near 17:30 usually run 45 to 70 km a week.", sources: [{ title: "Runners in numbers", url: SOURCE }] },
    { id: 2, text: "Two hard runs a week are common from five runs up.", sources: [{ title: "Runners in numbers", url: "http://plans.example/5k" }] }
  ]);
});

test("an emoji moves no link to another line", () => {
  const runners = "\u{1F3C3}".repeat(3);
  const findings = readFindings(response([`${runners} What I found`, null], ["- x", null], ["", "[1]", " One hard run a week"], ["- y", null]));
  assert.deepEqual(findings.map((finding) => finding.text), ["One hard run a week"]);
});

test("a line without a page is no finding, and neither is a page that is no web page", () => {
  assert.deepEqual(readFindings(response(["- Everybody knows this.", null])), []);
  assert.deepEqual(readFindings(response(["- Look here ", "[1]", "", "javascript:alert(1)"])), []);
  assert.deepEqual(readFindings({ output: [] }), []);
  assert.deepEqual(readFindings(null), []);
});

test("only a sentence is a finding, and the same one counts once", () => {
  const same: [string, string] = ["- Runners at this goal run 45 km a week ", "[1]"];
  assert.deepEqual(readFindings(response(same, same, ["- Runners at this goal run 45 km a week. ", "[2]"])).map(({ id, text }) => [id, text]), [[1, "Runners at this goal run 45 km a week"]]);
  assert.deepEqual(readFindings(response(["", "[1]", "."], ["- ", "([example.org](https://example.org/runners))", ""], ["- See also ", "[2]"])), [], "a link alone says nothing");
});

test("one line can lean on more pages, and the same page counts once", () => {
  const two = response(["- Distance grows by a fifth a month at most ", "[1]"]);
  const message = two.output[1] as { content: Array<{ text: string; annotations: Array<Record<string, unknown>> }> };
  const [first] = message.content[0].annotations;
  message.content[0].annotations.push({ ...first, title: "The same page again" }, { ...first, url: "https://other.example/", title: "" });
  assert.deepEqual(readFindings(two)[0].sources, [{ title: "Runners in numbers", url: SOURCE }, { title: "other.example", url: "https://other.example/" }]);
});

test("a long answer is cut to what the season coach needs", () => {
  const many = Array.from({ length: 30 }, (_, index): [string, string] => [`- Finding ${index} ${"word ".repeat(150)}`, "[1]"]);
  const findings = readFindings(response(...many));
  assert.equal(findings.length, RESEARCH_LIMITS.findings);
  assert.ok(findings.every((finding) => finding.text.length <= RESEARCH_LIMITS.findingChars));
});

test("the question holds goals and training in numbers, and nothing that says who it is about", () => {
  const request = seasonRequest({ profileNotes: "Sore elbow since the race in Utrecht." });
  request.running!.raceGoal.name = "Utrecht 5K";
  const question = researchQuestion(request, seasonContext(request))!;
  assert.deepEqual(question.goals, { race: "5 km in 17:30", pullUps: 50, pushUps: 100, plankSeconds: 300 });
  assert.deepEqual(question.now, {
    race: "28:45 over 5 km, an estimate", kmAWeek: 17, runsAWeek: 3, longestRunKm: 7.6, easyPacePerKm: "6:30",
    pullUps: 5, pushUps: 30, plankSeconds: 60
  });
  assert.deepEqual(question.freeDays, { running: 3, strength: 3 });
  assert.equal((question.kmAWeekOldestFirst as number[]).length, 9, "ten weeks, without the one that is under way");
  assert.doesNotMatch(JSON.stringify(question), /Utrecht|elbow|synthetic|2028|2026|Amsterdam/);
});

test("the same goals are looked up once, another goal again", () => {
  const about = (change: Parameters<typeof seasonRequest>[0] = {}, race = {}) => {
    const request = seasonRequest(change);
    Object.assign(request.running!.raceGoal, race);
    return goalsLookedUp(request);
  };
  assert.equal(about(), about({ profileNotes: "x", weekStart: "2027-02-01T23:00:00.000Z" }));
  assert.equal(about(), about({}, { currentSeconds: 1500, name: "Another name" }), "a faster time does not buy a new search");
  assert.notEqual(about(), about({}, { goalSeconds: 1200 }));
  assert.notEqual(about(), about({ goals: { pullUps: 20, pushUps: 100, plankSeconds: 300 } }));
  assert.equal(goalsLookedUp({ ...seasonRequest(), running: undefined }), null);
});

test("the season coach reads the findings with the sites they come from", () => {
  const research = { about: "x", foundOn: "2027-01-02", findings: [{ id: 1, text: "Short.", sources: [{ title: "T", url: "https://www.example.org/a" }, { title: "U", url: "https://example.org/b" }] }] };
  assert.deepEqual(researchText(research), { foundOn: "2027-01-02", findings: [{ id: 1, text: "Short.", from: ["example.org"] }] });
});
