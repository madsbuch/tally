import { describe, expect, test } from "bun:test";
import { must } from "./helpers";
import {
  DRAIN_FIT_MIN_READINGS,
  GLYCOGEN,
  LIVER_KETOSIS,
  fitDrain,
  liverCapG,
  liverEvidence,
  liverFast,
  muscleCapG,
  muscleCostG,
  simulateGlycogen,
} from "../src/lib/storeModels";
import type { FuelReading, GlycogenPoint, WorkoutBurn } from "../src/lib/storeModels";
import type { Dose } from "../src/lib/bodyModel";

const H = 3_600_000;
const T0 = Date.UTC(2026, 0, 1, 7);

/** Three 90 g carb meals a day (8:00, 13:00, 19:00 on T0's clock) for `days`. */
function meals(days: number, from = T0): Dose[] {
  const out: Dose[] = [];
  for (let d = 0; d < days; d++) {
    for (const h of [1, 6, 12]) out.push({ at: from + d * 24 * H + h * H, amount: 90 });
  }
  return out;
}

const at = (points: GlycogenPoint[], t: number) => must(points.filter((p) => p.t <= t).pop(), `a point at or before ${t}`);

/** Two fed days, then nothing: the fast starts at the last meal. */
function fast(
  hours: number,
  opts: { drain?: number; readings?: FuelReading[]; pin?: boolean; workouts?: WorkoutBurn[] } = {},
) {
  const carbs = meals(2);
  const lastMeal = must(carbs.at(-1), "last of carbs").at;
  const run = simulateGlycogen({
    carbs,
    workouts: opts.workouts ?? [],
    readings: opts.readings ?? [],
    fromMs: T0,
    toMs: lastMeal + hours * H,
    warmupFromMs: T0,
    weightKg: 75,
    ...(opts.drain !== undefined && { drain: opts.drain }),
    ...(opts.pin !== undefined && { pin: opts.pin }),
  });
  return { ...run, lastMeal };
}

describe("predicted ketones", () => {
  test("stay at baseline while eating normally", () => {
    const { points } = simulateGlycogen({
      carbs: meals(4),
      workouts: [],
      readings: [],
      fromMs: T0,
      toMs: T0 + 4 * 24 * H,
      warmupFromMs: T0,
    });
    expect(Math.max(...points.map((p) => p.ketone))).toBeLessThan(0.3);
  });

  // Spec: BODY-34
  test("climb through a fast the way fasts have been measured", () => {
    const { points, lastMeal } = fast(72);
    const k = (h: number) => at(points, lastMeal + h * H).ketone;
    expect(k(12)).toBeLessThan(0.3);
    // Deru 2021: 0.5 mmol/L reached 21.07 h in (SD 2.95), and 19.19 mmol/L·h under the first 36 h (SD 2.59).
    const reached = (must(points.find((p) => p.t > lastMeal && p.ketone >= 0.5), "0.5 mmol/L").t - lastMeal) / H;
    expect(reached).toBeGreaterThan(21.07 - 2.95 / 2);
    expect(reached).toBeLessThan(21.07 + 2.95 / 2);
    const under36 = points
      .filter((p) => p.t >= lastMeal && p.t < lastMeal + 36 * H)
      .reduce((sum, p) => sum + p.ketone * (GLYCOGEN.stepMs / H), 0);
    expect(under36).toBeGreaterThan(19.19 - 2.59);
    expect(under36).toBeLessThan(19.19 + 2.59);
    // That is where the liver passes the ketosis line.
    expect(Math.abs(at(points, lastMeal + reached * H).liver - LIVER_KETOSIS)).toBeLessThan(0.05);
    // Cahill's curves: 1.5 to 2.5 at two days, 3 to 4 at three.
    expect(k(48)).toBeGreaterThan(1.5);
    expect(k(48)).toBeLessThan(2.5);
    expect(k(72)).toBeGreaterThan(3);
    expect(k(72)).toBeLessThan(4);
  });

  // Spec: BODY-34
  test("come sooner after a workout at the start of the fast", () => {
    // Deru 2021: a meal with a quarter of the day's energy, 60% of it carbohydrate, starts the fast;
    // on one of the two the meal's energy is then run off on a treadmill at 70% of heart-rate reserve.
    const kcal = 660;
    const run = (treadmill: boolean) => {
      // Eating as usual up to five hours before it.
      const carbs = [...meals(2), { at: T0 + 2 * 24 * H + H, amount: 90 }, { at: T0 + 2 * 24 * H + 6 * H, amount: 90 }];
      const meal = T0 + 2 * 24 * H + 11 * H;
      const { points } = simulateGlycogen({
        carbs: [...carbs, { at: meal, amount: (kcal * 0.6) / 4 }],
        workouts: treadmill ? [{ at: meal + H / 4, durationMin: 60, kcal, zone2Min: 0 }] : [],
        readings: [],
        fromMs: T0,
        toMs: meal + 36 * H,
        warmupFromMs: T0,
        weightKg: 75,
      });
      const fasting = points.filter((p) => p.t >= meal);
      return {
        reached: (must(fasting.find((p) => p.ketone >= 0.5), "0.5 mmol/L").t - meal) / H,
        under36: fasting.filter((p) => p.t < meal + 36 * H).reduce((sum, p) => sum + p.ketone * (GLYCOGEN.stepMs / H), 0),
      };
    };
    const rest = run(false);
    const ran = run(true);
    // 17.5 h with the treadmill (SD 1.69) against 21.07 h without: 3.57 h sooner.
    expect(Math.abs(ran.reached - 17.5)).toBeLessThan(1.69);
    expect(rest.reached - ran.reached).toBeGreaterThan(1.5);
    expect(rest.reached - ran.reached).toBeLessThan(5.5);
    // 8.30 mmol/L·h more under the curve, anywhere from 1.94 to 14.82.
    expect(ran.under36 - rest.under36).toBeGreaterThan(1.94);
    expect(ran.under36 - rest.under36).toBeLessThan(14.82);
  });

  test("fall within hours of carbs", () => {
    const carbs = [...meals(2), { at: T0 + 2 * 24 * H + 60 * H, amount: 80 }];
    const refeed = must(carbs.at(-1), "last of carbs").at;
    const { points } = simulateGlycogen({
      carbs,
      workouts: [],
      readings: [],
      fromMs: T0,
      toMs: refeed + 6 * H,
      warmupFromMs: T0,
    });
    expect(at(points, refeed).ketone).toBeGreaterThan(1);
    expect(at(points, refeed + 4 * H).ketone).toBeLessThan(at(points, refeed).ketone / 2);
  });
});

describe("readings", () => {
  test("a high ketone reading pulls the liver down and resets the ketone level", () => {
    const carbs = meals(2);
    const t = must(carbs.at(-1), "last of carbs").at + 6 * H;
    const { points, checks } = fast(8, { readings: [{ at: t, ketone: 1.5, glucose: 4.0 }] });
    expect(checks).toHaveLength(1);
    expect(must(checks[0], "check 0").predictedKetone).toBeLessThan(0.3);
    expect(must(checks[0], "check 0").liverBefore).toBeGreaterThan(0.5);
    // A fast from full reads 1.5 mmol/L with the liver at 29%: no fuller than that, then.
    expect(must(checks[0], "check 0").liverAfter).toBeCloseTo(0.29, 2);
    expect(at(points, t + H).ketone).toBeGreaterThan(1.3);
  });

  test("a low ketone reading lifts a liver the model had low", () => {
    const carbs = meals(2);
    const t = must(carbs.at(-1), "last of carbs").at + 40 * H;
    const { checks } = fast(41, { readings: [{ at: t, ketone: 0.1, glucose: 5.0 }] });
    expect(must(checks[0], "check 0").liverBefore).toBeLessThan(0.3);
    expect(must(checks[0], "check 0").liverAfter).toBeGreaterThan(LIVER_KETOSIS);
  });

  test("glucose says how far to trust the ketone strip", () => {
    const low = must(liverEvidence({ at: 0, ketone: 1, glucose: 4.0 }), "evidence");
    const none = must(liverEvidence({ at: 0, ketone: 1, glucose: null }), "evidence");
    const high = must(liverEvidence({ at: 0, ketone: 1, glucose: 7.5 }), "evidence");
    expect(low.ceiling).toBe(none.ceiling);
    expect(low.weight).toBeGreaterThan(none.weight);
    expect(none.weight).toBeGreaterThan(high.weight);
    // Right after a workout, raised ketones count for less.
    expect(must(liverEvidence({ at: 0, ketone: 1, glucose: 4.0 }, 1), "evidence").weight).toBeLessThan(low.weight);
  });

  test("glucose alone only speaks when it's low", () => {
    expect(liverEvidence({ at: 0, ketone: null, glucose: 5.2 })).toBeNull();
    expect(liverEvidence({ at: 0, ketone: null, glucose: 3.5 })?.ceiling).toBeLessThan(0.3);
  });

  test("the ceiling tightens smoothly as ketones rise", () => {
    const c = (k: number) => must(must(liverEvidence({ at: 0, ketone: k, glucose: null }), "evidence").ceiling, "ceiling");
    expect(c(0.4)).toBeGreaterThan(c(0.6));
    expect(c(0.6)).toBeGreaterThan(c(1.2));
    expect(c(1.2)).toBeGreaterThan(c(2.5));
  });
});

// Spec: BODY-29
// Spec: BODY-34
describe("the liver with nothing coming in", () => {
  test("empties the way Rothman's fasting subjects did", () => {
    const { points, lastMeal } = fast(70);
    // Rothman 1991: 396 mmol/L four hours after the meal and 251 at 15 h (37% gone); then by the rates
    // it reports, 52% gone at 22 h and 79% at 46 h; 83% gone at 64 h.
    const full = at(points, lastMeal + 4 * H).liver;
    const gone = (h: number) => 1 - at(points, lastMeal + h * H).liver / full;
    expect(full).toBeGreaterThan(0.95);
    expect(Math.abs(gone(15) - 0.37)).toBeLessThan(0.03);
    expect(Math.abs(gone(22) - 0.52)).toBeLessThan(0.03);
    expect(Math.abs(gone(46) - 0.79)).toBeLessThan(0.03);
    expect(Math.abs(gone(64) - 0.83)).toBeLessThan(0.03);
  });

  test("slower the emptier it is, by the figures its card gives", () => {
    /** µmol of glucose per kg a minute, as grams of glycogen an hour at 75 kg. */
    const perHour = (umol: number) => ((umol * 162 * 60) / 1e6) * 75;
    for (const drain of [1, 1.3]) {
      const { points, lastMeal } = fast(70, { drain });
      const cap = liverCapG(75);
      const paces = liverFast(75, drain);
      // Petersen 1996 (and the fall after Taylor's meal); what is left of Rothman's 4.3 over 22 h; his 1.7 and 0.3.
      expect(paces.map((p) => p.perHour / drain)).toEqual([
        expect.closeTo(perHour(5.8), 1),
        expect.closeTo(perHour(3.26), 1),
        expect.closeTo(perHour(1.7), 1),
        expect.closeTo(perHour(0.3), 1),
      ]);
      // From full: under two-thirds in about nine hours, half gone in about 16, a fifth left at 40.
      expect(paces[0].hoursFromFull * drain).toBeCloseTo(9.5, 0);
      expect(paces[1].hoursFromFull * drain).toBeCloseTo(16.4, 0);
      expect(paces[2].hoursFromFull * drain).toBeCloseTo(40.1, 0);
      // The run keeps each pace while the liver is over its line, once the last meal is absorbed.
      const settled = points.filter((p) => p.t > lastMeal + 10 * H);
      for (const [level, pace] of [
        [0.55, paces[1]],
        [0.4, paces[2]],
        [0.3, paces[2]],
        [0.15, paces[3]],
      ] as const) {
        const from = settled.find((p) => p.liver <= level);
        if (!from || from.t + H > must(points.at(-1), "last point").t) continue;
        expect((from.liver - at(points, from.t + H).liver) * cap).toBeCloseTo(pace.perHour, 1);
      }
      // And passes each line when the card says, counted from the half-way one.
      const half = must(settled.find((p) => p.liver <= paces[1].over), "the liver under half").t;
      const fifth = must(settled.find((p) => p.liver <= paces[2].over), "the liver under a fifth").t;
      expect(Math.abs((fifth - half) / H - (paces[2].hoursFromFull - paces[1].hoursFromFull))).toBeLessThan(0.6);
    }
  });

  test("holds what a body its size does", () => {
    expect(liverCapG(70)).toBeCloseTo(101.5, 1);
    expect(liverFast(90)[0].perHour / liverFast(60)[0].perHour).toBeCloseTo(1.5, 6);
  });
});

// Spec: BODY-34
describe("a meal", () => {
  test("puts about a fifth of its carbohydrate into the liver, as Taylor measured", () => {
    const base = { workouts: [], readings: [], fromMs: T0, warmupFromMs: T0, weightKg: 70 };
    // A night's fast first: Taylor's subjects started at 207 mmol/L, 52% of Rothman's full.
    const night = simulateGlycogen({ ...base, carbs: [], toMs: T0 + 40 * H }).points;
    const meal = must(night.find((p) => p.liver <= 0.52), "the liver at 52%").t;
    const after = simulateGlycogen({ ...base, carbs: [{ at: meal, amount: 138 }], toMs: meal + 12 * H }).points.filter((p) => p.t >= meal);
    const peak = after.reduce((top, p) => (p.liver > top.liver ? p : top));
    // Taylor 1996: up to 316 mmol/L (80%) five hours after a meal with 138 g of carbohydrate: 19% of it.
    const storedG = (peak.liver - 0.52) * liverCapG(70);
    expect(storedG / 138).toBeGreaterThan(0.16);
    expect(storedG / 138).toBeLessThan(0.2);
    expect((peak.t - meal) / H).toBeGreaterThan(4);
    expect((peak.t - meal) / H).toBeLessThan(5.5);
  });

  test("an ordinary day's eating leaves the liver full by evening and two-thirds full by morning", () => {
    const { points } = simulateGlycogen({ carbs: meals(4), workouts: [], readings: [], fromMs: T0, toMs: T0 + 4 * 24 * H, warmupFromMs: T0, weightKg: 75 });
    const day3 = points.filter((p) => p.t >= T0 + 2 * 24 * H && p.t < T0 + 3 * 24 * H).map((p) => p.liver);
    expect(Math.max(...day3)).toBeGreaterThan(0.95);
    // Measured after a night's fast: 207 to 270 mmol/L, 52 to 68% of 396.
    expect(Math.min(...day3)).toBeGreaterThan(0.52);
    expect(Math.min(...day3)).toBeLessThan(0.75);
  });
});

describe("fitDrain", () => {
  /** A month with a 40 h fast each week, read at 20 h and 36 h in. */
  function history(trueDrain: number) {
    const carbs: Dose[] = [];
    const times: number[] = [];
    for (let w = 0; w < 4; w++) {
      const start = T0 + w * 7 * 24 * H;
      carbs.push(...meals(5, start));
      const lastMeal = start + 4 * 24 * H + 12 * H;
      times.push(lastMeal + 20 * H, lastMeal + 36 * H);
    }
    const input = { carbs, workouts: [], fromMs: T0, toMs: T0 + 28 * 24 * H, warmupFromMs: T0, weightKg: 75 };
    const { points } = simulateGlycogen({ ...input, readings: [], drain: trueDrain });
    const readings = times.map((t) => ({ at: t, ketone: Math.round(at(points, t).ketone * 10) / 10, glucose: null }));
    return { input, readings };
  }

  test("needs a few readings", () => {
    const { input, readings } = history(1.4);
    expect(fitDrain(input, readings.slice(0, DRAIN_FIT_MIN_READINGS - 1))).toBeNull();
  });

  test("finds a liver that empties faster, and one that empties slower", () => {
    const fastLiver = history(1.4);
    expect(must(fitDrain(fastLiver.input, fastLiver.readings), "a fitted drain").drain).toBeGreaterThanOrEqual(1.2);
    const slowLiver = history(0.7);
    expect(must(fitDrain(slowLiver.input, slowLiver.readings), "a fitted drain").drain).toBeLessThanOrEqual(0.9);
  });

  test("stays at the textbook when the readings agree with it", () => {
    const { input, readings } = history(1);
    expect(fitDrain(input, readings)).toEqual({ drain: 1, used: readings.length });
  });
});

describe("muscle", () => {
  const base = { readings: [], fromMs: T0, warmupFromMs: T0, weightKg: 75 };
  const workout = { at: T0 + 2 * H, durationMin: 90, kcal: 1200, zone2Min: 0 };

  test("only a workout takes from it: a fast leaves it alone", () => {
    const { points, lastMeal } = fast(48);
    expect(must(points.at(-1), "last of points").muscle).toBeCloseTo(at(points, lastMeal + 8 * H).muscle, 5);
  });

  test("the ledger adds up what a workout took and carbs put back", () => {
    const run = simulateGlycogen({ ...base, carbs: meals(2), workouts: [workout], toMs: T0 + 2 * 24 * H });
    expect(run.muscleBurnedG).toBeCloseTo(muscleCostG(workout), 0);
    expect(run.muscleRefilledG).toBeGreaterThan(50);
    const end = must(run.points.at(-1), "last point");
    expect(end.muscle * run.muscleCapG).toBeCloseTo(0.8 * run.muscleCapG - run.muscleBurnedG + run.muscleRefilledG, 0);
  });

  test("refills faster the emptier it is", () => {
    const refilled = (sessions: number) => {
      const workouts = Array.from({ length: sessions }, (_, i) => ({ ...workout, at: T0 + 2 * H + i * 2 * H }));
      const start = T0 + 12 * H;
      // One huge carb meal, so the rate and not the supply is the limit.
      const run = simulateGlycogen({
        ...base,
        carbs: [{ at: start, amount: 600 }],
        workouts,
        toMs: start + 6 * H,
        ledgerFromMs: start,
      });
      return run.muscleRefilledG;
    };
    expect(refilled(3)).toBeGreaterThan(refilled(1) * 1.2);
  });

  // Spec: BODY-34
  test("holds more in a man than in a woman of the same weight", () => {
    // Janssen 2000: muscle is 38% of a man's weight and 31% of a woman's.
    expect(muscleCapG(75, "male")).toBeCloseTo(6.6 * 75, 6);
    expect(muscleCapG(75, "female")).toBeCloseTo(5.3 * 75, 6);
    expect(muscleCapG(75, "male") / muscleCapG(75, "female")).toBeCloseTo(38.4 / 30.6, 1);
    expect(muscleCapG(75)).toBeCloseTo(6 * 75, 6);
    const run = (sex: "male" | "female") => simulateGlycogen({ ...base, sex, carbs: meals(1), workouts: [], toMs: T0 + 24 * H });
    expect(run("male").muscleCapG).toBeGreaterThan(run("female").muscleCapG);
  });

  // Spec: BODY-34
  test("a workout burns carbohydrate by how hard it is", () => {
    // van Loon 2001: carbohydrate gave about half the energy at 55% of maximal power and three quarters at 75%.
    const hour = { at: 0, durationMin: 60, kcal: 600 };
    expect(muscleCostG({ ...hour, zone2Min: 60 })).toBeCloseTo(((600 * 0.5) / 4) * 0.8, 6);
    expect(muscleCostG({ ...hour, zone2Min: 0 })).toBeCloseTo(((600 * 0.75) / 4) * 0.8, 6);
  });

  test("an easy session costs less than a hard one of the same energy", () => {
    const w = { at: 0, durationMin: 60, kcal: 600, zone2Min: null };
    expect(muscleCostG({ ...w, focus: "low" })).toBeLessThan(muscleCostG({ ...w, focus: "high" }));
    expect(muscleCostG({ ...w, focus: "anaerobic" })).toBeGreaterThan(muscleCostG({ ...w, focus: "high" }));
    expect(muscleCostG({ ...w, focus: null })).toBe(muscleCostG({ ...w, focus: "high" }));
  });
});
