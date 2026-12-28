/**
 * Calories as a running balance over the last tracked days: what was eaten
 * pushes it up, exercise pulls it down, and each day takes the daily target
 * off, evenly by the hour, as the rate they burn it. At 0 the days average the target; under it is where to be. So a
 * light Monday and a long run make room for the weekend.
 */
import { DAY_MS } from "./bodyModel";
import { shiftDay } from "./daystamp";

// Spec: BODY-22
export const CALORIE_WINDOW_DAYS = 7;
// Spec: BODY-23
/** Tracked days further back than this are too old to count. */
export const CALORIE_LOOKBACK_DAYS = 14;
// Spec: BODY-24
const USUAL = { windowDays: 28, minDays: 5 };

/** Something eaten or burned, on the local day it belongs to. */
export interface CalorieEvent {
  day: string;
  at: number;
  kcal: number;
  /** The diary entry it is, for showing it; none for old supplement logs. */
  entry?: { title: string; glyph: string; path: string };
}

export interface CalorieInput {
  eaten: CalorieEvent[];
  burned: CalorieEvent[];
  /** Whether a past day's diary can be trusted to hold what was eaten. */
  tracked: (day: string) => boolean;
  target: number;
}

export interface CalorieDay {
  day: string;
  eaten: number;
  burned: number;
  /** Eaten − burned − target; for today, by tonight. */
  result: number;
  /** The balance when it ended; for today, by tonight. */
  balance: number;
}

export interface CalorieWeek {
  target: number;
  /** Oldest first, today last. */
  days: CalorieDay[];
  /** Today's entries in order, each with what it moved the day by: food up, exercise down. */
  items: CalorieEvent[];
  /** The balance when today began. */
  before: number;
  /** Today from midnight to now: falling by the hour, a corner at each entry. */
  todayCurve: { t: number; kcal: number }[];
  /** The balance now. */
  now: number;
  /** What the target comes to per hour. */
  burnPerHour: number;
  /** What's still to be eaten today, if it goes as usual. */
  restOfDay: number;
  /** Whether that is this person's own habit, or the target for want of one. */
  restFrom: "usual" | "target";
  /** The balance at midnight if it does. */
  tonight: number;
}

/** Local midnight at the start of a day. */
export function startOf(day: string): number {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** How far into its day something is, 0..1. */
function shareOf(day: string, at: number): number {
  return Math.min(1, Math.max(0, (at - startOf(day)) / DAY_MS));
}

const sum = (events: CalorieEvent[]) => events.reduce((total, e) => total + e.kcal, 0);

// Spec: BODY-24
/** What is usually eaten after this time of day: the median of recent tracked days. */
function usualRest(input: CalorieInput, today: string, share: number): number | null {
  const rests: number[] = [];
  for (let i = 1; i <= USUAL.windowDays; i++) {
    const day = shiftDay(today, -i);
    if (input.tracked(day)) rests.push(sum(input.eaten.filter((e) => e.day === day && shareOf(day, e.at) > share)));
  }
  if (rests.length < USUAL.minDays) return null;
  rests.sort((a, b) => a - b);
  const mid = rests.length / 2;
  return ((rests[Math.floor(mid)] ?? 0) + (rests[Math.ceil(mid) - 1] ?? 0)) / 2;
}

// Spec: BODY-22
// Spec: BODY-23
export function calorieWeek(input: CalorieInput, today: string, now: number): CalorieWeek {
  const { target } = input;
  const past: string[] = [];
  for (let i = 1; i <= CALORIE_LOOKBACK_DAYS && past.length < CALORIE_WINDOW_DAYS - 1; i++) {
    const day = shiftDay(today, -i);
    if (input.tracked(day)) past.unshift(day);
  }
  const on = (day: string) => (e: CalorieEvent) => e.day === day && e.at <= now;
  const eaten = sum(input.eaten.filter(on(today)));
  const usual = usualRest(input, today, shareOf(today, now));
  const restOfDay = usual ?? Math.max(0, target - eaten);
  const days: CalorieDay[] = [];
  let balance = 0;
  let before = 0;
  for (const day of [...past, today]) {
    before = balance;
    const ate = sum(input.eaten.filter(on(day)));
    const burned = sum(input.burned.filter(on(day)));
    const result = ate + (day === today ? restOfDay : 0) - burned - target;
    balance += result;
    days.push({ day, eaten: ate, burned, result, balance });
  }
  const items = [
    ...input.eaten.filter(on(today)),
    ...input.burned.filter(on(today)).map((e) => ({ ...e, kcal: -e.kcal })),
  ].sort((a, b) => a.at - b.at);
  const start = startOf(today);
  const todayCurve = [{ t: start, kcal: before }];
  let moved = before;
  const at = (t: number) => moved - target * shareOf(today, t);
  for (const e of items) {
    const t = Math.max(start, e.at);
    todayCurve.push({ t, kcal: at(t) });
    moved += e.kcal;
    todayCurve.push({ t, kcal: at(t) });
  }
  todayCurve.push({ t: now, kcal: at(now) });
  return { target, days, items, before, todayCurve, now: at(now), burnPerHour: target / 24, restOfDay, restFrom: usual == null ? "target" : "usual", tonight: balance };
}
