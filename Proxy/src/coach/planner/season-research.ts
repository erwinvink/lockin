import { easyRunReference } from "./running-guardrails";
import { seasonHistory, seasonStart, strengthSessionsPerWeek } from "./season-start";
import { clock, timeGoalOf } from "./speed-goal";
import type { DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest } from "./types";

/**
 * What the season coach finds out before it plans: what athletes with these
 * goals do, looked up on the web in a call of its own. That call gets goals and
 * training in numbers, never who it is about. What comes back is a short list
 * of findings, each with the pages it was read on; a claim without a page is
 * left out. The search itself runs beside the plans (season-research-job.ts).
 */
export type SeasonSource = { title: string; url: string };
export type SeasonFinding = { id: number; text: string; sources: SeasonSource[] };
export type SeasonResearch = {
  /** The goals it was looked up for (goalsLookedUp). */
  about: string;
  foundOn: DayKey;
  findings: SeasonFinding[];
};

export const RESEARCH_LIMITS = { findings: 12, findingChars: 400, /** Less is a link with a word beside it. */ leastWords: 4, sourcesPerFinding: 3, titleChars: 120 } as const;

/** The goals in one line: other goals are another search, a faster time is not. Null without a running goal. */
export function goalsLookedUp(request: CoachRequest): string | null {
  const race = request.running?.raceGoal;
  if (!race) return null;
  const { pullUps, pushUps, plankSeconds } = request.goals;
  return JSON.stringify({ km: race.distanceKm, climbM: race.elevationGainM, goal: race.goalSeconds ?? null, pullUps, pushUps, plankSeconds });
}

/** What the search is asked: no name, note, race name, date or place. */
export function researchQuestion(request: CoachRequest, context: CoachContext): Record<string, unknown> | null {
  const running = request.running;
  if (!running) return null;
  const { distanceKm, elevationGainM } = running.raceGoal;
  const history = seasonHistory(request, context);
  const start = seasonStart(request, context, history);
  const time = timeGoalOf(running.raceGoal, request.weekStart);
  const easyPace = easyRunReference(running.recentRuns, Date.parse(request.weekStart))?.paceSecPerKm?.median;
  return {
    goals: {
      race: `${distanceKm} km${elevationGainM > 0 ? ` with ${elevationGainM} m of climbing` : ""}${time ? ` in ${time.goalTime}` : ""}`,
      pullUps: request.goals.pullUps, pushUps: request.goals.pushUps, plankSeconds: request.goals.plankSeconds
    },
    now: {
      ...(time?.currentTime ? { race: `${time.currentTime} over ${distanceKm} km, ${time.currentIsMeasured ? "measured" : "an estimate"}` } : {}),
      kmAWeek: Math.round(start.running.weeklyKm), runsAWeek: start.running.runsPerWeek, longestRunKm: start.running.longestRunKm,
      ...(easyPace ? { easyPacePerKm: clock(easyPace) } : {}),
      pullUps: start.pullUps.best, pushUps: start.pushUps.best, plankSeconds: start.plankSeconds.best
    },
    freeDays: { running: running.runningDays?.length || 7, strength: strengthSessionsPerWeek(request) },
    /** Without the week that is under way. */
    kmAWeekOldestFirst: history.filter((week) => !week.soFar).map((week) => week.km)
  };
}

/** The findings in an answer of the search: every sentence that names a page, once. */
export function readFindings(response: unknown): SeasonFinding[] {
  const findings: SeasonFinding[] = [];
  const known = new Set<string>();
  for (const { text, annotations } of answerTexts(response)) {
    // The places of the links count characters, and an emoji is one of them.
    let from = 0;
    for (const line of text.split("\n")) {
      const until = from + [...line].length;
      const sources = sourcesOf(annotations.filter((entry) => typeof entry.start_index === "number" && entry.start_index >= from && entry.start_index <= until));
      const text = withoutLinks(line);
      const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
      if (sources.length > 0 && words.length >= RESEARCH_LIMITS.leastWords && !known.has(words.join(" "))) {
        known.add(words.join(" "));
        findings.push({ id: findings.length + 1, text, sources });
      }
      from = until + 1;
    }
  }
  return findings.slice(0, RESEARCH_LIMITS.findings);
}

/** How the season coach reads them: the sites tell it what kind of source it is. */
export function researchText({ foundOn, findings }: SeasonResearch): Record<string, unknown> {
  const site = ({ url }: SeasonSource) => new URL(url).hostname.replace(/^www\./, "");
  return { foundOn, findings: findings.map(({ id, text, sources }) => ({ id, text, from: [...new Set(sources.map(site))] })) };
}

type Annotation = { start_index?: unknown; url?: unknown; title?: unknown; type?: unknown };

function answerTexts(response: unknown): Array<{ text: string; annotations: Annotation[] }> {
  const list = (value: unknown, key: string): unknown[] => {
    const found = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : null;
    return Array.isArray(found) ? found : [];
  };
  return list(response, "output").flatMap((item) => list(item, "content")).flatMap((part) => {
    const text = typeof part === "object" && part !== null ? (part as Record<string, unknown>).text : null;
    return typeof text === "string" ? [{ text, annotations: list(part, "annotations") as Annotation[] }] : [];
  });
}

function sourcesOf(annotations: Annotation[]): SeasonSource[] {
  const sources = new Map<string, SeasonSource>();
  for (const { type, url, title } of annotations) {
    if (type !== "url_citation" || typeof url !== "string" || !URL.canParse(url)) continue;
    const page = new URL(url);
    if (page.protocol !== "https:" && page.protocol !== "http:") continue;
    page.searchParams.delete("utm_source");
    const name = typeof title === "string" ? title.trim().slice(0, RESEARCH_LIMITS.titleChars) : "";
    if (!sources.has(page.href)) sources.set(page.href, { title: name || page.hostname, url: page.href });
  }
  return [...sources.values()].slice(0, RESEARCH_LIMITS.sourcesPerFinding);
}

/** The line as a sentence: the links, the bullet and the bold marks go, the words of a link inside the sentence stay. */
function withoutLinks(line: string): string {
  const words = line
    .replace(/\uE200[^\uE201]*\uE201|【[^】]*】|\[\d+\]/g, "")
    .replace(/\((?:\s*\[[^\]]*\]\([^)]*\)[\s,;]*)+\)/g, "")
    .replace(/(?:\s*\[[^\]]*\]\([^)]*\)[\s,;]*)+(?=[.\s]*$)/, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
  if (words.length <= RESEARCH_LIMITS.findingChars) return words;
  const cut = words.slice(0, RESEARCH_LIMITS.findingChars - 1);
  return `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}
