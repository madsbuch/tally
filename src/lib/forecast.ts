/**
 * Where a store goes with nothing more taken in: the course its own spending
 * takes it on, and when that crosses a line. No guess at what will be eaten,
 * taken or done; a forecast that depends on that is the caller's to state as
 * a condition.
 */

// Spec: BODY-30
/** Days a day-by-day forecast is worked out for: far enough to name the slow crossings. */
export const FORECAST_DAYS = 365;

/** How far ahead a day-by-day chart draws, for one that shows `back` days back. */
export const shownAhead = (back: number): number => Math.round(back / 2);

/** Spent `perDay` a day, steadily, down to `floor`: the day after this one first. */
export function steadyAhead(level: number, perDay: number, floor = 0, days = FORECAST_DAYS): number[] {
  return Array.from({ length: days }, (_, i) => Math.max(floor, level - perDay * (i + 1)));
}

/** Halving every `halfLifeDays` toward `toward`: the day after this one first. */
export function halvingAhead(level: number, halfLifeDays: number, toward = 0, days = FORECAST_DAYS): number[] {
  const keep = Math.pow(0.5, 1 / halfLifeDays);
  let v = level;
  return Array.from({ length: days }, () => (v = toward + (v - toward) * keep));
}

/**
 * The first day of `ahead` under `line`, as days from now (1 = tomorrow);
 * null when it never gets there, or is already under it today (`now`).
 */
export function daysUntilUnder(now: number, ahead: number[], line: number): number | null {
  if (now < line) return null;
  const i = ahead.findIndex((v) => v < line);
  return i < 0 ? null : i + 1;
}

/** When a steady drain of `perMs` takes `level` down to `line`, from `atMs`; null when it's already there. */
export function steadyUnderAt(level: number, perMs: number, line: number, atMs: number): number | null {
  if (level <= line || perMs <= 0) return null;
  return atMs + (level - line) / perMs;
}
