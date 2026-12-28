/**
 * The usual bedtime, and the latest a usual coffee or meal can go in and still
 * leave you clear by then. Asks the same models as the Body tab (lib/body.ts).
 */
import {
  CAFFEINE_SLEEP_MG,
  DAY_MS,
  DIGESTION_KCAL_PER_H,
  HOUR_MS,
  caffeineKinetics,
  digestingAt,
  simulate,
} from "./bodyModel";
import { mealDoses, recentDoses } from "./body";
import type { BodyProfile, Intake, Night } from "./body";
import { offsetMinOf } from "./daystamp";

/** A cup, when the diary has none to go by, mg. */
const DEFAULT_CUP_MG = 90;
/** A meal, when the diary has none to go by, kcal. */
const DEFAULT_MEAL_KCAL = 600;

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

/** This person's usual meal, kcal: the median of the meals they logged. */
export function usualMealKcal(intake: Intake, now: number): number {
  const meals = mealDoses(intake).filter(
    (d) => d.amount >= MEAL_MIN_KCAL && d.at <= now && d.at > now - MEAL_WINDOW_DAYS * DAY_MS,
  );
  return Math.round((median(meals.map((d) => d.amount)) ?? DEFAULT_MEAL_KCAL) / 50) * 50;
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
  const left = digestingAt(recentDoses(mealDoses(intake), now), [now])[0] ?? 0;
  const roomNow = Math.max(0, ((bedAt - now) / HOUR_MS) * DIGESTION_KCAL_PER_H - left);
  return { kcal, bedAt, roomNow, at: roomNow < kcal ? null : bedAt - (kcal / DIGESTION_KCAL_PER_H) * HOUR_MS };
}

/** What the Body tab says about the evening ahead: the last cup and meal for the usual bedtime. */
export function eveningAhead(intake: Intake, profile: BodyProfile, now: number): { cup: LastCup; meal: LastMeal } | null {
  const bedAt = nextBedtime(intake.nights, now);
  if (bedAt == null) return null;
  return {
    cup: lastCup(intake, profile, now, usualCupMg(intake, now), bedAt),
    meal: lastMeal(intake, now, usualMealKcal(intake, now), bedAt),
  };
}
