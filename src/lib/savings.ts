/**
 * The savings goal: the weight to lose, as calories to save up. Two things pay
 * in, apart from each other: closing out a day, which pays the metabolic rate
 * less what was eaten, and claiming a workout, which pays what it burned.
 * Neither goes by the daily target, nor counts the other's part.
 *
 * What's logged is the least that was eaten. So a day only pays in once it's
 * closed ("I logged everything"), while one eaten over the metabolic rate is
 * taken out either way: forgetting to log never earns anything.
 *
 * The scale has the last word. Ahead of the savings, the difference can be
 * claimed; too far behind them, the pig digs it up again.
 */
import {
  getLatestWeightKg,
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
import { garminDetailsForWorkouts, listGarminDaysForRange } from "./garminDb";
import type { GarminWorkoutDetail } from "./garminDb";
import { parseSavingsPlan } from "./schemas";
import type { SavingsPlan } from "./schemas";
import { goalStoreAt } from "./storeModels";
import { SETTING_KEYS } from "./types";
import type { Workout } from "./types";

/** Calories in a kilo of body fat, near enough. */
export const KCAL_PER_KG = 7700;
/** The most closing out can pay, so skipping food isn't the way to save. */
export const MAX_DAY_SAVING = 1000;
export const STRENGTH_WEEKLY_SESSIONS = 2;
export const STEPS_DAILY = 8000;
/** Days the weight is averaged over: water moves it by a kilo or more. */
const WEIGHT_WINDOW_DAYS = 7;
/** Days shown, and counted from at the least, in the strength and steps stores. */
export const STORE_DAYS_SHOWN = 28;

/** For a metabolic rate without Garmin's: calories a day for each kilo of body weight. */
export const RATE_PER_KG = 22;
/** Finished days Garmin's rate is taken from; the middle one, as a day synced halfway reads low. */
const RATE_DAYS = 28;

export interface SavingsDay {
  day: string;
  eaten: number;
  /** Metabolic rate, kcal a day: the one it was closed at, else today's; null = not known. */
  rate: number | null;
  closed: boolean;
  /** What closing it out pays, kcal; negative = eaten over the metabolic rate. */
  bank: number;
  /** Claimed from its workouts, kcal. */
  claimed: number;
  /** What the day did to the savings, kcal; negative = taken out. */
  saved: number;
}

export interface DayFigures {
  day: string;
  eaten: number;
  rate: number | null;
  claimed: number;
  closed: boolean;
  isToday: boolean;
}

// Spec: SAV-2
// Spec: SAV-3
// Spec: SAV-4
// Spec: SAV-12
export function settle({ isToday, ...d }: DayFigures): SavingsDay {
  const bank = d.rate == null ? 0 : Math.min(MAX_DAY_SAVING, d.rate - d.eaten);
  const paid = d.closed ? bank : isToday ? 0 : Math.min(0, bank);
  return { ...d, bank, saved: d.claimed + paid };
}

// Spec: SAV-13
/** Calories a day at rest: Garmin's total less the active part, else by weight. */
export function metabolicRate(
  days: { caloriesTotal: number | null; caloriesActive: number | null }[],
  weightKg: number | null,
): number | null {
  const rates = days
    .flatMap((d) => (d.caloriesTotal != null && d.caloriesActive != null ? [d.caloriesTotal - d.caloriesActive] : []))
    .filter((r) => r > 0)
    .sort((a, b) => a - b);
  const middle = rates[Math.floor(rates.length / 2)];
  if (middle !== undefined) return Math.round(middle);
  return weightKg == null ? null : Math.round(weightKg * RATE_PER_KG);
}

async function currentRate(today: string): Promise<number | null> {
  const [days, weight] = await Promise.all([
    listGarminDaysForRange(shiftDay(today, -RATE_DAYS), shiftDay(today, -1)),
    getLatestWeightKg(),
  ]);
  return metabolicRate(days, weight);
}

/** How far the savings may run ahead of the scale, kg: water alone moves it this much. */
export const SCALE_SLACK_KG = 1;
/** The least worth claiming from a weigh-in, kcal: a coin. */
export const COIN_KCAL = 100;

// Spec: SAV-15
/**
 * What the pig has dug up by each day, kcal: savings the scale doesn't bear
 * out. It's worked out afresh, so losing the weight brings the coins back; on
 * days without a weight it stays as it was, so not weighing in changes nothing.
 */
export function dugUp(saved: number[], scaleKg: (number | null)[]): number[] {
  let dug = 0;
  return saved.map((kcal, i) => {
    const lost = scaleKg[i];
    if (lost != null) dug = Math.max(0, kcal - (lost + SCALE_SLACK_KG) * KCAL_PER_KG);
    return dug;
  });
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

export interface Claim {
  workout: Workout;
  day: string;
}

export interface Savings {
  plan: SavingsPlan;
  goalKcal: number;
  /** Paid in so far, kcal. */
  saved: number;
  /** Finished days since the start, oldest first. */
  days: SavingsDay[];
  today: SavingsDay;
  /** Workouts to claim, newest first. */
  claims: Claim[];
  /** What the scale is ahead of the savings by, kcal, for a weigh-in to claim; 0 = nothing. */
  weighIn: number;
  /** What the pig has dug up because the scale went the other way, kcal. */
  dug: number;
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

/** One change at a time: two quick taps would each write over the other's. */
let edits: Promise<void> = Promise.resolve();
function editPlan(change: (old: SavingsPlan | null) => SavingsPlan | null): Promise<void> {
  const done = edits.then(async () => {
    const next = change(await getSavingsPlan());
    if (next) await setSetting(SETTING_KEYS.savingsPlan, JSON.stringify(next));
  });
  edits = done.catch(() => {});
  return done;
}

// Spec: SAV-1
export async function setSavingsGoal(kg: number, startDay: string): Promise<void> {
  await editPlan((old) => ({
    kg,
    startDay,
    closed: old?.closed ?? [],
    claimed: old?.claimed ?? [],
    // Weighed against the old start, so they say nothing about another.
    weighIns: old?.startDay === startDay ? old.weighIns : [],
  }));
}

// Spec: SAV-3
/** Closing says everything was logged, so it takes off the Diary's "Incomplete tracking" mark. */
export async function setDayClosed(day: string, closed: boolean): Promise<void> {
  const rate = closed ? await currentRate(todayStr()) : null;
  if (closed && rate == null) return;
  if (closed && (await isDayIncomplete(day))) await setDayIncomplete(day, false);
  await editPlan((plan) => {
    if (!plan) return null;
    const rest = plan.closed.filter((d) => d.day !== day);
    return { ...plan, closed: rate == null ? rest : [...rest, { day, at: new Date().toISOString(), rate }] };
  });
}

// Spec: SAV-12
export async function claimWorkout(id: string): Promise<void> {
  await editPlan((plan) => plan && { ...plan, claimed: [...new Set([...plan.claimed, id])] });
}

// Spec: SAV-14
export async function claimWeighIn(day: string, kcal: number): Promise<void> {
  await editPlan((plan) => plan && { ...plan, weighIns: [...plan.weighIns, { day, kcal }] });
}

/** A closed day, for its line in the Diary: when it was closed and what it put in; null when it's open. */
export async function dayClosing(day: string): Promise<{ at: string; paid: number } | null> {
  const mark = (await getSavingsPlan())?.closed.find((d) => d.day === day);
  if (!mark) return null;
  const savings = await loadSavings(Date.now());
  const d = savings && [...savings.days, savings.today].find((x) => x.day === day);
  return d?.closed ? { at: mark.at, paid: d.bank } : null;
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
  const [intake, workouts, metrics, incomplete, rate] = await Promise.all([
    loadIntake(plan.startDay, today),
    listWorkoutsForRange(plan.startDay, today),
    // Back to before the start, for the weight it started from.
    listHealthMetricsForRange(shiftDay(plan.startDay, -WEIGHT_WINDOW_DAYS), today),
    listIncompleteDays(plan.startDay, today),
    currentRate(today),
  ]);
  const eaten = new Map<string, number>();
  for (const e of intake.calories) eaten.set(e.day, (eaten.get(e.day) ?? 0) + e.kcal);
  const taken = new Set(plan.claimed);
  const claimed = new Map<string, number>();
  const unclaimed: Claim[] = [];
  for (const w of workouts) {
    const day = w.day ?? todayStr(new Date(w.performed_at));
    if (!(w.calories_burned > 0)) continue;
    if (taken.has(w.id)) claimed.set(day, (claimed.get(day) ?? 0) + w.calories_burned);
    else unclaimed.push({ workout: w, day });
  }
  const weights = new Map(metrics.flatMap((m) => (m.weight_kg != null ? [[m.day, m.weight_kg] as const] : [])));
  const marked = new Map(plan.closed.map((d) => [d.day, d.rate]));
  const isClosed = (d: string) => marked.has(d) && !incomplete.has(d);

  const settled = (d: string) =>
    settle({
      day: d,
      eaten: eaten.get(d) ?? 0,
      rate: (isClosed(d) ? marked.get(d) : null) ?? rate,
      claimed: claimed.get(d) ?? 0,
      closed: isClosed(d),
      isToday: d === today,
    });

  const days: SavingsDay[] = [];
  for (let d = plan.startDay; d < today; d = shiftDay(d, 1)) {
    days.push(settled(d));
  }
  const todays = settled(today);
  const weighed = new Map<string, number>();
  for (const w of plan.weighIns) weighed.set(w.day, (weighed.get(w.day) ?? 0) + w.kcal);
  let sum = 0;
  const paid = [...days, todays].map((d) => (sum += d.saved + (weighed.get(d.day) ?? 0)));
  const scaleKg = scaleLost(weights, plan.startDay, [...days.map((d) => d.day), today]);
  const dug = dugUp(paid, scaleKg);
  const left = paid.map((kcal, i) => kcal - (dug[i] ?? 0));
  const saved = left[left.length - 1] ?? 0;
  const lost = scaleKg[scaleKg.length - 1] ?? null;
  const ahead = lost != null && lost > 0 ? lost * KCAL_PER_KG - saved : 0;
  return {
    plan,
    goalKcal: plan.kg * KCAL_PER_KG,
    saved,
    days,
    today: todays,
    claims: unclaimed.sort((a, b) => b.workout.performed_at.localeCompare(a.workout.performed_at)),
    weighIn: ahead >= COIN_KCAL ? ahead : 0,
    dug: dug[dug.length - 1] ?? 0,
    savedKg: left.map((kcal) => kcal / KCAL_PER_KG),
    scaleKg,
    streak: closedInARow(days, isClosed(today)),
  };
}
