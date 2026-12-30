/**
 * One decimal, for km and other planner numbers. The epsilon keeps a value
 * that floating point stores just below a half (45 * 1.15 = 51.749999...) on
 * the side it means (51.8).
 */
export function round1(value: number): number {
  return Math.round(value * 10 + 1e-9) / 10;
}

/** "1 day", "4 days": a count with its noun in plain words (never "day(s)"). */
export function plural(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

/** "4", "1, 2 or 3": day offsets in a sentence. */
export function orList(values: number[]): string {
  return values.length <= 1 ? values.join("") : `${values.slice(0, -1).join(", ")} or ${values[values.length - 1]}`;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}
