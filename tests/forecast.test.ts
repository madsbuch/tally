// Spec: BODY-30
// Each forecast is the model's own course with nothing more taken in: the
// same as running the model on with empty days.
import { describe, expect, test } from "bun:test";
import { CREATINE, DAY_MS, creatineStore } from "../src/lib/bodyModel";
import {
  BETA_ALANINE,
  FERRITIN,
  OMEGA3,
  SLEEP,
  betaAlanineStore,
  ferritinSeries,
  goalStoreAt,
  omega3Index,
  omega3Steady,
  sleepDebt,
  trainingLoad,
} from "../src/lib/storeModels";
import { daysUntilUnder, halvingAhead, steadyAhead, steadyUnderAt } from "../src/lib/forecast";

const zeros = (n: number) => Array.from({ length: n }, () => 0);
const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i] ?? NaN, 6));

describe("nothing more taken in", () => {
  test("a goal store drains at the goal's rate to empty", () => {
    const rate = { goal: 300, periodMs: 7 * DAY_MS };
    const t0 = Date.UTC(2026, 11, 1);
    const doses = [{ at: t0 + DAY_MS, amount: 200 }];
    const now = t0 + 3 * DAY_MS;
    const later = goalStoreAt(doses, rate, Array.from({ length: 30 }, (_, i) => now + (i + 1) * DAY_MS), t0);
    const [level = 0] = goalStoreAt(doses, rate, [now], t0);
    close(steadyAhead(level, 300 / 7, 0, 30), later);
  });

  test("creatine and beta-alanine halve toward empty", () => {
    const grams = [...zeros(10), ...Array.from({ length: 30 }, () => 5)];
    const run = creatineStore([...grams, ...zeros(20)]).series;
    close(halvingAhead(run[39] ?? 0, CREATINE.halfLifeDays, 0, 20), run.slice(40));
    const ba = betaAlanineStore([...grams, ...zeros(20)]);
    close(halvingAhead(ba[39] ?? 0, BETA_ALANINE.halfLifeDays, 0, 20), ba.slice(40));
  });

  test("the omega-3 index halves toward where no fish leaves it, once the last week's has run out", () => {
    const eaten = Array.from({ length: 60 }, () => 1.5);
    const run = omega3Index(eaten, 40);
    // The forecast is the same model run on over empty days.
    close(run, omega3Index([...eaten, ...zeros(40)]));
    const from = 60 + OMEGA3.intakeDays - 1;
    close(halvingAhead(run[from - 1] ?? 0, OMEGA3.halfLifeDays, omega3Steady(0), 100 - from), run.slice(from));
    // Over that week it falls slower than that: some of what was eaten still counts.
    expect(run[61] ?? 0).toBeGreaterThan(halvingAhead(run[59] ?? 0, OMEGA3.halfLifeDays, omega3Steady(0), 2)[1] ?? 0);
  });

  test("ferritin loses its daily iron, steadily", () => {
    for (const group of ["men", "women", "womenAfter", "anyone"] as const) {
      const run = ferritinSeries([...Array.from({ length: 60 }, () => 12), ...zeros(30)], group);
      close(steadyAhead(run[59] ?? 0, FERRITIN.groups[group].lossMgPerDay / FERRITIN.mgPerUgL, 1, 30), run.slice(60));
    }
  });

  test("fitness and fatigue fade from where they are", () => {
    const run = trainingLoad([...Array.from({ length: 50 }, (_, i) => (i % 2) * 80), ...zeros(30)]);
    const last = run[49] ?? { fitness: 0, fatigue: 0 };
    expect(trainingLoad(zeros(30), last)).toEqual(run.slice(50));
  });

  test("sleep debt fades when no nights come in", () => {
    const run = sleepDebt([6, 5, 6, 7, ...Array.from({ length: 10 }, () => null)], 8);
    close(halvingAhead(run[3] ?? 0, SLEEP.halfLifeNights, 0, 10), run.slice(4));
  });
});

test("crossings: the first day under, or the moment for a steady drain", () => {
  expect(daysUntilUnder(10, [9, 8, 7], 8)).toBe(3);
  expect(daysUntilUnder(10, [9, 9, 9], 8)).toBeNull();
  expect(daysUntilUnder(7, [6, 5], 8)).toBeNull();
  expect(steadyUnderAt(150, 5, 100, 1000)).toBe(1010);
  expect(steadyUnderAt(90, 5, 100, 1000)).toBeNull();
  // An empty store isn't about to run out.
  expect(steadyUnderAt(0, 5, 0, 1000)).toBeNull();
});
