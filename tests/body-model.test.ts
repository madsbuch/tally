import { describe, expect, test } from "bun:test";
import { at, must } from "./helpers";
import {
  ALCOHOL,
  DAY_MS,
  HOUR_MS,
  alcoholClearedG,
  alcoholKinetics,
  alcoholMaxPerHour,
  alcoholVolumeL,
  caffeineKinetics,
  creatineDaysTo,
  creatineDaysUntilBelow,
  creatineStore,
  levelAt,
  promille,
  simulate,
  vitaminDBaseline,
  vitaminDContribution,
  vitaminDIntake,
  vitaminDRise,
  vitaminDUgFor,
  whenBelow,
} from "../src/lib/bodyModel";
import type { Build } from "../src/lib/bodyModel";

const T0 = Date.UTC(2026, 10, 4, 8);

// Spec: BODY-34
describe("caffeine", () => {
  const k = caffeineKinetics(5);
  const doses = [{ at: T0, amount: 200 }];

  test("peaks just under an hour after the cup, then halves every half-life", () => {
    expect(levelAt(doses, k, T0)).toBe(0);
    // Absorbed at 0.064 a minute (Csajka 2005): the peak comes 45 to 65 minutes in.
    let peakAt = 0;
    let peak = 0;
    for (let min = 0; min <= 240; min += 5) {
      const v = levelAt(doses, k, T0 + min * 60_000);
      if (v > peak) [peak, peakAt] = [v, min];
    }
    expect(peakAt).toBeGreaterThanOrEqual(45);
    expect(peakAt).toBeLessThanOrEqual(65);
    expect(peak).toBeGreaterThan(170);
    expect(peak).toBeLessThan(200);
    const at6 = levelAt(doses, k, T0 + 6 * HOUR_MS);
    const at11 = levelAt(doses, k, T0 + 11 * HOUR_MS);
    expect(at11 / at6).toBeCloseTo(0.5, 2);
  });

  test("doses add up", () => {
    const two = [...doses, { at: T0 + 6 * HOUR_MS, amount: 100 }];
    expect(levelAt(two, k, T0 + 14 * HOUR_MS)).toBeGreaterThan(levelAt(doses, k, T0 + 14 * HOUR_MS) + 30);
  });

  test("finds when it drops under the sleep line, and ignores the climb", () => {
    const below = whenBelow(doses, k, 50, T0);
    expect(below).not.toBeNull();
    // 200 mg → 50 mg is two half-lives, plus the absorption delay.
    if (below == null) throw new Error("never drops under the line");
    const hours = (below - T0) / HOUR_MS;
    expect(hours).toBeGreaterThan(10);
    expect(hours).toBeLessThan(11);
    expect(whenBelow([], k, 50, T0)).toBe(T0);
  });
});

// Spec: BODY-3
// Spec: BODY-34
describe("alcohol", () => {
  const man: Build = { weightKg: 75, sex: "male", heightCm: 180, ageYears: 35 };
  const woman: Build = { weightKg: 60, sex: "female", heightCm: 165, ageYears: 35 };
  const clearsIn = (grams: number, body: Build) =>
    (must(whenBelow([{ at: T0, amount: grams }], alcoholKinetics(body), alcoholClearedG(body), T0), "cleared") - T0) /
    HOUR_MS;

  test("spreads over body water worked out from sex, height, age and weight", () => {
    // Watson's equations (ANSI/ASB BPR 122): 43.7 L of water in this man, 30.3 L in this woman,
    // over the water share of blood (82.5% and 83.8%).
    expect(alcoholVolumeL(man)).toBeCloseTo(43.66 / 0.825, 1);
    expect(alcoholVolumeL(woman)).toBeCloseTo(30.34 / 0.838, 1);
    // The same drink reads higher in the smaller body.
    expect(promille(12, woman)).toBeGreaterThan(promille(12, man) * 1.3);
    // Without the measures: litres per kg, by sex when that is known.
    expect(alcoholVolumeL({ weightKg: 75, sex: "male" })).toBeCloseTo(0.705 * 75, 6);
    expect(alcoholVolumeL({ weightKg: 75, sex: "female", ageYears: 30 })).toBeCloseTo(0.58 * 75, 6);
    expect(alcoholVolumeL({ weightKg: 75 })).toBeCloseTo(0.63 * 75, 6);
  });

  test("clears at a constant pace while there is plenty: the forensic 0.15 g/L an hour", () => {
    // Büsker 2023: 8.77 g an hour at 75 kg, half that at 0.0849 g/L.
    expect(alcoholMaxPerHour(man)).toBeCloseTo(8.77, 2);
    for (const body of [man, woman]) {
      const volume = alcoholVolumeL(body);
      const points = simulate([{ at: T0, amount: 5 * 12 }], alcoholKinetics(body), T0, T0 + 12 * HOUR_MS);
      // The fall of the blood level where it passes 0.5 g/L, g/L an hour.
      let slope = 0;
      for (let i = 1; i < points.length; i++) {
        const before = at(points, i - 1);
        const after = at(points, i);
        if (after.t > T0 + 2 * HOUR_MS && before.amount / volume > 0.5 && after.amount / volume <= 0.5) {
          slope = (before.amount - after.amount) / volume / ((after.t - before.t) / HOUR_MS);
        }
      }
      // Jones 2010: 0.15 on average, 0.10 to 0.25 across people.
      expect(slope).toBeGreaterThan(0.12);
      expect(slope).toBeLessThan(0.18);
    }
  });

  test("the last grams go slower, by halves", () => {
    const k = alcoholKinetics(man);
    const from = T0 + 30 * HOUR_MS;
    // Well under the half-rate level, with nothing left to absorb: ln 2 × 0.0849 g/L × volume ÷ top rate ≈ 21 min.
    const start = levelAt([{ at: T0, amount: 250 }], k, from);
    expect(start).toBeLessThan(1);
    expect(start).toBeGreaterThan(0);
    const halfLifeH = (Math.LN2 * ALCOHOL.halfAtGPerL * alcoholVolumeL(man)) / alcoholMaxPerHour(man);
    expect(halfLifeH * 60).toBeGreaterThan(18);
    expect(halfLifeH * 60).toBeLessThan(24);
    const later = levelAt([{ at: T0, amount: 250 }], k, from + halfLifeH * HOUR_MS);
    expect(later / start).toBeGreaterThan(0.45);
    expect(later / start).toBeLessThan(0.6);
  });

  test("four drinks take about twice as long as one to read 0.00, not four times", () => {
    const one = clearsIn(12, man);
    const four = clearsIn(48, man);
    expect(one).toBeGreaterThan(3);
    expect(one).toBeLessThan(4.5);
    expect(four).toBeGreaterThan(7.5);
    expect(four).toBeLessThan(9);
    // Each further drink adds its 12 g at a little under the top 8.77 g an hour.
    const perDrink = (four - one) / 3;
    expect(perDrink).toBeGreaterThan((12 * ALCOHOL.absorbedShare) / 8.77);
    expect(perDrink).toBeLessThan(1.5);
  });
});

// Spec: BODY-34
describe("creatine store", () => {
  const days = (n: number, g: number) => Array.from({ length: n }, () => g);

  // Hultman 1996: 20 g a day fills the muscle in six days; 3 g a day gets as far in 28.
  test("loading fills it in six days, 3 g a day in four weeks", () => {
    expect(creatineStore(days(5, 20)).now).toBeLessThan(0.9);
    expect(creatineStore(days(6, 20)).now).toBeGreaterThan(0.97);
    const slow = creatineStore(days(28, 3)).series;
    expect(at(slow, 13)).toBeGreaterThan(0.45);
    expect(at(slow, 13)).toBeLessThan(0.65);
    expect(at(slow, 27)).toBeGreaterThan(0.9);
  });

  // Hultman 1996: back to where it started about a month after stopping; 2 g a day holds it.
  test("stopping drains half of it in four weeks, and 2 g a day keeps it full", () => {
    const loaded = creatineStore(days(6, 20)).now;
    expect(creatineStore([...days(6, 20), ...days(14, 0)]).now / loaded).toBeCloseTo(0.71, 1);
    expect(creatineStore([...days(6, 20), ...days(28, 0)]).now / loaded).toBeCloseTo(0.5, 2);
    expect(creatineStore([...days(6, 20), ...days(28, 2)]).now).toBeGreaterThan(0.97);
  });

  test("days until it drops under the working line", () => {
    expect(creatineDaysUntilBelow(0.5, 0.7)).toBe(0);
    // Half-life 28 days: 1.0 → 0.7 takes a bit over two weeks.
    expect(creatineDaysUntilBelow(1, 0.7)).toBe(15);
    const store = creatineStore([...days(30, 5), ...days(16, 0)]).now;
    expect(store).toBeLessThan(0.7);
  });

  test("days to full", () => {
    expect(creatineDaysTo(0.95, 3)).toBe(0);
    expect(creatineDaysTo(0, 0)).toBeNull();
    const d = must(creatineDaysTo(0, 5), "days to full");
    // Faster than 3 g/day's four weeks, slower than loading.
    expect(d).toBeGreaterThan(7);
    expect(d).toBeLessThan(28);
  });
});

// Spec: BODY-34
describe("vitamin D", () => {
  const days = (n: number, ug: number) => Array.from({ length: n }, () => ug);

  test("a dose raises the level as EFSA's trials found: the first µg do the most", () => {
    // EFSA 2016, without sun: 45, 57, 63, 68, 83 and 94 nmol/L at 5, 10, 15, 20, 50 and 100 µg a day.
    const over5 = (ug: number) => vitaminDRise(ug) - vitaminDRise(5);
    for (const [ug, more] of [
      [10, 12],
      [15, 18],
      [20, 23],
      [50, 38],
      [100, 49],
    ] as const) {
      expect(Math.abs(over5(ug) - more)).toBeLessThan(1);
    }
    // What an ordinary diet has in it is already in the baseline.
    expect(vitaminDRise(3)).toBe(0);
  });

  test("the baseline is where Danes who take no supplement sit through the year", () => {
    const mean = (sex: "male" | "female", from: [number, number], to: [number, number]) => {
      let sum = 0;
      let n = 0;
      for (let t = new Date(2026, from[0] - 1, from[1], 12).getTime(); t <= new Date(2026, to[0] - 1, to[1], 12).getTime(); t += DAY_MS) {
        sum += vitaminDBaseline(t, sex);
        n++;
      }
      return sum / n;
    };
    // Hansen 2018: men 36 nmol/L in January to March and 66 in late August to October, women 43 and 70.
    expect(Math.abs(mean("male", [1, 1], [3, 31]) - 36)).toBeLessThan(1.5);
    expect(Math.abs(mean("male", [8, 20], [10, 31]) - 66)).toBeLessThan(1.5);
    expect(Math.abs(mean("female", [1, 1], [3, 31]) - 43)).toBeLessThan(1.5);
    expect(Math.abs(mean("female", [8, 20], [10, 31]) - 70)).toBeLessThan(1.5);
  });

  test("what it takes to stay over a line through winter", () => {
    const enough = vitaminDUgFor(50, 0, "male");
    expect(enough).toBeGreaterThan(7);
    expect(enough).toBeLessThan(11);
    // The curve flattens: the next 25 nmol/L cost far more than the first.
    expect(vitaminDUgFor(75, 0, "male")).toBeGreaterThan(3.5 * enough);
    // A level a test put above the average needs less, and sun alone can be enough.
    expect(vitaminDUgFor(50, 10, "male")).toBeLessThan(enough);
    expect(vitaminDUgFor(30, 0, "male")).toBe(0);
  });

  test("what was taken counts for half after 15 days", () => {
    const on = vitaminDIntake(days(120, 25)).now;
    expect(on).toBeCloseTo(25, 0);
    expect(vitaminDIntake([...days(120, 25), ...days(15, 0)]).now / on).toBeCloseTo(0.5, 2);
    // The level it holds follows the dose-response, so it falls by less than half.
    const level = vitaminDContribution(days(120, 25)).now;
    expect(level).toBeCloseTo(vitaminDRise(25), 0);
    const later = vitaminDContribution([...days(120, 25), ...days(15, 0)]).now;
    expect(later).toBeCloseTo(vitaminDRise(12.5), 0);
  });
});
