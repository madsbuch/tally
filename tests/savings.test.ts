import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { sqlite } from "./testDb";
import { must } from "../src/lib/must";
const db = await import("../src/lib/db");
const sav = await import("../src/lib/savings");
const { loadProfile } = await import("../src/lib/body");

const day = (over: Partial<Parameters<typeof sav.settle>[0]>) =>
  sav.settle({ day: "2026-11-10", eaten: 1800, burned: 2500, exercise: 0, closed: true, ...over }, 2000);

describe("settling a day", () => {
  // Spec: SAV-2
  test("saves what was burned less what was eaten, up to the cap", () => {
    expect(day({}).saved).toBe(700);
    expect(day({ eaten: 0 }).saved).toBe(sav.MAX_DAY_SAVING);
    expect(day({ burned: null }).saved).toBe(0);
  });
  // Spec: SAV-3
  // Spec: SAV-4
  test("forgetting to log never pays, and overeating shows closed or not", () => {
    expect(day({ eaten: 900, closed: false })).toMatchObject({ saved: 0, account: 0 });
    expect(day({ eaten: 3000, closed: false })).toMatchObject({ saved: -500, account: 1000 });
    expect(day({ eaten: 3000 })).toMatchObject({ saved: -500, account: 1000 });
  });
  // Spec: SAV-6
  test("the daily account goes by the target, with exercise taken off", () => {
    expect(day({}).account).toBe(-200);
    expect(day({ eaten: 2300, exercise: 400 }).account).toBe(-100);
  });
});

// Spec: SAV-5
test("the scale compares weeks, not days", () => {
  const w = new Map([["2026-11-01", 90], ["2026-11-03", 91], ["2026-11-12", 89.5], ["2026-11-14", 88.5]]);
  expect(sav.scaleLost(w, "2026-11-03", ["2026-11-09", "2026-11-14", "2026-11-30"])).toEqual([null, 1.5, null]);
  expect(sav.scaleLost(new Map(), "2026-11-03", ["2026-11-14"])).toEqual([null]);
});

// Spec: SAV-7
test("strength goes by Garmin's type, the icon or the title", () => {
  expect(sav.isStrength({ title: "Styrketræning", icon: null }, null)).toBe(true);
  expect(sav.isStrength({ title: "Tirsdag", icon: null }, "strength_training")).toBe(true);
  expect(sav.isStrength({ title: "Løb", icon: "run" }, "running")).toBe(false);
});

describe("from the diary", () => {
  const NOW = new Date("2026-11-12T12:00:00");
  beforeAll(async () => {
    setSystemTime(NOW);
    await db.setSetting("calorie_target_kcal", "2000");
    for (const [d, kcal] of [["2026-11-09", 1800], ["2026-11-10", 900], ["2026-11-11", 1700]] as const) {
      await db.addFoodEntry({ eaten_at: new Date(`${d}T12:00:00`).toISOString(), title: "Mad", description: null, photo_path: null, nutrients: { calories: kcal }, model_id: null, icon: null });
      sqlite.query("INSERT INTO health_metrics (day, calories_total, updated_at) VALUES (?, 2500, '')").run(d);
    }
  });
  afterAll(() => {
    setSystemTime();
    sqlite.query("DELETE FROM settings WHERE key IN ('calorie_target_kcal', 'savings_plan')").run();
    for (const t of ["food_entries", "health_metrics", "incomplete_days"]) sqlite.query(`DELETE FROM ${t} WHERE day BETWEEN '2026-11-09' AND '2026-11-12'`).run();
  });
  const load = async () => sav.loadSavings(await loadProfile(), NOW.getTime());

  // Spec: SAV-1
  // Spec: SAV-3
  test("only closed days pay in; the Diary's mark and closing undo each other", async () => {
    expect(await load()).toBeNull();
    await sav.setSavingsGoal(10, "2026-11-09");
    expect(await load()).toMatchObject({ goalKcal: 77000, saved: 0, account: 0 });
    await sav.setDayClosed("2026-11-09", true);
    await sav.setDayClosed("2026-11-11", true);
    await sav.setDayClosed("2026-11-12", true);
    expect(await load()).toMatchObject({ saved: 1500, account: -500 });
    expect(await sav.isDayClosed("2026-11-12")).toBe(true);
    expect(await sav.isDayClosed("2026-11-08")).toBeNull();

    await db.setDayIncomplete("2026-11-09", true);
    expect(must(await load(), "savings").saved).toBe(800);
    await sav.setDayClosed("2026-11-09", true);
    expect(await db.isDayIncomplete("2026-11-09")).toBe(false);
    await sav.setDayClosed("2026-11-11", false);
    expect(must(await load(), "savings").saved).toBe(700);
    await sav.setSavingsGoal(8, "2026-11-09");
    expect(await load()).toMatchObject({ goalKcal: 61600, saved: 700 });
  });
});
