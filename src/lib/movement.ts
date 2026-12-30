/**
 * Strength and steps as stores, like cardio: strength filled by sessions,
 * steps by every step the watch counts. Shown next to cardio on the Body tab.
 */
import { listHealthMetricsForRange, listWorkoutsForRange, todayStr } from "./db";
import { DAY_MS } from "./body";
import { startOf } from "./calorieWeek";
import type { GoalStore } from "./body";
import { shiftDay } from "./daystamp";
import { garminDetailsForWorkouts } from "./garminDb";
import type { GarminWorkoutDetail } from "./garminDb";
import { goalStoreAt } from "./storeModels";
import { steadyAhead } from "./forecast";

export const STRENGTH_WEEKLY_SESSIONS = 2;
export const STEPS_DAILY = 8000;
/** Days shown, and counted from at the least, in the strength and steps stores. */
export const STORE_DAYS_SHOWN = 28;

const STRENGTH_TITLE = /strength|styrke|weight ?lifting|weights|deadlift|squat|bench press|crossfit/i;

export function isStrength(w: { title: string; icon: string | null }, garminType: string | null): boolean {
  return garminType === "strength_training" || w.icon === "strength" || STRENGTH_TITLE.test(w.title);
}

export interface FilledStore extends GoalStore {
  series: number[];
  /** With nothing more, a day at a time from tomorrow (lib/forecast.ts). */
  ahead: number[];
}

// Spec: SAV-7
function weekStore(doses: { at: number; amount: number }[], goal: number, now: number, since: number): FilledStore {
  const rate = { goal, periodMs: 7 * DAY_MS };
  const moments = Array.from({ length: STORE_DAYS_SHOWN + 1 }, (_, i) => now - (STORE_DAYS_SHOWN - i) * DAY_MS);
  const series = goalStoreAt(doses, rate, moments, since);
  const level = series[series.length - 1] ?? goal;
  return { goal, now: level, series, ahead: steadyAhead(level, goal / 7) };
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
