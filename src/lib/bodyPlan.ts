/**
 * "What if I have…": the Body tab's levels with something added that hasn't
 * happened — a coffee at four, a run before dinner — and the latest time a
 * usual coffee still leaves you clear by bedtime.
 *
 * It asks the same models as the page itself (lib/body.ts), with the planned
 * items laid on top of what was logged. Nothing here is written anywhere.
 */
import {
  CAFFEINE_SLEEP_MG,
  DAY_MS,
  DIGESTION_KCAL_PER_H,
  DEFAULT_WEIGHT_KG,
  GRAMS_PER_DRINK,
  HOUR_MS,
  alcoholKinetics,
  caffeineKinetics,
  digestedBy,
  digestingAt,
  digestionSeries,
  levelAt,
  simulate,
  whenBelow,
} from "./bodyModel";
import type { Dose, Point } from "./bodyModel";
import { LIVER_KETOSIS } from "./storeModels";
import type { WorkoutBurn } from "./storeModels";
import { glycogenOf, recentDoses } from "./body";
import type { BodyProfile, BodySnapshot, Intake, Night } from "./body";
import { offsetMinOf } from "./daystamp";

// Spec: BODY-8
/** How far ahead something can be tried out. */
export const PLAN_AHEAD_H = 12;

export type PlanKind = "coffee" | "drink" | "meal" | "run";

export interface PlanItem {
  id: number;
  kind: PlanKind;
  /** In the kind's own unit (PLAN_KINDS). */
  amount: number;
  /** Epoch ms. */
  at: number;
}

export interface PlanKindDef {
  kind: PlanKind;
  glyph: string;
  label: string;
  /** What `amount` counts. */
  unit: string;
  step: number;
  min: number;
  max: number;
  initial: number;
}

/** A cup, when the diary has none to go by, mg. */
export const DEFAULT_CUP_MG = 90;

/** A meal, when the diary has none to go by, kcal. */
export const DEFAULT_MEAL_KCAL = 600;

export const PLAN_KINDS: Record<PlanKind, PlanKindDef> = {
  coffee: { kind: "coffee", glyph: "☕", label: "Coffee", unit: "mg caffeine", step: 10, min: 10, max: 400, initial: DEFAULT_CUP_MG },
  drink: { kind: "drink", glyph: "🍷", label: "Drink", unit: "drinks", step: 1, min: 1, max: 12, initial: 1 },
  meal: { kind: "meal", glyph: "🍝", label: "Meal", unit: "kcal", step: 50, min: 50, max: 2500, initial: DEFAULT_MEAL_KCAL },
  run: { kind: "run", glyph: "🏃", label: "Run", unit: "min", step: 5, min: 10, max: 240, initial: 40 },
};
export const PLAN_KIND_LIST: readonly PlanKindDef[] = [PLAN_KINDS.coffee, PLAN_KINDS.drink, PLAN_KINDS.meal, PLAN_KINDS.run];

/** kcal per kg per hour of an ordinary run (MET 9.8, about 10 km/h). */
const RUN_KCAL_PER_KG_H = 9.8;

export function runBurn(minutes: number, at: number, weightKg = DEFAULT_WEIGHT_KG): WorkoutBurn {
  return { at, durationMin: minutes, kcal: (RUN_KCAL_PER_KG_H * weightKg * minutes) / 60, zone2Min: null };
}

export interface PlanOutcome {
  caffeine: { series: Point[]; doses: Dose[]; belowSleepAt: number | null; atBedMg: number | null } | null;
  alcohol: { series: Point[]; doses: Dose[]; goneAt: number | null; atBedG: number | null } | null;
  digestion: {
    series: Point[];
    doses: Dose[];
    clearAt: number;
    /** kcal still being digested at bedtime. */
    atBedKcal: number | null;
  } | null;
  glycogen: {
    /** Liver, %. */
    series: Point[];
    /** The planned meals. */
    doses: Dose[];
    /** When the liver goes under the ketosis line and stays there; null = not in the window. */
    lowFrom: number | null;
    /** The same without the plan. */
    lowFromBefore: number | null;
    /** Muscle, 0..1, when the last run ends; null without a run. */
    muscleAfterRun: number | null;
    /** What it is at that moment without the plan. */
    muscleBefore: number | null;
  } | null;
}

/** First moment from `fromMs` on that the line is under `threshold` for the rest of the series. */
export function staysBelowFrom(series: Point[], threshold: number, fromMs: number): number | null {
  let found: number | null = null;
  for (const p of series) {
    if (p.t < fromMs) continue;
    if (p.amount >= threshold) found = null;
    else if (found == null) found = p.t;
  }
  return found;
}

/** What the plan does to each level it touches; null for the ones it doesn't. */
export function planOutcome(
  intake: Intake,
  profile: BodyProfile,
  snap: BodySnapshot,
  items: PlanItem[],
  bedAt: number | null,
): PlanOutcome {
  const now = snap.at;
  // An item set to "now" a minute ago is still about now.
  const planned = items.map((i) => ({ ...i, at: Math.max(now, i.at) }));
  const of = (kind: PlanKind) => planned.filter((i) => i.kind === kind);
  const doses = (kind: PlanKind, per = 1): Dose[] => of(kind).map((i) => ({ at: i.at, amount: i.amount * per }));

  const coffee = doses("coffee");
  const drinks = doses("drink", GRAMS_PER_DRINK);
  const meals = doses("meal");
  const carbs = doses("meal", carbsPerKcal(intake, now));
  const runs = of("run").map((i) => runBurn(i.amount, i.at, profile.weightKg));

  let caffeine: PlanOutcome["caffeine"] = null;
  if (coffee.length > 0) {
    const k = caffeineKinetics(profile.caffeineHalfLifeH);
    const all = [...recentDoses(intake.caffeine, now), ...coffee];
    caffeine = {
      series: simulate(all, k, now, snap.caffeine.to),
      doses: coffee,
      belowSleepAt: whenBelow(all, k, CAFFEINE_SLEEP_MG, now),
      atBedMg: bedAt == null ? null : levelAt(all, k, bedAt),
    };
  }

  let alcohol: PlanOutcome["alcohol"] = null;
  if (drinks.length > 0) {
    const k = alcoholKinetics(profile.weightKg);
    const all = [...recentDoses(intake.alcohol, now), ...drinks];
    alcohol = {
      series: simulate(all, k, now, snap.alcohol.to),
      doses: drinks,
      goneAt: whenBelow(all, k, 0.1, now),
      atBedG: bedAt == null ? null : levelAt(all, k, bedAt),
    };
  }

  let digestion: PlanOutcome["digestion"] = null;
  if (meals.length > 0) {
    const all = [...recentDoses(intake.calories, now), ...meals];
    digestion = {
      series: digestionSeries(all, now, snap.digestion.to),
      doses: meals,
      clearAt: digestedBy(all, now),
      atBedKcal: bedAt == null ? null : (digestingAt(all, [bedAt])[0] ?? 0),
    };
  }

  let glycogen: PlanOutcome["glycogen"] = null;
  if (meals.length > 0 || runs.length > 0) {
    const g = glycogenOf(intake, profile, now, { carbs, workouts: runs });
    const line = LIVER_KETOSIS * 100;
    const runEnd = runs.length > 0 ? Math.max(...runs.map((r) => r.at + (r.durationMin ?? 0) * 60_000)) : null;
    const muscleAt = (pts: Point[], t: number) => pts.find((p) => p.t >= t)?.amount ?? null;
    glycogen = {
      series: g.curve.series.filter((p) => p.t >= now),
      doses: carbs,
      lowFrom: staysBelowFrom(g.curve.series, line, now),
      lowFromBefore: staysBelowFrom(snap.glycogen.curve.series, line, now),
      muscleAfterRun: runEnd == null ? null : muscleAt(g.muscleCurve, runEnd),
      muscleBefore: runEnd == null ? null : muscleAt(snap.glycogen.muscleCurve, runEnd),
    };
  }
  return { caffeine, alcohol, digestion, glycogen };
}

// ---------------------------------------------------------------------------
// Bedtime, the last cup and the last meal
// ---------------------------------------------------------------------------

function median(values: number[]): number | null {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const hi = s[mid];
  if (hi === undefined) return null;
  return s.length % 2 === 1 ? hi : (hi + (s[mid - 1] ?? hi)) / 2;
}

// Spec: BODY-7
export const BEDTIME = { windowDays: 14, minNights: 3 };

/**
 * The next time this person usually falls asleep, or null when too few nights
 * are synced to say. Clock times are read where each night was slept, and
 * counted from noon so 23:30 and 00:30 average to midnight and not to noon.
 */
export function nextBedtime(nights: Night[], now: number): number | null {
  const recent = nights.filter((n) => n.at <= now && n.at > now - BEDTIME.windowDays * DAY_MS);
  if (recent.length < BEDTIME.minNights) return null;
  const mid = median(
    recent.map((n) => {
      const offset = n.offsetMin ?? offsetMinOf(new Date(n.at));
      return (((n.at / 60_000 + offset - 720) % 1440) + 1440) % 1440;
    }),
  );
  if (mid == null) return null;
  const minute = Math.round(mid / 5) * 5 + 720;
  const d = new Date(now);
  d.setHours(0, minute % 1440, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** Under this it isn't a cup of coffee (decaf, chocolate, a cola). */
const CUP_MIN_MG = 40;
const CUP_WINDOW_DAYS = 60;

/** The caffeine in this person's usual cup, mg: the median of what they logged. */
export function usualCupMg(intake: Intake, now: number): number {
  const cups = intake.caffeine.filter(
    (d) => d.amount >= CUP_MIN_MG && d.at <= now && d.at > now - CUP_WINDOW_DAYS * DAY_MS,
  );
  return Math.round((median(cups.map((d) => d.amount)) ?? DEFAULT_CUP_MG) / 10) * 10;
}

export interface LastCup {
  mg: number;
  bedAt: number;
  /** Latest time for it; null when even one now would be too late. */
  at: number | null;
}

/** The last cup is looked for on this grid. */
const CUP_STEP_MS = 10 * 60_000;
/** How long after falling asleep the level has to stay under the line. */
const NIGHT_H = 8;

// Spec: BODY-6
/** The latest `mg` cup from now on that leaves caffeine under the line all night. */
export function lastCup(intake: Intake, profile: BodyProfile, now: number, mg: number, bedAt: number): LastCup {
  const k = caffeineKinetics(profile.caffeineHalfLifeH);
  const logged = recentDoses(intake.caffeine, now);
  const clear = (at: number) =>
    simulate([...logged, { at, amount: mg }], k, bedAt, bedAt + NIGHT_H * HOUR_MS).every(
      (p) => p.amount < CAFFEINE_SLEEP_MG,
    );
  // Forward from now, to the first that doesn't fit: a later one that would
  // (too small to matter once the day's coffee is gone) isn't a limit.
  let at: number | null = null;
  for (let t = Math.ceil(now / CUP_STEP_MS) * CUP_STEP_MS; t <= bedAt; t += CUP_STEP_MS) {
    if (!clear(t)) break;
    at = t;
  }
  return { mg, bedAt, at };
}

/** Under this it's a snack, not a meal. */
const MEAL_MIN_KCAL = 300;
const MEAL_WINDOW_DAYS = 60;
/** Net carbs, g per kcal, of an ordinary mixed meal: 40% of its energy. */
const DEFAULT_CARBS_PER_KCAL = 0.1;

const inMealWindow = (doses: Dose[], now: number) =>
  doses.filter((d) => d.at <= now && d.at > now - MEAL_WINDOW_DAYS * DAY_MS);
const total = (doses: Dose[]) => doses.reduce((sum, d) => sum + d.amount, 0);

/** This person's usual meal, kcal: the median of the meals they logged. */
export function usualMealKcal(intake: Intake, now: number): number {
  const meals = inMealWindow(intake.calories, now).filter((d) => d.amount >= MEAL_MIN_KCAL);
  return Math.round((median(meals.map((d) => d.amount)) ?? DEFAULT_MEAL_KCAL) / 50) * 50;
}

/** Net carbs that come with a kcal of what this person eats, g. */
function carbsPerKcal(intake: Intake, now: number): number {
  const kcal = total(inMealWindow(intake.calories, now));
  return kcal > 0 ? total(inMealWindow(intake.carbs, now)) / kcal : DEFAULT_CARBS_PER_KCAL;
}

export interface LastMeal {
  kcal: number;
  bedAt: number;
  /** Latest time for it; null when even one now wouldn't be cleared by bed. */
  at: number | null;
  /** The most that can be eaten now and be cleared by bed, kcal. */
  roomNow: number;
}

// Spec: BODY-21
/** The latest a `kcal` meal can be eaten and be digested by `bedAt`. */
export function lastMeal(intake: Intake, now: number, kcal: number, bedAt: number): LastMeal {
  const left = digestingAt(recentDoses(intake.calories, now), [now])[0] ?? 0;
  const roomNow = Math.max(0, ((bedAt - now) / HOUR_MS) * DIGESTION_KCAL_PER_H - left);
  return { kcal, bedAt, roomNow, at: roomNow < kcal ? null : bedAt - (kcal / DIGESTION_KCAL_PER_H) * HOUR_MS };
}
