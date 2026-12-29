import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { sqlite } from "./testDb";
import { must } from "../src/lib/must";
const db = await import("../src/lib/db");
const sav = await import("../src/lib/savings");

const day = (over: Partial<Parameters<typeof sav.settle>[0]>) =>
  sav.settle({ day: "2026-11-10", eaten: 1500, rate: 1900, claimed: 0, closed: true, isToday: false, ...over }).saved;

describe("settling a day", () => {
  // Spec: SAV-2
  test("closing out pays the metabolic rate less what was eaten, up to the cap", () => {
    expect(day({})).toBe(400);
    expect(day({ eaten: 0 })).toBe(sav.MAX_DAY_SAVING);
    expect(day({ rate: null })).toBe(0);
  });
  // Spec: SAV-3
  // Spec: SAV-4
  test("forgetting to log never pays, and overeating shows closed or not", () => {
    expect(day({ eaten: 900, closed: false })).toBe(0);
    expect(day({ eaten: 2200, closed: false })).toBe(-300);
    expect(day({ eaten: 2200 })).toBe(-300);
    expect(day({ eaten: 2200, closed: false, isToday: true })).toBe(0);
  });
  // Spec: SAV-12
  test("a claimed workout is its own, whatever the day does", () => {
    expect(day({ claimed: 420 })).toBe(820);
    expect(day({ claimed: 420, closed: false })).toBe(420);
    expect(day({ claimed: 420, closed: false, isToday: true })).toBe(420);
    expect(day({ claimed: 420, eaten: 2200 })).toBe(120);
  });
});

// Spec: SAV-13
test("the metabolic rate is Garmin's total less active, else by weight", () => {
  const g = (caloriesTotal: number | null, caloriesActive: number | null) => ({ caloriesTotal, caloriesActive });
  expect(sav.metabolicRate([g(2500, 600), g(900, 100), g(3100, 1190), g(2400, null)], 90)).toBe(1900);
  expect(sav.metabolicRate([], 90)).toBe(90 * sav.RATE_PER_KG);
  expect(sav.metabolicRate([], null)).toBeNull();
});

// Spec: SAV-5
test("the scale compares weeks, not days", () => {
  const w = new Map([["2026-11-01", 90], ["2026-11-03", 91], ["2026-11-12", 89.5], ["2026-11-14", 88.5]]);
  expect(sav.scaleLost(w, "2026-11-03", ["2026-11-09", "2026-11-14", "2026-11-30"])).toEqual([null, 1.5, null]);
  expect(sav.scaleLost(new Map(), "2026-11-03", ["2026-11-14"])).toEqual([null]);
});

// Spec: SAV-10
test("days closed in a row end at an open one; today only adds", () => {
  const run = (s: string, today = false) => sav.closedInARow([...s].map((c) => ({ closed: c === "x" })), today);
  expect([run("xx.xxx"), run("xxx."), run("xxx.", true), run("", false)]).toEqual([3, 0, 1, 0]);
});

// Spec: SAV-7
test("strength goes by Garmin's type, the icon or the title", () => {
  expect(sav.isStrength({ title: "Styrketræning", icon: null }, null)).toBe(true);
  expect(sav.isStrength({ title: "Tirsdag", icon: null }, "strength_training")).toBe(true);
  expect(sav.isStrength({ title: "Løb", icon: "run" }, "running")).toBe(false);
});

// Spec: SAV-15
test("the pig digs up what the scale doesn't bear out, and gives it back", () => {
  const kcal = 2 * sav.KCAL_PER_KG;
  const dug = sav.dugUp([kcal, kcal, kcal, kcal, kcal], [null, 1, 0.5, null, 1.5]);
  expect(dug).toEqual([0, 0, sav.KCAL_PER_KG / 2, sav.KCAL_PER_KG / 2, 0]);
});

describe("from the diary", () => {
  const NOW = new Date("2026-11-12T12:00:00");
  beforeAll(async () => {
    setSystemTime(NOW);
    for (const [d, kcal] of [["2026-11-09", 1800], ["2026-11-10", 900], ["2026-11-11", 1700]] as const) {
      await db.addFoodEntry({ eaten_at: new Date(`${d}T12:00:00`).toISOString(), title: "Mad", description: null, photo_path: null, nutrients: { calories: kcal }, model_id: null, icon: null });
      sqlite.query("INSERT INTO garmin_days (day, calories_total, calories_active, raw, fetched_at) VALUES (?, 2500, 0, '{}', '')").run(d);
    }
  });
  afterAll(() => {
    setSystemTime();
    sqlite.query("DELETE FROM settings WHERE key = 'savings_plan'").run();
    for (const t of ["food_entries", "garmin_days", "incomplete_days"]) sqlite.query(`DELETE FROM ${t} WHERE day BETWEEN '2026-11-09' AND '2026-11-12'`).run();
    sqlite.query("DELETE FROM health_metrics WHERE day IN ('2026-11-01', '2026-11-12')").run();
  });
  const load = async () => sav.loadSavings(NOW.getTime());

  // Spec: SAV-1
  // Spec: SAV-3
  test("only closed days pay in; the Diary's mark and closing undo each other", async () => {
    expect(await load()).toBeNull();
    await sav.setSavingsGoal(10, "2026-11-09");
    expect(await load()).toMatchObject({ goalKcal: 77000, saved: 0, streak: 0 });
    await sav.setDayClosed("2026-11-09", true);
    await sav.setDayClosed("2026-11-11", true);
    await sav.setDayClosed("2026-11-12", true);
    expect(await load()).toMatchObject({ saved: 2500, streak: 2 });
    expect(await sav.dayClosing("2026-11-09")).toEqual({ at: NOW.toISOString(), paid: 700 });
    expect(await sav.dayClosing("2026-11-10")).toBeNull();

    // Spec: SAV-9
    // What's new is new once.
    expect(await sav.takeSeen(1500)).toBe(0);
    expect(await sav.takeSeen(1500)).toBe(1500);

    await db.setDayIncomplete("2026-11-09", true);
    expect(must(await load(), "savings").saved).toBe(1800);
    expect(await sav.dayClosing("2026-11-09")).toBeNull();
    await sav.setDayClosed("2026-11-09", true);
    expect(await db.isDayIncomplete("2026-11-09")).toBe(false);
    await sav.setDayClosed("2026-11-11", false);
    await sav.setDayClosed("2026-11-12", false);
    expect(must(await load(), "savings").saved).toBe(700);
    // Spec: SAV-12
    const w = await db.addWorkout({ performed_at: new Date("2026-11-11T17:00:00").toISOString(), title: "Løb", description: null, calories_burned: 300, duration_min: 30, photo_path: null, icon: null, avg_hr: null });
    expect(must(await load(), "savings").claims.map((c) => c.workout.id)).toEqual([w]);
    await Promise.all([sav.claimWorkout(w), sav.claimWorkout(w)]);
    expect(await load()).toMatchObject({ saved: 1000, claims: [] });
    expect(await sav.dayClosing("2026-11-11")).toBeNull();
    // A day keeps the rate it was closed at.
    sqlite.query("UPDATE garmin_days SET calories_total = 2000 WHERE day BETWEEN '2026-11-09' AND '2026-11-11'").run();
    expect(must(await load(), "savings").saved).toBe(1000);
    await db.deleteWorkout(w);

    // Spec: SAV-14
    const weigh = sqlite.query("INSERT INTO health_metrics (day, weight_kg, updated_at) VALUES (?, ?, '')");
    weigh.run("2026-11-01", 90);
    weigh.run("2026-11-12", 89);
    // Too soon after the start to tell.
    expect(must(await load(), "savings").weighIn).toBe(0);
    await sav.setSavingsGoal(10, "2026-11-05");
    const ahead = must(await load(), "savings");
    expect(ahead.weighIn).toBe(sav.KCAL_PER_KG - 700);
    await sav.claimWeighIn("2026-11-12", ahead.weighIn);
    expect(await load()).toMatchObject({ saved: sav.KCAL_PER_KG, weighIn: 0, dug: 0 });
    // Spec: SAV-15
    sqlite.query("UPDATE health_metrics SET weight_kg = 91 WHERE day = '2026-11-12'").run();
    expect(await load()).toMatchObject({ saved: 0, weighIn: 0, dug: sav.KCAL_PER_KG });

    // Weigh-ins were against the other start.
    await sav.setSavingsGoal(8, "2026-11-09");
    expect(await load()).toMatchObject({ goalKcal: 61600, saved: 700 });
  });
});
