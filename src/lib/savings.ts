/**
 * The savings goal: the weight to lose, as calories to save up. A day's
 * saving is what the watch says was burned less what was eaten — not less
 * than the daily target, which isn't what the body goes by.
 *
 * What's logged is the least that was eaten. So a day only pays in once it's
 * closed ("I logged everything"), while one over what was burned is taken out
 * either way: forgetting to log never earns anything.
 *
 * The scale is the check on it all.
 */
import {
  getSetting,
  isDayIncomplete,
  listHealthMetricsForRange,
  listIncompleteDays,
  listWorkoutsForRange,
  setDayIncomplete,
  setSetting,
  todayStr,
} from "./db";
import { DAY_MS, loadIntake } from "./body";
import { startOf } from "./calorieWeek";
import type { GoalStore } from "./body";
import { shiftDay } from "./daystamp";
import { garminDetailsForWorkouts } from "./garminDb";
import type { GarminWorkoutDetail } from "./garminDb";
import { parseSavingsPlan } from "./schemas";
import type { SavingsPlan } from "./schemas";
import { goalStoreAt } from "./storeModels";
import { SETTING_KEYS } from "./types";

/** Calories in a kilo of body fat, near enough. */
export const KCAL_PER_KG = 7700;
/** The most one day can pay in, so skipping food isn't the way to save. */
export const MAX_DAY_SAVING = 1000;
export const STRENGTH_WEEKLY_SESSIONS = 2;
export const STEPS_DAILY = 8000;
/** Days the weight is averaged over: water moves it by a kilo or more. */
const WEIGHT_WINDOW_DAYS = 7;
/** Days shown, and counted from at the least, in the strength and steps stores. */
export const STORE_DAYS_SHOWN = 28;

export interface SavingsDay {
  day: string;
  eaten: number;
  /** Everything burned that day, by the watch; null = no total for it. */
  burned: number | null;
  closed: boolean;
  /** What closing it is worth, kcal; negative = more eaten than burned. */
  bank: number;
  /** What the day did to the savings, kcal; negative = taken out. */
  saved: number;
}

export interface DayFigures {
  day: string;
  eaten: number;
  burned: number | null;
  closed: boolean;
  /** Still going: its burn grows until midnight. */
  isToday: boolean;
}

// Spec: SAV-2
// Spec: SAV-3
// Spec: SAV-4
export function settle(d: DayFigures): SavingsDay {
  const bank = d.burned == null ? 0 : Math.min(MAX_DAY_SAVING, d.burned - d.eaten);
  // Today can still burn off what it's over, so it never takes any out.
  const saved = d.isToday ? (d.closed ? Math.max(0, bank) : 0) : d.closed ? bank : Math.min(0, bank);
  return {
    day: d.day,
    eaten: d.eaten,
    burned: d.burned,
    closed: d.closed,
    bank,
    saved,
  };
}

const mean = (v: number[]): number | null => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

// Spec: SAV-5
/**
 * Kilos lost since `startDay` by the scale, on each of `days`: averages of a
 * week, null where there's no weight to go by. A start with none before it
 * uses the first week's.
 */
export function scaleLost(weights: Map<string, number>, startDay: string, days: string[]): (number | null)[] {
  const around = (last: string) =>
    mean(
      Array.from({ length: WEIGHT_WINDOW_DAYS }, (_, i) => weights.get(shiftDay(last, -i))).filter(
        (v): v is number => v !== undefined,
      ),
    );
  const start = around(startDay) ?? around(shiftDay(startDay, WEIGHT_WINDOW_DAYS - 1));
  // Until a week has passed, "now" would be averaged from the start's own days.
  const from = shiftDay(startDay, WEIGHT_WINDOW_DAYS);
  return days.map((d) => {
    const w = d < from ? null : around(d);
    return start == null || w == null ? null : start - w;
  });
}

const STRENGTH_TITLE = /strength|styrke|weight ?lifting|weights|deadlift|squat|bench press|crossfit/i;

export function isStrength(w: { title: string; icon: string | null }, garminType: string | null): boolean {
  return garminType === "strength_training" || w.icon === "strength" || STRENGTH_TITLE.test(w.title);
}

export interface FilledStore extends GoalStore {
  series: number[];
}

// Spec: SAV-7
function weekStore(doses: { at: number; amount: number }[], goal: number, now: number, since: number): FilledStore {
  const rate = { goal, periodMs: 7 * DAY_MS };
  const moments = Array.from({ length: STORE_DAYS_SHOWN + 1 }, (_, i) => now - (STORE_DAYS_SHOWN - i) * DAY_MS);
  const series = goalStoreAt(doses, rate, moments, since);
  return { goal, now: series[series.length - 1] ?? goal, series };
}

// Spec: SAV-10
export function closedInARow(days: { closed: boolean }[], todayClosed: boolean): number {
  let n = 0;
  for (let i = days.length - 1; days[i]?.closed; i--) n++;
  return n + (todayClosed ? 1 : 0);
}

export interface Savings {
  plan: SavingsPlan;
  goalKcal: number;
  /** Paid in so far, kcal. */
  saved: number;
  /** Finished days since the start, oldest first. */
  days: SavingsDay[];
  today: SavingsDay;
  /** Kilos so far, a point a day from the start: by the savings, and by the scale. */
  savedKg: number[];
  scaleKg: (number | null)[];
  /** Days closed in a row, up to yesterday, or today once it's closed. */
  streak: number;
}

export interface MovementStores {
  strength: FilledStore;
  steps: FilledStore;
}

export async function loadMovement(now: number): Promise<MovementStores> {
  const today = todayStr(new Date(now));
  // Twice what's shown, so the first day shown isn't just the baseline.
  const first = shiftDay(today, -2 * STORE_DAYS_SHOWN);
  const [workouts, metrics] = await Promise.all([
    listWorkoutsForRange(first, today),
    listHealthMetricsForRange(first, today),
  ]);
  const garmin = await garminDetailsForWorkouts(workouts.map((w) => w.id)).catch(
    () => new Map<string, GarminWorkoutDetail>(),
  );
  const sessions = workouts
    .filter((w) => isStrength(w, garmin.get(w.id)?.typeKey ?? null))
    .map((w) => ({ at: Date.parse(w.performed_at), amount: 1 }))
    .filter((d) => d.at <= now);
  const steps = metrics
    .filter((m) => m.steps != null && m.steps > 0)
    // Only the day's total is known: it's all in by the end of the day.
    .map((m) => ({ at: Math.min(now, startOf(m.day) + DAY_MS - 1), amount: m.steps ?? 0 }));
  const since = startOf(first);
  return {
    strength: weekStore(sessions, STRENGTH_WEEKLY_SESSIONS, now, since),
    steps: weekStore(steps, 7 * STEPS_DAILY, now, since),
  };
}

export async function getSavingsPlan(): Promise<SavingsPlan | null> {
  return parseSavingsPlan(await getSetting(SETTING_KEYS.savingsPlan));
}

const savePlan = (plan: SavingsPlan) => setSetting(SETTING_KEYS.savingsPlan, JSON.stringify(plan));

// Spec: SAV-1
export async function setSavingsGoal(kg: number, startDay: string): Promise<void> {
  const old = await getSavingsPlan();
  await savePlan({ kg, startDay, closed: old?.closed ?? [] });
}

// Spec: SAV-3
/** Closing says everything was logged, so it takes off the Diary's "Incomplete tracking" mark. */
export async function setDayClosed(day: string, closed: boolean): Promise<void> {
  const plan = await getSavingsPlan();
  if (!plan) return;
  if (closed && (await isDayIncomplete(day))) await setDayIncomplete(day, false);
  const rest = plan.closed.filter((d) => d.day !== day);
  await savePlan({ ...plan, closed: closed ? [...rest, { day, at: new Date().toISOString() }] : rest });
}

/** A closed day, for its line in the Diary: when it was closed and what it put in; null when it's open. */
export async function dayClosing(day: string): Promise<{ at: string; saved: number } | null> {
  const mark = (await getSavingsPlan())?.closed.find((d) => d.day === day);
  if (!mark) return null;
  const savings = await loadSavings(Date.now());
  const d = savings && [...savings.days, savings.today].find((x) => x.day === day);
  return d?.closed ? { at: mark.at, saved: d.saved } : null;
}

/**
 * What the savings were when this device last showed them, so the page can
 * show what came in since; then remembers `saved` as seen. 0 the first time.
 */
export async function takeSeen(saved: number): Promise<number> {
  const seen = Number((await getSetting(SETTING_KEYS.savingsSeen)) ?? 0);
  await setSetting(SETTING_KEYS.savingsSeen, String(saved));
  return Number.isFinite(seen) ? seen : 0;
}

/** Null until a goal is set. */
export async function loadSavings(now: number): Promise<Savings | null> {
  const plan = await getSavingsPlan();
  if (!plan) return null;
  const today = todayStr(new Date(now));
  const [intake, metrics, incomplete] = await Promise.all([
    loadIntake(plan.startDay, today),
    // Back to before the start, for the weight it started from.
    listHealthMetricsForRange(shiftDay(plan.startDay, -WEIGHT_WINDOW_DAYS), today),
    listIncompleteDays(plan.startDay, today),
  ]);
  const eaten = new Map<string, number>();
  for (const e of intake.calories) eaten.set(e.day, (eaten.get(e.day) ?? 0) + e.kcal);
  const burned = new Map(metrics.map((m) => [m.day, m.calories_total]));
  const weights = new Map(metrics.flatMap((m) => (m.weight_kg != null ? [[m.day, m.weight_kg] as const] : [])));
  const marked = new Set(plan.closed.map((d) => d.day));
  const isClosed = (d: string) => marked.has(d) && !incomplete.has(d);

  const settled = (d: string) =>
    settle({ day: d, eaten: eaten.get(d) ?? 0, burned: burned.get(d) ?? null, closed: isClosed(d), isToday: d === today });

  const days: SavingsDay[] = [];
  for (let d = plan.startDay; d < today; d = shiftDay(d, 1)) {
    days.push(settled(d));
  }
  const todays = settled(today);
  let sum = 0;
  const savedKg = [0, ...days.map((d) => (sum += d.saved) / KCAL_PER_KG)];
  sum += todays.saved;
  savedKg[savedKg.length - 1] = sum / KCAL_PER_KG;
  return {
    plan,
    goalKcal: plan.kg * KCAL_PER_KG,
    saved: sum,
    days,
    today: todays,
    savedKg,
    scaleKg: scaleLost(weights, plan.startDay, [...days.map((d) => d.day), today]),
    streak: closedInARow(days, isClosed(today)),
  };
}
