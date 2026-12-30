import { describe, expect, test } from "bun:test";
import { at, must } from "./helpers";
import { B12, RESERVES, b12Absorbed, b12Counted, reserveRef, reserveSeries } from "../src/lib/storeModels";

// The vitamin and mineral reserves, held to the figures of the studies they
// follow (named in lib/storeModels.ts).

const def = (key: string) => must(RESERVES.find((r) => r.key === key), key);
const days = (n: number, amount: number) => Array.from({ length: n }, () => amount);
const HOUR = 3_600_000;

describe("how fast each reserve turns over", () => {
  test("folate: a residence time of 119 to 212 days in tissue (Lin 2004, Gregory 1998)", () => {
    const halfLife = def("folate_ug").halfLifeDays;
    expect(halfLife).toBeGreaterThanOrEqual(Math.round(119 * Math.LN2));
    expect(halfLife).toBeLessThanOrEqual(Math.round(212 * Math.LN2));
  });

  test("iodine: the ICRP's 80 days in the thyroid", () => {
    expect(def("iodine_ug").halfLifeDays).toBe(80);
  });

  test("B12: 0.13% of the store lost a day (Doets 2013)", () => {
    expect(Math.LN2 / def("vitamin_b12_ug").halfLifeDays).toBeCloseTo(0.0013, 4);
  });

  test("vitamin A: about 0.5% of the liver's store a day (Sauberlich 1974)", () => {
    const perDay = Math.LN2 / def("vitamin_a_ug").halfLifeDays;
    expect(perDay).toBeGreaterThan(0.003);
    expect(perDay).toBeLessThan(0.009);
    expect(perDay).toBeCloseTo(0.005, 3);
  });

  test("vitamin E: 184 days in body fat (Novotny 2012)", () => {
    expect(def("vitamin_e_mg").halfLifeDays).toBe(184);
  });

  test("vitamin K: the liver's falls to a quarter in three days (Usui 1990)", () => {
    const k = def("vitamin_k_ug");
    const series = reserveSeries(k, [...days(30, k.ref), ...days(3, 0)]);
    expect(at(series, 29)).toBeCloseTo(1, 2);
    expect(at(series, 32)).toBeCloseTo(6.8 / 28, 1);
  });

  test("with none coming in, each halves in its half-life", () => {
    for (const r of RESERVES) {
      const n = Math.round(r.halfLifeDays * 2) / 2;
      // Whole days only: check the ones whose half-life is a whole number of them.
      if (!Number.isInteger(r.halfLifeDays)) continue;
      const series = reserveSeries(r, [...days(r.halfLifeDays * 12, r.ref), ...days(n, 0)]);
      expect(at(series, series.length - 1) / at(series, r.halfLifeDays * 12 - 1)).toBeCloseTo(0.5, 2);
    }
  });
});

describe("the reference a reserve is measured against", () => {
  test("vitamins A and K have a woman's value; a man's stands where the sex isn't known", () => {
    expect(reserveRef(def("vitamin_a_ug"), "male")).toBe(900);
    expect(reserveRef(def("vitamin_a_ug"), "female")).toBe(700);
    expect(reserveRef(def("vitamin_a_ug"), null)).toBe(900);
    expect(reserveRef(def("vitamin_k_ug"), "female")).toBe(90);
    expect(reserveRef(def("vitamin_k_ug"), "male")).toBe(120);
    expect(reserveRef(def("folate_ug"), "female")).toBe(400);
  });

  test("the same intake fills a woman's vitamin A reserve further", () => {
    const a = def("vitamin_a_ug");
    const man = reserveSeries(a, days(2000, 700), reserveRef(a, "male"));
    const woman = reserveSeries(a, days(2000, 700), reserveRef(a, "female"));
    expect(at(man, 1999)).toBeCloseTo(700 / 900, 2);
    expect(at(woman, 1999)).toBeCloseTo(1, 2);
  });
});

describe("B12 gets in by the meal", () => {
  test("about half of 1 µg, and no more than 1.5 to 2 µg carried from one meal (EFSA 2015)", () => {
    expect(b12Absorbed(1) / 1).toBeCloseTo(0.5, 1);
    expect(B12.carriedMaxUg).toBeGreaterThanOrEqual(1.5);
    expect(B12.carriedMaxUg).toBeLessThanOrEqual(2);
    // Past the carrier, 1 to 2% of a big dose: a 500 µg pill leaves under 10 µg.
    const pill = b12Absorbed(500);
    expect((pill - B12.carriedMaxUg) / 500).toBeGreaterThanOrEqual(0.01);
    expect((pill - B12.carriedMaxUg) / 500).toBeLessThanOrEqual(0.02);
  });

  test("food at three meals counts in full; a pill for the little that gets in", () => {
    const day = "2026-11-20";
    const t = (h: number) => Date.parse(`${day}T00:00:00.000Z`) + h * HOUR;
    const meals = b12Counted([7, 12, 18].map((h) => ({ at: t(h), amount: 0.8, day })));
    expect(meals.get(day)).toBeCloseTo(2.4, 5);
    const pill = must(b12Counted([{ at: t(8), amount: 1000, day }]).get(day), "a pill's count");
    expect(pill).toBeGreaterThan(20);
    expect(pill).toBeLessThan(30);
  });

  test("what's taken within four hours shares one meal's uptake", () => {
    const day = "2026-11-20";
    const t = (h: number) => Date.parse(`${day}T00:00:00.000Z`) + h * HOUR;
    const together = must(
      b12Counted([
        { at: t(12), amount: 4, day },
        { at: t(13), amount: 4, day },
      ]).get(day),
      "one meal",
    );
    const apart = must(
      b12Counted([
        { at: t(7), amount: 4, day },
        { at: t(13), amount: 4, day },
      ]).get(day),
      "two meals",
    );
    expect(together).toBeCloseTo(b12Absorbed(8) / (B12.carriedShare + B12.diffusedShare), 5);
    expect(apart).toBeCloseTo((2 * b12Absorbed(4)) / (B12.carriedShare + B12.diffusedShare), 5);
    expect(apart).toBeGreaterThan(together * 1.8);
  });

  test("a meal counts on the day it began", () => {
    const late = Date.parse("2026-11-20T22:30:00.000Z");
    const counted = b12Counted([
      { at: late, amount: 1, day: "2026-11-20" },
      { at: late + 2 * HOUR, amount: 1, day: "2026-11-21" },
    ]);
    expect(counted.get("2026-11-20")).toBeCloseTo(2, 5);
    expect(counted.has("2026-11-21")).toBe(false);
  });
});
