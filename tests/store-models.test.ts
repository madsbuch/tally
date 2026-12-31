// Spec: BODY-34
// The slower stores, held to the figures their studies published.
import { describe, expect, test } from "bun:test";
import { must } from "./helpers";
import {
  BETA_ALANINE,
  FERRITIN,
  OMEGA3,
  OMEGA3_TARGET,
  SLEEP,
  betaAlanineStore,
  ferritinSeries,
  ferritinSteady,
  ironAbsorbedShare,
  ironFor,
  ironGroup,
  omega3GramsFor,
  omega3Index,
  omega3Rise,
  omega3Steady,
  sleepDebt,
} from "../src/lib/storeModels";

const days = (n: number, amount: number) => Array.from({ length: n }, () => amount);
const last = (series: number[]) => must(series.at(-1), "last of series");

describe("omega-3 index", () => {
  test("settles where Flock's five groups did", () => {
    // Flock 2013: after five months on 0, 0.3, 0.6, 0.9 and 1.8 g of EPA + DHA a day.
    for (const [grams, index] of [
      [0, 4.35],
      [0.3, 6.19],
      [0.6, 6.82],
      [0.9, 7.53],
      [1.8, 9.49],
    ] as const) {
      expect(Math.abs(omega3Steady(grams) - index)).toBeLessThan(0.5);
    }
    // Their conclusion: about 1 g a day takes someone at 4.3% to 8%.
    expect(must(omega3GramsFor(OMEGA3_TARGET), "grams for the target")).toBeCloseTo(1, 1);
  });

  test("the first gram does the most, and past the top of the fit more adds nothing", () => {
    expect(omega3Rise(1) - omega3Rise(0)).toBeGreaterThan(2 * (omega3Rise(2) - omega3Rise(1)));
    expect(omega3Steady(4)).toBe(omega3Steady(2.5));
    expect(omega3Steady(4)).toBeLessThan(10);
    expect(omega3GramsFor(11)).toBeNull();
    expect(omega3GramsFor(4)).toBe(0);
    // A test that put this person above the average needs less to get there.
    expect(must(omega3GramsFor(8, 1), "grams with an offset")).toBeLessThan(must(omega3GramsFor(8), "grams"));
  });

  test("fish twice a week counts as much as the same amount in daily capsules", () => {
    // Harris 2007: the same EPA + DHA from two portions of fish a week or from capsules every day.
    const perDay = 0.485;
    const fish = Array.from({ length: 210 }, (_, i) => (i % 7 === 0 || i % 7 === 3 ? perDay * 3.5 : 0));
    expect(last(omega3Index(fish))).toBeCloseTo(last(omega3Index(days(210, perDay))), 1);
  });

  test("gets most of the way to a new level in five months", () => {
    const run = omega3Index([...days(60, 0), ...days(150, 1.8)]);
    const from = omega3Steady(0);
    const way = (i: number) => ((run[i] ?? 0) - from) / (omega3Steady(1.8) - from);
    expect(way(59)).toBeCloseTo(0, 6);
    // Half of what's left every 35 days, counted from when the week's average has caught up.
    expect(way(60 + 40)).toBeGreaterThan(0.45);
    expect(way(60 + 40)).toBeLessThan(0.6);
    expect(way(60 + 149)).toBeGreaterThan(0.93);
    expect(OMEGA3.halfLifeDays).toBe(35);
  });
});

describe("ferritin", () => {
  test("whose figures apply", () => {
    expect(ironGroup("male", 40)).toBe("men");
    expect(ironGroup("female", 40)).toBe("women");
    expect(ironGroup("female", 51)).toBe("womenAfter");
    expect(ironGroup("female", null)).toBe("women");
    expect(ironGroup(null, 40)).toBe("anyone");
    expect(ironGroup()).toBe("anyone");
  });

  test("absorbs what Fairweather-Tait's model gives at a ferritin of 15, 30 and 60", () => {
    for (const [group, shares] of [
      ["men", [22.3, 16.3, 11.6]],
      ["women", [27.2, 17.2, 10.6]],
      ["womenAfter", [18.4, 12.7, 10.5]],
    ] as const) {
      [15, 30, 60].forEach((ferritin, i) => {
        expect(ironAbsorbedShare(ferritin, group) * 100).toBeCloseTo(shares[i] ?? NaN, 6);
      });
      // More when the store is lower, never over 40%, and less again above 60.
      expect(ironAbsorbedShare(22, group)).toBeGreaterThan(ironAbsorbedShare(30, group));
      expect(ironAbsorbedShare(22, group)).toBeLessThan(ironAbsorbedShare(15, group));
      expect(ironAbsorbedShare(2, group)).toBe(FERRITIN.absorbMax);
      expect(ironAbsorbedShare(150, group)).toBeLessThan(ironAbsorbedShare(60, group));
    }
  });

  test("loses what Hunt measured, a day", () => {
    expect(FERRITIN.groups.men.lossMgPerDay).toBe(1.18);
    expect(FERRITIN.groups.women.lossMgPerDay).toBe(1.58);
    expect(FERRITIN.groups.womenAfter.lossMgPerDay).toBe(0.99);
    // Nothing eaten: the loss, at 8 mg of stored iron to the µg/L.
    for (const group of ["men", "women", "womenAfter", "anyone"] as const) {
      const run = ferritinSeries(days(10, 0), group, 100);
      expect(100 - last(run)).toBeCloseTo((10 * FERRITIN.groups[group].lossMgPerDay) / 8, 6);
    }
  });

  test("settles each group, on its own diet, in the range the surveys found", () => {
    // The British survey behind the absorption figures: men ate 13.6 mg a day and averaged 141 µg/L,
    // women before the menopause 10.3 and 49, after it 10.9 and 97 (means of a skewed measure,
    // so above where most people sit).
    const men = ferritinSteady(13.6, "men");
    const women = ferritinSteady(10.3, "women");
    const after = ferritinSteady(10.9, "womenAfter");
    expect(men).toBeGreaterThan(85);
    expect(men).toBeLessThan(141);
    expect(women).toBeGreaterThan(28);
    expect(women).toBeLessThan(49.4);
    expect(after).toBeGreaterThan(75);
    expect(after).toBeLessThan(110);
    // The same diet leaves a menstruating woman far lower than a man.
    expect(ferritinSteady(12, "women")).toBeLessThan(ferritinSteady(12, "men") * 0.6);
  });

  test("the day-by-day run ends up where the balance says", () => {
    for (const group of ["men", "women", "womenAfter", "anyone"] as const) {
      const settles = ferritinSteady(12, group);
      // From below it climbs toward that level over years, and once there it stays.
      const climb = ferritinSeries(days(5 * 365, 12), group, 20);
      expect(climb[364] ?? 0).toBeGreaterThan(20);
      expect(last(climb)).toBeGreaterThan(climb[364] ?? 0);
      expect(last(climb)).toBeLessThan(settles);
      expect(last(ferritinSeries(days(365, 12), group, settles))).toBeCloseTo(settles, 6);
      // At that level what's absorbed is what's lost.
      expect(12 * ironAbsorbedShare(settles, group)).toBeCloseTo(FERRITIN.groups[group].lossMgPerDay, 6);
      // And the intake for a level is the one that settles there.
      expect(ferritinSteady(ironFor(50, group), group)).toBeCloseTo(50, 6);
      expect(ferritinSteady(ironFor(120, group), group)).toBeCloseTo(120, 6);
    }
    // A blood test re-sets the run on its day.
    const pinned = ferritinSeries(days(30, 12), "men", 30, { i: 10, value: 80 });
    expect(pinned[10]).toBe(80);
    expect(Math.abs((pinned[11] ?? 0) - 80)).toBeLessThan(0.2);
  });
});

describe("beta-alanine", () => {
  /** The rise in muscle carnosine, %, after these daily grams. */
  const rise = (grams: number[]) => last(betaAlanineStore(grams)) * BETA_ALANINE.maxRisePct;

  test("four weeks raise carnosine as Harris's biopsies found", () => {
    // Harris 2006: +42.1% on 3.2 g a day, +64.2% on 6.4 g.
    expect(Math.abs(rise(days(28, 3.2)) - 42.1)).toBeLessThan(3);
    expect(Math.abs(rise(days(28, 6.4)) - 64.2)).toBeLessThan(3);
  });

  test("ten weeks as Hill's did", () => {
    // Hill 2007: 4.0 g a day rising by 0.8 g a week to 6.4: +58.8% at four weeks, +80.1% at ten.
    const ramp = [...days(7, 4.0), ...days(7, 4.8), ...days(7, 5.6), ...days(7, 6.4)];
    expect(Math.abs(rise(ramp) - 58.8)).toBeLessThan(3);
    expect(Math.abs(rise([...ramp, ...days(42, 6.4)]) - 80.1)).toBeLessThan(3);
  });

  test("never past the most it rose in half a year, and halves in 50 days once it stops", () => {
    // Saunders 2017: 6.4 g a day for 24 weeks, +115% at its highest.
    const halfYear = betaAlanineStore(days(168, 6.4));
    expect(last(halfYear)).toBeLessThan(1);
    expect(last(halfYear)).toBeGreaterThan(0.7);
    const stopped = betaAlanineStore([...days(168, 6.4), ...days(50, 0)]);
    expect(last(stopped) / last(halfYear)).toBeCloseTo(0.5, 6);
  });
});

describe("sleep debt", () => {
  // Ramakrishnan 2016: debt rises and falls with a time constant of 7.00 days (standard error 1.67).
  test("fades with the unified model's time constant", () => {
    const run = sleepDebt([4, ...days(7, 8)], 8);
    expect(must(run[0], "first night")).toBe(4);
    expect(last(run) / 4).toBeCloseTo(Math.exp(-1), 6);
    expect(SLEEP.halfLifeNights).toBeCloseTo(4.85, 2);
  });

  test("a steady shortfall settles, at seven nights' worth of it", () => {
    // An hour short every night: 1 ÷ (1 − e^(−1/7)) = 7.5 hours owed, not ever more.
    const owed = last(sleepDebt(days(120, 7), 8));
    expect(owed).toBeCloseTo(1 / (1 - Math.exp(-1 / 7)), 3);
    expect(owed).toBeGreaterThan(7);
    expect(owed).toBeLessThan(8);
  });

  test("the need holds it at none, longer nights pay it back, and unsynced nights only fade it", () => {
    expect(last(sleepDebt(days(30, 8), 8))).toBe(0);
    expect(last(sleepDebt([6, 6, 10, 10], 8))).toBe(0);
    const gap = sleepDebt([5, null, null], 8);
    expect(last(gap)).toBeCloseTo(3 * Math.exp(-2 / 7), 6);
  });
});
